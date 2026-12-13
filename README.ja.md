# Agent Bridge

[English](README.md) | 日本語

Obsidian の中で ACP (Agent Client Protocol) v2 対応のエージェント（現在は Codex）と会話するためのプラグインです。デスクトップ版 Obsidian 専用です。

> 開発中の試作版です。名前・配布方法・ライセンスは未決定です。

## できること

- 会話のストリーミング表示、ツール実行の状況と出力（ターミナル出力を含む）、差分の表示、停止
- サブエージェントの進捗表示（状態・実行中のツール・子セッションのやり取り）と、子セッションの停止
- エージェント側の履歴一覧（`session/list`）と、選んだ会話の復元（`session/resume` と履歴再生）。前回の会話は次回の起動時に自動で開きます
- 履歴一覧をタイトルと作業ディレクトリで検索できます。タイトルはあいまい検索、`cwd` は部分一致です
- 履歴の削除（`session/delete`）と分岐（`session/fork`）。会話内の任意のユーザーメッセージの位置、または履歴一覧から会話全体を分岐できます
- チャットのコピー。ユーザーメッセージのターン単位、アシスタントのメッセージ単位、コードブロック単位でコピーできます
- 会話を Markdown として Vault の指定フォルダーへ書き出し（コマンドまたはツールバー）。セッションごとに1ノートを更新し、frontmatter にモデル・モード・トークン使用量を記録。ターン終了時の自動書き出しにも対応
- 入力欄で `[[` を押すと、Vault の Markdown ノートを参照できます。ノート本文は末尾の embedded resource として送信されます
- エージェントが通知するスラッシュコマンド（`availableCommands`）を入力欄の `/` メニューに表示し、選択して実行できます
- スキル対応エージェントでは `$` メニューからスキルを選択して送信できます。Codex のように `$name` をコマンドとして通知するエージェントにも対応
- 会話内のコマンドとスキルは、通常のテキストと区別してバッジ／トークンで表示します
- エージェントからの承認要求と質問フォームへの回答。質問フォームはチャット内に表示し、長い場合は高さに応じてステップ表示、折りたたみにも対応します
- 実行中の追加指示（結果を「実行中の処理に追加」「新しい処理として送信」などで区別して表示）と、次の処理までの予約
- 画像の添付（ファイル選択またはクリップボード貼り付け）。Obsidian の添付ファイル設定に従って保存し、2048px に縮小して送信します
- エージェントが公開するセッション設定（モード、モデル、推論の強さ、fast mode など）を入力欄の下のセレクターで切り替えられます
- `agent-bridge` コードブロックで、ノート内にタスク実行ボタンを埋め込めます。コマンドから ID 付きで作成できます
- 外部プラグイン API からタスクを開始し、状態購読・結果取得・中止ができます。タブを開かない `on-demand`、必要時の `focus()`、確認待ち通知の制御に対応します
- 設定画面からエージェントの接続テストを実行できます。`initialize` だけを確認するため、トークンを消費しません
- 接続が切れたときの再接続と会話の復元。送信済みか不明な指示は、再送するか取り消すかを選べます

## 言語

UI は Obsidian の言語設定に従います。`ja` なら日本語、それ以外は英語です。英語が既定で、未対応の言語は英語にフォールバックします。

- 言語の変更は Obsidian とプラグインの再読み込み後に反映されます
- エージェントが返すモデル名、説明、ツール名、メッセージは翻訳しません
- プラグイン API のエラーは、UI の言語にかかわらず英語です
- 設定名（`Permissions`、`Build / Plan`、`Fast mode` など）は英語のままです
- 文字列は `src/i18n/en.ts` と `src/i18n/ja.ts` にあります。UI 文言を直接コードへ書かないでください

## 開発

```sh
npm install
npm run build        # main.js を生成
npm test             # Vitest
npm run typecheck
npm run install-dev  # 開発用 Vault (~/Documents/obsidian-codex-dev) へコピーして有効化
```

`AGENT_BRIDGE_DEV_VAULT` 環境変数で開発用 Vault の場所を変えられます。開発中は Obsidian CLI が使えます。

```sh
obsidian plugin:reload id=agent-bridge vault=obsidian-codex-dev
obsidian command id=agent-bridge:open-chat vault=obsidian-codex-dev
obsidian dev:errors vault=obsidian-codex-dev
```

## セットアップ

Agent Bridge は ACP v2 を stdio で話すエージェントを別プロセスで起動します。現在は Codex（`codex-acp`）を確認済みです。

1. Node.js と npm を用意します
2. `npm install -g @agentclientprotocol/codex-acp` で `codex-acp` をインストールします
3. 認証します。ChatGPT / SSO を使う場合は、Codex CLI などで事前に `codex login` を実行します
4. Obsidian の設定を開き、「接続テスト」を実行します

`codex-acp` と Codex 本体はプラグインに同梱していません。Node.js の PATH が Obsidian から見えない場合は、Advanced の「実行ファイル」に `codex-acp` のフルパスを指定してください。

認証について:

- **ChatGPT / SSO**: プラグインはログイン操作を行いません。Codex CLI などで事前にログインした状態を使用し、接続テストでは `auth/status` の結果だけを表示します
- **環境変数**: `MODEL_PROVIDER`、`CODEX_CONFIG` など、エージェント固有の設定は Advanced の「環境変数」で指定できます
- 接続テストは `auth/status` も確認し、ログイン済み・未ログイン・認証不要を表示します

## 対応エージェント

ACP v2 はドラフト仕様で、対応エージェントはまだ多くありません。2026年12月時点で、このプラグインでは Codex を確認済みです。

| エージェント | コマンド | 状態 |
| --- | --- | --- |
| Codex | `codex-acp` | 確認済み |
| Claude Code | `claude-agent-acp` | ACP v2 対応。このプラグインでは未検証 |

Claude Code は動作確認後にプリセットへ追加します。ACP v2 に対応していないエージェントを指定した場合は、接続テストでエラーになります。

## 設定

- **接続状態**: 「接続テスト」で `initialize` だけを実行し、エージェント名、バージョン、ACP v2、認証状態を確認します。セッション作成やプロンプト送信は行いません。
- **Codex のセットアップ**: インストールコマンドとログイン手順を表示します。
- **Vault を直接読み書きさせる**: 既定はオフ。オフの間、エージェントは Vault の外のフォルダー（既定 `~/Documents/agent-bridge`）で作業し、ノートは参照した分だけ渡ります。
- **モデルと推論の強さ**: 通常はチャット画面のセレクターで変更します。設定画面では、新しい会話の初期値を固定する方法だけを案内します。
- **診断ログ**: 接続のやり取りをプラグインのフォルダーに記録します。会話の内容も含まれるため、既定ではオフです。
- **Advanced**: 実行ファイル、起動引数、環境変数、新しい会話の既定値（`configId=value` を1行に1つ）を指定します。環境変数は設定ファイルに平文で保存されます。

## セッション設定

ACP v2 の `configOptions` を入力欄の下に表示します。モード、モデル、推論の強さ、fast mode など、エージェントが公開した設定をそのまま切り替えられます。

- `plan` や `build` は ACP の固定値ではありません。Codex の Plan は `collaboration_mode` として返されます。
- 選択中の値の説明をセレクターの下に表示します。Permissions の「Full access」のような影響の大きい設定は、説明を確認してから選択してください。
- 設定はセッションごとです。UI で変更した値は新しい会話に引き継ぎません。新しい会話の初期値は、Advanced の「新しい会話の既定値」で明示的に指定できます。
- 実行中の変更は `session/set_config_option` を使います。エージェントが自分で切り替えた場合は `config_option_update` で反映されます。
- モデルを変えると、利用できる推論レベルなども変わるため、応答の完全な `configOptions` で一覧を置き換えます。

## ノート内のタスクボタン

`agent-bridge` のコードブロックで、ノート内にタスク実行ボタンを置けます。コマンド「タスクボタンを作成」を使うと、ID を自動生成して現在のカーソル位置に挿入できます。

````md
```agent-bridge
type: button
text: 今日の予定ノートを作成
prompt: |
  Google Calendar の今日の予定と会議 URL をまとめて、
  Calendar/2026-12-07.md を作成してください。
workspace: vault
config:
  model: gpt-6-luna
  reasoning_effort: high
```
````

ボタンを押すと、右サイドバーに新しい Agent Bridge タブが開き、タスクが開始されます。権限要求や質問はそのタブで応答します。

確認待ちになると、タスク名と「タスクを開く」ボタンを含む通知が表示されます。複数タスクが同時に確認待ちになった場合も、通知ごとに対応するタブへ移動できます。

| オプション | 必須 | 内容 |
| --- | --- | --- |
| `type` | 必須 | `button` のみ |
| `id` | 任意 | 状態復元用の ID。コマンドでは自動生成されます |
| `text` | 必須 | ボタンの表示名 |
| `prompt` | 必須 | エージェントへの依頼 |
| `title` | 任意 | タスクタブの表示名 |
| `workspace` | 任意 | `configured`、`vault`、または `{ cwd: /path }` |
| `context` | 任意 | `hosting` を指定すると、このノートを参照資料として添付 |
| `config` | 任意 | `model` や `reasoning_effort` など、タスク単位の configOptions |

`context: hosting` は「このノートを要約」「このノートからタスクを抽出」のような用途で使います。プロンプトが自己完結している場合は不要です。

`config` では `mode` と `collaboration_mode` を指定できません。タスクは設定のデフォルト値に固定されます。指定した場合はボタンを描画せずエラーになります。

`approval` はノート内ボタンでは指定できません。自動承認は外部プラグイン API 専用です。指定した場合はボタンを描画せずインラインエラーになります。

ボタンは常にタスクを開始します。不正な YAML、`text` や `prompt` の欠落、未対応の `workspace` などは、ボタンを描画せずインラインエラーになります。

ボタンの実行状態は、プラグインが動いている間だけ復元されます。ノートを再描画しても状態は維持されますが、プラグインの再読み込みや Obsidian の再起動でリセットされます。

## 外部プラグインAPI

他のプラグインやスクリプトからタスクを開始できます。

```ts
const host = (this.app as unknown as {
  plugins: { plugins: Record<string, { api?: AgentBridgeApi } | undefined> };
}).plugins.plugins["agent-bridge"];

const task = await host?.api?.runTask({
  prompt: "今日の予定ノートを作成してください",
  title: "予定ノート",
  owner: "google-calendar",
  presentation: "on-demand",
  notify: "none",
  approval: "auto",
  workspace: "vault",
  config: { model: "gpt-6-luna" },
});
```

- `plugin.api` と `window.agentBridgeApi` の2経路で公開します
- `presentation: "tab"`（既定）はタブを開いて開始し、`"on-demand"` はタブなしで開始します
- `task.focus()` で、タブがなくても同じ会話を開けます。`on-demand` ではタブを閉じても処理が続きます
- `task.subscribe()` は `status`、`currentTool`、`pending` の変化だけを通知します。本文のストリーミングでは通知しません
- `prompt` はそのままエージェントへ渡されます。APIのプロンプトでは `[[...]]` は解決されません。ノート内容を渡す場合はプロンプトに含めるか、エージェントにVault内のパスを読ませてください。APIとノートボタンでは、自動添付はノートボタンの `context: hosting` だけです。チャット入力欄では `[[...]]` が解決されます
- Codexのskillは、プロンプトに `$skill-name` を含めて呼び出します。APIに `skills` フィールドはありません
- ACPのplan更新はタスク状態に公開されません。実行時の進捗は `status` / `currentTool` / `pending` を使い、ステップ単位の進捗は呼び出し側のTaskNoteなどで管理します
- `status: "error"` のときは `failureReason` で原因を区別できます。`needs-input`（自動承認中の質問）、`permission-unavailable`（`allow_once` なし）、`agent-error`、`connection-lost`、`unknown` のいずれかです。`completed` / `cancelled` には付きません
- `task.result` で結果を取得し、`task.cancel()` で中止します
- `owner` で呼び出し元プラグインごとにタスクを識別し、`listTasks(owner)` と `cancelTasksByOwner(owner)` で管理できます
- `notify` で確認待ち通知を制御できます（`always` / `when-hidden` / `none`、既定は `when-hidden`）
- `terminalNotify` で完了・失敗通知を制御できます（`always` / `when-hidden` / `none`、既定は `none`）。通知は `completed` / `error` のときだけで、`cancelled` では出ません。確認待ち通知とは別の、短時間で消える通知です
- `approval: "auto"` を指定すると、`allow_once` の許可だけを自動選択してタスクを進めます。API 専用で、ノート内ボタンでは指定できません
- 自動承認でも `allow_always` や mode 変更は選びません。`allow_once` がない場合や、エージェントが質問をした場合は `error` で停止します
- 個々のタスクの表示・状態 UI は呼び出し側プラグインの責務です。Agent Bridge は実行と API handle を管理します
- 権限要求・質問は、`focus()` で開いたタスクのチャットで応答します
- タスクの `mode` / `collaboration_mode` は設定デフォルトに固定されます

詳細は [docs/API.md](docs/API.md) を参照してください。

## 履歴の検索

履歴モーダルの検索欄で、取得済みのセッションを絞り込めます。

- タイトル: 部分一致＋あいまい一致
- `cwd`: 部分一致
- 空白区切りの複数語は AND 検索
- 大文字小文字は区別しません
- パスの `\` は `/` に、Unicode は NFC に正規化します

`session/list` はページングされるため、検索は**読み込み済みの履歴**が対象です。未読み込みの履歴がある場合はその旨を表示し、「残りをすべて読み込む」から続きを取得できます。

会話本文の全文検索は、エクスポートした Markdown を Obsidian の検索で探してください。

```text
path:"Agent Bridge" "token usage"
path:"Agent Bridge" tag:#agent-bridge
path:"Agent Bridge" [model_id:gpt-6-luna]
```

## エクスポート

会話はセッションごとに1つの Markdown ノートとして書き出します。自動・手動のどちらも、同じセッションでは既存のノートを更新します。

本文は会話ログです。frontmatter には日報や振り返りに使える情報を記録します。

| フィールド | 内容 |
| --- | --- |
| `title` | セッションのタイトル |
| `session` | エージェントのセッション ID |
| `type` | `agent-session` |
| `date` / `started` | 最初に書き出した日付と時刻 |
| `exported` | 最後に書き出した時刻 |
| `project` | 作業ディレクトリ名 |
| `cwd` | 作業ディレクトリの絶対パス |
| `agent` | エージェント名とバージョン |
| `model_id` | 最後に使ったモデル ID |
| `mode` | 承認・サンドボックスのモード ID |
| `collaboration_mode` | Codex の Default / Plan |
| `plan_mode` | Plan モードだったか |
| `status` | `completed`、`cancelled`、`error` など |
| `turns` | ユーザーメッセージの数 |
| `tokens_total` など | セッション累積のトークン数 |
| `cost_amount` / `cost_currency` | エージェントが累積コストを返した場合だけ |
| `tags` | `agent-bridge` |

トークン数は ACP v2 の `state_update.usage` からセッション累積で記録します。キャッシュ読み取り・書き込み、思考トークンは、エージェントが報告した場合だけ出力します。`cost` は任意で、返らない場合はフィールドごと省略します。

モデルを途中で切り替えた場合のモデル別内訳は記録しません。`model_id` は最後の値です。

## MCP サーバー

MCP サーバーはプラグインでは管理しません。Codex の設定（`~/.codex/config.toml`）に追加してください。認証が必要なサーバーの OAuth も Codex が処理します。

Codex が MCP ツールを実行すると、その呼び出しと結果は ACP のツールイベントとして会話に表示されます。MCP サーバーが提供する UI（MCP Apps）は表示しません。

## 構成

```
src/
  acp/       エージェントへの ACP v2 接続
  session/   受信した更新から会話の状態を組み立てる部分
  api/       外部プラグイン向けの公開 API
  chat/      会話のコントローラー（送信・追加指示・予約・承認・質問）
  tasks/     コードブロックなどから開始したタスクの管理
  ui/        会話画面、設定画面、ダイアログ
  dev/       開発用の自己テスト
```

## 現在の制約

- 自動の再接続はしません（バナーまたはコマンドから手動で再接続します）。
- 復元に失敗した場合、以前の会話は参照用に残り、新しい会話が始まります。
- 再送が重複と判定された場合、エージェントは元の指示を再実行しないことがあります（応答が返らない場合は、改めて送信してください）。
- 履歴はエージェント側に保存されたものを取得します。プラグイン独自の履歴保存はしません。同じ作業ディレクトリの履歴には、Codex CLI やアプリで作った会話も含まれます。
- 送信の受付表示は、その指示が会話に表示されるかターンが終わるまでです。次のターンには残りません。
- Markdown の書き出し先は Vault 内のフォルダーです。既定は `Agent Bridge` で、設定から変更できます。フォルダーとファイル名には `{{date}}`、`{{date:YYYY-MM-DD}}`、`{{date+1d:...}}`、`{{date<startOf=week>:...}}`、`{{session}}` を使えます。
- 同じセッションの再エクスポートは既存ノートを更新します。設定のフォルダーやファイル名を変えても、既存セッションの保存先は変わりません。
- ノート内のタスクボタンは、コードブロックの `prompt` をそのまま実行します。共有ノートなどでは、内容を確認してから押してください。
- `tab` のタスク用チャットタブを閉じると、そのタスクはキャンセル扱いになります。API の `on-demand` タスクは、タブを閉じても処理が続き、`cancel()` でのみ中止されます。
- タスクでは `mode` と `collaboration_mode` を変更できません。設定のデフォルト値が使われます。
- ノート参照は `[[folder/Note]]` に正規化して書き出します。直接添付した画像は `![[path]]` として書き出します。
- ノート内の画像は深さ1だけ収集します。画像は合計10枚・base64後16MBまでで、超えた分は省略して通知します。
- 添付できる画像は PNG / JPEG / GIF / WebP です。GIF は先頭フレームを PNG 化します。

- Obsidian のファイル名に使えない `:` などは、書き出し時に `-` に置き換えます。設定画面のプレビューで実際の保存先とファイル名を確認できます。
- 削除はエージェントの履歴から消す操作で、元に戻せません。表示中の会話を削除した場合は、新しい会話を開始します。
- 分岐はエージェントが通知する分岐位置（`cursor_update`）を使います。分岐できるのはユーザーのターンの区切りで、最初のターンの前、実行中のターン、ツール呼び出しの途中などには分岐できません。
- ACP v1 のみのエージェントには対応していません。
- Codex の MCP サーバーを使う場合は、codex-acp が Codex 0.174 以降に対応した版（2.13.1 系以降）を使用してください。
- LM Studio のローカルモデルは、現在の Codex が MCP ツールを渡す形式に対応しておらず、Codex 経由で MCP ツールを呼べません（クラウドモデルでは動作を確認済み）。
