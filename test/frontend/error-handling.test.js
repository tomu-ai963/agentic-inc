// P2-9 / P2-10 / P2-13: フロントの異常系
//   P2-9  … /departments が空配列でも TypeError にならない
//   P2-10 … 記憶リセット失敗時に画面がクラッシュせずエラー表示される
//   P2-13 … 非JSON応答（5xxのHTMLページ等）で SyntaxError にならない
// あわせて P1-3/P1-4 の 401 → ログアウト挙動と衝突しないことも見る。
const http = require("http");
const { check, section, report, sleep } = require("../lib/check");
const { bootApp, bubbles, text } = require("../lib/jsdom-app");

const PORT = 8911;
const WORKER_URL = `http://127.0.0.1:${PORT}`;

let scenario = "normal";

const DEPTS = [
  { id: "strategy", name: "経営企画部", icon: "🏛️", color: "#c084fc", provider: "anthropic", model: "claude-sonnet-4-6" },
  { id: "engineering", name: "開発部", icon: "💻", color: "#10b981", provider: "openai", model: "gpt-4o" },
];

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const jsonHead = { "Content-Type": "application/json" };

    if (req.url === "/departments") {
      res.writeHead(200, jsonHead);
      return res.end(JSON.stringify({ ok: true, departments: scenario === "empty-depts" ? [] : DEPTS }));
    }
    if (scenario === "401-json" || scenario === "401-html") {
      if (scenario === "401-html") {
        res.writeHead(401, { "Content-Type": "text/html" });
        return res.end("<html><body>Unauthorized</body></html>");
      }
      res.writeHead(401, jsonHead);
      return res.end(JSON.stringify({ ok: false, error: "セッションが無効です" }));
    }
    if (scenario === "html-500") {
      res.writeHead(500, { "Content-Type": "text/html" });
      return res.end("<!DOCTYPE html><html><body><h1>500 Internal Server Error</h1></body></html>");
    }
    if (scenario === "broken-json") {
      res.writeHead(200, jsonHead);
      return res.end("{ this is not valid json");
    }
    if (req.url === "/history") {
      res.writeHead(200, jsonHead);
      return res.end(JSON.stringify({ ok: true, dept_id: "x", messages: [] }));
    }
    if (req.url === "/reset-memory") {
      if (scenario === "reset-500-json") {
        res.writeHead(500, jsonHead);
        return res.end(JSON.stringify({ ok: false, error: "内部エラーです" }));
      }
      res.writeHead(200, jsonHead);
      return res.end(JSON.stringify({ ok: true, cleared: 1 }));
    }
    res.writeHead(200, jsonHead);
    res.end(JSON.stringify({ ok: true }));
  });
});

async function boot() {
  const r = await bootApp({ workerUrl: WORKER_URL });
  await sleep(300);
  return r;
}

async function run() {
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  section("通常時（既存動作に影響が無いこと）");
  scenario = "normal";
  {
    const { w, errors } = await boot();
    check("部署一覧が描画される", text(w, "deptList").includes("経営企画部"));
    check("先頭部署が選択される", text(w, "chatHead").includes("経営企画部"));
    check("会議室の部署チェックが描画される", text(w, "meetingChecks").includes("開発部"));
    check("JSエラーが出ていない", errors.length === 0, errors.join(" | "));

    await w.resetCurrentMemory();
    await sleep(200);
    check("記憶リセットが成功しエラー表示が出ない",
      !bubbles(w).some((b) => b.includes("エラー")), bubbles(w).join(" | "));
  }

  section("P2-9: /departments が空配列");
  scenario = "empty-depts";
  {
    const { w, errors } = await boot();
    check("TypeErrorが発生しない", !errors.some((e) => e.includes("TypeError")), errors.join(" | "));
    check("サイドバーに空メッセージ", text(w, "deptList").includes("部署がありません"));
    check("チャット欄に空メッセージ", text(w, "messages").includes("部署が登録されていません"));
    check("会議室にも空メッセージ", text(w, "meetingChecks").includes("招集できる部署がありません"));

    let threw = null;
    try { w.selectDept("strategy"); } catch (e) { threw = e; }
    check("selectDept('strategy') が例外を投げない", !threw, String(threw));

    threw = null;
    try { await w.resetCurrentMemory(); } catch (e) { threw = e; }
    check("resetCurrentMemory() が例外を投げない", !threw, String(threw));
  }

  section("P2-13: 5xx HTMLレスポンス");
  scenario = "normal";
  {
    const { w } = await boot();
    scenario = "html-500";
    let err = null;
    try { await w.api("/history", { dept_id: "strategy" }); } catch (e) { err = e; }
    check("例外が投げられる", !!err);
    check("SyntaxErrorではない", err && err.name !== "SyntaxError", err && `${err.name}: ${err.message}`);
    check("汎用メッセージになっている",
      err && err.message.includes("予期しない応答") && err.message.includes("500"), err && err.message);
  }

  section("P2-13: 壊れたJSON本文");
  scenario = "normal";
  {
    const { w } = await boot();
    scenario = "broken-json";
    let err = null;
    try { await w.api("/history", { dept_id: "strategy" }); } catch (e) { err = e; }
    check("SyntaxErrorではなく汎用メッセージ",
      err && err.name !== "SyntaxError" && err.message.includes("予期しない応答"),
      err && `${err.name}: ${err.message}`);
  }

  section("P2-10: resetCurrentMemory 失敗時（ネットワークエラー）");
  scenario = "normal";
  {
    const { w, errors } = await boot();
    const before = bubbles(w).length;
    await new Promise((r) => server.close(r)); // サーバーを止めて通信エラーを再現
    let threw = null;
    try { await w.resetCurrentMemory(); } catch (e) { threw = e; }
    await sleep(200);
    check("例外が外に漏れない（クラッシュしない）", !threw, String(threw));
    check("エラーバブルが表示される",
      bubbles(w).length > before && bubbles(w).some((b) => b.includes("通信エラー")), bubbles(w).join(" | "));
    check("unhandled rejection が発生していない",
      !errors.some((e) => e.toLowerCase().includes("unhandled")), errors.join(" | "));
    await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
  }

  section("P2-10: reset が ok:false を返す");
  scenario = "normal";
  {
    const { w } = await boot();
    scenario = "reset-500-json";
    await w.resetCurrentMemory();
    await sleep(200);
    check("サーバーのエラー文言が表示される",
      bubbles(w).some((b) => b.includes("内部エラーです")), bubbles(w).join(" | "));
  }

  section("401 の既存挙動（P1-3/P1-4 と衝突しないこと）");
  for (const sc of ["401-json", "401-html"]) {
    scenario = "normal";
    const { w } = await boot();
    scenario = sc;
    let err = null;
    try { await w.api("/history", { dept_id: "strategy" }); } catch (e) { err = e; }
    check(`${sc}: 「認証エラー」で throw される`, err && err.message === "認証エラー", err && err.message);
    check(`${sc}: トークンが削除される（ログアウト実行）`,
      w.sessionStorage.getItem("agentic_token") === null);
  }

  await new Promise((r) => server.close(r));
  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
