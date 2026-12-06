import { RESOURCE_MIME_TYPE, type McpUiResourceCsp, type McpUiResourcePermissions } from "@modelcontextprotocol/ext-apps/app-bridge";

/**
 * HTML for the sandbox proxy, as required by the MCP Apps specification for
 * web hosts: an outer frame on a different origin than the host, which holds
 * the untrusted App document and relays JSON-RPC between the App and the host.
 *
 * The outer frame is loaded with `sandbox="allow-scripts"` and no
 * `allow-same-origin`, so it has an opaque origin. It therefore differs from
 * the Obsidian window, and it gives the App no real origin either: the App
 * cannot reach Obsidian's DOM or use storage shared with anything else.
 *
 * `__CSP__` and `__HOST_ORIGIN__` are filled in by `sandboxProxyDocument`.
 */
const SANDBOX_PROXY_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="__CSP__">
<style>html,body{margin:0;height:100%;background:transparent}iframe{display:block;width:100%;height:100%;border:0}</style>
</head>
<body>
<script>
(() => {
  "use strict";
  const HOST_ORIGIN = __HOST_ORIGIN__;
  const parentWindow = window.parent;
  const post = (message) => parentWindow.postMessage(message, HOST_ORIGIN);
  const method = (data) => data && typeof data.method === "string" ? data.method : "";
  const isSandboxMethod = (name) => name.startsWith("ui/notifications/sandbox-");

  // A sandboxed frame without allow-same-origin must not be able to reach the host.
  let topBlocked = true;
  try { void window.top.location.href; topBlocked = false; } catch (error) { topBlocked = true; }

  const inner = document.createElement("iframe");
  inner.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  document.body.appendChild(inner);

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (event.source === parentWindow) {
      if (event.origin !== HOST_ORIGIN) return;
      if (method(data) === "ui/notifications/sandbox-resource-ready") {
        const params = data.params || {};
        if (typeof params.sandbox === "string") inner.setAttribute("sandbox", params.sandbox);
        const permissions = params.permissions;
        const allow = [];
        if (permissions && permissions.camera) allow.push("camera");
        if (permissions && permissions.microphone) allow.push("microphone");
        if (permissions && permissions.geolocation) allow.push("geolocation");
        if (allow.length > 0) inner.setAttribute("allow", allow.join("; "));
        if (typeof params.html === "string") {
          const doc = inner.contentDocument;
          if (doc) { doc.open(); doc.write(params.html); doc.close(); }
          else inner.srcdoc = params.html;
        }
        return;
      }
      if (inner.contentWindow) inner.contentWindow.postMessage(data, "*");
      return;
    }
    if (event.source === inner.contentWindow) {
      // Only the proxy itself may emit sandbox notifications.
      if (isSandboxMethod(method(data))) return;
      post(data);
    }
  });

  post({ jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready", params: {} });
  post({ jsonrpc: "2.0", method: "_agent-bridge/sandbox-probe", params: { topBlocked, origin: location.origin, isolated: window.self !== window.top } });
})();
</script>
</body>
</html>`;

/** UI resource of an MCP App, as returned by `resources/read`. */
export interface UiResource {
  html: string;
  csp?: McpUiResourceCsp;
  permissions?: McpUiResourcePermissions;
  prefersBorder?: boolean;
}

function isOrigin(domain: unknown): domain is string {
  // Only plain http(s) origins are accepted; wildcards and paths are not.
  return typeof domain === "string" && /^https?:\/\/[A-Za-z0-9.[\]:-]+\/?$/.test(domain);
}

/**
 * Builds the CSP for an App from the domains its resource declares, following
 * the MCP Apps specification. Anything the resource does not declare stays
 * blocked, and declarations that are not plain origins are ignored.
 */
export function buildContentSecurityPolicy(csp: McpUiResourceCsp | undefined): string {
  const declared = (domains: string[] | undefined): string => (domains ?? []).filter(isOrigin).map((domain) => (domain.endsWith("/") ? domain.slice(0, -1) : domain)).join(" ");
  const resource = declared(csp?.resourceDomains);
  const withResource = (base: string) => (resource ? `${base} ${resource}` : base);
  return [
    "default-src 'none'",
    withResource("script-src 'self' 'unsafe-inline'"),
    withResource("style-src 'self' 'unsafe-inline'"),
    `connect-src 'self'${declared(csp?.connectDomains) ? ` ${declared(csp?.connectDomains)}` : ""}`,
    withResource("img-src 'self' data:"),
    withResource("font-src 'self'"),
    withResource("media-src 'self' data:"),
    `frame-src ${csp?.frameDomains?.length ? declared(csp.frameDomains) : "'none'"}`,
    "object-src 'none'",
    `base-uri ${csp?.baseUriDomains?.length ? declared(csp.baseUriDomains) : "'self'"}`,
  ].join("; ");
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** The proxy document for one App. The App's CSP also governs the proxy page, and the App inherits it. */
export function sandboxProxyDocument(csp: McpUiResourceCsp | undefined, hostOrigin: string): string {
  return SANDBOX_PROXY_HTML.replace("__CSP__", escapeAttribute(buildContentSecurityPolicy(csp))).replace(
    "__HOST_ORIGIN__",
    JSON.stringify(hostOrigin),
  );
}

/** Extracts the App resource from a `resources/read` result. */
export function uiResourceFromReadResult(result: unknown): UiResource {
  const contents = (result as { contents?: unknown } | null)?.contents;
  const content = Array.isArray(contents) ? (contents[0] as Record<string, unknown> | undefined) : undefined;
  if (!content) throw new Error("The UI resource is empty.");
  const html = typeof content.text === "string" ? content.text : typeof content.blob === "string" ? atob(content.blob) : undefined;
  if (html === undefined) throw new Error("The UI resource has no HTML.");
  const ui = (content._meta as { ui?: Record<string, unknown> } | undefined)?.ui ?? {};
  return {
    html,
    csp: ui.csp as McpUiResourceCsp | undefined,
    permissions: ui.permissions as McpUiResourcePermissions | undefined,
    prefersBorder: ui.prefersBorder === true,
  };
}

export { RESOURCE_MIME_TYPE };
