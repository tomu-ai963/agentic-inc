// P2-12: 部署選択直後に送信した際、遅れて届くサーバー履歴が捨てられないこと
//
// /history の応答をわざと遅延させ、取得完了前の送信を再現する。
// 修正前は「新しい発言」だけが残り、過去の会話が画面から消えていた。
const http = require("http");
const { check, section, report, sleep } = require("../lib/check");
const { bootApp, bubbles } = require("../lib/jsdom-app");

const PORT = 8912;
const WORKER_URL = `http://127.0.0.1:${PORT}`;
const HISTORY_DELAY = 1500; // サーバー履歴の応答遅延

const DEPTS = [
  { id: "strategy", name: "経営企画部", icon: "🏛️", color: "#c084fc", provider: "anthropic", model: "claude-sonnet-4-6" },
  { id: "engineering", name: "開発部", icon: "💻", color: "#10b981", provider: "openai", model: "gpt-4o" },
];
// サーバーに保存済みの「過去の会話」
const SERVER_HISTORY = [
  { role: "user", content: "過去の質問1" },
  { role: "assistant", content: "過去の回答1" },
];

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const head = { "Content-Type": "application/json" };
    const send = (obj, delay = 0) =>
      setTimeout(() => { res.writeHead(200, head); res.end(JSON.stringify(obj)); }, delay);

    if (req.url === "/departments") return send({ ok: true, departments: DEPTS });
    if (req.url === "/history") {
      const { dept_id } = JSON.parse(raw || "{}");
      // strategy にだけ過去履歴がある。応答をわざと遅らせる。
      return send({ ok: true, dept_id, messages: dept_id === "strategy" ? SERVER_HISTORY : [] }, HISTORY_DELAY);
    }
    if (req.url === "/chat") {
      const { prompt } = JSON.parse(raw || "{}");
      return send({ ok: true, text: "返信:" + prompt, memory_count: 4 }, 100);
    }
    send({ ok: true, cleared: 1 });
  });
});

const boot = () => bootApp({ workerUrl: WORKER_URL, token: "t" });

async function run() {
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  section("履歴取得中の状態表示");
  {
    const { w } = await boot();
    await sleep(300); // まだ /history は返ってきていない
    const doc = w.document;
    check("読み込み中メッセージが出る",
      doc.getElementById("messages").textContent.includes("履歴を読み込み中"),
      doc.getElementById("messages").textContent.trim());
    check("送信ボタンが無効化されている", doc.getElementById("chatSend").disabled === true);
    check("入力欄のプレースホルダで状態が分かる",
      doc.getElementById("chatInput").placeholder.includes("読み込み中"),
      doc.getElementById("chatInput").placeholder);

    await sleep(HISTORY_DELAY + 400);
    check("取得完了後に過去履歴が表示される",
      bubbles(w).join("|") === "過去の質問1|過去の回答1", JSON.stringify(bubbles(w)));
    check("取得完了後は送信ボタンが有効", doc.getElementById("chatSend").disabled === false);
  }

  section("履歴取得の完了前に送信を試みる（P2-12 の再現条件）");
  {
    const { w, errors } = await boot();
    await sleep(200); // /history は未完了
    check("この時点ではまだ読み込み中", w.document.getElementById("chatSend").disabled === true);

    // Enter送信の経路（ボタン無効でも発火しうる）で即送信を試みる
    w.document.getElementById("chatInput").value = "新しい質問";
    const sendPromise = w.sendChat();
    await sleep(200);
    check("履歴取得の完了前に送信されていない（待機している）",
      !bubbles(w).includes("新しい質問"), JSON.stringify(bubbles(w)));

    await sendPromise;
    await sleep(500);

    const b = bubbles(w);
    check("過去履歴が失われていない", b.includes("過去の質問1") && b.includes("過去の回答1"), JSON.stringify(b));
    check("新しい発言も表示される", b.includes("新しい質問"), JSON.stringify(b));
    check("AI応答も表示される", b.includes("返信:新しい質問"), JSON.stringify(b));
    check("並び順が 過去→新規 になっている",
      b.join("|") === "過去の質問1|過去の回答1|新しい質問|返信:新しい質問", JSON.stringify(b));
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("通常操作への影響");
  {
    const { w, errors } = await boot();
    await sleep(HISTORY_DELAY + 500);
    const doc = w.document;

    doc.querySelectorAll("#deptList .dept-item")[1].dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(HISTORY_DELAY + 500);
    check("部署を切り替えられる", doc.getElementById("chatHead").textContent.includes("開発部"));
    check("履歴なしの部署は空メッセージ",
      doc.getElementById("messages").textContent.includes("まだ会話していません"));

    doc.getElementById("chatInput").value = "こんにちは";
    await w.sendChat();
    await sleep(300);
    check("通常の送信が動作する",
      bubbles(w).join("|") === "こんにちは|返信:こんにちは", JSON.stringify(bubbles(w)));

    doc.querySelectorAll("#deptList .dept-item")[0].dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(300);
    check("取得済み部署へ戻ると即座に履歴が出る（再取得しない）",
      bubbles(w).join("|") === "過去の質問1|過去の回答1", JSON.stringify(bubbles(w)));
    check("戻った直後も送信可能", doc.getElementById("chatSend").disabled === false);
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  await new Promise((r) => server.close(r));
  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
