// OpenRouter 経由の呼び出しと、モデル切り替え（部署デフォルトの上書き）の検証
//
//   GET /models      … 対応モデル一覧が返る
//   OpenRouter       … Grok / Mistral / Perplexity / Gemini が OpenRouter のエンドポイントへ行く
//   モデル切り替え   … model 未指定なら部署のデフォルト、指定時はそれで上書きされる
//   回帰防止         … Anthropic / OpenAI の既存経路が変わっていない
//   エラー整形       … OpenRouter でも生エラーが漏れない（P2-6 と同じ方針）
//
// モックはパスで経路を判別する（worker-harness.js の patchProviders 参照）:
//   /v1/chat/completions      … OpenAI 直接
//   /v1/messages              … Anthropic 直接
//   /api/v1/chat/completions  … OpenRouter 経由
const { check, section, report } = require("../lib/check");
const { createMockProvider } = require("./mock-provider");
const H = require("../lib/worker-harness");

const PORT = 8797;
const OPENROUTER_PATH = "/api/v1/chat/completions";
const OPENAI_PATH = "/v1/chat/completions";
const ANTHROPIC_PATH = "/v1/messages";

let TOKEN = "";
let BASE = "";

async function post(p, body) {
  const res = await fetch(BASE + p, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(TOKEN ? { Authorization: "Bearer " + TOKEN } : {}) },
    body: JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

async function get(p) {
  const res = await fetch(BASE + p);
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

// 直近のリクエストが通ったパスと model を返す
function lastCall(mock) {
  return mock.requests[mock.requests.length - 1];
}

async function run() {
  H.installCleanup();
  const mock = createMockProvider(8901);
  await mock.start();

  H.patchProviders(mock.base);

  let worker;
  try {
    worker = await H.startWorker(PORT);
    BASE = worker.base;
    TOKEN = (await post("/verify", { password: "testpass123" })).data?.token || "";
    if (!TOKEN) throw new Error("トークン取得に失敗");

    section("GET /models: 対応モデル一覧");
    {
      const r = await get("/models");
      check("200 が返る", r.status === 200 && r.data.ok === true, JSON.stringify(r).slice(0, 120));

      const models = r.data.models || [];
      check("配列で返る", Array.isArray(models) && models.length > 0, `件数=${models.length}`);
      check("id / label / vendor / provider が揃っている",
        models.every((m) => m.id && m.label && m.vendor && m.provider),
        JSON.stringify(models[0]));

      const providers = [...new Set(models.map((m) => m.provider))].sort();
      for (const p of ["anthropic", "openai", "grok", "mistral", "perplexity", "gemini"]) {
        check(`${p} のモデルが含まれる`, providers.includes(p), providers.join(","));
      }

      const ids = models.map((m) => m.id);
      check("OpenRouter経由のIDが vendor/model 形式",
        ids.filter((id) => ["grok", "mistral", "perplexity", "gemini"]
          .includes(models.find((m) => m.id === id).provider))
          .every((id) => id.includes("/")),
        JSON.stringify(ids));
      check("Anthropic/OpenAI のIDはネイティブ形式（/ を含まない）",
        ids.filter((id) => ["anthropic", "openai"]
          .includes(models.find((m) => m.id === id).provider))
          .every((id) => !id.includes("/")),
        JSON.stringify(ids));

      const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
      check("モデルIDが重複していない", dup.length === 0, JSON.stringify(dup));
    }

    section("GET /departments: 既定モデルの表示名");
    {
      const r = await get("/departments");
      const depts = r.data.departments || [];
      check("model_label が付与される",
        depts.every((d) => typeof d.model_label === "string" && d.model_label.length > 0),
        JSON.stringify(depts[0]));
      check("system_prompt は含まれない",
        depts.every((d) => d.system_prompt === undefined), JSON.stringify(depts[0]));
    }

    section("回帰防止: model 未指定なら部署のデフォルトを使う");
    {
      mock.clear();
      const r = await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false });
      const call = lastCall(mock);
      check("成功する", r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 120));
      check("OpenAI 直接の経路を通る", call.url === OPENAI_PATH, call.url);
      check("部署の既定モデル(gpt-4o)が使われる", call.body.model === "gpt-4o", String(call.body.model));
      check("応答に使用モデルが載る", r.data.model === "gpt-4o", String(r.data.model));

      mock.clear();
      await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false });
      check("Anthropic 部署は Anthropic 直接の経路のまま",
        lastCall(mock).url === ANTHROPIC_PATH, lastCall(mock).url);
      check("Anthropic の既定モデルが使われる",
        lastCall(mock).body.model === "claude-sonnet-4-6", String(lastCall(mock).body.model));
    }

    section("OpenRouter 経由の呼び出し");
    {
      const cases = [
        ["Grok", "x-ai/grok-4.5"],
        ["Mistral", "mistralai/mistral-large-2512"],
        ["Perplexity", "perplexity/sonar-pro"],
        ["Gemini", "google/gemini-3.6-flash"],
      ];
      for (const [name, id] of cases) {
        mock.clear();
        const r = await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: id });
        const call = lastCall(mock);
        check(`${name}: 成功する`, r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 120));
        check(`${name}: OpenRouter のエンドポイントへ行く`, call.url === OPENROUTER_PATH, call.url);
        check(`${name}: modelId がそのまま渡る`, call.body.model === id, String(call.body.model));
      }

      // OpenAI互換のリクエスト形式になっているか（system + 会話履歴 + max_tokens）
      mock.clear();
      await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: "x-ai/grok-4.5" });
      const body = lastCall(mock).body;
      check("system メッセージが先頭に入る",
        body.messages[0].role === "system" && body.messages[0].content.includes("開発部"),
        JSON.stringify(body.messages[0]).slice(0, 150));
      check("ユーザー発話が続く",
        body.messages[1].role === "user" && body.messages[1].content === "ping",
        JSON.stringify(body.messages[1]));
      check("max_tokens に既定値4000が渡る", body.max_tokens === 4000, String(body.max_tokens));
    }

    section("モデル切り替え: 部署のプロバイダーを跨いで上書きできる");
    {
      // Anthropic 部署 → OpenRouter経由モデル
      mock.clear();
      const a = await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false, model: "google/gemini-3.1-pro-preview" });
      check("Anthropic部署でも OpenRouter へ切り替わる",
        lastCall(mock).url === OPENROUTER_PATH, lastCall(mock).url);
      check("応答に上書き後のモデルが載る",
        a.data.model === "google/gemini-3.1-pro-preview", String(a.data.model));

      // OpenRouter経由の部署設定は無いので、逆方向は OpenAI モデルへの切り替えで確認
      mock.clear();
      await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false, model: "gpt-4o-mini" });
      check("OpenAI モデルへも切り替わる", lastCall(mock).url === OPENAI_PATH, lastCall(mock).url);
      check("切り替え後のモデルIDが渡る",
        lastCall(mock).body.model === "gpt-4o-mini", String(lastCall(mock).body.model));
    }

    section("モデル切り替え: /meeting");
    {
      mock.clear();
      const r = await post("/meeting", {
        dept_ids: ["strategy", "engineering"],
        prompt: "議題",
        model: "x-ai/grok-4.5",
      });
      check("両部署とも成功する",
        r.data.results.strategy.ok && r.data.results.engineering.ok,
        JSON.stringify(r.data).slice(0, 200));
      check("2件とも OpenRouter を通る",
        mock.requests.length === 2 && mock.requests.every((q) => q.url === OPENROUTER_PATH),
        JSON.stringify(mock.requests.map((q) => q.url)));
      check("2件とも指定モデルを使う",
        mock.requests.every((q) => q.body.model === "x-ai/grok-4.5"),
        JSON.stringify(mock.requests.map((q) => q.body.model)));

      mock.clear();
      await post("/meeting", { dept_ids: ["strategy", "engineering"], prompt: "議題" });
      check("model 未指定なら各部署のデフォルトのまま",
        mock.requests.some((q) => q.url === ANTHROPIC_PATH) &&
        mock.requests.some((q) => q.url === OPENAI_PATH),
        JSON.stringify(mock.requests.map((q) => q.url)));
    }

    section("未対応モデルは 400 で弾く（プロバイダーを呼ばない）");
    {
      const cases = [
        ["カタログに無いID", { dept_id: "engineering", prompt: "x", model: "gpt-9-ultra" }],
        ["OpenRouter形式だが未登録", { dept_id: "engineering", prompt: "x", model: "x-ai/grok-99" }],
        ["数値", { dept_id: "engineering", prompt: "x", model: 123 }],
        ["空文字", { dept_id: "engineering", prompt: "x", model: "  " }],
        ["配列", { dept_id: "engineering", prompt: "x", model: ["gpt-4o"] }],
      ];
      for (const [name, body] of cases) {
        mock.clear();
        const r = await post("/chat", body);
        check(`400が返る: ${name}`, r.status === 400, `status=${r.status} ${JSON.stringify(r.data)}`);
        check(`プロバイダーを呼ばない: ${name}`, mock.requests.length === 0, JSON.stringify(mock.requests));
      }

      mock.clear();
      const m = await post("/meeting", { dept_ids: ["strategy"], prompt: "x", model: "unknown-model" });
      check("/meeting でも 400 で弾く", m.status === 400, JSON.stringify(m.data));
      check("/meeting でもプロバイダーを呼ばない", mock.requests.length === 0);
    }

    section("OpenRouter のエラーを生で返さない（P2-6 と同じ方針）");
    {
      mock.setMode("error401");
      const r = await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: "x-ai/grok-4.5" });
      const s = JSON.stringify(r.data);
      check("502 が返る", r.status === 502, s);
      check("APIキー断片が漏れない", !s.includes("sk-proj"), s);
      check("プロバイダー文言が漏れない", !s.includes("Incorrect API key"), s);
      check("汎用文言になっている", String(r.data.error).includes("AIの呼び出しに失敗しました"), s);

      mock.setMode("badshape");
      const b = await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: "x-ai/grok-4.5" });
      check("想定外の応答形状でも汎用エラー（例外にしない）",
        b.status === 502 && String(b.data.error).includes("AIの呼び出しに失敗しました"),
        JSON.stringify(b.data));
      mock.setMode("ok");
    }

    section("会話メモリは切り替えの影響を受けない");
    {
      await post("/reset-memory", { dept_id: "legal" });
      const r1 = await post("/chat", { dept_id: "legal", prompt: "hello", use_memory: true, model: "x-ai/grok-4.5" });
      check("切り替え時もメモリに積まれる", r1.data.memory_count === 2, JSON.stringify(r1.data));

      const r2 = await post("/chat", { dept_id: "legal", prompt: "again", use_memory: true });
      check("既定モデルに戻しても履歴が続く", r2.data.memory_count === 4, JSON.stringify(r2.data));

      const hist = (await post("/history", { dept_id: "legal" })).data.messages;
      check("履歴が4件", hist.length === 4, `件数=${hist.length}`);
      check("先頭が user", hist[0].role === "user", hist.map((m) => m.role[0]).join(""));
      await post("/reset-memory", { dept_id: "legal" });
    }
  } finally {
    H.stopWorker(worker);
    await mock.stop();
    H.restoreProviders();
    H.restoreFiles();
  }

  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
