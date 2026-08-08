// Agentic Inc. — Cloudflare Worker エントリポイント
// ルーティング・CORS・認証
import type { Env } from "./types";
import { corsHeaders, withCors, json } from "./http";
import { publicDepartments } from "./departments";
import { publicModels } from "./models";
import { handleChat } from "./chat";
import { handleMeeting } from "./meeting";
import { handleHrAssign } from "./hr";
import { getMemory, resetMemory } from "./memory";
import { createSession, resolveSession, extractToken } from "./auth";
import {
  isPlainObject,
  parseChatRequest,
  parseMeetingRequest,
  parseHrAssignRequest,
  parseHistoryRequest,
  parseResetMemoryRequest,
  parseVerifyRequest,
} from "./validate";
import {
  clientIp,
  isRateLimited,
  recordAuthFailure,
  clearAuthFailures,
  fixedDelay,
} from "./ratelimit";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");

    // CORS プリフライト
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(origin) });
    }

    // ルーティング結果に Origin 別の CORS ヘッダーを付与して返す
    return withCors(await handleRequest(request, env), origin);
  },
};

// POST /verify — パスワード照合とセッショントークン発行（LLM 呼び出しなし）
async function handleVerify(
  request: Request,
  body: Record<string, unknown>,
  env: Env
): Promise<Response> {
  const parsed = parseVerifyRequest(body);
  if ("error" in parsed) return parsed.error;

  // ブルートフォース対策：IP 単位のレート制限
  const ip = clientIp(request);
  if (await isRateLimited(env, ip)) {
    return json(
      { ok: false, error: "認証の試行回数が多すぎます。しばらくしてから再度お試しください。" },
      429
    );
  }

  if (parsed.value.password !== env.PASSWORD) {
    // 失敗を記録し、固定遅延を挟んでから返す（総当たりの速度を落とす）
    await recordAuthFailure(env, ip);
    await fixedDelay();
    return json({ ok: false, error: "パスワードが違います" }, 401);
  }

  // 認証成功：失敗カウンタをクリアし、セッショントークンを発行
  await clearAuthFailures(env, ip);
  const { token, expires_in } = await createSession(env);
  return json({ ok: true, token, expires_in });
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, ""); // 末尾スラッシュ除去

    // 認証不要：部署一覧
    if (request.method === "GET" && path === "/departments") {
      return json({ ok: true, departments: publicDepartments() });
    }

    // 認証不要：対応モデル一覧（/departments と同じく公開情報のみ）
    if (request.method === "GET" && path === "/models") {
      return json({ ok: true, models: publicModels() });
    }

    // ここから先は POST のみ
    if (request.method !== "POST") {
      return json({ ok: false, error: "Method Not Allowed" }, 405);
    }

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON" }, 400);
    }
    // 配列・文字列・null などトップレベルがオブジェクトでないボディを弾く（P2-1）
    if (!isPlainObject(raw)) {
      return json({ ok: false, error: "リクエストボディが不正です" }, 400);
    }
    const body = raw;

    // ログイン（パスワード → セッショントークン発行）
    if (path === "/verify") {
      return handleVerify(request, body, env);
    }

    // ここから先はセッショントークン必須。
    // 有効なトークンから user_id を解決し、各ハンドラへ渡す（user_id がテナント境界）。
    const token = extractToken(request, body);
    if (!token) {
      return json({ ok: false, error: "認証トークンが必要です" }, 401);
    }
    const userId = await resolveSession(env, token);
    if (!userId) {
      return json(
        { ok: false, error: "セッションが無効か期限切れです。再ログインしてください。" },
        401
      );
    }

    // 各ハンドラには検証済みの型付き値だけを渡す（P2-1）
    switch (path) {
      case "/chat": {
        const parsed = parseChatRequest(body);
        if ("error" in parsed) return parsed.error;
        return handleChat(parsed.value, env, userId);
      }
      case "/meeting": {
        const parsed = parseMeetingRequest(body);
        if ("error" in parsed) return parsed.error;
        return handleMeeting(parsed.value, env);
      }
      case "/hr-assign": {
        const parsed = parseHrAssignRequest(body);
        if ("error" in parsed) return parsed.error;
        return handleHrAssign(parsed.value, env);
      }
      case "/history": {
        const parsed = parseHistoryRequest(body);
        if ("error" in parsed) return parsed.error;
        const messages = await getMemory(env, userId, parsed.value.dept_id);
        return json({ ok: true, dept_id: parsed.value.dept_id, messages });
      }
      case "/reset-memory": {
        const parsed = parseResetMemoryRequest(body);
        if ("error" in parsed) return parsed.error;
        const cleared = await resetMemory(env, userId, parsed.value.dept_id);
        return json({ ok: true, cleared });
      }
      default:
        return json({ ok: false, error: `Not Found: ${path}` }, 404);
    }
}
