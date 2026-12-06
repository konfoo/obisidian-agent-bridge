import { App, PluginSettingTab, Setting, moment, type SettingDefinitionItem, type SettingGroup } from "obsidian";
import { homedir } from "node:os";
import { join } from "node:path";
import type AgentBridgePlugin from "./main";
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
  /** One `configId=value` per line, applied when a session starts. */
  sessionOptions: string;
  useVaultAsWorkspace: boolean;
  /** Absolute path used when the vault is not the working directory. Empty selects the default. */
  workspaceDir: string;
  /** Opt-in: records protocol messages, which include conversation text. */
  diagnosticLog: boolean;
  /** One MCP server per line: `name | command args` or `name | https://url`. */
  mcpServers: string;
  /** Disables the plugin's ACP MCP bridge so Codex can use its own MCP servers. */
  nativeMcpOnly: boolean;
  /** Enables the bundled demo server, which provides one MCP App. */
  demoServer: boolean;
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
  /** Auto-export file per session, so later turns update the same note. */
  exportedSessions?: Record<string, { path: string; folder: string; filename: string }>;
  /** Remembered session, used with `restoreLastSession`. */
  lastSession?: { id: string; cwd: string };
  /** Automatic reconnect attempts before waiting for the user. */
  autoReconnectMaxAttempts: number;
  /** Development only. Runs the in-app self-test when the plugin loads. */
  selfTestOnLoad?: boolean;
}

const EXPORT_FOLDER_NAME = "出力先フォルダー";
const EXPORT_FILENAME_NAME = "ファイル名";

export const DEFAULT_WORKSPACE_DIR = join(homedir(), "Documents", "agent-bridge");

export const DEFAULT_SETTINGS: AgentBridgeSettings = {
  agentCommand: "codex-acp",
  agentArgs: "",
  agentEnv: "",
  sessionOptions: "",
  useVaultAsWorkspace: false,
  workspaceDir: "",
  diagnosticLog: false,
  mcpServers: "",
  nativeMcpOnly: false,
  demoServer: false,
  autoReconnect: true,
  autoReconnectMaxAttempts: 6,
  restoreLastSession: true,
  exportFolder: DEFAULT_EXPORT_FOLDER,
  exportFilename: DEFAULT_EXPORT_FILENAME,
  exportAuto: false,
  exportedSessions: {},
};

export class AgentBridgeSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: AgentBridgePlugin,
  ) {
    super(app, plugin);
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

  override getSettingDefinitions(): SettingDefinitionItem<keyof AgentBridgeSettings>[] {
    return [
      {
        name: "Agent command",
        desc: "エージェントを起動するコマンドです。Codex の場合は codex-acp を指定します。",
        control: { type: "text", key: "agentCommand" },
      },
      {
        name: "Vault を作業ディレクトリにする",
        desc: "エージェントがこの Vault のファイルを直接読み書きできるようになります。",
        control: { type: "toggle", key: "useVaultAsWorkspace" },
      },
      {
        name: "作業ディレクトリ",
        desc: `Vault を使わないときにエージェントが作業するフォルダーです。空欄なら ${DEFAULT_WORKSPACE_DIR} です。`,
        control: { type: "text", key: "workspaceDir" },
        visible: () => !this.plugin.settings.useVaultAsWorkspace,
      },
      {
        name: "前回の会話を開く",
        desc: "会話を開いたとき、最後に使っていた会話をエージェントの履歴から復元します。",
        control: { type: "toggle", key: "restoreLastSession" },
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
        name: "接続が切れたら自動で再接続する",
        desc: "待機時間を延ばしながら自動で再接続し、会話の復元を試みます。",
        control: { type: "toggle", key: "autoReconnect" },
      },
      {
        name: "診断ログ",
        desc: "接続のやり取りをプラグインのフォルダーに記録します。会話の内容も含まれます。",
        control: { type: "toggle", key: "diagnosticLog" },
      },
      {
        type: "group",
        heading: "MCP Apps",
        items: [
          {
            name: "Codex の MCP サーバーを優先する",
            desc: "オンにすると、プラグインの MCP ブリッジと MCP Apps を無効にします。Codex の MCP 2026-07-28 は全体で有効になるため、Codex 自身の旧プロトコル MCP サーバーと併用できません。新しい会話または再読み込みで反映されます。",
            control: { type: "toggle", key: "nativeMcpOnly" },
          },
          {
            name: "デモアプリを有効にする",
            desc: "プラグインに同梱されたデモ用の MCP サーバーを会話で使えるようにします。",
            control: { type: "toggle", key: "demoServer", disabled: () => this.plugin.settings.nativeMcpOnly },
          },
        ],
      },
      {
        type: "page",
        name: "Advanced",
        desc: "起動引数、環境変数、セッションのオプションを指定します。",
        items: [
          {
            name: "起動引数",
            desc: "1行に1つの引数を書きます。",
            control: { type: "textarea", key: "agentArgs", rows: 4 },
          },
          {
            name: "環境変数",
            desc: "1行に1つの KEY=value を書きます。",
            control: { type: "textarea", key: "agentEnv", rows: 4 },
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
            name: "MCP サーバー",
            desc: "1行に1つ、「名前 | 起動コマンドと引数」または「名前 | URL」の形式で書きます。例: docs | npx -y my-mcp-server",
            control: { type: "textarea", key: "mcpServers", rows: 5, disabled: () => this.plugin.settings.nativeMcpOnly },
          },
          {
            name: "セッションのオプション",
            desc: "1行に1つの configId=value を書きます。セッションの開始時に送信されます。",
            control: { type: "textarea", key: "sessionOptions", rows: 4 },
          },
        ],
      },
    ];
  }
}
