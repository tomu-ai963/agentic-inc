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
  // 将来追加用（任意）
  GROK_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  PERPLEXITY_API_KEY?: string;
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
  provider: string;
  model: string;
  // 一般公開してよい短い役割説明。人事部AIへ渡す部署一覧などに使う。
  // system_prompt（内部の指示文）をプロンプトに載せないための代替（P2-8）。
  description: string;
  system_prompt: string;
  // 応答の最大トークン数。未指定なら providers.ts の既定値（1500）を使う。
  max_tokens?: number;
}

// プロバイダー1回の呼び出し結果
export interface CallResult {
  ok: boolean;
  text: string;
}
