// AIプロバイダー抽象レイヤー
// LLM Council の callOpenAI / callAnthropic パターンを継承し、
// systemPrompt + 会話履歴(messages) を受け取れるよう拡張。
import type { CallResult, Department, Env, Message } from "./types";

// Department.max_tokens 未指定時の既定値
const DEFAULT_MAX_TOKENS = 1500;

// プロバイダー1回の呼び出しに許容する最大時間。
// これが無いと応答の無いプロバイダーに Worker の実行時間上限まで吊るされ、
// /meeting の並列実行では1部署のハングが全体の完了を止めてしまう。
const REQUEST_TIMEOUT_MS = 60_000;

// ユーザーに返すエラー文言。プロバイダー由来の生メッセージは含めない（P2-6）。
// 詳細は console 側にだけ残し、ここでは原因を推測させない汎用文言に丸める。
export const ERROR_TEXT = {
  timeout: "エラー: AIの応答が時間内に返りませんでした。時間をおいて再度お試しください。",
  provider: "エラー: AIの呼び出しに失敗しました。時間をおいて再度お試しください。",
  unknownProvider: "エラー: 部署の設定が正しくありません（プロバイダー未定義）",
  disabledProvider: "エラー: この部署のAIは現在利用できません",
  unknownModel: "エラー: 部署の設定が正しくありません（モデル未対応）",
  missingApiKey: "エラー: この部署のAIは現在利用できません（APIキー未設定）",
  notImplemented: "エラー: このプロバイダーはPhase 1では未対応です",
} as const;

// AbortSignal.timeout() による中断かを判定する。
// 中断理由は環境により TimeoutError / AbortError のいずれでも来るため両方を見る。
function isTimeout(e: any): boolean {
  return e?.name === "TimeoutError" || e?.name === "AbortError";
}

// プロバイダー呼び出しの失敗を記録し、ユーザーには汎用文言だけを返す（P2-6）。
// status / detail は運用時の調査用にログへ残す（wrangler tail で確認できる）。
function providerFailure(
  provider: string,
  model: string,
  status: number | null,
  detail: unknown
): CallResult {
  console.error("[provider] call failed", { provider, model, status, detail: String(detail) });
  return { ok: false, text: ERROR_TEXT.provider };
}

export interface Provider {
  models: string[];
  enabled: boolean;
  // APIキー名（Env のフィールド名）。null のプロバイダーは未対応。
  keyField: keyof Env | null;
  call: (
    model: string,
    messages: Message[],
    systemPrompt: string,
    apiKey: string,
    maxTokens: number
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
  apiKey: string,
  maxTokens: number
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
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = (await res.json()) as any;
    if (!res.ok) {
      return providerFailure("openai", model, res.status, data?.error?.message);
    }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string") {
      return providerFailure("openai", model, res.status, "unexpected response shape");
    }
    return { ok: true, text };
  } catch (e: any) {
    if (isTimeout(e)) {
      console.warn("[provider] timeout", { provider: "openai", model });
      return { ok: false, text: ERROR_TEXT.timeout };
    }
    return providerFailure("openai", model, null, e?.message);
  }
}

async function callAnthropic(
  model: string,
  messages: Message[],
  systemPrompt: string,
  apiKey: string,
  maxTokens: number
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
        max_tokens: maxTokens,
        system: systemPrompt,
        messages,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = (await res.json()) as any;
    if (!res.ok) {
      return providerFailure("anthropic", model, res.status, data?.error?.message);
    }
    const text = data?.content?.[0]?.text;
    if (typeof text !== "string") {
      return providerFailure("anthropic", model, res.status, "unexpected response shape");
    }
    return { ok: true, text };
  } catch (e: any) {
    if (isTimeout(e)) {
      console.warn("[provider] timeout", { provider: "anthropic", model });
      return { ok: false, text: ERROR_TEXT.timeout };
    }
    return providerFailure("anthropic", model, null, e?.message);
  }
}

// 未対応プロバイダー用のスタブ
async function notImplemented(): Promise<CallResult> {
  return { ok: false, text: ERROR_TEXT.notImplemented };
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

// プロバイダー経由でAIを呼ぶ統一エントリポイント。
// 部署定義（provider / model / system_prompt / max_tokens）をそのまま受け取る。
// provider・model は利用者入力ではなく部署設定由来なので、ここでの不一致は設定不備。
// ユーザーには汎用文言を返し、詳細はログに残す。
export async function callProvider(
  env: Env,
  dept: Department,
  messages: Message[]
): Promise<CallResult> {
  const { provider, model } = dept;

  const p = PROVIDERS[provider];
  if (!p) {
    console.error("[provider] unknown provider", { dept: dept.id, provider });
    return { ok: false, text: ERROR_TEXT.unknownProvider };
  }
  if (!p.enabled) {
    console.error("[provider] disabled provider", { dept: dept.id, provider });
    return { ok: false, text: ERROR_TEXT.disabledProvider };
  }
  // 宣言済みモデル以外は呼ばない（P2-4）。誤設定のまま課金される呼び出しを防ぐ。
  if (!p.models.includes(model)) {
    console.error("[provider] unsupported model", {
      dept: dept.id,
      provider,
      model,
      supported: p.models,
    });
    return { ok: false, text: ERROR_TEXT.unknownModel };
  }

  const apiKey = p.keyField ? (env[p.keyField] as string | undefined) : undefined;
  if (!apiKey) {
    console.error("[provider] missing api key", { dept: dept.id, provider });
    return { ok: false, text: ERROR_TEXT.missingApiKey };
  }

  const maxTokens = dept.max_tokens ?? DEFAULT_MAX_TOKENS;
  return p.call(model, messages, dept.system_prompt, apiKey, maxTokens);
}
