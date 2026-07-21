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

// 入力バリデーションは validate.ts に集約している（このファイルは転送層のみ）。
