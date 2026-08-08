// POST /chat — 特定部署とチャット（会話メモリ付き）
import type { Env, Message } from "./types";
import { getDepartment } from "./departments";
import { callProvider } from "./providers";
import { appendMemory, getMemory } from "./memory";
import { json } from "./http";
import type { ChatRequest } from "./validate";

export async function handleChat(
  req: ChatRequest,
  env: Env,
  userId: string
): Promise<Response> {
  const { dept_id, prompt, use_memory, model } = req;

  const dept = getDepartment(dept_id);
  if (!dept) {
    return json({ ok: false, error: `不明な部署: ${dept_id}` }, 404);
  }

  // メモリ読み込み（履歴 + 今回の発話）
  const history: Message[] = use_memory ? await getMemory(env, userId, dept_id) : [];
  const userMessage: Message = { role: "user", content: prompt };
  const messages = [...history, userMessage];

  // model 未指定なら部署のデフォルトモデルが使われる
  const result = await callProvider(env, dept, messages, model);

  if (!result.ok) {
    return json({ ok: false, error: result.text, dept_id }, 502);
  }

  // 成功時のみメモリに追記
  let memoryCount = history.length + 1;
  if (use_memory) {
    // history は LLM 呼び出し前に読んだ値。書き込み直前の再読み込みと比較して
    // 並行更新を検知するための baseline として渡す（P2-2）。
    const updated = await appendMemory(
      env,
      userId,
      dept_id,
      [userMessage, { role: "assistant", content: result.text }],
      history
    );
    memoryCount = updated.length;
  }

  return json({
    ok: true,
    text: result.text,
    dept_id,
    model: model ?? dept.model, // 実際に使われたモデル（フロントの表示確認用）
    memory_count: memoryCount,
  });
}
