// KVによる会話メモリ操作
// キー: memory:{user_id}:{dept_id}
// 値: Message[]（最新10件）  TTL: 3日間
//
// user_id はセッショントークンから解決された値（auth.ts）。
// パスワードローテーションしてもキーが変わらず、複数ユーザー対応時は
// user_id がそのままテナント境界になる。
import type { Env, Message } from "./types";
import { TEMPLATE_DEPARTMENTS } from "./departments";

const MEMORY_TTL = 60 * 60 * 24 * 3; // 3日間
const MEMORY_LIMIT = 10; // 直近10メッセージ

function memoryKey(userId: string, deptId: string): string {
  return `memory:${userId}:${deptId}`;
}

export async function getMemory(
  env: Env,
  userId: string,
  deptId: string
): Promise<Message[]> {
  const raw = await env.MEMORY.get(memoryKey(userId, deptId));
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
  userId: string,
  deptId: string,
  newMessages: Message[]
): Promise<Message[]> {
  const current = await getMemory(env, userId, deptId);
  const updated = [...current, ...newMessages].slice(-MEMORY_LIMIT);
  await env.MEMORY.put(memoryKey(userId, deptId), JSON.stringify(updated), {
    expirationTtl: MEMORY_TTL,
  });
  return updated;
}

// dept_id 指定でその部署のメモリを削除。省略時は全部署クリア。
export async function resetMemory(
  env: Env,
  userId: string,
  deptId?: string
): Promise<number> {
  if (deptId) {
    await env.MEMORY.delete(memoryKey(userId, deptId));
    return 1;
  }
  await Promise.all(
    TEMPLATE_DEPARTMENTS.map((d) => env.MEMORY.delete(memoryKey(userId, d.id)))
  );
  return TEMPLATE_DEPARTMENTS.length;
}
