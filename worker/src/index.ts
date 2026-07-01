// Agentic Inc. — Cloudflare Worker エントリポイント
// ルーティング・CORS・認証
import type { Env } from "./types";
import { CORS_HEADERS, json } from "./http";
import { publicDepartments } from "./departments";
import { handleChat } from "./chat";
import { handleMeeting } from "./meeting";
import { handleHrAssign } from "./hr";
import { getMemory, hashPassword, resetMemory } from "./memory";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // CORS プリフライト
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }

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
    if (body.password !== env.PASSWORD) {
      return json({ ok: false, error: "パスワードが違います" }, 401);
    }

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
  },
};
