// POST /meeting — 複数部署へ並列で同じ質問（統合なし・メモリなし）
import type { CallResult, Env } from "./types";
import { getDepartment } from "./departments";
import { callProvider } from "./providers";
import { json, validateText, validateDeptIds } from "./http";

export async function handleMeeting(body: any, env: Env): Promise<Response> {
  const { dept_ids, prompt } = body;

  // 入力バリデーション（コスト増幅攻撃対策）
  const promptError = validateText(prompt, "prompt");
  if (promptError) return promptError;

  const deptResult = validateDeptIds(dept_ids);
  if ("error" in deptResult) return deptResult.error;
  const ids = deptResult.ids;

  // 各部署へ並列呼び出し（1つ落ちても他は返す）
  const settled = await Promise.allSettled(
    ids.map(async (id: string): Promise<CallResult> => {
      const dept = getDepartment(id);
      if (!dept) return { ok: false, text: `不明な部署: ${id}` };
      return callProvider(env, dept.provider, dept.model, [{ role: "user", content: prompt }], dept.system_prompt);
    })
  );

  const results: Record<string, CallResult> = {};
  ids.forEach((id: string, i: number) => {
    const s = settled[i];
    results[id] =
      s.status === "fulfilled"
        ? s.value
        : { ok: false, text: `エラー: ${String(s.reason)}` };
  });

  return json({ ok: true, results });
}
