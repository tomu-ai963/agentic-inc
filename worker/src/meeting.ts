// POST /meeting — 複数部署へ並列で同じ質問（統合なし・メモリなし）
import type { CallResult, Env } from "./types";
import { getDepartment } from "./departments";
import { callProvider, ERROR_TEXT } from "./providers";
import { json } from "./http";
import type { MeetingRequest } from "./validate";

export async function handleMeeting(req: MeetingRequest, env: Env): Promise<Response> {
  const { dept_ids, prompt, model } = req;

  // 各部署へ並列呼び出し（1つ落ちても他は返す）
  // model を指定した場合は全参加部署がそのモデルで回答する（未指定なら各部署のデフォルト）
  const settled = await Promise.allSettled(
    dept_ids.map(async (id): Promise<CallResult> => {
      const dept = getDepartment(id);
      if (!dept) return { ok: false, text: `不明な部署: ${id}` };
      return callProvider(env, dept, [{ role: "user", content: prompt }], model);
    })
  );

  const results: Record<string, CallResult> = {};
  dept_ids.forEach((id, i) => {
    const s = settled[i];
    if (s.status === "fulfilled") {
      results[id] = s.value;
      return;
    }
    // 想定外の例外。理由はログにだけ残し、ユーザーには汎用文言を返す（P2-6）
    console.error("[meeting] call rejected", { dept: id, reason: String(s.reason) });
    results[id] = { ok: false, text: ERROR_TEXT.provider };
  });

  return json({ ok: true, results });
}
