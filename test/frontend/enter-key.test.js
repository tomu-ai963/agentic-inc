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
function pressEnter(w, id, opts = {}) {
  const { shift = false, isComposing = false, keyCode } = opts;
  const init = { key: "Enter", shiftKey: shift, isComposing, bubbles: true, cancelable: true };
  if (keyCode !== undefined) init.keyCode = keyCode;
  const ev = new w.KeyboardEvent("keydown", init);
  w.document.getElementById(id).dispatchEvent(ev);
  return ev.defaultPrevented;
}

// 日本語入力の変換確定を再現する。
// 実ブラウザでは「変換確定のEnter」は keydown(isComposing=true) → compositionend の順で、
// 確定用のEnterに対して独立した keydown(isComposing=false) は発生しない。
function pressEnterDuringComposition(w, id, text = "にほんご") {
  const el = w.document.getElementById(id);
  el.dispatchEvent(new w.CompositionEvent("compositionstart", { bubbles: true }));
  el.value = text;
  // 変換確定のEnter（この時点ではまだ変換中）
  const prevented = pressEnter(w, id, { isComposing: true, keyCode: 229 });
  el.dispatchEvent(new w.CompositionEvent("compositionend", { data: text, bubbles: true }));
  return prevented;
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
    check("Shift+Enter では既定動作を抑止しない（＝改行）", pressEnter(w, "chatInput", { shift: true }) === false);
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

  section("IME変換確定のEnterで誤送信しない");
  {
    const { w, errors } = await boot("fine"); // デスクトップ＝本来Enterが送信になる環境
    const input = w.document.getElementById("chatInput");

    // 変換確定のEnter（compositionstart → keydown(isComposing) → compositionend）
    const prevented = pressEnterDuringComposition(w, "chatInput", "にほんご");
    await sleep(600);
    check("変換確定のEnterでは既定動作を抑止しない（IMEに任せる）", prevented === false);
    check("変換確定のEnterで送信されない", bubbles(w).length === 0, JSON.stringify(bubbles(w)));
    check("入力内容が保持されている", input.value === "にほんご", input.value);

    // 変換確定後、あらためて押したEnterは通常どおり送信になる
    check("確定後のEnterは送信扱いになる", pressEnter(w, "chatInput") === true);
    await sleep(600);
    check("確定後のEnterで実際に送信される",
      bubbles(w).includes("にほんご"), JSON.stringify(bubbles(w)));

    // isComposing を持たない環境向けのフォールバック
    const { w: w2 } = await boot("fine");
    w2.document.getElementById("chatInput").value = "keyCode229";
    check("keyCode 229 のみでも送信しない（旧環境の保険）",
      pressEnter(w2, "chatInput", { keyCode: 229 }) === false);
    await sleep(500);
    check("keyCode 229 では送信されない", bubbles(w2).length === 0, JSON.stringify(bubbles(w2)));

    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("IME変換確定: 会議室・人事部・モバイルでも同じ");
  {
    const { w: desktop } = await boot("fine");
    check("デスクトップ: 会議室の変換確定Enterは抑止しない",
      pressEnterDuringComposition(desktop, "meetingInput", "ぎだい") === false);
    check("デスクトップ: 人事部の変換確定Enterは抑止しない",
      pressEnterDuringComposition(desktop, "hrInput", "やくわり") === false);
    await sleep(500);
    check("会議室が誤送信されていない",
      desktop.document.getElementById("meetingGrid").innerHTML.trim() === "",
      desktop.document.getElementById("meetingGrid").innerHTML.slice(0, 120));
    check("人事部が誤送信されていない",
      desktop.document.getElementById("hrResult").innerHTML.trim() === "",
      desktop.document.getElementById("hrResult").innerHTML.slice(0, 120));

    const { w: mobile } = await boot("coarse");
    check("モバイル: 変換確定Enterでも送信されない",
      pressEnterDuringComposition(mobile, "chatInput", "にほんご") === false);
    await sleep(500);
    check("モバイル: 誤送信なし", bubbles(mobile).length === 0, JSON.stringify(bubbles(mobile)));
  }

  await new Promise((r) => server.close(r));
  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
