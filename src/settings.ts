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
import { homedir } from "node:os";
import { join } from "node:path";
import type AgentBridgePlugin from "./main";
import type { SessionUsage } from "./session/state";
import { probeAgent, type AgentProbeResult } from "./acp/probe";
import { buildAgentEnvironment, parseLines } from "./settings-parsers";
import { copyText } from "./ui/clipboard";
import {
  type MomentLike,
  DEFAULT_EXPORT_FILENAME,
  DEFAULT_EXPORT_FOLDER,
  resolveExportDestination,
} from "./export-template";

export interface AgentBridgeSettings {
  /** Executable that speaks ACP v2 over stdio. */
  agentCommand: string;
  /** One command-line argument per line. */
  agentArgs: string;
  /** One `KEY=value` per line, added to the agent's environment. */
  agentEnv: string;
  /** Convenience field for CODEX_API_KEY. Takes precedence over agentEnv. */
  codexApiKey?: string;
  /** One `configId=value` per line, applied when a session starts. */
  sessionOptions: string;
  useVaultAsWorkspace: boolean;
  /** Absolute path used when the vault is not the working directory. Empty selects the default. */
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

const EXPORT_FOLDER_NAME = "出力先フォルダー";
const EXPORT_FILENAME_NAME = "ファイル名";

const CODEX_INSTALL_COMMAND = "npm install -g @agentclientprotocol/codex-acp";
const CODEX_LOGIN_COMMAND = "codex login";
const CODEX_SETUP_URL = "https://github.com/agentclientprotocol/codex-acp#installation";

/** Settings that change how the agent process is started. */
const PROBE_SETTING_KEYS = new Set<keyof AgentBridgeSettings>([
  "agentCommand",
  "agentArgs",
  "agentEnv",
  "codexApiKey",
  "useVaultAsWorkspace",
  "workspaceDir",
]);

type ProbeState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "done"; result: AgentProbeResult };

export const DEFAULT_WORKSPACE_DIR = join(homedir(), "Documents", "agent-bridge");

export const DEFAULT_SETTINGS: AgentBridgeSettings = {
  agentCommand: "codex-acp",
  agentArgs: "",
  agentEnv: "",
  codexApiKey: "",
  sessionOptions: "",
  useVaultAsWorkspace: false,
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
    if (PROBE_SETTING_KEYS.has(key as keyof AgentBridgeSettings)) {
      this.probeSeq += 1;
      this.probe = { status: "idle" };
      this.refreshProbe?.();
    }
    // Re-evaluate visibility and disabled predicates after structural changes.
    if (key === "useVaultAsWorkspace" || key === "autoReconnect") this.refreshDomState();
  }

  private templateContext() {
    return {
      date: new Date(),
      session: this.plugin.currentSessionTitle() ?? "Session",
      moment: (value: Date): MomentLike => (moment as unknown as (input: Date) => MomentLike)(value),
    };
  }

  private validateTemplate(kind: "folder" | "filename", value: string): string | void {
    const destination = resolveExportDestination(
      kind === "folder" ? value : this.plugin.settings.exportFolder,
      kind === "filename" ? value : this.plugin.settings.exportFilename,
      this.templateContext(),
    );
    const prefix = kind === "folder" ? "フォルダー: " : "ファイル名: ";
    return destination.errors.find((error) => error.startsWith(prefix))?.slice(prefix.length);
  }

  private renderExportPreview(setting: Setting, group: SettingGroup): () => void {
    setting.setName("保存先のプレビュー");
    setting.descEl.addClass("agent-bridge-export-preview");
    const inputs: HTMLInputElement[] = [];
    const update = () => {
      const folder = inputs[0]?.value ?? this.plugin.settings.exportFolder;
      const filename = inputs[1]?.value ?? this.plugin.settings.exportFilename;
      const destination = resolveExportDestination(folder, filename, this.templateContext());
      setting.descEl.empty();
      if (destination.errors.length > 0) {
        setting.descEl.createDiv({ cls: "agent-bridge-export-error", text: destination.errors[0] });
      }
      setting.descEl.createDiv({ cls: "agent-bridge-export-preview-row", text: `フォルダー: ${destination.folder}` });
      setting.descEl.createDiv({
        cls: "agent-bridge-export-preview-row",
        text: `ファイル名: ${destination.filename || "（未設定）"}`,
      });
    };

    const attach = () => {
      const rows = [...group.listEl.querySelectorAll<HTMLElement>(".setting-item")];
      const find = (name: string) =>
        rows.find((row) => row.querySelector(".setting-item-name")?.textContent === name)?.querySelector<HTMLInputElement>("input");
      const folderInput = find(EXPORT_FOLDER_NAME);
      const filenameInput = find(EXPORT_FILENAME_NAME);
      if (folderInput) inputs[0] = folderInput;
      if (filenameInput) inputs[1] = filenameInput;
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
    setting.setName("接続状態");
    setting.descEl.addClass("agent-bridge-settings-status-desc");

    let testButton: ButtonComponent | undefined;
    setting.addButton((button) => {
      testButton = button;
      button.setButtonText("接続テスト").setCta();
      button.onClick(() => void this.runProbe());
    });
    setting.addButton((button) => {
      button.setButtonText("チャットを開く");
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
        title.setText("未確認");
        detail.setText("「接続テスト」で codex-acp を起動できるか確認します。");
      } else if (state.status === "testing") {
        dot.addClass("is-testing");
        title.setText("確認中…");
        detail.setText("エージェントの initialize 応答を待っています。");
      } else if (state.result.ok && state.result.info) {
        const info = state.result.info;
        dot.addClass("is-ok");
        title.setText("接続OK");
        const version = info.agentVersion ? ` ${info.agentVersion}` : "";
        detail.setText(
          `${info.agentName}${version} / ACP v${info.protocolVersion} / ${this.authLabel(state.result)}`,
        );
        if (state.result.authState === "unauthenticated") {
          this.renderCommand(detail, "ログイン", CODEX_LOGIN_COMMAND);
        }
      } else {
        dot.addClass("is-error");
        title.setText("接続できません");
        this.renderProbeError(detail, state.result);
      }

      if (testButton) {
        testButton.setDisabled(state.status === "testing");
        testButton.setButtonText(state.status === "testing" ? "確認中…" : "接続テスト");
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
    setting.setName("Codex を使う");
    setting.setDesc("ACP v2 対応の codex-acp をインストールして接続します。");

    const body = setting.descEl.createDiv({ cls: "agent-bridge-settings-setup" });
    body.createDiv({ cls: "agent-bridge-settings-step-title", text: "1. インストール" });
    this.renderCommand(body, "コマンド", CODEX_INSTALL_COMMAND);
    body.createDiv({ cls: "agent-bridge-settings-step-title", text: "2. 認証" });
    this.renderCommand(body, "ChatGPT / SSO", CODEX_LOGIN_COMMAND);
    body.createDiv({
      cls: "agent-bridge-settings-note",
      text: "ChatGPT / SSO は Codex CLI でログインします。API キーを使う場合は、下の「Codex API キー」に設定してください。",
    });
    body.createDiv({
      cls: "agent-bridge-settings-note",
      text: "Node.js と npm が必要です。インストール後は「接続テスト」を実行してください。",
    });
    this.renderDocsLink(body);
  }

  private renderCommand(container: HTMLElement, label: string, command: string): void {
    const row = container.createDiv({ cls: "agent-bridge-settings-command" });
    row.createSpan({ cls: "agent-bridge-settings-command-label", text: label });
    row.createEl("code", { cls: "agent-bridge-settings-command-text", text: command });
    const button = new ButtonComponent(row).setButtonText("コピー");
    button.onClick(async () => {
      const copied = await copyText(command);
      new Notice(copied ? "コピーしました。" : "コピーできませんでした。");
    });
  }

  private renderDocsLink(container: HTMLElement): void {
    const link = container.createEl("a", {
      cls: "agent-bridge-settings-link",
      text: "codex-acp のセットアップ手順を開く",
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
      text: result.error ?? "不明なエラーが発生しました。",
    });
    switch (result.kind) {
      case "not-found":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: "codex-acp が見つかりません。次のコマンドでインストールするか、Advanced で実行ファイルのフルパスを指定してください。",
        });
        this.renderCommand(container, "インストール", CODEX_INSTALL_COMMAND);
        break;
      case "protocol":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: "このエージェントは ACP v2 に対応していません。Codex (codex-acp) を利用してください。",
        });
        this.renderDocsLink(container);
        break;
      case "auth":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: "エージェントのログインが必要です。Codex CLI でログインするか、上の「Codex API キー」を設定してから、もう一度接続テストを実行してください。",
        });
        this.renderCommand(container, "ChatGPT / SSO", CODEX_LOGIN_COMMAND);
        break;
      case "timeout":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: "15秒以内に応答がありませんでした。実行ファイル、起動引数、診断ログを確認してください。",
        });
        break;
      case "spawn":
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: "エージェントの起動に失敗しました。実行ファイルと環境変数を確認してください。",
        });
        break;
      default:
        container.createDiv({
          cls: "agent-bridge-settings-note",
          text: "接続テストに失敗しました。診断ログを有効にすると、詳細を確認できます。",
        });
        break;
    }
  }

  private authLabel(result: AgentProbeResult): string {
    if (result.authState === "authenticated") return "ログイン済み";
    if (result.authState === "unauthenticated") return "未ログイン";
    if (result.authState === "not_required") return "認証不要";
    if (result.info?.authMethods.length === 0) return "認証不要";
    return "認証状態不明";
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
          env: buildAgentEnvironment(
            process.env,
            this.plugin.settings.agentEnv,
            this.plugin.settings.codexApiKey,
          ),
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
        name: "接続状態",
        id: "connection-status",
        render: (setting) => this.renderConnectionStatus(setting),
      },
      {
        type: "group",
        heading: "エージェント",
        items: [
          {
            name: "Codex のセットアップ",
            id: "codex-setup",
            render: (setting) => this.renderCodexSetup(setting),
          },
          {
            name: "Codex API キー（任意）",
            desc: "OpenAI API キーで接続する場合に指定します。CODEX_API_KEY としてエージェントに渡されます。設定ファイルに平文で保存されます。ChatGPT / SSO を使う場合は空欄のままにしてください。",
            control: { type: "secret", key: "codexApiKey" },
          },
        ],
      },
      {
        type: "group",
        heading: "作業ディレクトリ",
        items: [
          {
            name: "Vault を直接読み書きさせる",
            desc: "オンの場合、エージェントはこの Vault のファイルを直接読み書きできます。必要な場合だけオンにしてください。",
            control: { type: "toggle", key: "useVaultAsWorkspace" },
          },
          {
            name: "作業ディレクトリ",
            desc: `Vault を使わないときにエージェントが作業するフォルダーです。空欄なら ${DEFAULT_WORKSPACE_DIR} です。`,
            control: { type: "text", key: "workspaceDir" },
            visible: () => !this.plugin.settings.useVaultAsWorkspace,
          },
        ],
      },
      {
        type: "group",
        heading: "会話",
        items: [
          {
            name: "前回の会話を開く",
            desc: "会話を開いたとき、最後に使っていた会話をエージェントの履歴から復元します。",
            control: { type: "toggle", key: "restoreLastSession" },
          },
          {
            name: "モデルと推論の強さ",
            desc: "通常はチャット画面の入力欄の下にあるセレクターで変更します。新しい会話の初期値を固定したい場合だけ、Advanced の「新しい会話の既定値」を使います。",
          },
        ],
      },
      {
        type: "group",
        heading: "チャット履歴",
        items: [
          {
            name: "自動で書き出す",
            desc: "ターンが終わるたびに、同じ会話の Markdown を更新します。",
            control: { type: "toggle", key: "exportAuto" },
          },
          {
            name: EXPORT_FOLDER_NAME,
            desc: "Vault 内のフォルダーです。{{date}}、{{session}} と / を使えます。空欄なら Agent Bridge です。使用できない文字は - に置き換えます。",
            control: {
              type: "text",
              key: "exportFolder",
              validate: (value) => this.validateTemplate("folder", value),
            },
          },
          {
            name: EXPORT_FILENAME_NAME,
            desc: "既定は {{date:YYYY-MM-DD_HH:mm}}_{{session}}.md です。{{date+1d:...}} や {{date<startOf=week>:...}} も使えます。使用できない文字（: など）は - に置き換えます。",
            control: {
              type: "text",
              key: "exportFilename",
              validate: (value) => this.validateTemplate("filename", value),
            },
          },
          {
            name: "保存先のプレビュー",
            render: (setting, group) => this.renderExportPreview(setting, group),
          },
        ],
      },
      {
        type: "group",
        heading: "接続",
        items: [
          {
            name: "接続が切れたら自動で再接続する",
            desc: "待機時間を延ばしながら自動で再接続し、会話の復元を試みます。",
            control: { type: "toggle", key: "autoReconnect" },
          },
          {
            name: "自動再接続の回数",
            desc: "この回数を超えると、手動で再接続するまで待機します。",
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
            name: "診断ログ",
            desc: "接続のやり取りをプラグインのフォルダーに記録します。会話の内容も含まれます。",
            control: { type: "toggle", key: "diagnosticLog" },
          },
        ],
      },
      {
        type: "page",
        name: "Advanced",
        desc: "実行ファイル、起動引数、環境変数、新しい会話の既定値を指定します。",
        items: [
          {
            name: "実行ファイル",
            desc: "既定は codex-acp です。PATH が通らない場合はフルパスを指定してください。",
            control: {
              type: "text",
              key: "agentCommand",
              validate: (value) => value.trim() ? undefined : "実行ファイルを指定してください。",
            },
          },
          {
            name: "起動引数",
            desc: "1行に1つの引数を書きます。通常は空欄のままにしてください。",
            control: { type: "textarea", key: "agentArgs", rows: 4 },
          },
          {
            name: "環境変数",
            desc: "1行に1つの KEY=value を書きます。API キーなどを指定する場合に使います。設定ファイルに平文で保存されます。",
            control: { type: "textarea", key: "agentEnv", rows: 4 },
          },
          {
            name: "新しい会話の既定値（任意）",
            desc: "新しい会話の初期値を固定したい場合だけ、1行に1つ configId=value を書きます。モデルや推論の強さは、通常はチャット画面のセレクターで変更します。",
            control: { type: "textarea", key: "sessionOptions", rows: 4 },
          },
        ],
      },
    ];
  }
}
