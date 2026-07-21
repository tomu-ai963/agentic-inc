// CORS ヘッダーと JSON レスポンスヘルパー（LLM Council から継承）

// 許可オリジン（本番: GitHub Pages / 開発: localhost）。
// Origin ヘッダーと完全一致した場合のみエコーバックする。
export const ALLOWED_ORIGINS = [
  "https://tomu-ai963.github.io", // GitHub Pages 本番
  "http://localhost:8788",
  "http://localhost:8787",
  "http://localhost:8000",
  "http://127.0.0.1:8788",
  "http://127.0.0.1:8787",
  "http://127.0.0.1:8000",
  "http://127.0.0.1:5500", // VS Code Live Server 既定
];

// リクエストの Origin に応じた CORS ヘッダーを組み立てる。
// 許可リストに一致した Origin のみ Access-Control-Allow-Origin を付与する。
export function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

// 既存レスポンスに Origin 別の CORS ヘッダーを付与して返す（全レスポンス共通の後処理）。
export function withCors(res: Response, origin: string | null): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders(origin))) {
    headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ---- 入力バリデーション（コスト増幅攻撃対策・chat/meeting/hr で共用） ----

// prompt / role_description の最大文字数
export const MAX_TEXT_LENGTH = 8000;
// dept_ids の最大件数（= テンプレ部署数）
export const MAX_DEPT_IDS = 7;

// 必須テキスト入力（prompt / role_description）を検証する。
// 問題があればエラー Response を、正常なら null を返す。
export function validateText(value: unknown, field: string): Response | null {
  if (typeof value !== "string" || value.trim().length === 0) {
    return json({ ok: false, error: `${field} が必要です` }, 400);
  }
  if (value.length > MAX_TEXT_LENGTH) {
    return json(
      { ok: false, error: `${field} は ${MAX_TEXT_LENGTH} 文字以内で入力してください` },
      400
    );
  }
  return null;
}

// dept_ids を検証し、重複排除した配列を返す。
// 問題があれば { error: Response }、正常なら { ids: string[] } を返す。
export function validateDeptIds(
  deptIds: unknown
): { ids: string[] } | { error: Response } {
  if (!Array.isArray(deptIds) || deptIds.length === 0) {
    return { error: json({ ok: false, error: "dept_ids（配列）が必要です" }, 400) };
  }
  const ids = [...new Set(deptIds)];
  if (ids.length > MAX_DEPT_IDS) {
    return {
      error: json(
        { ok: false, error: `dept_ids は最大 ${MAX_DEPT_IDS} 件までです` },
        400
      ),
    };
  }
  return { ids };
}
