// 認証エンドポイントのレート制限・ブルートフォース対策
// キー: ratelimit:{HMAC-SHA-256(KEY_SALT, ip)}  値: 失敗回数  TTL: ウィンドウ秒数
//
// KV キーに生 IP を使わず KEY_SALT による HMAC 導出値を使う（P1-4）。
// KV キー一覧が漏れても IP を逆引きできない。
//
// 備考: Cloudflare Workers の Rate Limiting binding が使えるならそちらが望ましいが、
// 本プロジェクトでは wrangler.toml にバインディングが無いため、既存の MEMORY KV を
// 使った IP 単位カウンタ方式でフォールバックする。
// バインディング導入時は isRateLimited を env.RATE_LIMITER.limit() 呼び出しに差し替える。
import type { Env } from "./types";
import { deriveKey } from "./auth";

const RATE_LIMIT_MAX = 5; // 1ウィンドウあたりの認証失敗許容回数
const RATE_LIMIT_WINDOW = 60; // ウィンドウ長（秒）
const FAIL_DELAY_MS = 1000; // 認証失敗時の固定遅延

interface RateMeta {
  resetAt: number; // ウィンドウ終了時刻（epoch ms）
}

// クライアント IP を取得（Cloudflare 経由。ローカル dev では unknown にフォールバック）
export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

async function rateKey(env: Env, ip: string): Promise<string> {
  return `ratelimit:${await deriveKey(env, ip)}`;
}

// 現在ブロック中か（失敗回数が上限に達しているか）を判定
export async function isRateLimited(env: Env, ip: string): Promise<boolean> {
  const { value, metadata } = await env.MEMORY.getWithMetadata<RateMeta>(
    await rateKey(env, ip),
    "text"
  );
  if (!value || !metadata) return false;
  if (metadata.resetAt <= Date.now()) return false; // ウィンドウ期限切れ
  return (parseInt(value, 10) || 0) >= RATE_LIMIT_MAX;
}

// 認証失敗を記録（同一ウィンドウ内でカウントアップ、TTL は既存ウィンドウを維持）
export async function recordAuthFailure(env: Env, ip: string): Promise<void> {
  const key = await rateKey(env, ip);
  const now = Date.now();
  const { value, metadata } = await env.MEMORY.getWithMetadata<RateMeta>(key, "text");

  let count = 0;
  let resetAt = now + RATE_LIMIT_WINDOW * 1000;
  if (value && metadata && metadata.resetAt > now) {
    count = parseInt(value, 10) || 0;
    resetAt = metadata.resetAt; // 既存ウィンドウを継続
  }

  // KV の expirationTtl は最小 60 秒
  const ttl = Math.max(60, Math.ceil((resetAt - now) / 1000));
  await env.MEMORY.put(key, String(count + 1), {
    expirationTtl: ttl,
    metadata: { resetAt } satisfies RateMeta,
  });
}

// 認証成功時に失敗カウンタをクリア
export async function clearAuthFailures(env: Env, ip: string): Promise<void> {
  await env.MEMORY.delete(await rateKey(env, ip));
}

// 認証失敗時の固定遅延（タイミング攻撃・総当たりの速度低下）
export function fixedDelay(ms: number = FAIL_DELAY_MS): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
