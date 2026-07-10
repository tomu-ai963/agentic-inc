// Agentic Inc. — Cloudflare Worker エントリポイント
// ルーティング・CORS・認証
import type { Env } from "./types";
import { corsHeaders, withCors, json } from "./http";
import { publicDepartments } from "./departments";
import { handleChat } from "./chat";
import { handleMeeting } from "./meeting";
import { handleHrAssign } from "./hr";
import { getMemory, hashPassword, resetMemory } from "./memory";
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

async function handleRequest(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, ""); // 末尾スラッシュ除去

    // 認証不要：部署一覧
    if (request.method === "GET" && path === "/departments") {
      return json({ ok: true, departments: publicDepartments() });
    }

    // ここから先は POST のみ
    if (request.method !== "POST") {
      return json({ ok: false, error: "Method Not Allowed" }, 405);
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON" }, 400);
    }

    // パスワード認証（共有パスワード方式）
    if (!body.password) {
      return json({ ok: false, error: "password が必要です" }, 400);
    }

    // ブルートフォース対策：IP 単位のレート制限
    const ip = clientIp(request);
    if (await isRateLimited(env, ip)) {
      return json(
        { ok: false, error: "認証の試行回数が多すぎます。しばらくしてから再度お試しください。" },
        429
      );
    }

    if (body.password !== env.PASSWORD) {
      // 失敗を記録し、固定遅延を挟んでから返す（総当たりの速度を落とす）
      await recordAuthFailure(env, ip);
      await fixedDelay();
      return json({ ok: false, error: "パスワードが違います" }, 401);
    }

    // 認証成功：失敗カウンタをクリア
    await clearAuthFailures(env, ip);

    switch (path) {
      case "/chat":
        return handleChat(body, env);
      case "/meeting":
        return handleMeeting(body, env);
      case "/hr-assign":
        return handleHrAssign(body, env);
      case "/history": {
        if (!body.dept_id) {
          return json({ ok: false, error: "dept_id が必要です" }, 400);
        }
        const pwHash = await hashPassword(body.password);
        const messages = await getMemory(env, pwHash, body.dept_id);
        return json({ ok: true, dept_id: body.dept_id, messages });
      }
      case "/reset-memory": {
        const pwHash = await hashPassword(body.password);
        const cleared = await resetMemory(env, pwHash, body.dept_id);
        return json({ ok: true, cleared });
      }
      default:
        return json({ ok: false, error: `Not Found: ${path}` }, 404);
    }
}
