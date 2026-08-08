// AIプロバイダー抽象レイヤー
// LLM Council の callOpenAI / callAnthropic パターンを継承し、
// systemPrompt + 会話履歴(messages) を受け取れるよう拡張。
import type { CallResult, Department, Env, Message } from "./types";
import { getModel, maxTokensParamFor, modelsForProvider } from "./models";

// Department.max_tokens 未指定時の既定値。
// thinking が既定で有効なモデル（claude-opus-5 等）は思考トークンも max_tokens に含まれるため、
// 1500 だと本文が途中で切れることがある。max_tokens は上限であって予約ではなく、
// 課金は実際に生成された分だけなので、余裕を持たせても他モデルのコストには影響しない。
const DEFAULT_MAX_TOKENS = 4000;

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
    // 応答長のパラメータ名はモデルによって異なる（GPT-5系は max_completion_tokens）。
    // どちらを使うかは models.ts のモデル定義が持つので、ここにモデルIDは列挙しない。
    const body: Record<string, unknown> = {
      model,
      messages: [{ role: "system", content: systemPrompt }, ...messages],
    };
    body[maxTokensParamFor(model)] = maxTokens;

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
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
    // content は複数ブロックの配列で、順番も種類もモデルによって変わる。
    // extended thinking が既定で有効なモデル（claude-sonnet-5 / claude-opus-5 等）は
    // 先頭に type: "thinking" が入るため、位置ではなく type で判定する。
    const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
    const textBlocks = blocks.filter(
      (b) => b?.type === "text" && typeof b?.text === "string"
    );
    if (textBlocks.length === 0) {
      // 形状不一致は原因追跡が難しいので、来たブロックの種類だけログに残す（本文は載せない）
      const types = blocks
        .map((b) => (typeof b?.type === "string" ? b.type : "?"))
        .join(",");
      return providerFailure(
        "anthropic",
        model,
        res.status,
        `unexpected response shape (blocks: ${types || "none"})`
      );
    }
    return { ok: true, text: textBlocks.map((b) => b.text).join("") };
  } catch (e: any) {
    if (isTimeout(e)) {
      console.warn("[provider] timeout", { provider: "anthropic", model });
      return { ok: false, text: ERROR_TEXT.timeout };
    }
    return providerFailure("anthropic", model, null, e?.message);
  }
}

// OpenRouter 経由の共通呼び出し。
//
// OpenRouter は OpenAI 互換のリクエスト/レスポンス形式なので、エンドポイントと鍵を差し替えれば
// modelId を渡すだけで Grok / Mistral / Perplexity / Gemini を同じ経路で呼べる。
// 引数の並びは Provider.call と揃えてあり、PROVIDERS へそのまま差し込める。
// タイムアウト・エラー整形は他プロバイダーと同じ方針（汎用文言のみ返し、詳細はログ）。
async function callOpenRouter(
  model: string,
  messages: Message[],
  systemPrompt: string,
  apiKey: string,
  maxTokens: number
): Promise<CallResult> {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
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
      // OpenRouter は上流プロバイダーのエラーも error.message に載せてくる
      return providerFailure("openrouter", model, res.status, data?.error?.message);
    }
    // OpenAI互換形式では推論内容は message.reasoning という別フィールドに入り、
    // Anthropic のように content の中へ混ざらないので、content をそのまま読んでよい。
    // （choices は n を指定していないため常に1件）
    const message = data?.choices?.[0]?.message;
    const text = message?.content;
    if (typeof text !== "string") {
      // 将来 content の形が変わったときに一度で切り分けられるよう、
      // 実際に来たキーと型だけログに残す（本文は載せない）
      const keys =
        message && typeof message === "object" ? Object.keys(message).join(",") : "none";
      return providerFailure(
        "openrouter",
        model,
        res.status,
        `unexpected response shape (message keys: ${keys}, content type: ${typeof text})`
      );
    }
    return { ok: true, text };
  } catch (e: any) {
    if (isTimeout(e)) {
      console.warn("[provider] timeout", { provider: "openrouter", model });
      return { ok: false, text: ERROR_TEXT.timeout };
    }
    return providerFailure("openrouter", model, null, e?.message);
  }
}

// models は models.ts から導出する（宣言リストの二重管理を避ける・P2-4）。
export const PROVIDERS: Record<string, Provider> = {
  openai: {
    models: modelsForProvider("openai"),
    enabled: true,
    keyField: "OPENAI_API_KEY",
    call: callOpenAI,
  },
  anthropic: {
    models: modelsForProvider("anthropic"),
    enabled: true,
    keyField: "ANTHROPIC_API_KEY",
    call: callAnthropic,
  },
  // ここから下は OpenRouter 経由。プロバイダーは分けたまま（部署設定・表示の単位になる）、
  // 呼び出し関数とAPIキーだけを共通化している。
  grok: {
    models: modelsForProvider("grok"),
    enabled: true,
    keyField: "OPENROUTER_API_KEY",
    call: callOpenRouter,
  },
  mistral: {
    models: modelsForProvider("mistral"),
    enabled: true,
    keyField: "OPENROUTER_API_KEY",
    call: callOpenRouter,
  },
  perplexity: {
    models: modelsForProvider("perplexity"),
    enabled: true,
    keyField: "OPENROUTER_API_KEY",
    call: callOpenRouter,
  },
  gemini: {
    models: modelsForProvider("gemini"),
    enabled: true,
    keyField: "OPENROUTER_API_KEY",
    call: callOpenRouter,
  },
};

// プロバイダー経由でAIを呼ぶ統一エントリポイント。
// 部署定義（provider / model / system_prompt / max_tokens）をそのまま受け取る。
//
// requestedModel を渡すと、部署のデフォルトモデルをそのリクエストだけ上書きする。
// 値は models.ts のカタログで解決するため、部署の provider とは違うプロバイダーにも切り替わる。
// provider・model は（上書き時も）カタログ由来なので、ここでの不一致は設定不備。
// ユーザーには汎用文言を返し、詳細はログに残す。
export async function callProvider(
  env: Env,
  dept: Department,
  messages: Message[],
  requestedModel?: string
): Promise<CallResult> {
  let { provider, model } = dept;

  if (requestedModel) {
    const info = getModel(requestedModel);
    if (!info) {
      // validate.ts で弾いているはずの経路。ここに来たらカタログとの不整合。
      console.error("[provider] unknown model requested", { dept: dept.id, requestedModel });
      return { ok: false, text: ERROR_TEXT.unknownModel };
    }
    provider = info.provider;
    model = info.id;
  }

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
