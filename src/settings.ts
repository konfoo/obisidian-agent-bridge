import {
  App,
  ButtonComponent,
  Notice,
  PluginSettingTab,
  Setting,
  moment,
  type SettingDefinitionItem,
  type SettingGroup,
} from "obsidian";
import type AgentBridgePlugin from "./main";
import type { SessionUsage } from "./session/state";
import { probeAgent, type AgentProbeResult } from "./acp/probe";
import { parseKeyValue, parseLines } from "./settings-parsers";
import { copyText } from "./ui/clipboard";
import { strings } from "./i18n";
import { formatExportTemplateErrors } from "./ui/export-template-text";
import {
  type MomentLike,
  DEFAULT_EXPORT_FILENAME,
  DEFAULT_EXPORT_FOLDER,
  resolveExportDestination,
} from "./export-template";
import {
  DEFAULT_WORKSPACE_TEMPLATE,
  resolveWorkspaceFolder,
  type WorkspaceMode,
} from "./workspace";

export interface AgentBridgeSettings {
  /** Executable that speaks ACP v2 over stdio. */
  agentCommand: string;
  /** One command-line argument per line. */
  agentArgs: string;
  /** One `KEY=value` per line, added to the agent's environment. */
  agentEnv: string;
  /** One `configId=value` per line, applied when a session starts. */
  sessionOptions: string;
  /** Whether the agent works in the vault root or in a folder outside it. */
  workspaceMode: WorkspaceMode;
  /** Absolute folder template for folder mode. Empty selects the default template. */
  workspaceDir: string;
  /** Opt-in: records protocol messages, which include conversation text. */
  diagnosticLog: boolean;
  /** Retries a lost connection automatically. */
  autoReconnect: boolean;
  /** Reopens the session used last time when a view starts. */
  restoreLastSession: boolean;
  /** Vault folder template where exported Markdown transcripts are written. */
  exportFolder: string;
  /** File name template, relative to `exportFolder`. */
  exportFilename: string;
  /** Writes an updated Markdown file when a turn ends. */
  exportAuto: boolean;
  /** One exported note per session, so later turns update the same note. */
  exportedSessions?: Record<string, { path: string; folder: string; filename: string; started?: string }>;
  /** Accumulated token usage, kept across reconnects and plugin reloads. */
  sessionUsage?: Record<string, SessionUsage>;
  /** Remembered session, used with `restoreLastSession`. */
  lastSession?: { id: string; cwd: string };
  /** Automatic reconnect attempts before waiting for the user. */
  autoReconnectMaxAttempts: number;
  /** Development only. Runs the in-app self-test when the plugin loads. */
  selfTestOnLoad?: boolean;
}

const CODEX_INSTALL_COMMAND = "npm install -g @agentclientprotocol/codex-acp";
const CODEX_LOGIN_COMMAND = "codex login";
const CODEX_SETUP_URL = "https://github.com/agentclientprotocol/codex-acp#installation";

/** Settings that change how the agent process is started. */
const PROBE_SETTING_KEYS = new Set<keyof AgentBridgeSettings>([
  "agentCommand",
  "agentArgs",
  "agentEnv",
  "workspaceMode",
  "workspaceDir",
]);

type ProbeState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "done"; result: AgentProbeResult };

export const DEFAULT_SETTINGS: AgentBridgeSettings = {
  agentCommand: "codex-acp",
  agentArgs: "",
  agentEnv: "",
  sessionOptions: "",
  workspaceMode: "folder",
  workspaceDir: "",
  diagnosticLog: false,
  autoReconnect: true,
  autoReconnectMaxAttempts: 6,
  restoreLastSession: true,
  exportFolder: DEFAULT_EXPORT_FOLDER,
  exportFilename: DEFAULT_EXPORT_FILENAME,
  exportAuto: false,
  exportedSessions: {},
  sessionUsage: {},
};

export class AgentBridgeSettingTab extends PluginSettingTab {
  private probe: ProbeState = { status: "idle" };
  private probeSeq = 0;
  private refreshProbe?: () => void;

  constructor(
    app: App,
    private readonly plugin: AgentBridgePlugin,
  ) {
    super(app, plugin);
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    await super.setControlValue(key, value);
    if (PROBE_SETTING_KEYS.has(key as keyof AgentBridgeSettings)) this.markProbeStale();
    // Re-evaluate visibility and disabled predicates after structural changes.
    if (key === "workspaceMode" || key === "autoReconnect") this.refreshDomState();
  }

  private markProbeStale(): void {
    this.probeSeq += 1;
    this.probe = { status: "idle" };
    this.refreshProbe?.();
  }

  private templateContext() {
    return {
      date: new Date(),
      session: this.plugin.currentSessionTitle() ?? strings.history.untitled,
      moment: (value: Date): MomentLike => (moment as unknown as (input: Date) => MomentLike)(value),
    };
  }

  private validateTemplate(kind: "folder" | "filename", value: string): string | void {
    const destination = resolveExportDestination(
      kind === "folder" ? value : this.plugin.settings.exportFolder,
      kind === "filename" ? value : this.plugin.settings.exportFilename,
      this.templateContext(),
    );
    return formatExportTemplateErrors(destination.errors, kind)[0];
  }

  private renderWorkspaceMode(setting: Setting): void {
    setting.setName(strings.settings.workspace.modeName);
    const applyDescription = () => {
      setting.setDesc(
        this.plugin.settings.workspaceMode === "vault"
          ? strings.settings.workspace.modeVaultDesc
          : strings.settings.workspace.modeDesc,
      );
    };
    setting.addDropdown((dropdown) => {
      dropdown.addOption("folder", strings.settings.workspace.modeFolder);
      dropdown.addOption("vault", strings.settings.workspace.modeVault);
      dropdown.setValue(this.plugin.settings.workspaceMode);
      dropdown.onChange(async (value) => {
        this.plugin.settings.workspaceMode = value === "vault" ? "vault" : "folder";
        await this.plugin.saveData(this.plugin.settings);
        this.markProbeStale();
        applyDescription();
        this.refreshDomState();
      });
    });
    applyDescription();
  }

  private renderWorkspaceFolderPreview(setting: Setting, group: SettingGroup): () => void {
    setting.descEl.addClass("agent-bridge-export-preview");
    let input: HTMLInputElement | undefined;
    const update = () => {
      const template = input?.value ?? this.plugin.settings.workspaceDir;
      const resolved = resolveWorkspaceFolder(template, this.plugin.app.vault.getName());
      setting.descEl.empty();
      setting.descEl.createDiv({
        cls: "agent-bridge-export-preview-row",
        text: resolved,
      });
    };
    const attach = () => {
      input = group.listEl.querySelector<HTMLInputElement>('.setting-item input[type="text"]') ?? undefined;
      input?.addEventListener("input", update);
      update();
    };
    const timer = window.setTimeout(attach, 0);
    update();
    return () => {
      window.clearTimeout(timer);
      input?.removeEventListener("input", update);
    };
  }

  private renderExportPreview(setting: Setting, group: SettingGroup): () => void {
    setting.setName(strings.settings.export.previewName);
    setting.descEl.addClass("agent-bridge-export-preview");
    const inputs: HTMLInputElement[] = [];
    const update = () => {
      const folder = inputs[0]?.value ?? this.plugin.settings.exportFolder;
      const filename = inputs[1]?.value ?? this.plugin.settings.exportFilename;
      const destination = resolveExportDestination(folder, filename, this.templateContext());
      setting.descEl.empty();
      const messages = formatExportTemplateErrors(destination.errors);
      if (messages.length > 0) {
        setting.descEl.createDiv({ cls: "agent-bridge-export-error", text: messages[0] });
      }
      setting.descEl.createDiv({
        cls: "agent-bridge-export-preview-row",
        text: `${strings.settings.export.folderPrefix}${destination.folder}`,
      });
      setting.descEl.createDiv({
        cls: "agent-bridge-export-preview-row",
        text: `${strings.settings.export.filenamePrefix}${destination.filename || strings.settings.export.unset}`,
      });
    };

    const attach = () => {
      const textInputs = group.listEl.querySelectorAll<HTMLInputElement>('.setting-item input[type="text"]');
      if (textInputs[0]) inputs[0] = textInputs[0];
      if (textInputs[1]) inputs[1] = textInputs[1];
      for (const input of inputs) input.addEventListener("input", update);
      update();
    };

    const timer = window.setTimeout(attach, 0);
    const interval = window.setInterval(update, 30_000);
    update();
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      for (const input of inputs) input.removeEventListener("input", update);
    };
  }

  private renderConnectionStatus(setting: Setting): () => void {
    setting.settingEl.addClass("agent-bridge-settings-status-card");
    setting.setName(strings.settings.connectionStatus);
    setting.descEl.addClass("agent-bridge-settings-status-desc");

    let testButton: ButtonComponent | undefined;
    setting.addButton((button) => {
      testButton = button;
      button.setButtonText(strings.settings.connectionTest).setCta();
      button.onClick(() => void this.runProbe());
    });
    setting.addButton((button) => {
      button.setButtonText(strings.settings.openChat);
      button.onClick(() => void this.plugin.activateView());
    });

    const render = () => {
      setting.descEl.empty();
      const line = setting.descEl.createDiv({ cls: "agent-bridge-settings-status-line" });
      const dot = line.createSpan({ cls: "agent-bridge-settings-status-dot" });
      const title = line.createSpan({ cls: "agent-bridge-settings-status-title" });
      const detail = setting.descEl.createDiv({ cls: "agent-bridge-settings-status-detail" });
      const state = this.probe;

      if (state.status === "idle") {
        dot.addClass("is-idle");
        title.setText(strings.settings.probe.idleTitle);
        detail.setText(strings.settings.probe.idleDetail);
      } else if (state.status === "testing") {
        dot.addClass("is-testing");
        title.setText(strings.settings.probe.testingTitle);
        detail.setText(strings.settings.probe.testingDetail);
      } else if (state.result.ok && state.result.info) {
        const info = state.result.info;
        dot.addClass("is-ok");
        title.setText(strings.settings.probe.okTitle);
        const version = info.agentVersion ? ` ${info.agentVersion}` : "";
        detail.setText(
          `${info.agentName}${version} / ACP v${info.protocolVersion} / ${this.authLabel(state.result)}`,
        );
        if (state.result.authState === "unauthenticated") {
          this.renderCommand(detail, strings.settings.codex.loginLabel, CODEX_LOGIN_COMMAND);
        }
      } else {
        dot.addClass("is-error");
        title.setText(strings.settings.probe.failedTitle);
        this.renderProbeError(detail, state.result);
      }

      if (testButton) {
        testButton.setDisabled(state.status === "testing");
        testButton.setButtonText(
          state.status === "testing" ? strings.settings.testingButton : strings.settings.connectionTest,
        );
      }
    };

    this.refreshProbe = render;
    render();
    return () => {
      if (this.refreshProbe === render) this.refreshProbe = undefined;
    };
  }

  private renderCodexSetup(setting: Setting): void {
    setting.settingEl.addClass("agent-bridge-settings-setup-card");
    setting.setName(strings.settings.codex.name);
    setting.setDesc(strings.settings.codex.desc);

    const body = setting.descEl.createDiv({ cls: "agent-bridge-settings-setup" });
    body.createDiv({ cls: "agent-bridge-settings-step-title", text: strings.settings.codex.installHeading });
    this.renderCommand(body, strings.settings.codex.commandLabel, CODEX_INSTALL_COMMAND);
    body.createDiv({ cls: "agent-bridge-settings-step-title", text: strings.settings.codex.authHeading });
    this.renderCommand(body, "ChatGPT / SSO", CODEX_LOGIN_COMMAND);
    body.createDiv({
      cls: "agent-bridge-settings-note",
      text: strings.settings.codex.authDesc,
    });
    body.createDiv({
      cls: "agent-bridge-settings-note",
      text: strings.settings.codex.requirements,
    });
    this.renderDocsLink(body);
  }

  private renderCommand(container: HTMLElement, label: string, command: string): void {
    const row = container.createDiv({ cls: "agent-bridge-settings-command" });
    row.createSpan({ cls: "agent-bridge-settings-command-label", text: label });
    row.createEl("code", { cls: "agent-bridge-settings-command-text", text: command });
    const button = new ButtonComponent(row).setButtonText(strings.settings.copy);
    button.onClick(async () => {
      const copied = await copyText(command);
      new Notice(copied ? strings.settings.copied : strings.settings.copyFailed);
    });
  }

  private renderDocsLink(container: HTMLElement): void {
    const link = container.createEl("a", {
      cls: "agent-bridge-settings-link",
      text: strings.settings.codex.setupLink,
    });
    link.setAttr("href", CODEX_SETUP_URL);
    link.addEventListener("click", (event) => {
      event.preventDefault();
      window.open(CODEX_SETUP_URL, "_blank");
    });
  }

  private renderProbeError(container: HTMLElement, result: AgentProbeResult): void {
    container.createDiv({
      cls: "agent-bridge-settings-error-detail",
      text: result.error ?? strings.settings.probe.unknownError,
    });
    switch (result.kind) {
      case "not-found":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: strings.settings.probe.notFound,
        });
        this.renderCommand(container, strings.settings.codex.installLabel, CODEX_INSTALL_COMMAND);
        break;
      case "protocol":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: strings.settings.probe.notV2,
        });
        this.renderDocsLink(container);
        break;
      case "auth":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: strings.settings.probe.loginRequired,
        });
        this.renderCommand(container, "ChatGPT / SSO", CODEX_LOGIN_COMMAND);
        break;
      case "timeout":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: strings.settings.probe.timeout,
        });
        break;
      case "spawn":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: strings.settings.probe.startFailed,
        });
        break;
      default:
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: strings.settings.probe.failed,
        });
        break;
    }
  }

  private authLabel(result: AgentProbeResult): string {
    if (result.authState === "authenticated") return strings.settings.probe.authAuthenticated;
    if (result.authState === "unauthenticated") return strings.settings.probe.authUnauthenticated;
    if (result.authState === "not_required") return strings.settings.probe.authNotRequired;
    if (result.info?.authMethods.length === 0) return strings.settings.probe.authNotRequired;
    return strings.settings.probe.authUnknown;
  }

  private async runProbe(): Promise<void> {
    if (this.probe.status === "testing") return;
    const seq = ++this.probeSeq;
    this.probe = { status: "testing" };
    this.refreshProbe?.();
    let result: AgentProbeResult;
    try {
      result = await probeAgent(
        {
          command: this.plugin.settings.agentCommand,
          args: parseLines(this.plugin.settings.agentArgs),
          env: { ...process.env, ...parseKeyValue(this.plugin.settings.agentEnv) },
          cwd: this.plugin.resolveWorkspaceDir(),
        },
        { name: "agent-bridge", version: this.plugin.manifest.version },
      );
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        kind: "unknown",
      };
    }
    if (seq !== this.probeSeq) return;
    this.probe = { status: "done", result };
    this.refreshProbe?.();
  }

  override getSettingDefinitions(): SettingDefinitionItem<keyof AgentBridgeSettings>[] {
    return [
      {
        name: strings.settings.connectionStatus,
        id: "connection-status",
        render: (setting) => this.renderConnectionStatus(setting),
      },
      {
        type: "group",
        heading: strings.settings.sections.agent,
        items: [
          {
            name: strings.settings.sections.codexSetup,
            id: "codex-setup",
            render: (setting) => this.renderCodexSetup(setting),
          },
        ],
      },
      {
        type: "group",
        heading: strings.settings.sections.workspace,
        items: [
          {
            name: strings.settings.workspace.modeName,
            id: "workspace-mode",
            render: (setting) => this.renderWorkspaceMode(setting),
          },
          {
            name: strings.settings.workspace.folderName,
            id: "workspace-folder",
            desc: strings.settings.workspace.folderDesc(DEFAULT_WORKSPACE_TEMPLATE),
            control: {
              type: "text",
              key: "workspaceDir",
              placeholder: DEFAULT_WORKSPACE_TEMPLATE,
            },
            visible: () => this.plugin.settings.workspaceMode === "folder",
          },
          {
            name: strings.settings.workspace.currentFolderName,
            id: "workspace-current-folder",
            render: (setting, group) => this.renderWorkspaceFolderPreview(setting, group),
            visible: () => this.plugin.settings.workspaceMode === "folder",
          },
        ],
      },
      {
        type: "group",
        heading: strings.settings.sections.conversation,
        items: [
          {
            name: strings.settings.conversation.restoreName,
            desc: strings.settings.conversation.restoreDesc,
            control: { type: "toggle", key: "restoreLastSession" },
          },
          {
            name: strings.settings.conversation.modelReasoningName,
            desc: strings.settings.conversation.modelReasoningDesc,
          },
        ],
      },
      {
        type: "group",
        heading: strings.settings.sections.history,
        items: [
          {
            name: strings.settings.history.autoExportName,
            desc: strings.settings.history.autoExportDesc,
            control: { type: "toggle", key: "exportAuto" },
          },
          {
            name: strings.settings.export.folderName,
            desc: strings.settings.export.folderDesc,
            control: {
              type: "text",
              key: "exportFolder",
              validate: (value) => this.validateTemplate("folder", value),
            },
          },
          {
            name: strings.settings.export.filenameName,
            desc: strings.settings.export.filenameDesc,
            control: {
              type: "text",
              key: "exportFilename",
              validate: (value) => this.validateTemplate("filename", value),
            },
          },
          {
            name: strings.settings.export.previewName,
            render: (setting, group) => this.renderExportPreview(setting, group),
          },
        ],
      },
      {
        type: "group",
        heading: strings.settings.sections.connection,
        items: [
          {
            name: strings.settings.connection.autoReconnectName,
            desc: strings.settings.connection.autoReconnectDesc,
            control: { type: "toggle", key: "autoReconnect" },
          },
          {
            name: strings.settings.connection.maxAttemptsName,
            desc: strings.settings.connection.maxAttemptsDesc,
            control: {
              type: "number",
              key: "autoReconnectMaxAttempts",
              min: 1,
              max: 20,
              defaultValue: 6,
              disabled: () => !this.plugin.settings.autoReconnect,
            },
          },
          {
            name: strings.settings.connection.diagnosticName,
            desc: strings.settings.connection.diagnosticDesc,
            control: { type: "toggle", key: "diagnosticLog" },
          },
        ],
      },
      {
        type: "page",
        name: strings.settings.advanced.name,
        desc: strings.settings.advanced.desc,
        items: [
          {
            name: strings.settings.advanced.commandName,
            desc: strings.settings.advanced.commandDesc,
            control: {
              type: "text",
              key: "agentCommand",
              validate: (value) => value.trim() ? undefined : strings.settings.advanced.commandRequired,
            },
          },
          {
            name: strings.settings.advanced.argsName,
            desc: strings.settings.advanced.argsDesc,
            control: { type: "textarea", key: "agentArgs", rows: 4 },
          },
          {
            name: strings.settings.advanced.envName,
            desc: strings.settings.advanced.envDesc,
            control: { type: "textarea", key: "agentEnv", rows: 4 },
          },
          {
            name: strings.settings.advanced.defaultsName,
            desc: strings.settings.advanced.defaultsDesc,
            control: { type: "textarea", key: "sessionOptions", rows: 4 },
          },
        ],
      },
    ];
  }
}
