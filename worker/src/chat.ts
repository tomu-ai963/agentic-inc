// POST /chat — 特定部署とチャット（会話メモリ付き）
import type { Env, Message } from "./types";
import { getDepartment } from "./departments";
import { callProvider } from "./providers";
import { appendMemory, getMemory, hashPassword } from "./memory";
import { json, validateText } from "./http";

export async function handleChat(body: any, env: Env): Promise<Response> {
  const { dept_id, prompt, use_memory = true } = body;

  if (!dept_id) {
    return json({ ok: false, error: "dept_id が必要です" }, 400);
  }

  // 入力バリデーション（コスト増幅攻撃対策）
  const promptError = validateText(prompt, "prompt");
  if (promptError) return promptError;

  const dept = getDepartment(dept_id);
  if (!dept) {
    return json({ ok: false, error: `不明な部署: ${dept_id}` }, 404);
  }

  const pwHash = await hashPassword(body.password);

  // メモリ読み込み（履歴 + 今回の発話）
  const history: Message[] = use_memory ? await getMemory(env, pwHash, dept_id) : [];
  const userMessage: Message = { role: "user", content: prompt };
  const messages = [...history, userMessage];

  const result = await callProvider(
    env,
    dept.provider,
    dept.model,
    messages,
    dept.system_prompt
  );

  if (!result.ok) {
    return json({ ok: false, error: result.text, dept_id }, 502);
  }

  // 成功時のみメモリに追記
  let memoryCount = history.length + 1;
  if (use_memory) {
    const updated = await appendMemory(env, pwHash, dept_id, [
      userMessage,
      { role: "assistant", content: result.text },
    ]);
    memoryCount = updated.length;
  }

  return json({ ok: true, text: result.text, dept_id, memory_count: memoryCount });
}
