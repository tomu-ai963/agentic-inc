// P2-14: pointer 環境ごとの Enter キーの挙動
//   デスクトップ（pointer: fine）  … Enter=送信 / Shift+Enter=改行
//   タッチ環境（pointer: coarse）  … Enter=改行、送信は送信ボタンから
const http = require("http");
const { check, section, report, sleep } = require("../lib/check");
const { bootApp, bubbles } = require("../lib/jsdom-app");

const PORT = 8914;
const WORKER_URL = `http://127.0.0.1:${PORT}`;

const DEPTS = [
  { id: "strategy", name: "経営企画部", icon: "🏛️", color: "#c084fc", provider: "anthropic", model: "claude-sonnet-4-6" },
];

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    res.writeHead(200, { "Content-Type": "application/json" });
    if (req.url === "/departments") return res.end(JSON.stringify({ ok: true, departments: DEPTS }));
    if (req.url === "/history") return res.end(JSON.stringify({ ok: true, messages: [] }));
    if (req.url === "/chat") return res.end(JSON.stringify({ ok: true, text: "応答", memory_count: 2 }));
    if (req.url === "/meeting") return res.end(JSON.stringify({ ok: true, results: { strategy: { ok: true, text: "回答" } } }));
    if (req.url === "/hr-assign") return res.end(JSON.stringify({ ok: true, text: "提案" }));
    res.end(JSON.stringify({ ok: true, cleared: 1 }));
  });
});

async function boot(pointer) {
  const r = await bootApp({ workerUrl: WORKER_URL, token: "t", pointer });
  await sleep(600);
  return r;
}

// Enter 押下を再現し、既定動作が阻止されたか（＝送信扱いか）を返す
function pressEnter(w, id, shift = false) {
  const ev = new w.KeyboardEvent("keydown", {
    key: "Enter", shiftKey: shift, bubbles: true, cancelable: true,
  });
  w.document.getElementById(id).dispatchEvent(ev);
  return ev.defaultPrevented;
}

async function run() {
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  section("デスクトップ相当（pointer: fine）");
  {
    const { w, errors } = await boot("fine");
    const input = w.document.getElementById("chatInput");

    input.value = "デスクトップ送信";
    check("Enter で既定動作が抑止される（＝送信扱い）", pressEnter(w, "chatInput") === true);
    await sleep(500);
    check("Enter で実際に送信される", bubbles(w).includes("デスクトップ送信"), JSON.stringify(bubbles(w)));

    const before = bubbles(w).length;
    input.value = "改行テスト";
    check("Shift+Enter では既定動作を抑止しない（＝改行）", pressEnter(w, "chatInput", true) === false);
    await sleep(400);
    check("Shift+Enter では送信されない", bubbles(w).length === before, JSON.stringify(bubbles(w)));

    check("プレースホルダがEnter送信の案内になる",
      input.placeholder.includes("Enterで送信"), input.placeholder);
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("モバイル相当（pointer: coarse）");
  {
    const { w, errors } = await boot("coarse");
    const input = w.document.getElementById("chatInput");

    input.value = "モバイル入力";
    check("Enter で既定動作を抑止しない（＝改行として機能）", pressEnter(w, "chatInput") === false);
    await sleep(500);
    check("Enter で誤送信されない", bubbles(w).length === 0, JSON.stringify(bubbles(w)));
    check("入力内容が消えていない", input.value === "モバイル入力", input.value);

    await w.sendChat(); // 送信ボタン相当
    await sleep(500);
    check("送信ボタン経由なら送信できる", bubbles(w).includes("モバイル入力"), JSON.stringify(bubbles(w)));
    check("プレースホルダが送信ボタンの案内になる",
      input.placeholder.includes("送信ボタン"), input.placeholder);
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("会議室・人事部の入力欄");
  {
    const { w: desktop } = await boot("fine");
    check("デスクトップ: 会議室 Enter で抑止される", pressEnter(desktop, "meetingInput") === true);
    check("デスクトップ: 人事部 Enter で抑止される", pressEnter(desktop, "hrInput") === true);

    const { w: mobile } = await boot("coarse");
    check("モバイル: 会議室 Enter は改行", pressEnter(mobile, "meetingInput") === false);
    check("モバイル: 人事部 Enter は改行", pressEnter(mobile, "hrInput") === false);

    mobile.document.getElementById("hrInput").value = "採用したい役割";
    await mobile.sendHr();
    await sleep(400);
    check("モバイルでも人事部はボタンから送信できる",
      mobile.document.getElementById("hrResult").textContent.includes("提案"));
  }

  await new Promise((r) => server.close(r));
  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
