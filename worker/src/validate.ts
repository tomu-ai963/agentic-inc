// リクエストボディの検証と型付け（P2-1）
//
// 役割分担:
//   http.ts   … CORS / JSON レスポンスの組み立て（転送層）
//   validate.ts … 受け取ったボディの形を検証し、型の付いた値に変換する（入力層）
//
// 各ハンドラは parseXxxRequest() を通した検証済みの値だけを受け取るため、
// ハンドラ側で any を触らなくてよい。
// 文字数・件数の上限（コスト増幅攻撃対策・P0-2）もここに集約する。
import { json } from "./http";
import { getModel } from "./models";

// prompt / role_description の最大文字数
export const MAX_TEXT_LENGTH = 8000;
// dept_ids の最大件数（= テンプレ部署数）
export const MAX_DEPT_IDS = 7;

// 検証結果。エラー時はそのまま返せる Response を持つ。
export type Parsed<T> = { value: T } | { error: Response };

// ---- 検証済みリクエストの型 ----

export interface ChatRequest {
  dept_id: string;
  prompt: string;
  use_memory: boolean;
  // 省略時は部署のデフォルトモデルを使う
  model?: string;
}

export interface MeetingRequest {
  dept_ids: string[];
  prompt: string;
  // 省略時は各部署のデフォルトモデルを使う
  model?: string;
}

export interface HrAssignRequest {
  role_description: string;
}

export interface HistoryRequest {
  dept_id: string;
}

export interface ResetMemoryRequest {
  dept_id?: string; // 省略時は全部署クリア
}

export interface VerifyRequest {
  password: string;
}

// ---- 基本の検証ヘルパー ----

// JSON のトップレベルが素のオブジェクトか（配列・null・文字列などを弾く）
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function badRequest(message: string): Response {
  return json({ ok: false, error: message }, 400);
}

// 必須テキスト入力（prompt / role_description）を検証する。
// 問題があればエラー Response を、正常なら null を返す。
function validateText(value: unknown, field: string): Response | null {
  if (typeof value !== "string" || value.trim().length === 0) {
    return badRequest(`${field} が必要です`);
  }
  if (value.length > MAX_TEXT_LENGTH) {
    return badRequest(`${field} は ${MAX_TEXT_LENGTH} 文字以内で入力してください`);
  }
  return null;
}

// 必須の ID 文字列（dept_id）を検証する。
function validateId(value: unknown, field: string): Response | null {
  if (typeof value !== "string" || value.trim().length === 0) {
    return badRequest(`${field} が必要です`);
  }
  return null;
}

// model（任意）を検証する。指定された場合のみ、対応モデル一覧に載っているIDかを確認する。
// 未対応IDをここで弾くことで、部署設定由来でない利用者入力がプロバイダーに届かないようにする。
function validateModel(model: unknown): Parsed<string | undefined> {
  if (model === undefined) return { value: undefined };
  if (typeof model !== "string" || model.trim().length === 0) {
    return { error: badRequest("model は文字列で指定してください") };
  }
  if (!getModel(model)) {
    return { error: badRequest("指定されたモデルには対応していません") };
  }
  return { value: model };
}

// dept_ids を検証し、重複排除した配列を返す。
function validateDeptIds(deptIds: unknown): Parsed<string[]> {
  if (!Array.isArray(deptIds) || deptIds.length === 0) {
    return { error: badRequest("dept_ids（配列）が必要です") };
  }
  if (!deptIds.every((id) => typeof id === "string" && id.trim().length > 0)) {
    return { error: badRequest("dept_ids は文字列の配列で指定してください") };
  }
  const ids = [...new Set(deptIds as string[])];
  if (ids.length > MAX_DEPT_IDS) {
    return { error: badRequest(`dept_ids は最大 ${MAX_DEPT_IDS} 件までです`) };
  }
  return { value: ids };
}

// ---- エンドポイントごとのパーサー ----

export function parseChatRequest(body: Record<string, unknown>): Parsed<ChatRequest> {
  const idError = validateId(body.dept_id, "dept_id");
  if (idError) return { error: idError };

  const promptError = validateText(body.prompt, "prompt");
  if (promptError) return { error: promptError };

  // 未指定なら会話メモリを使う（従来の既定値）
  if (body.use_memory !== undefined && typeof body.use_memory !== "boolean") {
    return { error: badRequest("use_memory は true / false で指定してください") };
  }

  const model = validateModel(body.model);
  if ("error" in model) return { error: model.error };

  return {
    value: {
      dept_id: body.dept_id as string,
      prompt: body.prompt as string,
      use_memory: body.use_memory === undefined ? true : (body.use_memory as boolean),
      model: model.value,
    },
  };
}

export function parseMeetingRequest(body: Record<string, unknown>): Parsed<MeetingRequest> {
  const promptError = validateText(body.prompt, "prompt");
  if (promptError) return { error: promptError };

  const ids = validateDeptIds(body.dept_ids);
  if ("error" in ids) return { error: ids.error };

  const model = validateModel(body.model);
  if ("error" in model) return { error: model.error };

  return { value: { dept_ids: ids.value, prompt: body.prompt as string, model: model.value } };
}

export function parseHrAssignRequest(body: Record<string, unknown>): Parsed<HrAssignRequest> {
  const roleError = validateText(body.role_description, "role_description");
  if (roleError) return { error: roleError };
  return { value: { role_description: body.role_description as string } };
}

export function parseHistoryRequest(body: Record<string, unknown>): Parsed<HistoryRequest> {
  const idError = validateId(body.dept_id, "dept_id");
  if (idError) return { error: idError };
  return { value: { dept_id: body.dept_id as string } };
}

export function parseResetMemoryRequest(
  body: Record<string, unknown>
): Parsed<ResetMemoryRequest> {
  // dept_id は任意。指定する場合のみ文字列であることを求める。
  if (body.dept_id === undefined) return { value: {} };
  const idError = validateId(body.dept_id, "dept_id");
  if (idError) return { error: idError };
  return { value: { dept_id: body.dept_id as string } };
}

export function parseVerifyRequest(body: Record<string, unknown>): Parsed<VerifyRequest> {
  if (typeof body.password !== "string" || body.password.length === 0) {
    return { error: badRequest("password が必要です") };
  }
  return { value: { password: body.password } };
}
