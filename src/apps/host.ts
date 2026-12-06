import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/client";
import { AppBridge, PostMessageTransport, type McpUiHostContext } from "@modelcontextprotocol/ext-apps/app-bridge";
import { hostStyleVariables } from "./styles";
import { sandboxProxyDocument, type UiResource } from "./sandbox";

/** A tool call of a bridged server whose result should be shown in its App. */
export interface AppMountRequest {
  serverName: string;
  toolName: string;
  args: Record<string, unknown> | undefined;
  /** Settles with the tool result of the agent's call, when there is one. */
  result?: Promise<unknown>;
}

export interface AppHostHooks {
  readResource(serverName: string, uri: string): Promise<UiResource>;
  callTool(serverName: string, toolName: string, args: Record<string, unknown> | undefined): Promise<unknown>;
  /** Asks the user before running a tool that the App itself requested. */
  requestToolConsent(info: { serverName: string; toolName: string; args: Record<string, unknown> | undefined }): Promise<boolean>;
  requestOpenLink(url: string): Promise<boolean>;
  /** The App sent a message meant for the conversation. */
  onMessage(serverName: string, text: string): void;
  /** Diagnostic facts reported by the sandbox proxy and by Apps. */
  onProbe?(probe: Record<string, unknown>): void;
}

/** One mounted App: its frames, the bridge to it, and how to remove it. */
export class AppInstance {
  constructor(
    readonly iframe: HTMLIFrameElement,
    readonly bridge: AppBridge,
    private readonly cleanup: () => void,
  ) {}

  dispose(): void {
    void this.bridge.teardownResource({}).catch(() => undefined);
    this.bridge.onclose = undefined;
    void this.bridge.close?.();
    this.cleanup();
    this.iframe.remove();
  }
}

const INIT_TIMEOUT_MS = 15_000;

function unsupported(what: string): never {
  throw new ProtocolError(ProtocolErrorCode.MethodNotFound, `Agent Bridge does not support ${what}.`);
}

function hostContext(doc: Document): McpUiHostContext {
  return {
    theme: doc.body?.classList.contains("theme-dark") ? "dark" : "light",
    platform: "desktop",
    displayMode: "inline",
    availableDisplayModes: ["inline"],
    styles: { variables: hostStyleVariables(doc) },
    containerDimensions: { maxHeight: 600 },
  };
}

/**
 * Shows an MCP App for a tool call, following the MCP Apps host model:
 *
 * 1. Read the App's HTML resource from the MCP server.
 * 2. Create a sandbox proxy frame that does not share the host's origin.
 * 3. Let the proxy load the App under the CSP built from the resource's declared domains.
 * 4. Complete the Apps handshake, then pass the tool input and result to the App.
 *
 * The App's HTML is never inserted into the Obsidian document. All
 * communication goes through `postMessage` and is validated by source.
 */
export async function mountApp(
  doc: Document,
  container: HTMLElement,
  resourceUri: string,
  request: AppMountRequest,
  hooks: AppHostHooks,
  hostInfo: { name: string; version: string },
): Promise<AppInstance> {
  const win = doc.defaultView;
  if (!win) throw new Error("The view has no window.");
  const { serverName } = request;
  const resource = await hooks.readResource(serverName, resourceUri);

  const iframe = doc.createElement("iframe");
  iframe.className = "agent-bridge-app-frame";
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("srcdoc", sandboxProxyDocument(resource.csp, win.location.origin));
  if (resource.prefersBorder) iframe.classList.add("has-border");
  container.appendChild(iframe);

  const cleanup: (() => void)[] = [];
  const bridge = new AppBridge(
    null,
    hostInfo,
    { openLinks: {}, serverTools: {}, serverResources: {}, message: { text: {} } },
    { hostContext: hostContext(doc) },
  );

  bridge.addEventListener("sandboxready", () => {
    void bridge.sendSandboxResourceReady({ html: resource.html, csp: resource.csp, permissions: resource.permissions });
  });
  const initialized = new Promise<void>((resolve) => bridge.addEventListener("initialized", () => resolve()));

  // Requests from the App are answered by Agent Bridge, not forwarded blindly.
  bridge.oncalltool = async (params) => {
    const args = params.arguments as Record<string, unknown> | undefined;
    const allowed = await hooks.requestToolConsent({ serverName, toolName: params.name, args });
    if (!allowed) throw new ProtocolError(ProtocolErrorCode.InvalidRequest, "The user declined this tool call.");
    return (await hooks.callTool(serverName, params.name, args)) as never;
  };
  bridge.onreadresource = async (params) => (await hooks.readResource(serverName, params.uri)) as never;
  bridge.onlistresources = () => unsupported("listing resources from an App");
  bridge.onlistresourcetemplates = () => unsupported("listing resource templates from an App");
  bridge.onlistprompts = () => unsupported("listing prompts from an App");
  bridge.oncreatesamplingmessage = () => unsupported("sampling");
  bridge.onupdatemodelcontext = () => unsupported("updating the model context");
  bridge.onmessage = async (params) => {
    const text = (params.content ?? [])
      .map((block) => (("text" in block ? String(block.text) : "") as string))
      .join("");
    if (text.trim()) hooks.onMessage(serverName, text);
    return {};
  };
  bridge.onopenlink = async (params) => {
    // Only web links can leave the app, and only after the user agrees.
    if (!/^https?:\/\//i.test(params.url)) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Only http and https links can be opened.");
    if (await hooks.requestOpenLink(params.url)) win.open(params.url, "_blank", "noopener,noreferrer");
    return {};
  };
  bridge.onrequestdisplaymode = async () => ({ mode: "inline" });
  bridge.onsizechange = ({ height }) => {
    if (height !== undefined) iframe.style.height = `${Math.max(80, Math.min(height, 600))}px`;
  };

  const onProbe = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow) return;
    const data = event.data as { method?: string; params?: Record<string, unknown> } | null;
    if (data?.method === "_agent-bridge/sandbox-probe") hooks.onProbe?.({ source: "sandbox-proxy", ...data.params });
  };
  win.addEventListener("message", onProbe);
  cleanup.push(() => win.removeEventListener("message", onProbe));

  // Apps lay out against the container size, which can be zero when they start
  // before the view is shown. Report the real size as soon as it is known.
  const resizeObserver = new win.ResizeObserver(([entry]) => {
    const width = Math.round(entry?.contentRect.width ?? 0);
    if (width > 0 && bridge.getAppCapabilities()) {
      void bridge.sendHostContextChange({ containerDimensions: { width, maxHeight: 600 } });
    }
  });
  resizeObserver.observe(iframe);
  cleanup.push(() => resizeObserver.disconnect());

  try {
    // The proxy relays the App's messages, so it is the expected source.
    const proxyWindow = iframe.contentWindow;
    if (!proxyWindow) throw new Error("The app frame could not be created.");
    await bridge.connect(new PostMessageTransport(proxyWindow, proxyWindow));
    await Promise.race([
      initialized,
      new Promise<never>((_, reject) => win.setTimeout(() => reject(new Error("The app did not start.")), INIT_TIMEOUT_MS)),
    ]);
    await bridge.sendToolInput({ arguments: request.args });
    if (request.result) {
      void Promise.resolve(request.result).then(
        (result) => bridge.sendToolResult(result as never),
        (error) => bridge.sendToolCancelled({ reason: error instanceof Error ? error.message : String(error) }),
      );
    }
  } catch (error) {
    for (const undo of cleanup.reverse()) undo();
    iframe.remove();
    void bridge.close?.();
    throw error;
  }

  return new AppInstance(iframe, bridge, () => {
    for (const undo of cleanup.reverse()) undo();
  });
}
