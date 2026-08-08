// モデル選択ドロップダウン（GET /models + 部署ごとの既定モデル上書き）の検証
//
//   - /models の結果で選択肢が動的に描画される
//   - 部署の既定モデルが選択済みかつ「（既定）」表示になる
//   - 既定のまま送ると model を送らない（従来リクエストの維持＝回帰防止）
//   - 別モデルを選ぶと /chat の body に model が乗る
//   - 選択は部署ごとに保持される
//   - /models が取れなくてもチャットは動く（ドロップダウンを出さない）
const http = require("http");
const { check, section, report, sleep } = require("../lib/check");
const { bootApp, text } = require("../lib/jsdom-app");

const PORT = 8914;
const WORKER_URL = `http://127.0.0.1:${PORT}`;

const DEPTS = [
  { id: "strategy", name: "経営企画部", icon: "🏛️", color: "#c084fc", provider: "anthropic", model: "claude-sonnet-4-6", model_label: "Claude Sonnet 4.6" },
  { id: "engineering", name: "開発部", icon: "💻", color: "#10b981", provider: "openai", model: "gpt-4o", model_label: "GPT-4o" },
];

const MODELS = [
  { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", vendor: "Claude", provider: "anthropic" },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", vendor: "Claude", provider: "anthropic" },
  { id: "gpt-4o", label: "GPT-4o", vendor: "OpenAI", provider: "openai" },
  { id: "x-ai/grok-4.5", label: "Grok 4.5", vendor: "Grok", provider: "grok" },
  { id: "google/gemini-3.6-flash", label: "Gemini 3.6 Flash", vendor: "Gemini", provider: "gemini" },
];

let serveModels = true;
const chatBodies = []; // /chat で受け取った body の記録

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const head = { "Content-Type": "application/json" };

    if (req.url === "/departments") {
      res.writeHead(200, head);
      return res.end(JSON.stringify({ ok: true, departments: DEPTS }));
    }
    if (req.url === "/models") {
      if (!serveModels) {
        res.writeHead(500, { "Content-Type": "text/html" });
        return res.end("<html>500</html>");
      }
      res.writeHead(200, head);
      return res.end(JSON.stringify({ ok: true, models: MODELS }));
    }
    if (req.url === "/chat") {
      const body = JSON.parse(raw || "{}");
      chatBodies.push(body);
      res.writeHead(200, head);
      return res.end(JSON.stringify({ ok: true, text: "返信", model: body.model || "default", memory_count: 2 }));
    }
    res.writeHead(200, head);
    res.end(JSON.stringify({ ok: true, messages: [], cleared: 1 }));
  });
});

async function boot() {
  const r = await bootApp({ workerUrl: WORKER_URL, token: "t" });
  await sleep(300);
  return r;
}

// select の値を変えて change を発火させる
function selectModel(w, id) {
  const sel = w.document.getElementById("modelSelect");
  sel.value = id;
  sel.dispatchEvent(new w.Event("change", { bubbles: true }));
}

async function run() {
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  section("ドロップダウンの描画");
  serveModels = true;
  {
    const { w, errors } = await boot();
    const doc = w.document;
    const sel = doc.getElementById("modelSelect");

    check("モデル選択が表示される",
      !doc.getElementById("modelPick").classList.contains("hidden"));
    check("選択肢が /models の件数ぶん描画される",
      sel.querySelectorAll("option").length === MODELS.length,
      `count=${sel.querySelectorAll("option").length}`);
    check("ベンダーごとにグループ化される",
      sel.querySelectorAll("optgroup").length === 4,
      [...sel.querySelectorAll("optgroup")].map((g) => g.label).join(","));
    check("OpenRouter経由のモデルも選択肢に入る",
      [...sel.querySelectorAll("option")].some((o) => o.value === "x-ai/grok-4.5"));

    check("先頭部署の既定モデルが選択済み", sel.value === "claude-sonnet-4-6", sel.value);
    check("既定モデルに（既定）が付く",
      [...sel.querySelectorAll("option")].find((o) => o.value === "claude-sonnet-4-6")
        .textContent.includes("（既定）"));
    check("既定でないモデルには（既定）が付かない",
      !([...sel.querySelectorAll("option")].find((o) => o.value === "x-ai/grok-4.5")
        .textContent.includes("（既定）")));
    check("チャットヘッダに既定モデルの表示名が出る",
      text(w, "chatHead").includes("Claude Sonnet 4.6"), text(w, "chatHead"));
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("部署を切り替えると既定モデルも切り替わる");
  {
    const { w } = await boot();
    const doc = w.document;
    doc.querySelectorAll("#deptList .dept-item")[1]
      .dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(200);

    check("開発部の既定モデルが選択される",
      doc.getElementById("modelSelect").value === "gpt-4o",
      doc.getElementById("modelSelect").value);
    check("（既定）の位置も入れ替わる",
      [...doc.querySelectorAll("#modelSelect option")].find((o) => o.value === "gpt-4o")
        .textContent.includes("（既定）"));
    check("ヘッダの表示名も切り替わる", text(w, "chatHead").includes("GPT-4o"), text(w, "chatHead"));
  }

  section("送信時の model パラメータ");
  {
    const { w } = await boot();
    chatBodies.length = 0;

    // 既定のまま送る
    w.document.getElementById("chatInput").value = "既定のまま";
    await w.sendChat();
    await sleep(200);
    check("既定のままなら model を送らない",
      chatBodies.length === 1 && chatBodies[0].model === undefined,
      JSON.stringify(chatBodies[0]));
    check("既定のままでも dept_id / prompt は従来どおり",
      chatBodies[0].dept_id === "strategy" && chatBodies[0].prompt === "既定のまま" &&
      chatBodies[0].use_memory === true,
      JSON.stringify(chatBodies[0]));

    // 別モデルを選んで送る
    selectModel(w, "x-ai/grok-4.5");
    w.document.getElementById("chatInput").value = "Grokで";
    await w.sendChat();
    await sleep(200);
    check("選択したモデルが body に乗る",
      chatBodies[1] && chatBodies[1].model === "x-ai/grok-4.5",
      JSON.stringify(chatBodies[1]));

    // 既定へ戻すと再び送らない
    selectModel(w, "claude-sonnet-4-6");
    w.document.getElementById("chatInput").value = "既定へ戻す";
    await w.sendChat();
    await sleep(200);
    check("既定へ戻すと model を送らなくなる",
      chatBodies[2] && chatBodies[2].model === undefined,
      JSON.stringify(chatBodies[2]));
  }

  section("選択は部署ごとに保持される");
  {
    const { w } = await boot();
    const doc = w.document;
    chatBodies.length = 0;

    selectModel(w, "google/gemini-3.6-flash"); // 経営企画部で Gemini を選ぶ

    // 開発部へ切り替え → 既定(gpt-4o)のまま
    doc.querySelectorAll("#deptList .dept-item")[1]
      .dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(200);
    check("別部署は既定モデルのまま",
      doc.getElementById("modelSelect").value === "gpt-4o",
      doc.getElementById("modelSelect").value);

    // 経営企画部へ戻す → Gemini が復元される
    doc.querySelectorAll("#deptList .dept-item")[0]
      .dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(200);
    check("戻ると選択が復元される",
      doc.getElementById("modelSelect").value === "google/gemini-3.6-flash",
      doc.getElementById("modelSelect").value);

    doc.getElementById("chatInput").value = "復元後の送信";
    await w.sendChat();
    await sleep(200);
    check("復元された選択で送信される",
      chatBodies[0] && chatBodies[0].model === "google/gemini-3.6-flash",
      JSON.stringify(chatBodies[0]));
  }

  section("/models が取得できない場合");
  serveModels = false;
  {
    const { w, errors } = await boot();
    const doc = w.document;
    chatBodies.length = 0;

    check("ドロップダウンを出さない",
      doc.getElementById("modelPick").classList.contains("hidden"));
    check("部署一覧は従来どおり描画される", text(w, "deptList").includes("経営企画部"));
    check("チャットヘッダは表示される", text(w, "chatHead").includes("経営企画部"), text(w, "chatHead"));
    check("JSエラーなし", errors.length === 0, errors.join(" | "));

    doc.getElementById("chatInput").value = "モデル一覧なしでも送れる";
    await w.sendChat();
    await sleep(200);
    check("既定モデルでチャットできる",
      chatBodies.length === 1 && chatBodies[0].model === undefined,
      JSON.stringify(chatBodies[0]));
  }

  await new Promise((r) => server.close(r));
  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
