import { FileSystemAdapter, Notice, Plugin, TFile, moment, type App, type PluginManifest, type WorkspaceLeaf } from "obsidian";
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
import { textOf, type SessionState } from "./session/state";
import { type MomentLike, resolveExportDestination } from "./export-template";
import { sessionToMarkdown, type TranscriptMeta } from "./ui/transcript";
import { noteLinkPath, replaceWikiLinks } from "./wiki/links";
import { AgentBridgeChatView, VIEW_TYPE_AGENT_BRIDGE } from "./ui/chat-view";
import { strings } from "./ui/strings";

/** The title used by `{{session}}`; falls back to the first user message. */
function exportSessionName(state: SessionState): string {
  const title = state.title?.trim();
  if (title) return title;
  const firstUser = state.entities.find(
    (entity) => entity.kind === "message" && entity.type === "user_message",
  );
  const text = firstUser && firstUser.kind === "message" ? textOf(firstUser.content).trim() : "";
  return text.slice(0, 60) || state.sessionId;
}

/** Adds ` 2`, ` 3`, ... before the extension. */
function withNumericSuffix(path: string, suffix: number): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  if (dot <= slash) return `${path} ${suffix}`;
  return `${path.slice(0, dot)} ${suffix}${path.slice(dot)}`;
}

export default class AgentBridgePlugin extends Plugin {
  override settings: AgentBridgeSettings = DEFAULT_SETTINGS;
  /** Only written when the user enables the diagnostic log. */
  readonly diagnostic: DiagnosticLog;

  private readonly controllers = new Set<ChatController>();
  private autoExporting = false;
  private readonly autoExportQueue = new Set<ChatController>();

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
      onTurnEnd: () => void this.autoExportTranscript(controller),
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
    if (!this.settings.nativeMcpOnly) {
      if (this.settings.demoServer) bridge.addUpstream({ type: "demo" });
      try {
        for (const config of parseServerConfigs(this.settings.mcpServers)) bridge.addUpstream(config);
      } catch (error) {
        new Notice(`Agent Bridge: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return bridge;
  }

  /** The title of the conversation in this plugin's views, for settings previews. */
  currentSessionTitle(): string | undefined {
    for (const controller of this.controllers) {
      const state = controller.current.session;
      if (state) return exportSessionName(state);
    }
    return undefined;
  }

  /** Writes the conversation as a Markdown note in the configured vault folder. */
  async exportTranscript(
    state: SessionState,
    meta: TranscriptMeta = {},
    options: { auto?: boolean } = {},
  ): Promise<string> {
    const auto = options.auto === true;
    this.settings.exportedSessions ??= {};
    const cached = this.settings.exportedSessions[state.sessionId];
    const templatesMatch = cached
      && cached.folder === this.settings.exportFolder
      && cached.filename === this.settings.exportFilename;

    const context = {
      date: new Date(),
      session: exportSessionName(state),
      moment: (value: Date): MomentLike => (moment as unknown as (input: Date) => MomentLike)(value),
    };
    const destination = resolveExportDestination(this.settings.exportFolder, this.settings.exportFilename, context);
    if (destination.errors.length > 0) throw new Error(destination.errors.join(" "));

    const normalizeLinks = (text: string) =>
      replaceWikiLinks(text, (target) => {
        const file = this.app.metadataCache.getFirstLinkpathDest(target, destination.path);
        return file ? noteLinkPath(file.path) : null;
      });
    const markdown = sessionToMarkdown(state, { ...meta, exportedAt: context.date, normalizeLinks });
    if (auto && cached && templatesMatch) {
      const existing = this.app.vault.getAbstractFileByPath(cached.path);
      if (existing instanceof TFile) {
        await this.app.vault.modify(existing, markdown);
        return cached.path;
      }
      await this.ensureVaultFolder(cached.path.slice(0, cached.path.lastIndexOf("/")));
      await this.app.vault.create(cached.path, markdown);
      return cached.path;
    }

    await this.ensureVaultFolder(destination.folder);
    let path = destination.path;
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (auto) {
      if (existing instanceof TFile) await this.app.vault.modify(existing, markdown);
      else await this.app.vault.create(path, markdown);
    } else {
      for (let suffix = 2; this.app.vault.getAbstractFileByPath(path); suffix += 1) {
        path = withNumericSuffix(destination.path, suffix);
      }
      await this.app.vault.create(path, markdown);
    }

    this.settings.exportedSessions[state.sessionId] = {
      path,
      folder: this.settings.exportFolder,
      filename: this.settings.exportFilename,
    };
    const keys = Object.keys(this.settings.exportedSessions);
    for (const key of keys.slice(0, Math.max(0, keys.length - 200))) delete this.settings.exportedSessions[key];
    await this.saveData(this.settings);
    return path;
  }

  /** Auto-exports after a turn, updating one note per session. */
  async autoExportTranscript(controller: ChatController): Promise<void> {
    if (!this.settings.exportAuto) return;
    const state = controller.current.session;
    if (!state) return;
    if (this.autoExporting) {
      this.autoExportQueue.add(controller);
      return;
    }
    this.autoExporting = true;
    try {
      await this.exportTranscript(
        state,
        { agentName: controller.current.agent?.name, agentVersion: controller.current.agent?.version },
        { auto: true },
      );
    } catch (error) {
      new Notice(`${strings.export.failed} ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.autoExporting = false;
      const [next] = this.autoExportQueue;
      if (next) {
        this.autoExportQueue.delete(next);
        void this.autoExportTranscript(next);
      }
    }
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
    const data = (await this.loadData()) as Partial<AgentBridgeSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, exportedSessions: {}, ...data };
  }

  private async openDiagnostics(): Promise<void> {
    await this.diagnostic.open();
    this.diagnostic.write({ event: "load", version: this.manifest.version });
  }
}
