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
}

// OpenRouter 経由のモデルIDは OpenRouter 公式のモデル一覧
// （https://openrouter.ai/api/v1/models および各ベンダーページ）で確認した実在のIDを使う。
// 最終確認: 2026-08-08
export const MODELS: ModelInfo[] = [
  // ---- Anthropic（直接API・既存経路） ----
  { id: "claude-opus-5", label: "Claude Opus 5", vendor: "Claude", provider: "anthropic" },
  { id: "claude-sonnet-5", label: "Claude Sonnet 5", vendor: "Claude", provider: "anthropic" },
  { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", vendor: "Claude", provider: "anthropic" },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", vendor: "Claude", provider: "anthropic" },

  // ---- OpenAI（直接API・既存経路） ----
  // OpenAI 公式カタログ準拠のモデルID。
  // "Sol Pro" のような Pro 表記は ChatGPT 側のオプションであってAPIのモデルIDではない。
  // gpt-5.6-sol には gpt-5.6 というエイリアスもあるが、どの系統を指すかを明示するため
  // ここでは sol / terra / luna をそれぞれ並べる。
  //
  // GPT-5系は推論モデルのため max_completion_tokens を使う（max_tokens は 400 になる）。
  // GPT-4o系は従来どおり max_tokens（本番で動作確認済み）。
  {
    id: "gpt-5.6-sol",
    label: "GPT-5.6 Sol",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
  },
  {
    id: "gpt-5.6-terra",
    label: "GPT-5.6 Terra",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
  },
  {
    id: "gpt-5.6-luna",
    label: "GPT-5.6 Luna",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
  },
  {
    id: "gpt-5.5",
    label: "GPT-5.5",
    vendor: "OpenAI",
    provider: "openai",
    maxTokensParam: "max_completion_tokens",
  },
  { id: "gpt-4o", label: "GPT-4o", vendor: "OpenAI", provider: "openai" },
  { id: "gpt-4o-mini", label: "GPT-4o mini", vendor: "OpenAI", provider: "openai" },

  // ---- OpenRouter 経由 ----
  { id: "x-ai/grok-4.5", label: "Grok 4.5", vendor: "Grok", provider: "grok" },
  { id: "x-ai/grok-4.1-fast", label: "Grok 4.1 Fast", vendor: "Grok", provider: "grok" },

  {
    id: "mistralai/mistral-large-2512",
    label: "Mistral Large 2512",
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
    id: "google/gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro Preview",
    vendor: "Gemini",
    provider: "gemini",
  },
  {
    id: "google/gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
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

// モデルIDから表示名を引く。未知のIDはそのまま返す（表示が消えないように）。
export function modelLabel(id: string): string {
  return MODEL_BY_ID.get(id)?.label ?? id;
}

// フロントへ返す公開情報。現状は全フィールドが公開可能だが、
// 内部専用の項目を足したときに漏らさないよう明示的に組み立てる。
export function publicModels() {
  return MODELS.map(({ id, label, vendor, provider }) => ({ id, label, vendor, provider }));
}
