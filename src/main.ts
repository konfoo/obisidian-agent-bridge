import { FileSystemAdapter, Notice, Plugin, type App, type PluginManifest, type WorkspaceLeaf } from "obsidian";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AgentConnection } from "./acp/connection";
import { expandHome } from "./acp/command";
import { ChatController } from "./chat/controller";
import { runSelfTest } from "./dev/self-test";
import { createDemoServer, DEMO_SERVER_NAME } from "./apps/demo-server";
import { McpBridge } from "./mcp/bridge";
import { DiagnosticLog } from "./log/diagnostic-log";
import {
  AgentBridgeSettingTab,
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_DIR,
  type AgentBridgeSettings,
} from "./settings";
import { parseKeyValue, parseLines, parseServerConfigs } from "./settings-parsers";
import type { SessionState } from "./session/state";
import { exportBaseName, exportFolderPath, exportTimestamp } from "./export-path";
import { sessionToMarkdown, type TranscriptMeta } from "./ui/transcript";
import { AgentBridgeChatView, VIEW_TYPE_AGENT_BRIDGE } from "./ui/chat-view";
import { strings } from "./ui/strings";

export default class AgentBridgePlugin extends Plugin {
  override settings: AgentBridgeSettings = DEFAULT_SETTINGS;
  /** Only written when the user enables the diagnostic log. */
  readonly diagnostic: DiagnosticLog;

  private readonly controllers = new Set<ChatController>();

  constructor(app: App, manifest: PluginManifest) {
    super(app, manifest);
    this.diagnostic = new DiagnosticLog(join(this.pluginDirectory(), "diagnostic.log"));
  }

  override async onload(): Promise<void> {
    await this.loadSettings();
    if (this.settings.diagnosticLog) await this.openDiagnostics();

    this.registerView(VIEW_TYPE_AGENT_BRIDGE, (leaf: WorkspaceLeaf) => new AgentBridgeChatView(leaf, this));

    this.addRibbonIcon("messages-square", strings.viewTitle, () => void this.activateView());
    this.addCommand({ id: "open-chat", name: "チャットを開く", callback: () => void this.activateView() });
    this.addCommand({
      id: "new-session",
      name: "新しい会話を開始",
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.newSession()),
    });
    this.addCommand({
      id: "show-demo-app",
      name: "デモアプリを表示",
      checkCallback: (checking) =>
        this.withActiveView(checking, (view) => {
          if (!view.showDemoApp()) return false;
          return true;
        }),
    });
    this.addCommand({
      id: "history",
      name: "会話の履歴",
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.openHistory()),
    });
    this.addCommand({
      id: "export-transcript",
      name: "会話を Markdown に書き出す",
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.exportTranscript()),
    });
    this.addCommand({
      id: "reconnect",
      name: "再接続",
      checkCallback: (checking) =>
        this.withActiveView(checking, (view) => void view.reconnect()),
    });
    this.addCommand({
      id: "stop",
      name: "現在の処理を停止",
      checkCallback: (checking) => this.withActiveView(checking, (view) => void view.cancel()),
    });
    this.addSettingTab(new AgentBridgeSettingTab(this.app, this));

    if (this.settings.selfTestOnLoad) {
      const timer = window.setTimeout(() => void runSelfTest(this), 1500);
      this.register(() => window.clearTimeout(timer));
    }
  }

  override onunload(): void {
    for (const controller of this.controllers) controller.dispose();
    this.controllers.clear();
    void this.diagnostic.close();
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_AGENT_BRIDGE)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_AGENT_BRIDGE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  /** Creates a conversation controller that uses the configured agent and working directory. */
  createChatController(): ChatController {
    const logging = this.settings.diagnosticLog;
    if (logging && !this.diagnostic.isOpen) void this.openDiagnostics();
    const bridge = this.createMcpBridge();
    const clientInfo = { name: "agent-bridge", version: this.manifest.version };
    const cwd = this.resolveWorkspaceDir();
    const last = this.settings.lastSession;
    const controller = new ChatController({
      cwd,
      restoreSessionId: this.settings.restoreLastSession && last?.cwd === cwd ? last.id : undefined,
      onSessionChanged: (sessionId, sessionCwd) => {
        this.settings.lastSession = { id: sessionId, cwd: sessionCwd };
        void this.saveData(this.settings);
      },
      configOptions: parseKeyValue(this.settings.sessionOptions),
      mcp: bridge,
      autoReconnect: {
        enabled: this.settings.autoReconnect,
        maxAttempts: this.settings.autoReconnectMaxAttempts,
        initialDelayMs: 1000,
        maxDelayMs: 30_000,
      },
      createAgent: (handlers) =>
        new AgentConnection(
          {
            command: this.settings.agentCommand,
            args: parseLines(this.settings.agentArgs),
            env: { ...process.env, ...parseKeyValue(this.settings.agentEnv) },
          },
          {
            ...handlers,
            onRawMessage: logging ? (direction, message) => this.diagnostic.write({ dir: direction, message }) : undefined,
          },
          clientInfo,
          bridge,
        ),
      onDispose: () => this.controllers.delete(controller),
    });
    this.controllers.add(controller);
    return controller;
  }

  /** Absolute path of this plugin's data folder. `manifest.dir` is relative to the vault. */
  pluginDirectory(): string {
    const adapter = this.app.vault.adapter;
    const vaultRoot = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
    return join(vaultRoot, this.manifest.dir ?? "");
  }

  /** Builds the MCP bridge for one conversation from the configured servers. */
  private createMcpBridge(): McpBridge {
    const clientInfo = { name: "agent-bridge", version: this.manifest.version };
    const bridge = new McpBridge(clientInfo, {
      createDemo: this.settings.demoServer
        ? () => createDemoServer(clientInfo, { onReport: (report) => this.diagnostic.write({ event: "demo-report", report }) })
        : undefined,
    });
    if (this.settings.demoServer) bridge.addUpstream({ type: "demo" });
    try {
      for (const config of parseServerConfigs(this.settings.mcpServers)) bridge.addUpstream(config);
    } catch (error) {
      new Notice(`Agent Bridge: ${error instanceof Error ? error.message : String(error)}`);
    }
    return bridge;
  }

  /** Writes the conversation as a Markdown note in the configured vault folder. */
  async exportTranscript(state: SessionState, meta: TranscriptMeta = {}): Promise<string> {
    const folder = exportFolderPath(this.settings.exportFolder);
    await this.ensureVaultFolder(folder);
    const markdown = sessionToMarkdown(state, meta);
    const stamp = exportTimestamp(new Date());
    const base = `${stamp} ${exportBaseName(state.title ?? "")}`;
    let path = `${folder}/${base}.md`;
    for (let suffix = 2; this.app.vault.getAbstractFileByPath(path); suffix += 1) {
      path = `${folder}/${base} ${suffix}.md`;
    }
    await this.app.vault.create(path, markdown);
    return path;
  }

  private async ensureVaultFolder(path: string): Promise<void> {
    let current = "";
    for (const part of path.split("/")) {
      current = current ? `${current}/${part}` : part;
      if (this.app.vault.getAbstractFileByPath(current)) continue;
      try {
        await this.app.vault.createFolder(current);
      } catch (error) {
        // A concurrent creation is fine; anything else (for example a file
        // occupying the path) will fail the subsequent create.
        if (!this.app.vault.getAbstractFileByPath(current)) throw error;
      }
    }
  }

  /** The folder the agent works in. The vault is only used when the user opts in. */
  resolveWorkspaceDir(): string {
    if (this.settings.useVaultAsWorkspace) {
      const adapter = this.app.vault.adapter;
      if (adapter instanceof FileSystemAdapter) return adapter.getBasePath();
    }
    const directory = expandHome(this.settings.workspaceDir.trim()) || DEFAULT_WORKSPACE_DIR;
    try {
      mkdirSync(directory, { recursive: true });
    } catch (error) {
      console.error(`Agent Bridge: could not create the working directory ${directory}`, error);
    }
    return directory;
  }

  private withActiveView(checking: boolean, action: (view: AgentBridgeChatView) => void): boolean {
    const view = this.app.workspace.getActiveViewOfType(AgentBridgeChatView);
    if (!view) return false;
    if (!checking) action(view);
    return true;
  }

  private async loadSettings(): Promise<void> {
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<AgentBridgeSettings> | null) };
  }

  private async openDiagnostics(): Promise<void> {
    await this.diagnostic.open();
    this.diagnostic.write({ event: "load", version: this.manifest.version });
  }
}
