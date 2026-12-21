# Agent Bridge

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.0.0--beta.2-orange.svg)](https://github.com/konfoo/obisidian-agent-bridge/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-1.15%2B-purple.svg)](https://obsidian.md)
[![ACP](https://img.shields.io/badge/ACP-v2-green.svg)](https://agentclientprotocol.com)
[![Desktop](https://img.shields.io/badge/platform-desktop-lightgrey.svg)](https://obsidian.md)

**ObsidianプラグインのためのACP v2タスクランタイム兼コックピット。**

Agent Bridgeは、他のObsidianプラグインがACP v2タスクを実行し、進捗を購読し、会話をfocusし、中止するための型付きI/Fを提供します。表示されたチャットは、ユーザーが実行中のターンを方向修正するためのコックピットです。

> ベータ版です。デスクトップ版Obsidian専用で、ACP v2が必要です。

[English](README.md) | 日本語

## Why Agent Bridge

- **I/Fとしてのタスク実行。** ヘッドレスまたはタブ付きのタスクを開始し、状態を購読し、会話をfocusし、中止できます。他プラグインのための機能です。
- **コックピットでの方向修正。** 実行中のターンに追加指示を送る、次のターン用に予約する、受付・新ターン・未確認を区別して表示します。
- **ACP v2ネイティブな詳細。** ストリーミング、ツール、差分、権限、質問、セッション設定、履歴、バックグラウンド作業、サブエージェントをObsidian内で表示します。
- **Obsidianネイティブ。** ノート、`[[リンク]]`、画像、履歴、Markdown書き出しがVault内で完結します。
- **ローカルファースト。** エージェントはローカルプロセスとして動きます。プロキシもホスト型サービスもありません。

## 設計原則

- ACP v2が契約。対応範囲はACP v2を実装したエージェントに限られます。
- APIが製品。意図的に小さなサーフェスにします。
- 方向修正はコックピットの第一級アクション。
- チャットUIはコックピットであり、ターミナルラッパーではありません。
- Vaultはノートの編集対象。一時ファイルはVault外に置く。
- エージェントはローカルに置き、プラグインは中間業者になりません。
- Markdownが永続的な記録。
- UI言語はObsidianに従い、エージェントの文章は翻訳しません。

## クイックスタート

1. Node.jsとnpmを用意します
2. `codex-acp` をインストールします
   ```sh
   npm install -g @agentclientprotocol/codex-acp
   ```
3. ChatGPT / SSOを使う場合は `codex login` でログインします
4. ObsidianにAgent Bridgeをインストールし、**設定 → Agent Bridge → 接続テスト** を開きます
5. リボンまたはコマンドからチャットを開くか、ノートにタスクボタンを挿入します

`codex-acp` とCodex本体はプラグインに同梱していません。ObsidianからNode.jsのPATHが見えない場合は、**Advanced → 実行ファイル** に `codex-acp` のフルパスを指定してください。

## 2つの使い方

### Obsidianユーザーとして

- 右サイドバーでACP v2エージェントと会話する
- メッセージ間の思考とツール呼び出しは折りたためるアクティビティのまとまりになり、件数だけを表示します。開くとコマンド、ファイル変更、差分、検索、スキル、ツール出力を順に確認できます。失敗したツール呼び出しは、エージェントが報告したエラー詳細を表示します。`rawOutput` にだけ含まれるエラーも表示し、理由が報告されていない場合は失敗用のプレースホルダーを表示しません
- 実行中のターンに追加指示を送る、または次のターン用に予約する
- `[[` でVaultのノートを参照し、画像を添付し、ノートにタスクボタンを埋め込む
- 権限要求と質問にチャット内で回答する
- 入力欄の下でPermissions、Build / Plan、モデル、推論の強さ、Fast modeを変更する
- エージェントの履歴を一覧・復元・検索・分岐・削除する
- 会話をVault内のMarkdownとして書き出す

### プラグイン開発者として

- 他のプラグインから `api.forPlugin(this)` でプラグイン単位のAPIスコープを取得し、`scope.runTask()` でタスクを開始する
- タスク操作は自プラグインの `manifest.id` に限定される
- `presentation: "tab"` またはヘッドレスな `"on-demand"` を使う
- タスク状態を購読し、結果を取得し、チャットをfocusし、中止する
- 対応するGitHub Releaseから `agent-bridge-api.d.ts` を取得し、タスクAPIの型は `import type` で読み込む
- APIエラーは型のみのインターフェースです。ランタイムクラスをimportせず、`name === "AgentBridgeApiError"` と `code` で判定する
- APIエラーは常に英語です

```ts
const host = (this.app as unknown as {
  plugins: { plugins: Record<string, { api?: AgentBridgeApi } | undefined> };
}).plugins.plugins["agent-bridge"];

const scope = host?.api?.forPlugin(this);
const task = await scope?.runTask({
  prompt: "Create today's schedule note",
  title: "Schedule note",
  presentation: "on-demand",
  notify: "none",
});
task?.subscribe((state) => console.log(state.status));
await task?.focus();
```

方向修正はチャットで行います。`focus()` でタスクのチャットを開くと、ユーザーが実行中のターンに追加指示を送るか、次のターン用に予約できます。beta.2のタスクAPIは方向修正を公開していません。詳細は [docs/API.md](docs/API.md) を参照してください。

## セットアップ

Agent BridgeはACP v2をstdioで話すエージェントを別プロセスで起動します。現在はCodex（`codex-acp`）を確認済みです。

1. Node.jsとnpmを用意します
2. `npm install -g @agentclientprotocol/codex-acp` で `codex-acp` をインストールします
3. 認証します。ChatGPT / SSOを使う場合は、Codex CLIなどで事前に `codex login` を実行します
4. Obsidianの設定を開き、**接続テスト** を実行します

認証について:

- **ChatGPT / SSO**: プラグインはログイン操作を行いません。Codex CLIなどで事前にログインした状態を使用し、接続テストでは `auth/status` の結果だけを表示します
- **環境変数**: `MODEL_PROVIDER`、`CODEX_CONFIG` など、エージェント固有の設定は **Advanced → 環境変数** で指定できます
- 接続テストは `auth/status` も確認し、ログイン済み・未ログイン・認証不要を表示します

## 対応エージェント

ACP v2はドラフト仕様で、対応エージェントはまだ多くありません。2026年12月時点で、このプラグインではCodexを確認済みです。

| エージェント | コマンド | 状態 |
| --- | --- | --- |
| Codex | `codex-acp` | 確認済み |
| Claude Code | `claude-agent-acp` | ACP v2対応。このプラグインでは未検証 |

Claude Codeは動作確認後にプリセットへ追加します。ACP v2に対応していないエージェントを指定した場合は、接続テストでエラーになります。

## 設定

- **接続状態**: 接続テストで `initialize` だけを実行し、エージェント名、バージョン、ACP v2、認証状態を確認します。セッション作成やプロンプト送信は行いません
- **Codexのセットアップ**: インストールコマンドとログイン手順を表示します
- **作業フォルダー**: 既定はVault外の `~/Documents/agent-bridge/{{vault}}`（`{{vault}}` はVault名に置き換わります）。空欄なら既定、任意の絶対パスも指定でき、`~` は展開されます。Vaultは追加のワークスペースディレクトリとして渡されるため、ノートはその場で編集できます。**Vault** を選ぶとVaultルートが作業フォルダーになり、一時ファイルがVault内に作られることがあります。`additionalDirectories` に対応するACP v2エージェントが必要で、非対応エージェント向けのフォールバックはありません
- **モデルと推論の強さ**: チャット画面のセレクターで変更します。新しい会話の初期値を固定する場合は **Advanced → 新しい会話の既定値** を使います
- **診断ログ**: 接続のやり取りをプラグインフォルダーに記録します。会話内容も含まれるため、既定ではオフです
- **Advanced**: 実行ファイル、起動引数、環境変数、新しい会話の既定値（`configId=value` を1行に1つ）を指定します。環境変数は設定ファイルに平文で保存されます

## セッション設定

ACP v2の `configOptions` を入力欄の下に表示します。Permissions、モデル、推論の強さ、Build / Plan、Fast modeなど、エージェントが公開した設定をそのまま切り替えられます。

- `plan` や `build` はACPの固定値ではありません。CodexのPlanは `collaboration_mode` として返されます
- 選択中の値の説明をセレクターの下に表示します。**Permissions → Full access** のような影響の大きい設定は、説明を確認してから選択してください
- 設定はセッションごとです。UIで変更した値は新しい会話に引き継ぎません。新しい会話の初期値は **Advanced** で明示的に指定できます
- 実行中の変更は `session/set_config_option` を使います。エージェントが自分で切り替えた場合は `config_option_update` で反映されます
- モデルを変えると利用できる推論レベルなども変わるため、応答の完全な `configOptions` で一覧を置き換えます
- タスク画面では `mode` と `collaboration_mode` がロックされます。それ以外の設定は変更できます

## ノート内のタスクボタン

`agent-bridge` のコードブロックで、ノート内にタスク実行ボタンを置けます。コマンド **タスクボタンを作成** を使うと、IDを自動生成して現在のカーソル位置に挿入できます。

````md
```agent-bridge
type: button
text: 今日の予定ノートを作成
prompt: |
  Google Calendar の今日の予定と会議 URL をまとめて、
  Calendar/2026-12-07.md を作成してください。
config:
  model: gpt-6-luna
  reasoning_effort: high
```
````

ボタンを押すと、右サイドバーに新しいAgent Bridgeタブが開き、タスクが開始されます。権限要求や質問はそのタブで応答します。

確認待ちになると、タスク名と **タスクを開く** ボタンを含む通知が表示されます。確認内容が変わると通知はその場で更新され、**タスクを開く** を押すとタスクを開いてその確認の通知を閉じます。別の確認待ちになると、通知設定に応じて再び表示されます。通知の表示文字数は、タスク名60文字、確認タイトル80文字、確認メッセージ120文字（省略記号 `…` を含む）までに短縮されますが、タスクの状態には全文が保持されます。区切りのない長文も通知内で折り返されます。通知の外寸は常に320×116ピクセルで固定され、タイトルと確認内容の領域は合計4行分です（タイトルは最大2行で、タイトル1行のときは確認内容3行、タイトル2行のときは確認内容2行を表示できます）。タイトルと **タスクを開く** ボタンは常に表示され、収まらない確認内容は横にはみ出さず非表示になります。複数タスクが同時に確認待ちになった場合も、通知ごとに対応するタブへ移動できます。

| オプション | 必須 | 内容 |
| --- | --- | --- |
| `type` | 必須 | `button` のみ |
| `id` | 任意 | 状態復元用のID。コマンドでは自動生成されます |
| `text` | 必須 | ボタンの表示名 |
| `prompt` | 必須 | エージェントへの依頼 |
| `title` | 任意 | タスクタブの表示名 |
| `workspace` | 任意 | `configured`、`vault`、または `{ cwd: /path }` |
| `context` | 任意 | `hosting` を指定すると、このノートを参照資料として添付 |
| `config` | 任意 | `model` や `reasoning_effort` など、タスク単位のconfigOptions |

`context: hosting` は「このノートを要約」「このノートからタスクを抽出」のような用途で使います。プロンプトが自己完結している場合は不要です。

`workspace` を省略すると、設定した作業フォルダーを使い、Vaultを追加ディレクトリとして渡すため、中間ファイルをVault外に保ちながらノートを編集できます。`workspace: vault` は、そのタスクだけVaultルートを作業フォルダーにします。

`config` では `mode` と `collaboration_mode` を指定できません。タスクは設定のデフォルト値に固定されます。指定した場合はボタンを描画せずエラーになります。

`approval` はノート内ボタンでは指定できません。自動承認は外部プラグインAPI専用です。指定した場合はボタンを描画せずインラインエラーになります。

ボタンは常にタスクを開始します。不正なYAML、`text` や `prompt` の欠落、未対応の `workspace` などは、ボタンを描画せずインラインエラーになります。

ボタンの実行状態は、プラグインが動いている間だけ復元されます。ノートを再描画しても状態は維持されますが、プラグインの再読み込みやObsidianの再起動でリセットされます。

## 外部プラグインAPI

他のプラグインからタスクを開始できます。

```ts
const host = (this.app as unknown as {
  plugins: { plugins: Record<string, { api?: AgentBridgeApi } | undefined> };
}).plugins.plugins["agent-bridge"];

const scope = host?.api?.forPlugin(this);
const task = await scope?.runTask({
  prompt: "今日の予定ノートを作成してください",
  title: "予定ノート",
  presentation: "on-demand",
  notify: "none",
  approval: "auto",
  workspace: "vault",
  config: { model: "gpt-6-luna" },
});
```

- `agent-bridge-api.d.ts` は各GitHub Releaseに含まれます。`import type` で型を読み込み、APIエラーは `name === "AgentBridgeApiError"` と `code` で判定します
- `plugin.api` 経由で公開します。`api.forPlugin(this)` で、ownerを `manifest.id` から決めるAPIスコープを取得します。`window.agentBridgeApi` は公開しません
- `presentation: "tab"`（既定）はタブを開いて開始し、`"on-demand"` はタブなしで開始します
- `task.focus()` で、タブがなくても同じ会話を開けます。`on-demand` ではタブを閉じても処理が続きます
- `task.subscribe()` は `status`、`currentTool`、`pending` の変化だけを通知します。本文のストリーミングでは通知しません
- `prompt` はそのままエージェントへ渡されます。APIのプロンプトでは `[[...]]` は解決されません。ノート内容を渡す場合はプロンプトに含めるか、エージェントにVault内のパスを読ませてください。対応エージェントではVaultルートが追加のワークスペースディレクトリとして渡されます。自動添付はノートボタンの `context: hosting` だけで、チャット入力欄では `[[...]]` が解決されます
- Codexのskillは、プロンプトに `$skill-name` を含めて呼び出します。APIに `skills` フィールドはありません
- ACPのplan更新はタスク状態に公開されません。ACP v2のバックグラウンド作業はチャットに表示され、対応が宣言されている場合は中止できます。ただしタスクの進捗には含めません。バックグラウンドのツール呼び出しは `currentTool` に含まれず、バックグラウンド作業があってもタスク完了は待たされず、タスク状態や結果にバックグラウンド用のフィールドも追加されません。実行時の進捗は `status` / `currentTool` / `pending` を使い、ステップ単位やバックグラウンドの進捗は呼び出し側のタスクノートなどで管理します
- `status: "error"` のときは `failureReason` で原因を区別できます。`needs-input`（自動承認中の質問）、`permission-unavailable`（`allow_once` なし）、`agent-error`、`connection-lost`、`unknown` のいずれかです。`completed` / `cancelled` には付きません
- `task.result` で結果を取得し、`task.cancel()` で中止します
- `scope.listTasks()`、`scope.getTask()`、`scope.cancelTask()`、`scope.cancelAll()` は呼び出し元プラグインの `manifest.id` が所有するタスクだけを対象にします。存在しないタスクや他プラグインのタスクへの `cancelTask()` は `not-found` で失敗します
- タスクリクエストに `owner` は指定できません。指定した場合は `invalid-request` で拒否します
- `notify` で確認待ち通知を制御できます（`always` / `when-hidden` / `none`、既定は `when-hidden`）。通知はその場で更新され、開いたあとはその確認について再表示されません
- `terminalNotify` で完了・失敗通知を制御できます（`always` / `when-hidden` / `none`、既定は `none`）。通知は `completed` / `error` のときだけで、`cancelled` では出ません。確認待ち通知とは別の、短時間で消える通知です
- `approval: "auto"` を指定すると、`allow_once` の許可だけを自動選択してタスクを進めます。API専用で、ノート内ボタンでは指定できません
- 自動承認でも `allow_always` やmode変更は選びません。`allow_once` がない場合や、エージェントが質問をした場合は `error` で停止します
- 個々のタスクの表示・状態UIは呼び出し側プラグインの責務です。Agent Bridgeは実行とAPI handleを管理します
- 権限要求・質問は、`focus()` で開いたタスクのチャットで応答します
- タスクの `mode` / `collaboration_mode` は設定デフォルトに固定されます
- 方向修正はチャットで行います。beta.2のタスクAPIは実行・観測・focus・中止を提供し、方向修正は公開していません

詳細は [docs/API.md](docs/API.md) を参照してください。

## 履歴の検索

履歴モーダルの検索欄で、取得済みのセッションを絞り込めます。

- タイトル: 部分一致＋あいまい一致
- `cwd`: 部分一致
- 空白区切りの複数語はAND検索
- 大文字小文字は区別しません
- パスの `\` は `/` に、UnicodeはNFCに正規化します

`session/list` はページングされるため、検索は**読み込み済みのセッション**が対象です。未読み込みの履歴がある場合はその旨を表示し、**すべて読み込む** から続きを取得できます。

会話本文の全文検索は、エクスポートしたMarkdownをObsidianの検索で探してください。

```text
path:"Agent Bridge" "token usage"
path:"Agent Bridge" tag:#agent-bridge
path:"Agent Bridge" [model_id:gpt-6-luna]
```

## エクスポート

会話はセッションごとに1つのMarkdownノートとして書き出します。自動・手動のどちらも、同じセッションでは既存のノートを更新します。

本文には、セッションのタイトル、会話メッセージ、エージェントが報告したファイル変更を記録します。エージェントの思考、ツールの出力、ステータス、入力引数は書き出しません。

- ファイル変更はツール呼び出しごとに時系列で並べ、操作名はUIの言語に合わせて書き出します。同じファイルへの複数回の編集も別々の項目になります
- 既存のMarkdownノートに解決できる変更先は `[[folder/Note]]` リンクにします。削除対象、移動前のパス、Vault外のパス、ノート以外のファイルはインラインコードにします
- 差分は、既存のMarkdownノートへの `modify` 変更で、報告されたパッチがそのパスに安全に対応付けられ、unified diffとして解釈できる場合だけ書き出します。新規作成、削除、移動、コピー、バイナリ、画像、ディレクトリ、シンボリックリンク、Vault外、存在しないファイル、未知の操作、対応付けできない変更は操作とパスのみを書き出します
- 対象の差分は折りたたみ式のcalloutにし、最大400行まで表示して、省略した行数をUIの言語で記します。書き出し時はパスを直接確認するだけで、Vaultの走査やファイル内容の読み込み、差分の復元は行いません
- 同じセッションを再エクスポートするとノート本文は全体を書き換えるため、以前の書き出しに含まれていたツールの詳細は残りません

frontmatterには日報や振り返りに使える情報を記録します。

| フィールド | 内容 |
| --- | --- |
| `title` | セッションのタイトル |
| `session` | エージェントのセッションID |
| `type` | `agent-session` |
| `date` / `started` | 最初に書き出した日付と時刻 |
| `exported` | 最後に書き出した時刻 |
| `project` | 作業ディレクトリ名 |
| `cwd` | 作業ディレクトリの絶対パス |
| `agent` | エージェント名とバージョン |
| `model_id` | 最後に使ったモデルID |
| `mode` | 承認・サンドボックスのモードID |
| `collaboration_mode` | Codexのdefault / plan |
| `plan_mode` | Planモードだったか |
| `status` | `completed`、`cancelled`、`error` など |
| `turns` | ユーザーメッセージの数 |
| `tokens_total` など | セッション累積のトークン数 |
| `cost_amount` / `cost_currency` | エージェントが累積コストを返した場合だけ |
| `tags` | `agent-bridge` |

トークン数はACP v2の `state_update.usage` からセッション累積で記録します。キャッシュ読み取り・書き込み、思考トークンは、エージェントが報告した場合だけ出力します。`cost` は任意で、返らない場合はフィールドごと省略します。

モデルを途中で切り替えた場合のモデル別内訳は記録しません。`model_id` は最後の値です。

## MCPサーバー

MCPサーバーはプラグインでは管理しません。Codexの設定（`~/.codex/config.toml`）に追加してください。認証が必要なサーバーのOAuthもCodexが処理します。

CodexがMCPツールを実行すると、その呼び出しと結果はACPのツールイベントとして会話に表示されます。MCP Apps UIは表示しません。

## 言語

UIはObsidianの言語設定に従います。英語が既定で、`ja` なら日本語、未対応の言語は英語にフォールバックします。

- 言語の変更はObsidianとプラグインの再読み込み後に反映されます
- エージェントが返すモデル名、説明、ツール名、メッセージは翻訳しません
- プラグインAPIのエラーは、UI言語にかかわらず英語です
- 設定名（`Permissions`、`Build / Plan`、`Fast mode` など）は英語のままです
- 文字列は `src/i18n/en.ts` と `src/i18n/ja.ts` にあります。UI文言を直接コードへ書かないでください

## ステータスと制約

- ベータ版です。デスクトップ版Obsidian専用で、ACP v2はドラフト仕様です
- 方向修正はチャットで行います。beta.2のタスクAPIは実行・観測・focus・中止を提供し、方向修正は公開していません
- 復元に失敗した場合、以前の会話は参照用に残り、新しい会話が始まります
- 再送が重複と判定された場合、エージェントは元の指示を再実行しないことがあります。応答が返らない場合は、改めて送信してください
- 履歴はエージェント側に保存されたものを取得します。プラグイン独自の履歴保存はしません。同じ作業ディレクトリの履歴には、Codex CLIやアプリで作った会話も含まれます
- 送信の受付表示は、その指示が会話に表示されるかターンが終わるまでです。次のターンには残りません
- Markdownの書き出し先はVault内のフォルダーです。既定は `Agent Bridge` で、設定から変更できます。フォルダーとファイル名には `{{date}}`、`{{date:YYYY-MM-DD}}`、`{{date+1d:...}}`、`{{date<startOf=week>:...}}`、`{{session}}` を使えます
- 同じセッションの再エクスポートは既存ノートを更新します。設定のフォルダーやファイル名を変えても、既存セッションの保存先は変わりません
- ノート内のタスクボタンは、コードブロックの `prompt` をそのまま実行します。共有ノートなどでは、内容を確認してから押してください
- `tab` のタスク用チャットタブを閉じると、そのタスクはキャンセル扱いになります。APIの `on-demand` タスクは、タブを閉じても処理が続き、`cancel()` でのみ中止されます
- タスクでは `mode` と `collaboration_mode` を変更できません。設定のデフォルト値が使われます
- ノート参照は `[[folder/Note]]` に正規化して書き出します。直接添付した画像は `![[path]]` として書き出します
- ノート内の画像は深さ1だけ収集します。画像は合計10枚・base64後16MBまでで、超えた分は省略して通知します
- 添付できる画像はPNG / JPEG / GIF / WebPです。GIFは先頭フレームをPNG化します
- Obsidianのファイル名に使えない `:` などは、書き出し時に `-` に置き換えます。設定画面のプレビューで実際の保存先とファイル名を確認できます
- 削除はエージェントの履歴から消す操作で、元に戻せません。表示中の会話を削除した場合は、新しい会話を開始します
- 分岐はエージェントが通知する分岐位置（`cursor_update`）を使います。分岐できるのはユーザーのターンの区切りで、最初のターンの前、実行中のターン、ツール呼び出しの途中などには分岐できません
- ACP v1のみのエージェントには対応していません
- Vaultの編集にはACPの `additionalDirectories` に対応したエージェントが必要です（CodexとClaude Codeは対応）。ワークスペースの指示は `systemPrompt` に対応している場合だけ追記します
- 一時ファイルや中間成果物は設定した作業フォルダーに置きます。作業フォルダーはワークスペースの選択でありサンドボックスではないため、エージェントの権限によっては他の場所にも書き込めます
- CodexのMCPサーバーを使う場合は、codex-acpがCodex 0.174以降に対応した版（2.13.1系以降）を使用してください
- LM Studioのローカルモデルは、現在のCodexがMCPツールを渡す形式に対応しておらず、Codex経由でMCPツールを呼べません（クラウドモデルでは動作を確認済み）

## 開発

```sh
npm install
npm run build        # main.js を生成
npm test             # Vitest
npm run typecheck
npm run check:i18n   # src/i18n/ja.ts 以外の日本語を検査
npm run install-dev  # 開発用Vault (~/Documents/obsidian-codex-dev) へコピーして有効化
```

`AGENT_BRIDGE_DEV_VAULT` 環境変数で開発用Vaultの場所を変えられます。開発中はObsidian CLIが使えます。

```sh
obsidian plugin:reload id=agent-bridge vault=obsidian-codex-dev
obsidian command id=agent-bridge:open-chat vault=obsidian-codex-dev
obsidian dev:errors vault=obsidian-codex-dev
```

### 構成

```text
src/
  acp/       ACP v2接続
  session/   受信した更新から会話状態を組み立てる部分
  api/       外部プラグイン向けの公開API
  chat/      会話コントローラー（送信・方向修正・予約・承認・質問）
  tasks/     コードブロックとAPIからのタスク管理
  ui/        会話画面、設定画面、ダイアログ
  i18n/      英語・日本語カタログ
  dev/       開発用の自己テスト
```

## ライセンス

[Apache License 2.0](LICENSE)。

Agent Bridgeは `@agentclientprotocol/sdk` をApache License 2.0でバンドルしています。[NOTICE](NOTICE) と [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照してください。
