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
const path = require("path");
const { check, section, report } = require("../lib/check");
const { createMockProvider, THINKING_TEXT, TEXT_SUFFIX } = require("./mock-provider");
const H = require("../lib/worker-harness");

const PORT = 8797;
const DEPARTMENTS_TS = path.join(H.WORKER_DIR, "src", "departments.ts");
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
  // 部署側の max_tokens 指定が、出し分け後のパラメータ名に載るかを見るため
  // sales にだけ max_tokens を明示する（api.test.js と同じ手法）
  H.patchFile(DEPARTMENTS_TS, (s) =>
    s.replace(
      /(id: "sales",[\s\S]*?model: "claude-sonnet-5-5",)/,
      "$1\n    max_tokens: 256,"
    )
  );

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
      check("部署の既定モデル(gpt-6.2-sol)が使われる", call.body.model === "gpt-6.2-sol", String(call.body.model));
      check("応答に使用モデルが載る", r.data.model === "gpt-6.2-sol", String(r.data.model));

      mock.clear();
      await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false });
      check("Anthropic 部署は Anthropic 直接の経路のまま",
        lastCall(mock).url === ANTHROPIC_PATH, lastCall(mock).url);
      check("Anthropic の既定モデルが使われる",
        lastCall(mock).body.model === "claude-sonnet-5-5", String(lastCall(mock).body.model));
    }

    section("OpenRouter 経由の呼び出し");
    {
      const cases = [
        ["Grok", "x-ai/grok-4.7"],
        ["Mistral", "mistralai/mistral-large-4-0"],
        ["Perplexity", "perplexity/sonar-pro"],
        ["Gemini", "google/gemini-4-hydrogen"],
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
      await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: "x-ai/grok-4.7" });
      const body = lastCall(mock).body;
      check("system メッセージが先頭に入る",
        body.messages[0].role === "system" && body.messages[0].content.includes("開発部"),
        JSON.stringify(body.messages[0]).slice(0, 150));
      check("ユーザー発話が続く",
        body.messages[1].role === "user" && body.messages[1].content === "ping",
        JSON.stringify(body.messages[1]));
      check("max_tokens に既定値4000が渡る", body.max_tokens === 4000, String(body.max_tokens));
    }

    section("OpenAI: 応答長パラメータの出し分け（GPT-5系以降は max_completion_tokens）");
    {
      // GPT-5系以降は推論モデルで max_tokens を受け付けない。
      // 本番で "Unsupported parameter: 'max_tokens' ... Use 'max_completion_tokens' instead." を確認済み。
      for (const id of ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]) {
        mock.clear();
        const r = await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: id });
        const call = lastCall(mock);
        const shape = JSON.stringify({
          max_tokens: call.body.max_tokens,
          max_completion_tokens: call.body.max_completion_tokens,
        });
        check(`${id}: OpenAI 直接の経路を通る`, call.url === OPENAI_PATH, call.url);
        check(`${id}: max_completion_tokens を送る`, call.body.max_completion_tokens === 4000, shape);
        check(`${id}: max_tokens は送らない`, call.body.max_tokens === undefined, shape);
        check(`${id}: 応答は正常`, r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 120));
      }

      // 他プロバイダーは max_tokens のまま（出し分けが波及していないこと）
      mock.clear();
      await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false });
      check("Anthropic は max_tokens のまま",
        lastCall(mock).body.max_tokens === 4000 && lastCall(mock).body.max_completion_tokens === undefined,
        JSON.stringify(lastCall(mock).body).slice(0, 150));

      mock.clear();
      await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: "x-ai/grok-4.7" });
      check("OpenRouter は max_tokens のまま",
        lastCall(mock).body.max_tokens === 4000 && lastCall(mock).body.max_completion_tokens === undefined,
        JSON.stringify(lastCall(mock).body).slice(0, 150));

      // 部署の max_tokens 指定も出し分け後のパラメータに載ること（sales は 256 指定）
      mock.clear();
      await post("/chat", { dept_id: "sales", prompt: "ping", use_memory: false, model: "gpt-6-luna" });
      check("部署指定の max_tokens も max_completion_tokens に載る",
        lastCall(mock).body.max_completion_tokens === 256 && lastCall(mock).body.max_tokens === undefined,
        JSON.stringify(lastCall(mock).body).slice(0, 150));
    }

    section("思考の深さ（effort）の指定");
    {
      const send = async (model) => {
        mock.clear();
        await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false, model });
        return lastCall(mock).body;
      };
      const sonnet = await send("claude-sonnet-5-5");
      check("Anthropic は output_config.effort で送る",
        sonnet.output_config?.effort === "low" && sonnet.reasoning_effort === undefined,
        JSON.stringify(sonnet.output_config));
      const sol = await send("gpt-6.2-sol");
      check("OpenAI は reasoning_effort で送る",
        sol.reasoning_effort === "low" && sol.output_config === undefined, String(sol.reasoning_effort));
      const opus = await send("claude-opus-5-5");
      check("未指定のモデルには載せない", opus.output_config === undefined, JSON.stringify(opus.output_config));
    }

    section("モデル切り替え: 部署のプロバイダーを跨いで上書きできる");
    {
      // Anthropic 部署 → OpenRouter経由モデル
      mock.clear();
      const a = await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false, model: "google/gemini-4-neon" });
      check("Anthropic部署でも OpenRouter へ切り替わる",
        lastCall(mock).url === OPENROUTER_PATH, lastCall(mock).url);
      check("応答に上書き後のモデルが載る",
        a.data.model === "google/gemini-4-neon", String(a.data.model));

      // OpenRouter経由の部署設定は無いので、逆方向は OpenAI モデルへの切り替えで確認
      mock.clear();
      await post("/chat", { dept_id: "strategy", prompt: "ping", use_memory: false, model: "gpt-6-luna" });
      check("OpenAI モデルへも切り替わる", lastCall(mock).url === OPENAI_PATH, lastCall(mock).url);
      check("切り替え後のモデルIDが渡る",
        lastCall(mock).body.model === "gpt-6-luna", String(lastCall(mock).body.model));
    }

    section("モデル切り替え: /meeting");
    {
      mock.clear();
      const r = await post("/meeting", {
        dept_ids: ["strategy", "engineering"],
        prompt: "議題",
        model: "x-ai/grok-4.7",
      });
      check("両部署とも成功する",
        r.data.results.strategy.ok && r.data.results.engineering.ok,
        JSON.stringify(r.data).slice(0, 200));
      check("2件とも OpenRouter を通る",
        mock.requests.length === 2 && mock.requests.every((q) => q.url === OPENROUTER_PATH),
        JSON.stringify(mock.requests.map((q) => q.url)));
      check("2件とも指定モデルを使う",
        mock.requests.every((q) => q.body.model === "x-ai/grok-4.7"),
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
        ["配列", { dept_id: "engineering", prompt: "x", model: ["gpt-6.2-sol"] }],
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

    section("Anthropic: thinking ブロックを含む応答のパース");
    {
      // claude-sonnet-5-5 / claude-opus-5-5 は extended thinking が既定で有効なため、
      // content の先頭に type:"thinking" が入り text ブロックが複数に割れる。
      // 位置決め打ちで content[0].text を読むと 200 なのに undefined になる（本番で発生）。
      mock.setMode("thinking");
      const r = await post("/chat", {
        dept_id: "strategy", prompt: "ping", use_memory: false, model: "claude-sonnet-5-5",
      });
      check("200 で成功する（thinking で落ちない）",
        r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 200));
      check("thinking の中身は応答に含まれない",
        !String(r.data.text).includes(THINKING_TEXT), String(r.data.text).slice(0, 200));
      check("text ブロックが連結される",
        String(r.data.text).startsWith("MOCK-OK(") && String(r.data.text).endsWith(TEXT_SUFFIX),
        String(r.data.text).slice(0, 200));
      check("連結後もモデルIDが読み取れる",
        String(r.data.text).includes("claude-sonnet-5-5"), String(r.data.text).slice(0, 200));

      // 回帰防止: thinking なしの従来応答も従来どおり読める
      mock.setMode("ok");
      const plain = await post("/chat", {
        dept_id: "strategy", prompt: "ping", use_memory: false, model: "claude-sonnet-5-5",
      });
      check("thinking なしの従来応答も読める",
        plain.status === 200 && plain.data.ok === true &&
        String(plain.data.text).startsWith("MOCK-OK("),
        JSON.stringify(plain.data).slice(0, 200));
      check("従来応答には連結の余分が付かない",
        !String(plain.data.text).endsWith(TEXT_SUFFIX), String(plain.data.text).slice(0, 200));
    }

    section("Anthropic: text ブロックが1つも無い場合だけエラーにする");
    {
      mock.setMode("thinkingonly");
      const r = await post("/chat", {
        dept_id: "strategy", prompt: "ping", use_memory: false, model: "claude-sonnet-5-5",
      });
      const s = JSON.stringify(r.data);
      check("502 が返る", r.status === 502, s);
      check("汎用文言になっている", String(r.data.error).includes("AIの呼び出しに失敗しました"), s);
      check("thinking の中身が漏れない", !s.includes(THINKING_TEXT), s);
      mock.setMode("ok");
    }

    section("OpenRouter: reasoning フィールドがあっても content を読める");
    {
      // OpenAI互換形式は推論内容が message.reasoning に入り content には混ざらないため、
      // Anthropic と同種の位置決め打ち問題は起きない。その前提が崩れていないことを確認する。
      mock.setMode("thinking");
      for (const id of ["x-ai/grok-4.7", "google/gemini-4-neon"]) {
        const r = await post("/chat", {
          dept_id: "engineering", prompt: "ping", use_memory: false, model: id,
        });
        check(`${id}: 成功する`, r.status === 200 && r.data.ok === true,
          JSON.stringify(r.data).slice(0, 150));
        check(`${id}: reasoning の中身は含まれない`,
          !String(r.data.text).includes(THINKING_TEXT), String(r.data.text).slice(0, 150));
        check(`${id}: content が読めている`,
          String(r.data.text).includes(id), String(r.data.text).slice(0, 150));
      }
      mock.setMode("ok");
    }

    section("OpenRouter のエラーを生で返さない（P2-6 と同じ方針）");
    {
      mock.setMode("error401");
      const r = await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: "x-ai/grok-4.7" });
      const s = JSON.stringify(r.data);
      check("502 が返る", r.status === 502, s);
      check("APIキー断片が漏れない", !s.includes("sk-proj"), s);
      check("プロバイダー文言が漏れない", !s.includes("Incorrect API key"), s);
      check("汎用文言になっている", String(r.data.error).includes("AIの呼び出しに失敗しました"), s);

      mock.setMode("badshape");
      const b = await post("/chat", { dept_id: "engineering", prompt: "ping", use_memory: false, model: "x-ai/grok-4.7" });
      check("想定外の応答形状でも汎用エラー（例外にしない）",
        b.status === 502 && String(b.data.error).includes("AIの呼び出しに失敗しました"),
        JSON.stringify(b.data));
      mock.setMode("ok");
    }

    section("会話メモリは切り替えの影響を受けない");
    {
      await post("/reset-memory", { dept_id: "legal" });
      const r1 = await post("/chat", { dept_id: "legal", prompt: "hello", use_memory: true, model: "x-ai/grok-4.7" });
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
