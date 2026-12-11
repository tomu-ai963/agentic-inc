// 対応モデル一覧（表示名 ↔ プロバイダー / モデルID）の唯一の定義元。
//
// ここが単一の情報源になるよう、次の3か所はすべてこのファイルから導出する:
//   - providers.ts … プロバイダーごとに「呼び出しを許可するモデル」（P2-4 の宣言リスト）
//   - validate.ts  … /chat・/meeting の model パラメータの検証
//   - GET /models  … フロントのモデル選択ドロップダウン
// モデルを増やすときはこのファイルだけを編集すればよい。

// 応答長の上限を指定するリクエストパラメータ名。
// OpenAI の推論モデル（GPT-5系）は max_tokens を受け付けず、
// max_completion_tokens を要求する（本番で 400 を確認済み・2026-08-08）:
//   "Unsupported parameter: 'max_tokens' is not supported with this model.
//    Use 'max_completion_tokens' instead."
export type MaxTokensParam = "max_tokens" | "max_completion_tokens";

export interface ModelInfo {
  // モデルID。/chat・/meeting の `model` で指定する値であり、
  // そのままプロバイダーへ渡すモデル名でもある。
  // OpenRouter 経由のものは "vendor/model" 形式（ネイティブIDと衝突しない）。
  id: string;
  // フロントに表示する名前
  label: string;
  // 表示上のグループ（プロバイダーキーではなくブランド名）
  vendor: string;
  // providers.ts の PROVIDERS のキー
  provider: string;
  // 応答長の上限に使うパラメータ名。省略時は "max_tokens"。
  // モデル固有の差異はここに持たせ、providers.ts 側にモデルIDを列挙しない
  // （モデル追加時にこのファイルだけを触れば済むようにするため）。
  maxTokensParam?: MaxTokensParam;
  // 思考の深さ。省略時は各モデルの既定値。
  // 既定のままだと思考が長くなり、応答長の上限や60秒のタイムアウトに
  // 当たりやすいモデルにだけ指定する（anthropic / openai の直接APIのみ有効）。
  effort?: "low" | "medium" | "high";
}

// OpenRouter 経由のモデルIDは OpenRouter 公式のモデル一覧
// （https://openrouter.ai/api/v1/models および各ベンダーページ）で確認した実在のIDを使う。
// 最終確認: 2026-12-11
export const MODELS: ModelInfo[] = [
  // ---- Anthropic（直接API） ----
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", vendor: "Claude", provider: "anthropic" },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    vendor: "Claude",
    provider: "anthropic",
    effort: "low",
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    vendor: "Claude",
    provider: "anthropic",
    effort: "low",
  },

  // ---- OpenAI（直接API） ----
  // いずれも推論モデルのため max_completion_tokens を使う（max_tokens は 400 になる）。
  {
    id: "gpt-6.2-astra",
    label: "GPT-6.2 Astra",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
  },
  {
    id: "gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
    effort: "low",
  },
  {
    id: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
    effort: "low",
  },
  {
    id: "gpt-6-luna",
    label: "GPT-6 Luna",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
    effort: "low",
  },

  // ---- OpenRouter 経由 ----
  { id: "x-ai/grok-4.7", label: "Grok 4.7", vendor: "Grok", provider: "grok" },

  {
    id: "mistralai/mistral-large-4-0",
    label: "Mistral Large 4",
    vendor: "Mistral",
    provider: "mistral",
  },
  {
    id: "mistralai/mistral-medium-3-5",
    label: "Mistral Medium 3.5",
    vendor: "Mistral",
    provider: "mistral",
  },

  {
    id: "perplexity/sonar-pro",
    label: "Perplexity Sonar Pro",
    vendor: "Perplexity",
    provider: "perplexity",
  },
  {
    id: "perplexity/sonar-reasoning-pro",
    label: "Perplexity Sonar Reasoning Pro",
    vendor: "Perplexity",
    provider: "perplexity",
  },

  {
    id: "google/gemini-4-neon",
    label: "Gemini 4 Neon",
    vendor: "Gemini",
    provider: "gemini",
  },
  {
    id: "google/gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    vendor: "Gemini",
    provider: "gemini",
  },
];

const MODEL_BY_ID = new Map(MODELS.map((m) => [m.id, m]));

export function getModel(id: string): ModelInfo | undefined {
  return MODEL_BY_ID.get(id);
}

// 指定プロバイダーで呼び出しを許可するモデルIDの一覧。
// providers.ts の Provider.models（P2-4 の宣言リスト）がこれを使う。
export function modelsForProvider(provider: string): string[] {
  return MODELS.filter((m) => m.provider === provider).map((m) => m.id);
}

// 応答長の上限に使うパラメータ名を引く。未定義・未知のIDは "max_tokens"（従来どおり）。
export function maxTokensParamFor(id: string): MaxTokensParam {
  return MODEL_BY_ID.get(id)?.maxTokensParam ?? "max_tokens";
}

// 思考の深さを引く。未指定なら undefined（リクエストに載せない）。
export function effortFor(id: string): ModelInfo["effort"] {
  return MODEL_BY_ID.get(id)?.effort;
}

// モデルIDから表示名を引く。未知のIDはそのまま返す（表示が消えないように）。
export function modelLabel(id: string): string {
  return MODEL_BY_ID.get(id)?.label ?? id;
}

// フロントへ返す公開情報。現状は全フィールドが公開可能だが、
// 内部専用の項目を足したときに漏らさないよう明示的に組み立てる。
export function publicModels() {
  return MODELS.map(({ id, label, vendor, provider }) => ({ id, label, vendor, provider }));
}
