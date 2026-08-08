// 共通の型定義

export interface Env {
  // KV: 会話メモリ
  MEMORY: KVNamespace;
  // Secrets (wrangler secret put で設定)
  PASSWORD: string;
  // KVキー導出用 HMAC 鍵（レート制限キー・セッションキーのハッシュ化に使用）
  KEY_SALT: string;
  OPENAI_API_KEY: string;
  ANTHROPIC_API_KEY: string;
  // OpenRouter 経由のプロバイダー（grok / mistral / perplexity / gemini）で共用する鍵。
  // 未設定でも Anthropic / OpenAI の部署は従来どおり動く（該当部署だけがエラーになる）。
  OPENROUTER_API_KEY?: string;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
}

export interface Department {
  id: string;
  name: string;
  icon: string;
  color: string;
  // 部署のデフォルトモデル。provider は PROVIDERS のキー、model は models.ts の ModelInfo.id。
  // /chat・/meeting の `model` パラメータで、リクエスト単位で上書きできる。
  provider: string;
  model: string;
  // 一般公開してよい短い役割説明。人事部AIへ渡す部署一覧などに使う。
  // system_prompt（内部の指示文）をプロンプトに載せないための代替（P2-8）。
  description: string;
  system_prompt: string;
  // 応答の最大トークン数。未指定なら providers.ts の既定値（4000）を使う。
  max_tokens?: number;
}

// プロバイダー1回の呼び出し結果
export interface CallResult {
  ok: boolean;
  text: string;
}
