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

// 保持する直近メッセージ数。
// 履歴は user → assistant のペアで積まれるため偶数が自然だが、奇数にしても
// 壊れないよう trimHistory() で user 始まりに正規化する（P2-3）。
// user 始まりは Anthropic API の要求でもあり、崩れると呼び出しが失敗する。
const MEMORY_LIMIT = 10;

// 直近 MEMORY_LIMIT 件へ切り詰める。
// 切り詰めで先頭が assistant になると「user 始まりのペア列」という前提が崩れるため、
// 先頭の assistant を落として正規化する。
function trimHistory(messages: Message[]): Message[] {
  const trimmed = messages.slice(-MEMORY_LIMIT);
  while (trimmed.length > 0 && trimmed[0].role !== "user") {
    trimmed.shift();
  }
  return trimmed;
}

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

// user/assistant のペアを追記し、最新 MEMORY_LIMIT 件に切り詰めて保存。
//
// KV に CAS が無いため read-modify-write は原理的に last-write-wins で、
// 同じ部署へ並行送信すると片方の追記が失われる（P2-2・Phase 1 の既知の制約）。
// ここでは次の2点だけ行う:
//   1. read〜write の間に非同期処理を挟まない（LLM 呼び出しは呼び出し側で完了済み）
//   2. baseline（呼び出し側が LLM 呼び出し前に読んだ履歴）と読み直した現在値を比べ、
//      食い違っていれば競合として警告ログを残す
// 検知のみで防止はしない。恒久対応は Durable Objects 等での直列化が必要。
export async function appendMemory(
  env: Env,
  userId: string,
  deptId: string,
  newMessages: Message[],
  baseline?: Message[]
): Promise<Message[]> {
  const current = await getMemory(env, userId, deptId);

  if (baseline && !isSameHistory(baseline, current)) {
    console.warn("[memory] concurrent update detected", {
      dept: deptId,
      baseline_len: baseline.length,
      current_len: current.length,
    });
  }

  const updated = trimHistory([...current, ...newMessages]);
  await env.MEMORY.put(memoryKey(userId, deptId), JSON.stringify(updated), {
    expirationTtl: MEMORY_TTL,
  });
  return updated;
}

// 読み込み時点から履歴が変化していないか（件数と末尾の内容で判定）
function isSameHistory(a: Message[], b: Message[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const x = a[a.length - 1];
  const y = b[b.length - 1];
  return x.role === y.role && x.content === y.content;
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
