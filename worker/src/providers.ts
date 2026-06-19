// AIプロバイダー抽象レイヤー
// LLM Council の callOpenAI / callAnthropic パターンを継承し、
// systemPrompt + 会話履歴(messages) を受け取れるよう拡張。
import type { CallResult, Env, Message } from "./types";

const MAX_TOKENS = 1500;

export interface Provider {
  models: string[];
  enabled: boolean;
  // APIキー名（Env のフィールド名）。null のプロバイダーは未対応。
  keyField: keyof Env | null;
  call: (
    model: string,
    messages: Message[],
    systemPrompt: string,
    apiKey: string
  ) => Promise<CallResult>;
}

// Anthropic はエイリアスではなく日付付きの正式IDが安全なものがあるため正規化
const ANTHROPIC_MODEL_ALIASES: Record<string, string> = {
  "claude-haiku-4-5": "claude-haiku-4-5-20251001",
};

async function callOpenAI(
  model: string,
  messages: Message[],
  systemPrompt: string,
  apiKey: string
): Promise<CallResult> {
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        max_tokens: MAX_TOKENS,
      }),
    });
    const data = (await res.json()) as any;
    if (!res.ok) throw new Error(data.error?.message || "OpenAI error");
    return { ok: true, text: data.choices[0].message.content };
  } catch (e: any) {
    return { ok: false, text: `エラー: ${e.message}` };
  }
}

async function callAnthropic(
  model: string,
  messages: Message[],
  systemPrompt: string,
  apiKey: string
): Promise<CallResult> {
  try {
    const resolvedModel = ANTHROPIC_MODEL_ALIASES[model] || model;
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: resolvedModel,
        max_tokens: MAX_TOKENS,
        system: systemPrompt,
        messages,
      }),
    });
    const data = (await res.json()) as any;
    if (!res.ok) throw new Error(data.error?.message || "Anthropic error");
    return { ok: true, text: data.content[0].text };
  } catch (e: any) {
    return { ok: false, text: `エラー: ${e.message}` };
  }
}

// 未対応プロバイダー用のスタブ
async function notImplemented(): Promise<CallResult> {
  return { ok: false, text: "エラー: このプロバイダーはPhase 1では未対応です" };
}

export const PROVIDERS: Record<string, Provider> = {
  openai: {
    models: ["gpt-4o", "gpt-4o-mini"],
    enabled: true,
    keyField: "OPENAI_API_KEY",
    call: callOpenAI,
  },
  anthropic: {
    models: ["claude-sonnet-4-6", "claude-haiku-4-5"],
    enabled: true,
    keyField: "ANTHROPIC_API_KEY",
    call: callAnthropic,
  },
  // 将来追加用（enabled: false、APIキー追加で有効化）
  grok: { models: ["grok-3"], enabled: false, keyField: "GROK_API_KEY", call: notImplemented },
  mistral: {
    models: ["mistral-large"],
    enabled: false,
    keyField: "MISTRAL_API_KEY",
    call: notImplemented,
  },
  perplexity: {
    models: ["sonar-pro"],
    enabled: false,
    keyField: "PERPLEXITY_API_KEY",
    call: notImplemented,
  },
};

// プロバイダー経由でAIを呼ぶ統一エントリポイント
export async function callProvider(
  env: Env,
  provider: string,
  model: string,
  messages: Message[],
  systemPrompt: string
): Promise<CallResult> {
  const p = PROVIDERS[provider];
  if (!p) return { ok: false, text: `エラー: 不明なプロバイダー "${provider}"` };
  if (!p.enabled) return { ok: false, text: `エラー: プロバイダー "${provider}" は無効です` };

  const apiKey = p.keyField ? (env[p.keyField] as string | undefined) : undefined;
  if (!apiKey) {
    return { ok: false, text: `エラー: ${provider} のAPIキーが設定されていません` };
  }
  return p.call(model, messages, systemPrompt, apiKey);
}
