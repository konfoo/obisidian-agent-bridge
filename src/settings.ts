import { App, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import { homedir } from "node:os";
import { join } from "node:path";
import type AgentBridgePlugin from "./main";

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
  /** Enables the bundled demo server, which provides one MCP App. */
  demoServer: boolean;
  /** Retries a lost connection automatically. */
  autoReconnect: boolean;
  /** Reopens the session used last time when a view starts. */
  restoreLastSession: boolean;
  /** Vault folder where exported Markdown transcripts are written. */
  exportFolder: string;
  /** Remembered session, used with `restoreLastSession`. */
  lastSession?: { id: string; cwd: string };
  /** Automatic reconnect attempts before waiting for the user. */
  autoReconnectMaxAttempts: number;
  /** Development only. Runs the in-app self-test when the plugin loads. */
  selfTestOnLoad?: boolean;
}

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
  demoServer: false,
  autoReconnect: true,
  autoReconnectMaxAttempts: 6,
  restoreLastSession: true,
  exportFolder: "Agent Bridge",
};

export class AgentBridgeSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: AgentBridgePlugin,
  ) {
    super(app, plugin);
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
            name: "Markdown の出力先",
            desc: "Vault 内のフォルダーです。空欄なら Agent Bridge に書き出します。",
            control: { type: "text", key: "exportFolder" },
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
            name: "デモアプリを有効にする",
            desc: "プラグインに同梱されたデモ用の MCP サーバーを会話で使えるようにします。",
            control: { type: "toggle", key: "demoServer" },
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
            control: { type: "textarea", key: "mcpServers", rows: 5 },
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
