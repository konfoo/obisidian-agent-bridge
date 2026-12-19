# AGENTS.md

このリポジトリでは、**OpenSpecで仕様を確定してから実装する**。実装は**ATDD**で行う。

## 1. 仕様が先

- 振る舞いを変える前に `openspec-propose` で change を作る。
- `proposal.md`、`specs/`、`design.md`、`tasks.md` を揃える。
- `openspec validate <change> --strict` が通るまで、実装コードを変更しない。
- 仕様の穴、矛盾、不足を見つけたら、コードより先に change の spec を直す。
- 実装中に仕様から外れる必要が出たら、実装を止めて change を更新する。
- 仕様変更は `openspec/changes/<change>/specs/` に書く。`openspec/specs/` を直接編集しない（archive / sync のときだけ更新する）。
- 1つの change を apply → verify → archive まで完了してから、次の change に進む。

## 2. ATDDで実装

- Spec の `#### Scenario` を受け入れ条件として扱う。
- 各 Scenario に対応する受け入れテストを、実装より先に書く。
- テストは公開境界（API、task、UI の観測可能な振る舞い）で書く。private 関数を直接テストしない。
- テストを実行する。赤なら最小実装で緑にする。緑なら不要な実装を足さない。
- 既存挙動を明文化する change では、characterization test として緑から始めてよい。その場合も「実装変更なし」と判断した理由を残す。
- 赤いテストを飛ばして次へ進まない。テストが赤い原因が仕様側なら、spec を直す。
- テスト名は、対応する Scenario が分かる名前にする。
- Scenario とテストの対応が自明でない場合は、`design.md` かテストコメントに対応表を置く。

## 3. tasks.md の順序

1. 受け入れテスト
2. 最小実装（受け入れテストが赤だった場合のみ）
3. ドキュメント
4. 全体検証

各タスクには、完了をどう検証するかを書く。テストとドキュメントを最後にまとめて置かない。

## 4. 完了条件

- すべての Scenario に対応するテストがある。
- `npm test` が通る。
- `npm run typecheck` が通る。
- `npm run build` が通る。
- `openspec validate <change> --strict` が通る。
- `docs/API.md` と `README.md` が仕様に合っている。
- change を archive する。

## 5. コマンド

OpenSpec CLI は `openspec` を使う。`node` が非ログイン PATH に無い環境では、ログインシェル経由で実行する。

```sh
openspec <command>
```

テストとビルド:

```sh
npm test
npm run typecheck
npm run build
```

## 6. 禁止事項

- Spec を書く前に実装を始めない。
- 赤い受け入れテストを無視して実装を進めない。
- 仕様にない API フィールドや振る舞いを、実装都合で追加しない。
- 1つの change に複数の無関係な目的を混ぜない。
- 個人端末の絶対パス、ユーザー名、ローカル固有のインストール先をリポジトリに書かない。コマンドは `openspec` や `npm` のような汎用名で書く。
- ローカル固有の設定は、コミット対象外の設定ファイルか環境変数に置く。

## 7. UI変更のレビュー

- Before/After の確認とレビューを受ける前に、spec sync（`openspec/specs/` の更新・archive）や commit を行わない。
- UIを変更するときは、変更前と変更後にスクリーンショットを撮り、レビューで比較できるようにする。
- Beforeは実装前、Afterは実装後の状態を撮る。必要ならライト/ダーク両方、変更した状態（待機・完了・エラーなど）を撮る。
- 動きの変更が重要な場合（ストリーミング、状態遷移、ターミナル更新など）は、同じ手順・同じタイミングで撮ったBefore/Afterを短いアニメーションGIFで比較できるようにする。個別GIFに加えて横並び比較GIFを用意する。
- スクリーンショットは個人情報や業務データが映らないようにする。
- 画像・動画はコミットせず、コミット対象外のローカルフォルダに保存する。
- changeのtasksに、Before/After撮影と確認のタスクを含める。
