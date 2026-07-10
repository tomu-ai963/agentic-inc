// CORS ヘッダーと JSON レスポンスヘルパー（LLM Council から継承）

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// ---- 入力バリデーション（コスト増幅攻撃対策・chat/meeting/hr で共用） ----

// prompt / role_description の最大文字数
export const MAX_TEXT_LENGTH = 8000;
// dept_ids の最大件数（= テンプレ部署数）
export const MAX_DEPT_IDS = 7;

// 必須テキスト入力（prompt / role_description）を検証する。
// 問題があればエラー Response を、正常なら null を返す。
export function validateText(value: unknown, field: string): Response | null {
  if (typeof value !== "string" || value.trim().length === 0) {
    return json({ ok: false, error: `${field} が必要です` }, 400);
  }
  if (value.length > MAX_TEXT_LENGTH) {
    return json(
      { ok: false, error: `${field} は ${MAX_TEXT_LENGTH} 文字以内で入力してください` },
      400
    );
  }
  return null;
}

// dept_ids を検証し、重複排除した配列を返す。
// 問題があれば { error: Response }、正常なら { ids: string[] } を返す。
export function validateDeptIds(
  deptIds: unknown
): { ids: string[] } | { error: Response } {
  if (!Array.isArray(deptIds) || deptIds.length === 0) {
    return { error: json({ ok: false, error: "dept_ids（配列）が必要です" }, 400) };
  }
  const ids = [...new Set(deptIds)];
  if (ids.length > MAX_DEPT_IDS) {
    return {
      error: json(
        { ok: false, error: `dept_ids は最大 ${MAX_DEPT_IDS} 件までです` },
        400
      ),
    };
  }
  return { ids };
}
