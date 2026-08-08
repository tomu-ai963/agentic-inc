# テスト

P0〜P2 のレビュー対応で入れた修正が、将来のリグレッションで壊れないことを確認するための検証群です。
テストフレームワークは使わず、素の Node スクリプトで動きます。

## セットアップ

```bash
cd test
npm install     # jsdom のみ
```

## 実行

```bash
npm test              # 全部（フロント + Worker）
npm run test:frontend # フロントのみ（wrangler 不要・速い）
npm run test:worker   # Worker のみ（wrangler dev を自動起動する）
```

個別に走らせる場合:

```bash
node frontend/xss.test.js
node worker/memory.test.js
```

## 構成

| ファイル | 対象 | 内容 |
|---|---|---|
| `frontend/xss.test.js` | P2-11 | 部署データ経由の XSS / CSSインジェクション。悪意ある `icon`/`color`/`id`/`name` を流し込み、HTMLとして解釈されないことを確認 |
| `frontend/history-race.test.js` | P2-12 | `/history` を遅延させ、部署切替直後に送信しても過去の会話が消えないこと |
| `frontend/error-handling.test.js` | P2-9 / P2-10 / P2-13 | 部署0件時のnull参照、記憶リセット失敗時の表示、非JSON応答の扱い、401でのログアウト |
| `frontend/enter-key.test.js` | P2-14 | `pointer: coarse`（モバイル）で Enter が改行、`fine`（デスクトップ）で Enter が送信 |
| `frontend/config.test.js` | P2-15 | `config.js` を実際に読み込ませ、1箇所の変更が両HTMLに反映されること |
| `frontend/model-picker.test.js` | モデル切り替え | `GET /models` からのドロップダウン描画、既定モデルの表示、既定のままなら `model` を送らないこと、選択が部署ごとに保持されること、`/models` 取得失敗時のフォールバック |
| `worker/api.test.js` | P2-1/4/5/6/8, P0-1, P1-3/4 | 入力バリデーション、モデル検証、`max_tokens`、プロバイダーエラーの遮蔽、HRプロンプト、認証とレート制限 |
| `worker/memory.test.js` | P2-2 / P2-3 | 並行送信時の競合検知ログ、`MEMORY_LIMIT` が奇数でも user 始まりに正規化されること |
| `worker/models.test.js` | OpenRouter / モデル切り替え / 応答パース | `GET /models`、OpenRouter 経由の呼び出し（Grok / Mistral / Perplexity / Gemini）、部署デフォルトの上書き、未対応モデルの遮断、GPT-5系の `max_completion_tokens` 出し分け、thinking ブロックを含む Anthropic 応答のパース、エラー整形、既存の Anthropic / OpenAI 経路が変わっていないこと |

`lib/` は共通ヘルパー（アサーション、jsdom起動、Workerハーネス）です。

## 仕組みと注意点

**フロントのテスト**は `frontend/*.html` を書き換えずに jsdom で読み込み、モックサーバーを相手に動かします。
`WORKER_URL` は `window.WORKER_URL` に注入して差し替えます（`config.test.js` だけは
`config.js` の読み込み自体を検証したいので、実際に外部スクリプトとして読ませます）。

**Worker のテスト**は実際の OpenAI / Anthropic / OpenRouter を叩かないよう、
`worker/src/providers.ts` のエンドポイントURLを一時的にモックへ差し替えてから `wrangler dev` を起動します。
差し替え先のパスはプロバイダーごとに変えてあり、どの経路を通ったかを判別できます
（`/v1/chat/completions` = OpenAI 直接 / `/v1/messages` = Anthropic 直接 / `/api/v1/chat/completions` = OpenRouter 経由）。
テストによっては `departments.ts` / `memory.ts` も一時的に書き換えます（`max_tokens` や `MEMORY_LIMIT` の検証のため）。

> **書き換えたファイルは終了時に必ず復元されます。**
> 元の内容は `test/.tmp-backup/` に退避され、正常終了・例外・Ctrl+C ではその場で復元、
> 強制終了でシグナルが届かなかった場合は次回実行の開始時に自動復元します。
> 万一おかしくなったら `git checkout worker/src/` で戻せます。

Worker のテストには `worker/wrangler.toml` が必要です（KV namespace ID を含むため gitignore 対象）。
無い場合は `npm run test:frontend` だけでも意味のある回帰検出ができます。

## 分かっている制約

- jsdom は `innerHTML` で挿入された `<script>` を実行しないため、XSS の検証は
  「`alert` が出ないこと」ではなく「危険な要素・属性が生成されないこと」を構造的に確認しています。
- ログイン後の `location.href` による画面遷移は jsdom が未実装のため、その分のエラーだけ許容しています。
- P2-2 の競合は「検知（警告ログ）」の確認までで、実際のデータ欠損は再現しません
  （ローカルの miniflare では読み書きが直列化されるため）。
