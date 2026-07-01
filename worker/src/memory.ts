// KVによる会話メモリ操作
// キー: memory:{sha256(password)}:{dept_id}
// 値: Message[]（最新10件）  TTL: 3日間
import type { Env, Message } from "./types";
import { TEMPLATE_DEPARTMENTS } from "./departments";

const MEMORY_TTL = 60 * 60 * 24 * 3; // 3日間
const MEMORY_LIMIT = 10; // 直近10メッセージ

// パスワードを SHA-256 hex に変換（KVキーに生パスワードを使わない）
export async function hashPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function memoryKey(pwHash: string, deptId: string): string {
  return `memory:${pwHash}:${deptId}`;
}

export async function getMemory(
  env: Env,
  pwHash: string,
  deptId: string
): Promise<Message[]> {
  const raw = await env.MEMORY.get(memoryKey(pwHash, deptId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Message[]) : [];
  } catch {
    return [];
  }
}

// user/assistant のペアを追記し、最新 MEMORY_LIMIT 件に切り詰めて保存
export async function appendMemory(
  env: Env,
  pwHash: string,
  deptId: string,
  newMessages: Message[]
): Promise<Message[]> {
  const current = await getMemory(env, pwHash, deptId);
  const updated = [...current, ...newMessages].slice(-MEMORY_LIMIT);
  await env.MEMORY.put(memoryKey(pwHash, deptId), JSON.stringify(updated), {
    expirationTtl: MEMORY_TTL,
  });
  return updated;
}

// dept_id 指定でその部署のメモリを削除。省略時は全部署クリア。
export async function resetMemory(
  env: Env,
  pwHash: string,
  deptId?: string
): Promise<number> {
  if (deptId) {
    await env.MEMORY.delete(memoryKey(pwHash, deptId));
    return 1;
  }
  await Promise.all(
    TEMPLATE_DEPARTMENTS.map((d) => env.MEMORY.delete(memoryKey(pwHash, d.id)))
  );
  return TEMPLATE_DEPARTMENTS.length;
}
