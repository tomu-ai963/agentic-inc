// セッショントークン認証（P1-3 / P1-4）
// キー: session:{HMAC-SHA-256(KEY_SALT, token)}  値: SessionData(JSON)  TTL: 3日
//
// トークンそのものは KV キーに使わず HMAC 導出値を使う。
// KV キー一覧が漏れても有効なトークンを復元できないようにするため（P1-4 と同趣旨）。
//
// 将来ユーザーごとの認証（マジックリンク・Supabase Auth 等）へ差し替える場合は、
// createSession / resolveSession の内部実装を置き換えればよい。
// resolveSession が返す user_id がそのままテナント境界（KV キーの名前空間）になる。
import type { Env } from "./types";

// memory TTL（3日）と揃える
export const SESSION_TTL = 60 * 60 * 24 * 3;

// 現状は共有パスワード1つのため固定値。複数ユーザー対応時は認証結果ごとに変わる。
const DEFAULT_USER_ID = "u1";

export interface SessionData {
  user_id: string;
  created_at: number; // epoch ms
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(buf as ArrayBuffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// HMAC-SHA-256(KEY_SALT, input) の hex を返す。KV キー導出の共通関数。
// 無ソルト SHA-256 と違い、KEY_SALT を知らない限りオフライン辞書攻撃で入力を復元できない。
export async function deriveKey(env: Env, input: string): Promise<string> {
  if (!env.KEY_SALT) {
    throw new Error("KEY_SALT secret が未設定です（wrangler secret put KEY_SALT）");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.KEY_SALT),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input));
  return toHex(sig);
}

async function sessionKvKey(env: Env, token: string): Promise<string> {
  return `session:${await deriveKey(env, token)}`;
}

// パスワード検証成功後に呼ぶ。ランダムトークンを発行し KV にセッションを保存する。
export async function createSession(
  env: Env
): Promise<{ token: string; expires_in: number }> {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32))); // 256bit
  const data: SessionData = { user_id: DEFAULT_USER_ID, created_at: Date.now() };
  await env.MEMORY.put(await sessionKvKey(env, token), JSON.stringify(data), {
    expirationTtl: SESSION_TTL,
  });
  return { token, expires_in: SESSION_TTL };
}

// トークンから user_id を解決する。無効・期限切れなら null。
export async function resolveSession(
  env: Env,
  token: string
): Promise<string | null> {
  const raw = await env.MEMORY.get(await sessionKvKey(env, token));
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as SessionData;
    return typeof data.user_id === "string" && data.user_id ? data.user_id : null;
  } catch {
    return null;
  }
}

// リクエストからトークンを取り出す。Authorization: Bearer を優先し、body.token も許容。
export function extractToken(request: Request, body: any): string | null {
  const authz = request.headers.get("Authorization");
  if (authz && authz.startsWith("Bearer ")) {
    const t = authz.slice("Bearer ".length).trim();
    if (t) return t;
  }
  if (typeof body?.token === "string" && body.token) return body.token;
  return null;
}
