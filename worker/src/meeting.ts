// POST /meeting — 複数部署へ並列で同じ質問（統合なし・メモリなし）
import type { CallResult, Env } from "./types";
import { getDepartment } from "./departments";
import { callProvider } from "./providers";
import { json } from "./http";

export async function handleMeeting(body: any, env: Env): Promise<Response> {
  const { dept_ids, prompt } = body;

  if (!Array.isArray(dept_ids) || dept_ids.length === 0 || !prompt) {
    return json({ ok: false, error: "dept_ids（配列）と prompt が必要です" }, 400);
  }

  // 各部署へ並列呼び出し（1つ落ちても他は返す）
  const settled = await Promise.allSettled(
    dept_ids.map(async (id: string): Promise<CallResult> => {
      const dept = getDepartment(id);
      if (!dept) return { ok: false, text: `不明な部署: ${id}` };
      return callProvider(env, dept.provider, dept.model, [{ role: "user", content: prompt }], dept.system_prompt);
    })
  );

  const results: Record<string, CallResult> = {};
  dept_ids.forEach((id: string, i: number) => {
    const s = settled[i];
    results[id] =
      s.status === "fulfilled"
        ? s.value
        : { ok: false, text: `エラー: ${String(s.reason)}` };
  });

  return json({ ok: true, results });
}
