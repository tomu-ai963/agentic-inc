// 全テストを順に実行する。
//   node run-all.js            … フロント＋Worker
//   node run-all.js frontend   … フロントのみ（wrangler 不要）
//   node run-all.js worker     … Workerのみ（wrangler dev を起動する）
const path = require("path");
const { spawnSync } = require("child_process");
const fs = require("fs");

const target = process.argv[2] || "all";

const suites = [];
if (target === "all" || target === "frontend") {
  for (const f of fs.readdirSync(path.join(__dirname, "frontend")).sort()) {
    if (f.endsWith(".test.js")) suites.push(["frontend", path.join(__dirname, "frontend", f)]);
  }
}
if (target === "all" || target === "worker") {
  for (const f of fs.readdirSync(path.join(__dirname, "worker")).sort()) {
    if (f.endsWith(".test.js")) suites.push(["worker", path.join(__dirname, "worker", f)]);
  }
}

const results = [];
let prevKind = null;
for (const [kind, file] of suites) {
  // Worker のテストは wrangler dev を起動するため、前のスイートが
  // ポートと .wrangler の状態を解放しきるまで少し待つ
  if (kind === "worker" && prevKind !== null) {
    spawnSync(process.execPath, ["-e", "setTimeout(()=>{},5000)"], { stdio: "ignore" });
  }
  prevKind = kind;

  const name = `${kind}/${path.basename(file)}`;
  console.log(`\n${"=".repeat(60)}\n▶ ${name}\n${"=".repeat(60)}`);
  const r = spawnSync(process.execPath, [file], { stdio: "inherit" });
  results.push({ name, ok: r.status === 0 });
}

console.log(`\n${"=".repeat(60)}\n総合結果\n${"=".repeat(60)}`);
for (const r of results) console.log(`  ${r.ok ? "OK  " : "NG  "} ${r.name}`);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} スイート成功`);
process.exit(failed.length ? 1 : 0);
