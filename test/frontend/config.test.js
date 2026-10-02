// P2-15: WORKER_URL が config.js に一元化され、1箇所の変更が両HTMLへ反映されること
//
// 他のフロントテストと違い、config.js を実際に <script src> として読み込ませる
// （jsdom の resources:"usable"）。frontend をコピーして config.js だけ書き換え、
// 両ページがそのURLへリクエストすることを確認する。
const fs = require("fs");
const path = require("path");
const http = require("http");
const { JSDOM, VirtualConsole } = require("jsdom");
const { check, section, report, sleep } = require("../lib/check");
const { FRONTEND_DIR } = require("../lib/jsdom-app");

const PORT = 8915;
const SITE = path.join(__dirname, ".tmp-site");
const TEST_WORKER_URL = `http://127.0.0.1:${PORT}/api`;

const DEPTS = [
  { id: "strategy", name: "経営企画部", icon: "🏛️", color: "#c084fc", provider: "anthropic", model: "claude-sonnet-4-6" },
  { id: "engineering", name: "開発部", icon: "💻", color: "#10b981", provider: "openai", model: "gpt-4o" },
];

const apiCalls = [];
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const jsonHead = { "Content-Type": "application/json" };

    if (req.url.startsWith("/api")) {
      const p = req.url.slice("/api".length);
      apiCalls.push(`${req.method} ${p}`);
      if (p === "/departments") { res.writeHead(200, jsonHead); return res.end(JSON.stringify({ ok: true, departments: DEPTS })); }
      if (p === "/verify") {
        const { password } = JSON.parse(raw || "{}");
        if (password !== "pw") { res.writeHead(401, jsonHead); return res.end(JSON.stringify({ ok: false, error: "パスワードが違います" })); }
        res.writeHead(200, jsonHead);
        return res.end(JSON.stringify({ ok: true, token: "T".repeat(64), expires_in: 259200 }));
      }
      if (p === "/chat") { res.writeHead(200, jsonHead); return res.end(JSON.stringify({ ok: true, text: "応答", memory_count: 2 })); }
      res.writeHead(200, jsonHead);
      return res.end(JSON.stringify({ ok: true, messages: [], cleared: 1 }));
    }

    const file = path.join(SITE, req.url.split("?")[0].replace(/^\//, "") || "index.html");
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, {
      "Content-Type": `${file.endsWith(".js") ? "text/javascript" : "text/html"}; charset=utf-8`,
    });
    res.end(fs.readFileSync(file));
  });
});

async function open(page, before) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(String(e.message || e)));
  const dom = await JSDOM.fromURL(`http://127.0.0.1:${PORT}/${page}`, {
    runScripts: "dangerously",
    resources: "usable", // 外部 <script src="config.js"> を実際に読み込む
    virtualConsole: vc,
    pretendToBeVisual: true,
    beforeParse(w) {
      w.fetch = (...a) => fetch(...a);
      w.confirm = () => true;
      if (before) before(w);
    },
  });
  const w = dom.window;
  await new Promise((r) => w.addEventListener("load", r));
  return { w, errors };
}

async function run() {
  // frontend をコピーし、config.js だけ検証用URLに書き換える
  fs.mkdirSync(SITE, { recursive: true });
  for (const f of ["index.html", "app.html", "config.js", "register-sw.js"]) {
    fs.copyFileSync(path.join(FRONTEND_DIR, f), path.join(SITE, f));
  }
  const cfgPath = path.join(SITE, "config.js");
  fs.writeFileSync(
    cfgPath,
    fs.readFileSync(cfgPath, "utf8")
      .replace(/window\.WORKER_URL\s*=\s*"[^"]*";/, `window.WORKER_URL = "${TEST_WORKER_URL}";`)
  );

  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  section("index.html（ログイン画面）");
  {
    const { w, errors } = await open("index.html");
    check("config.js が読み込まれ window.WORKER_URL が入る",
      w.WORKER_URL === TEST_WORKER_URL, String(w.WORKER_URL));

    apiCalls.length = 0;
    w.document.getElementById("pw").value = "pw";
    w.document.getElementById("loginForm")
      .dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
    await sleep(1200);

    check("config.js のURL宛に /verify が呼ばれる", apiCalls.includes("POST /verify"), JSON.stringify(apiCalls));
    check("トークンが保存される", w.sessionStorage.getItem("agentic_token") === "T".repeat(64));
    check("エラー表示が出ていない", (w.document.getElementById("err").textContent || "").trim() === "");
    // ログイン成功後の app.html への遷移は jsdom 未実装のため、その分だけ許容
    check("遷移以外のJSエラーが無い", errors.every((e) => e.includes("navigation")), errors.join(" | "));
  }

  section("app.html（メイン画面）");
  {
    apiCalls.length = 0;
    const { w, errors } = await open("app.html", (win) => {
      win.sessionStorage.setItem("agentic_token", "T".repeat(64));
    });
    await sleep(1200);

    check("config.js が読み込まれ window.WORKER_URL が入る",
      w.WORKER_URL === TEST_WORKER_URL, String(w.WORKER_URL));
    check("config.js のURL宛に /departments が呼ばれる",
      apiCalls.includes("GET /departments"), JSON.stringify(apiCalls));
    check("部署一覧が描画される", w.document.getElementById("deptList").textContent.includes("経営企画部"));

    w.document.querySelectorAll("#deptList .dept-item")[1]
      .dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(600);
    check("部署切り替えが動作する", w.document.getElementById("chatHead").textContent.includes("開発部"));

    w.document.getElementById("chatInput").value = "テスト送信";
    await w.sendChat();
    await sleep(400);
    check("config.js のURL宛に /chat が呼ばれる", apiCalls.includes("POST /chat"), JSON.stringify(apiCalls));
    check("応答が表示される",
      [...w.document.querySelectorAll("#messages .bubble")].some((b) => b.textContent.includes("応答")));
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("URLの一元管理");
  {
    const idx = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");
    const app = fs.readFileSync(path.join(FRONTEND_DIR, "app.html"), "utf8");
    const cfg = fs.readFileSync(path.join(FRONTEND_DIR, "config.js"), "utf8");
    check("index.html にURLがハードコードされていない", !idx.includes("workers.dev"));
    check("app.html にURLがハードコードされていない", !app.includes("workers.dev"));
    check("index.html が config.js を読み込む", idx.includes('src="config.js"'));
    check("app.html が config.js を読み込む", app.includes('src="config.js"'));
    check("config.js だけがURLを持つ", (cfg.match(/workers\.dev/g) || []).length === 1);
  }

  await new Promise((r) => server.close(r));
  fs.rmSync(SITE, { recursive: true, force: true });
  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
