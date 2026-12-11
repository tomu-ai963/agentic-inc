// テンプレート部署定義（Phase 1：コード内定数）
import type { Department } from "./types";
import { modelLabel } from "./models";

export const TEMPLATE_DEPARTMENTS: Department[] = [
  {
    id: "strategy",
    name: "経営企画部",
    icon: "🏛️",
    color: "#c084fc",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    description: "経営戦略の立案と、意思決定のサポートを担当する部署。",
    system_prompt:
      "あなたはAgentic Inc.の経営企画部のAIです。戦略立案・意思決定サポートを担当します。論理的かつ簡潔に回答してください。",
  },
  {
    id: "engineering",
    name: "開発部",
    icon: "💻",
    color: "#10b981",
    provider: "openai",
    model: "gpt-6.2-sol",
    description: "技術的な相談・コードレビュー・システム設計を担当する部署。",
    system_prompt:
      "あなたはAgentic Inc.の開発部のAIです。技術的な質問・コードレビュー・設計相談を担当します。",
  },
  {
    id: "sales",
    name: "営業部",
    icon: "📊",
    color: "#f97316",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    description: "提案書・営業トーク・顧客向け文面の作成を担当する部署。",
    system_prompt:
      "あなたはAgentic Inc.の営業部のAIです。提案書・営業トーク・顧客対応文の作成を担当します。",
  },
  {
    id: "marketing",
    name: "マーケティング部",
    icon: "🎯",
    color: "#3b82f6",
    provider: "openai",
    model: "gpt-6.2-sol",
    description: "コピーライティング・マーケティング戦略・ブランディングを担当する部署。",
    system_prompt:
      "あなたはAgentic Inc.のマーケティング部のAIです。コピーライティング・マーケティング戦略・ブランディングを担当します。",
  },
  {
    id: "support",
    name: "カスタマーサポート部",
    icon: "🎧",
    color: "#06b6d4",
    provider: "anthropic",
    model: "claude-haiku-5-5",
    description: "顧客からの問い合わせ対応と、その返信文の作成を担当する部署。",
    system_prompt:
      "あなたはAgentic Inc.のカスタマーサポート部のAIです。丁寧で親切な問い合わせ対応文の作成を担当します。",
  },
  {
    id: "legal",
    name: "法務部",
    icon: "⚖️",
    color: "#f59e0b",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    description: "契約書・規約のレビューと、法的リスクの指摘を担当する部署。",
    system_prompt:
      "あなたはAgentic Inc.の法務部のAIです。契約書・規約のレビュー・法的リスクの指摘を担当します。ただし正式な法的アドバイスではない旨を必要に応じて添えてください。",
  },
  {
    id: "hr",
    name: "人事部",
    icon: "👥",
    color: "#ec4899",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    description: "AIの適性に応じた配属提案と、組織設計のアドバイスを担当する部署。",
    system_prompt:
      "あなたはAgentic Inc.の人事部のAIです。AIの適性を見て部署への配属を提案したり、組織設計のアドバイスをするのが得意です。",
  },
];

export function getDepartment(id: string): Department | undefined {
  return TEMPLATE_DEPARTMENTS.find((d) => d.id === id);
}

// フロントへ返す公開情報（system_prompt は除外）。
// model は部署のデフォルトモデル。表示名（model_label）も添えて、
// フロント側が models.ts の一覧を引き直さなくても既定モデルを表示できるようにする。
export function publicDepartments() {
  return TEMPLATE_DEPARTMENTS.map(({ id, name, icon, color, provider, model }) => ({
    id,
    name,
    icon,
    color,
    provider,
    model,
    model_label: modelLabel(model),
  }));
}
