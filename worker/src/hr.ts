// POST /hr-assign — 人事部AIが採用したい役割の配属先を提案
import type { Env } from "./types";
import { getDepartment, TEMPLATE_DEPARTMENTS } from "./departments";
import { callProvider } from "./providers";
import { json, validateText } from "./http";

export async function handleHrAssign(body: any, env: Env): Promise<Response> {
  const { role_description } = body;

  // 入力バリデーション（コスト増幅攻撃対策）
  const roleError = validateText(role_description, "role_description");
  if (roleError) return roleError;

  const hr = getDepartment("hr");
  if (!hr) {
    return json({ ok: false, error: "人事部が見つかりません" }, 500);
  }

  // 既存部署の一覧を人事部AIに渡し、配属 or 新部署作成を提案させる
  const deptList = TEMPLATE_DEPARTMENTS.map(
    (d) => `- ${d.name}（id: ${d.id}）：${d.system_prompt}`
  ).join("\n");

  const prompt = `以下は当社の既存部署一覧です。\n\n${deptList}\n\n採用したいAIの役割：「${role_description}」\n\nこの役割のAIを、上記の既存部署のどこに配属すべきか、または新しい部署を作るべきかを提案してください。理由も簡潔に添えてください。`;

  const result = await callProvider(
    env,
    hr.provider,
    hr.model,
    [{ role: "user", content: prompt }],
    hr.system_prompt
  );

  if (!result.ok) {
    return json({ ok: false, error: result.text }, 502);
  }

  return json({ ok: true, text: result.text });
}
