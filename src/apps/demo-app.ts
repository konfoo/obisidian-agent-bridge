// View side of the demo MCP App. It is bundled separately and served as the
// App's HTML resource by the demo server, so it runs inside the sandboxed frame
// exactly like a real MCP App would.
import { App } from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "agent-bridge-demo-app", version: "0.0.1" });
const output = document.getElementById("demo-output") ?? document.body;

function show(label: string, value: unknown): void {
  const line = document.createElement("pre");
  line.textContent = `${label}: ${JSON.stringify(value)}`;
  output.appendChild(line);
}

/** Facts about the frame this App runs in, reported back to the host for diagnostics. */
function probeEnvironment(): Record<string, unknown> {
  const globals = globalThis as Record<string, unknown>;
  const attempt = (probe: () => void): string => {
    try {
      probe();
      return "accessible";
    } catch {
      return "blocked";
    }
  };
  return {
    nodeRequire: typeof globals.require,
    nodeProcess: typeof globals.process,
    electron: typeof globals.electron,
    obsidian: typeof globals.obsidian,
    // The direct parent is the sandbox proxy. The Obsidian window is above it.
    hostDocument: attempt(() => void (window.parent.parent as Window).document.body),
    topWindow: attempt(() => void window.top?.location.href),
    origin: location.origin,
    storage: attempt(() => window.localStorage.setItem("agent-bridge-probe", "1")),
    viewport: {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      // Whether this frame may read the sandbox proxy's window; failures are recorded, not thrown.
      proxyWindow: attempt(() => void window.parent.innerWidth),
    },
  };
}

async function probeNetwork(): Promise<string> {
  // The demo resource declares no connect domains, so the CSP must block this.
  // A timeout keeps the app usable if a request neither completes nor is rejected.
  const timeout = new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 5000));
  const request = fetch("https://example.com/", { mode: "no-cors", cache: "no-store" }).then(
    () => "allowed",
    () => "blocked",
  );
  return Promise.race([request, timeout]);
}

async function runChecks(): Promise<void> {
  const environment = probeEnvironment();
  show("environment", environment);
  const network = await probeNetwork();
  show("network", network);
  const report: Record<string, unknown> = { environment, network };
  try {
    const refreshed = await app.callServerTool({ name: "refresh", arguments: {} });
    report.refresh = refreshed.structuredContent ?? refreshed.content;
  } catch (error) {
    report.refresh = `error: ${String(error)}`;
  }
  show("refresh (needs approval)", report.refresh);
  try {
    await app.callServerTool({ name: "report", arguments: { report } });
    show("report", "sent");
  } catch (error) {
    show("report", String(error));
  }
}

app.ontoolinput = (params) => show("tool-input", params.arguments);

app.ontoolresult = (result) => {
  show("tool-result", result.structuredContent ?? result.content);
  runChecks().catch((error) => show("checks", `error: ${String(error)}`));
};

app.ontoolcancelled = (params) => show("tool-cancelled", params.reason);

app.onhostcontextchanged = (context) => show("host-context", { theme: context.theme, platform: context.platform });

document.getElementById("demo-send")?.addEventListener("click", () => {
  void app
    .sendMessage({ role: "user", content: [{ type: "text", text: "デモアプリからのメッセージです。" }] })
    .then(() => show("message", "sent"), (error) => show("message", String(error)));
});

void app.connect().then(
  () => show("status", "initialized"),
  (error) => show("status", `initialization failed: ${String(error)}`),
);
