// P2-2 / P2-3: 会話メモリの競合検知と履歴の正規化
//
//   P2-2 … 同一部署へ並行送信したとき、read-modify-write の競合を検知して
//           警告ログを残すこと（防止はしない＝Phase 1 の既知の制約）
//   P2-3 … MEMORY_LIMIT が奇数でも履歴が user 始まりに正規化されること
//           （user 始まりは Anthropic API の要求。崩れると呼び出しが失敗する）
//
// providers.ts のURLを一時的にモックへ差し替えて wrangler dev を起動する。
// 終了時に必ず元へ戻す（worker-harness.js 参照）。
const path = require("path");
const { check, section, report, sleep } = require("../lib/check");
const { createMockProvider } = require("./mock-provider");
const H = require("../lib/worker-harness");

const PORT = 8799;
const MEMORY_TS = path.join(H.WORKER_DIR, "src", "memory.ts");

let TOKEN = "";
let BASE = "";
const post = (p, body) =>
  fetch(BASE + p, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(TOKEN ? { Authorization: "Bearer " + TOKEN } : {}) },
    body: JSON.stringify(body),
  }).then((r) => r.json());

async function run() {
  H.installCleanup();
  const mock = createMockProvider(8901);
  await mock.start();

  // MEMORY_LIMIT を奇数(9)にして正規化を検証する
  H.patchProviders(mock.base);
  H.patchFile(MEMORY_TS, (s) => s.replace(/const MEMORY_LIMIT = 10;/, "const MEMORY_LIMIT = 9;"));

  let worker;
  try {
    worker = await H.startWorker(PORT);
    BASE = worker.base;
    TOKEN = (await post("/verify", { password: "testpass123" })).token;
    if (!TOKEN) throw new Error("トークン取得に失敗");

    section("P2-3: MEMORY_LIMIT が奇数でも user 始まりに正規化される");
    {
      // 12件（user/assistant×6）を積んでから1往復追加する。
      // 正規化が無いと slice(-9) で先頭が assistant になる。
      await post("/reset-memory", { dept_id: "legal" });
      for (let i = 1; i <= 6; i++) {
        await post("/chat", { dept_id: "legal", prompt: `seed-${i}`, use_memory: true });
      }
      const hist = (await post("/history", { dept_id: "legal" })).messages;
      const roles = hist.map((m) => m.role[0]).join("");

      check("上限（9件）を超えていない", hist.length <= 9, `件数=${hist.length}`);
      check("先頭が user になっている", hist[0].role === "user", roles);
      check("user/assistant が交互に並んでいる",
        hist.every((m, i) => i === 0 || m.role !== hist[i - 1].role), roles);

      // 正規化が無い場合との比較（変更前ロジックの再現）
      const raw = Array.from({ length: 14 }, (_, i) => (i % 2 === 0 ? "u" : "a")).slice(-9).join("");
      check("正規化なしなら先頭が assistant になる条件だった", raw[0] === "a", raw);
    }

    section("P2-2: 並行送信時に競合を検知して警告を残す");
    {
      await post("/reset-memory", { dept_id: "sales" });
      mock.setMode("slow"); // LLM応答を遅らせて読み書きを重ねる

      const t0 = Date.now();
      const results = await Promise.all(
        [1, 2, 3].map((i) => post("/chat", { dept_id: "sales", prompt: `race-${i}`, use_memory: true }))
      );
      const elapsed = Date.now() - t0;
      mock.setMode("ok");

      check("3本が並行実行された（直列なら約4.5秒）", elapsed < 3500, `${elapsed}ms`);
      check("全リクエストが成功する", results.every((r) => r.ok === true), JSON.stringify(results).slice(0, 200));

      await sleep(500);
      const logText = worker.logs.join("");
      const warnings = (logText.match(/concurrent update detected/g) || []).length;
      check("競合が警告ログに記録される", warnings >= 1, `警告数=${warnings}`);
      // 検知のみで防止はしない（KV に CAS が無いため）ことを明示
      console.log(`      （検知した競合: ${warnings}件 / 防止はしない仕様）`);

      await post("/reset-memory", { dept_id: "sales" });
    }

    section("通常のメモリ動作");
    {
      await post("/reset-memory", { dept_id: "support" });
      const r1 = await post("/chat", { dept_id: "support", prompt: "hello", use_memory: true });
      check("use_memory:true で履歴が積まれる", r1.memory_count === 2, JSON.stringify(r1));

      const r2 = await post("/chat", { dept_id: "support", prompt: "hello again", use_memory: false });
      check("use_memory:false では積まれない", r2.ok === true && r2.memory_count === 1, JSON.stringify(r2));

      const hist = (await post("/history", { dept_id: "support" })).messages;
      check("履歴取得が一致する", hist.length === 2, `件数=${hist.length}`);

      const cleared = await post("/reset-memory", {});
      check("dept_id 省略で全部署クリア", cleared.cleared === 7, JSON.stringify(cleared));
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
