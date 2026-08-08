# Agentic Inc. — Phase 1 MVP

AIで構成された仮想会社。ユーザーは「経営者」として各部署のAIに業務を依頼する。

- **フロントエンド**: GitHub Pages（静的HTML、`frontend/`）
- **バックエンド**: Cloudflare Workers（TypeScript、`worker/`）
- **会話メモリ**: Cloudflare KV（TTL 3日）
- **認証**: 共有パスワード（Worker Secret `PASSWORD`）でセッショントークンを発行し、以降はトークン認証

Phase 1 は Supabase 不使用。部署はコード内定数（テンプレ7部署）。

---

## ディレクトリ構成

```
agentic-inc/
├── frontend/
│   ├── index.html      # ログイン（パスワード入力）
│   ├── app.html        # メインUI（執務室 / 会議室 / 人事部）
│   └── config.js       # WORKER_URL（両HTMLで共通）
├── test/               # リグレッション検証（test/README.md 参照）
│   ├── frontend/       # jsdom によるフロントの検証
│   ├── worker/         # wrangler dev + モックプロバイダーによるWorkerの検証
│   └── lib/            # 共通ヘルパー
└── worker/
    ├── src/
    │   ├── index.ts        # ルーティング・CORS・認証
    │   ├── auth.ts         # セッショントークン発行/検証・KVキー導出(HMAC)
    │   ├── ratelimit.ts    # 認証のIP単位レート制限
    │   ├── http.ts         # CORS / JSON ヘルパー
    │   ├── types.ts        # 型定義
    │   ├── departments.ts  # テンプレ部署定数（部署ごとのデフォルトモデル）
    │   ├── models.ts       # 対応モデル一覧（表示名 ↔ プロバイダー/モデルID）
    │   ├── providers.ts    # AIプロバイダー抽象レイヤー
    │   ├── memory.ts       # KV会話メモリ
    │   ├── chat.ts         # POST /chat
    │   ├── meeting.ts      # POST /meeting
    │   └── hr.ts           # POST /hr-assign
    ├── wrangler.toml
    ├── package.json
    └── tsconfig.json
```

---

## セットアップ（Worker）

```bash
cd worker
npm install

# KV namespace 作成 → 出力された id を wrangler.toml の YOUR_KV_ID に貼る
npx wrangler kv namespace create MEMORY

# Secrets 設定（本番）。ローカルだけで動かす場合は下の .dev.vars を参照
npx wrangler secret put PASSWORD
npx wrangler secret put KEY_SALT        # KVキー導出用HMAC鍵（例: openssl rand -hex 32）
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY

# OpenRouter 経由のプロバイダー（Grok / Mistral / Perplexity / Gemini）で共用する鍵。
# 未設定でも Anthropic / OpenAI の部署は従来どおり動く（該当モデルの呼び出しだけがエラーになる）。
npx wrangler secret put OPENROUTER_API_KEY

# 型チェック
npm run typecheck

# ローカル起動 / デプロイ
npm run dev
npm run deploy
```

### ローカル開発用の Secret（`worker/.dev.vars`）

`wrangler secret put` は本番（Cloudflare 側）に保存されます。ローカルで `npm run dev` を動かすだけなら
`worker/.dev.vars` に置けば `wrangler dev` が自動で読み込みます。**`.dev.vars` は gitignore 済み**です。

```ini
PASSWORD=（32文字以上のランダム文字列）
KEY_SALT=（openssl rand -hex 32 の出力）
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...
OPENROUTER_API_KEY=sk-or-v1-...
```

キーが有効かどうかは、課金の発生しない確認用エンドポイントで確かめられます。

```bash
curl -H "Authorization: Bearer $OPENROUTER_API_KEY" https://openrouter.ai/api/v1/key
```

> **運用ルール（重要）**: `PASSWORD` は全ユーザー共有の認証情報です。辞書語や短い文字列は避け、
> **32文字以上のランダム文字列**（例: `openssl rand -base64 24` の出力）を使用してください。
> 認証エンドポイントには IP 単位のレート制限（既定: 60秒あたり5回の失敗で一時ブロック）と
> 失敗時の固定遅延を実装済みですが、これは総当たりの速度低下策であり、強力なパスワードの
> 代替にはなりません。
>
> 最終ローテーション: 2026-07-21

## テスト

P0〜P2 のレビュー対応が壊れていないかを確認する検証群を `test/` に置いている。

```bash
cd test
npm install            # jsdom のみ

npm test               # 全部（フロント + Worker）
npm run test:frontend  # フロントのみ（wrangler 不要・速い）
npm run test:worker    # Worker のみ（wrangler dev を自動起動）
```

対象範囲・仕組み・注意点は [test/README.md](test/README.md) を参照。
Worker のテストは実API（OpenAI / Anthropic / OpenRouter）を叩かないよう
`worker/src/providers.ts` を一時的に書き換えるが、終了時（強制終了時は次回実行時）に自動で復元される。

## セットアップ（フロントエンド）

1. `frontend/index.html` と `frontend/app.html` の冒頭 `WORKER_URL` を、デプロイした Worker の URL に書き換える（両ファイルとも）。
2. `frontend/` を GitHub Pages で公開する。

---

## API

| Method | Path | 認証 | 説明 |
|---|---|---|---|
| GET | `/departments` | 不要 | 部署一覧（公開情報のみ。`model` が部署のデフォルトモデル） |
| GET | `/models` | 不要 | 対応モデル一覧（表示名・プロバイダー・モデルID） |
| POST | `/verify` | パスワード | パスワード照合とセッショントークン発行 |
| POST | `/chat` | トークン | 特定部署とチャット（メモリ付き） |
| POST | `/meeting` | トークン | 複数部署へ並列送信（統合なし） |
| POST | `/hr-assign` | トークン | 人事部AIが配属を提案 |
| POST | `/history` | トークン | 指定部署の会話履歴を取得 |
| POST | `/reset-memory` | トークン | 会話メモリをリセット（`dept_id` 省略で全部署） |

`/verify` にパスワードを渡してトークンを受け取り、以降は `Authorization: Bearer {token}`
ヘッダーで認証する（body の `token` フィールドでも可）。トークンの有効期限は3日。
平文パスワードを持ち回るのは `/verify` のみ。

### リクエスト例

```jsonc
// POST /verify
{ "password": "xxx" }
// → { "ok": true, "token": "…64hex…", "expires_in": 259200 }

// 以降は Authorization: Bearer {token} を付与し、body に password は含めない
// POST /chat
{ "dept_id": "engineering", "prompt": "...", "use_memory": true }
// model を足すと、その部署のデフォルトモデルをこのリクエストだけ上書きできる
{ "dept_id": "engineering", "prompt": "...", "model": "x-ai/grok-4.5" }

// POST /meeting
{ "dept_ids": ["strategy", "engineering"], "prompt": "..." }
// model 指定時は参加部署すべてがそのモデルで回答する
{ "dept_ids": ["strategy", "engineering"], "prompt": "...", "model": "google/gemini-3.6-flash" }

// POST /hr-assign
{ "role_description": "データ分析が得意なAIを採用したい" }

// POST /history
{ "dept_id": "engineering" }

// POST /reset-memory
{ "dept_id": "engineering" }  // dept_id 省略で全部署
```

---

## 対応プロバイダーとモデル

Anthropic / OpenAI は各社の API を直接呼び、それ以外は **OpenRouter 経由**でまとめて呼ぶ。
一覧の実体は `worker/src/models.ts` にあり、`GET /models` はここから生成される。

| プロバイダー | 経路 | 必要な Secret | モデル例 |
|---|---|---|---|
| `anthropic` | Anthropic 直接 | `ANTHROPIC_API_KEY` | `claude-opus-5` / `claude-sonnet-4-6` / `claude-haiku-4-5` |
| `openai` | OpenAI 直接 | `OPENAI_API_KEY` | `gpt-5.6-sol` / `gpt-5.6-terra` / `gpt-5.6-luna` / `gpt-5.5` / `gpt-4o` |
| `grok` | OpenRouter | `OPENROUTER_API_KEY` | `x-ai/grok-4.5` / `x-ai/grok-4.1-fast` |
| `mistral` | OpenRouter | `OPENROUTER_API_KEY` | `mistralai/mistral-large-2512` |
| `perplexity` | OpenRouter | `OPENROUTER_API_KEY` | `perplexity/sonar-pro` |
| `gemini` | OpenRouter | `OPENROUTER_API_KEY` | `google/gemini-3.1-pro-preview` / `google/gemini-3.6-flash` |

OpenRouter 経由のモデルIDは `vendor/model` 形式（OpenRouter 公式の表記そのまま）。
Anthropic / OpenAI はネイティブのモデルIDを使うため、両者が衝突することはない。

### モデルの追加・変更

`worker/src/models.ts` の `MODELS` に1行足すだけでよい。
プロバイダーごとの許可モデル一覧（宣言外モデルの呼び出しを弾く検証）・`GET /models`・
`model` パラメータの検証はすべてこの配列から導出される。

モデル固有のリクエスト差異も `MODELS` 側に持たせる方針にしてある。現状は `maxTokensParam` の1つ:

```ts
// OpenAI の推論モデル（GPT-5系）は max_tokens を受け付けず 400 を返す
{ id: "gpt-5.5", ..., maxTokensParam: "max_completion_tokens" }
```

省略時は `max_tokens`。GPT-4o系・Anthropic・OpenRouter 経由はいずれも省略でよい。
`providers.ts` 側にモデルIDを列挙しないため、モデルを追加してもこのファイルだけで完結する。

### モデル切り替えの使い方

1. **部署ごとのデフォルト**: `worker/src/departments.ts` の `provider` / `model` がその部署の既定。
2. **リクエスト単位の上書き**: `/chat` `/meeting` の body に `model` を渡すと既定を上書きする。
   部署のプロバイダーを跨いだ切り替えも可能（例: Anthropic の部署を Gemini で回答させる）。
   一覧に無いモデルIDは呼び出す前に 400 で弾く。
3. **フロントエンド**: 執務室のヘッダー右側にドロップダウンが出る。選択肢は `GET /models` から
   動的に描画し、その部署の既定モデルには「（既定）」が付く。選択は部署ごとに保持され、
   既定のままなら `model` を送らない（従来どおりのリクエストになる）。

> **注意**: OpenAI のモデルIDは公式カタログ準拠で登録していますが、実キー投入時に
> `GET https://api.openai.com/v1/models` を叩いて、利用アカウントで実際に使えるIDかを
> 確認してください（アカウントのティアによって利用可否が変わります）。
> `gpt-5.6-sol` には `gpt-5.6` というエイリアスもあります。
> なお `Sol Pro` のような Pro 表記は ChatGPT 側のオプションで、APIのモデルIDではありません。

### max_tokens の既定値

`providers.ts` の `DEFAULT_MAX_TOKENS` は **4000**（部署定義で `max_tokens` を指定した場合はそちらが優先）。

`claude-opus-5` のように thinking が既定で有効なモデルは、思考トークンも `max_tokens` に含まれます。
どの部署でもドロップダウンから Opus 5 を選べるため、既定値側で余裕を持たせています。
`max_tokens` は上限であって予約ではなく、課金は実際に生成された分だけなので、
他モデルのコストには影響しません。

---

## メモリ仕様

- KVキー: `memory:{user_id}:{dept_id}`（`user_id` はセッションから解決。将来のテナント境界）
- 値: `Message[]`（直近10メッセージ）
- TTL: 3日
- `/chat` は AI 呼び出しが成功したときのみ user/assistant ペアを追記

---

## Phase 1 完了条件

- [x] `GET /departments` が部署一覧を返す
- [x] `POST /chat` で各部署のAIと会話できる（KVメモリ保持・リセット）
- [x] `POST /meeting` で複数部署へ並列送信
- [x] `POST /hr-assign` で人事部AIが配属提案
- [x] フロントエンドで全機能が操作可能
- [x] CORS対応（GitHub Pages → Worker）

※ 本番デプロイ・KV ID 設定・実APIキー投入は利用者側の作業。

---

## Phase 2 以降の予定

部署の追加/編集/削除、システムプロンプトのカスタマイズ、Supabase 永続化、ユーザー認証、決済連携。
Grok / Mistral / Perplexity / Gemini は OpenRouter 経由で対応済み（上記「対応プロバイダーとモデル」参照）。
