// Worker 側テストの下ごしらえ。
//
// 実プロバイダー（OpenAI / Anthropic）を叩かずに検証したいので、
// providers.ts のエンドポイントURLを一時的にモックへ差し替えてから
// `wrangler dev` を起動する。
//
// 【重要】このハーネスは worker/src/ のファイルを一時的に書き換える。
// 元の内容は test/.tmp-backup/ にファイルとして退避し、
//   - 正常終了 / 例外 / Ctrl+C  … その場で復元
//   - 強制終了（Windows の kill 等でシグナルが届かない場合）
//                                … 次回実行の開始時に自動復元
// の二段構えで守る。手動で戻したい場合は
//   git checkout worker/src/
// でもよい。
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const WORKER_DIR = path.join(ROOT, "worker");
const PROVIDERS = path.join(WORKER_DIR, "src", "providers.ts");
const BACKUP_DIR = path.join(__dirname, "..", ".tmp-backup");
const MANIFEST = path.join(BACKUP_DIR, "manifest.json");

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

function readManifest() {
  try { return JSON.parse(fs.readFileSync(MANIFEST, "utf8")); } catch { return {}; }
}
function writeManifest(m) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2));
}

// 前回の実行が強制終了して書き換えが残っていれば、開始時に復元する
function recoverLeftovers() {
  if (!fs.existsSync(MANIFEST)) return;
  const m = readManifest();
  const names = Object.keys(m);
  if (names.length) {
    console.warn(`前回の実行の書き換えが残っていたため復元します: ${names.join(", ")}`);
    for (const [name, absPath] of Object.entries(m)) {
      const bak = path.join(BACKUP_DIR, name);
      if (fs.existsSync(bak)) fs.copyFileSync(bak, absPath);
    }
  }
  fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
}

// ファイルを退避してから書き換える
function patchFile(absPath, replacer) {
  const original = fs.readFileSync(absPath, "utf8");
  const name = path.basename(absPath);
  const m = readManifest();
  if (!m[name]) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    fs.writeFileSync(path.join(BACKUP_DIR, name), original);
    m[name] = absPath;
    writeManifest(m);
  }
  const patched = replacer(original);
  if (patched === original) throw new Error(`書き換えに失敗（対象が見つからない）: ${absPath}`);
  fs.writeFileSync(absPath, patched);
}

// providers.ts のプロバイダーURLをモックへ差し替える。
// パスはプロバイダーごとに変えてあり、どの経路を通ったかをモック側で判別できる:
//   /v1/chat/completions      … OpenAI 直接
//   /v1/messages              … Anthropic 直接
//   /api/v1/chat/completions  … OpenRouter 経由
function patchProviders(mockBase) {
  patchFile(PROVIDERS, (s) =>
    s.replace(OPENAI_URL, `${mockBase}/v1/chat/completions`)
     .replace(ANTHROPIC_URL, `${mockBase}/v1/messages`)
     .replace(OPENROUTER_URL, `${mockBase}/api/v1/chat/completions`)
  );
}

// 退避したファイルをすべて元に戻す
function restoreAll() {
  if (!fs.existsSync(MANIFEST)) return;
  for (const [name, absPath] of Object.entries(readManifest())) {
    const bak = path.join(BACKUP_DIR, name);
    if (fs.existsSync(bak)) fs.copyFileSync(bak, absPath);
  }
  fs.rmSync(BACKUP_DIR, { recursive: true, force: true });

  const now = fs.readFileSync(PROVIDERS, "utf8");
  if (!now.includes(OPENAI_URL) || !now.includes(ANTHROPIC_URL) || !now.includes(OPENROUTER_URL)) {
    console.error("!! providers.ts の復元に失敗しました。git checkout worker/src/ を実行してください");
  }
}

// wrangler dev を起動し、応答するまで待つ
async function startWorker(port, extraVars = {}) {
  // KEY_SALT は実行ごとにユニークにする。
  // レート制限のKVキーは HMAC(KEY_SALT, ip) で導出されるため、固定値だと
  // 「レート制限を意図的に発動させるテスト」の結果がローカルKVに残り、
  // 次のスイートのログインが 429 で弾かれてしまう（ウィンドウは60秒）。
  const vars = {
    PASSWORD: "testpass123",
    KEY_SALT: `test-salt-${process.pid}-${Date.now()}`,
    OPENAI_API_KEY: "mock-key",
    ANTHROPIC_API_KEY: "mock-key",
    OPENROUTER_API_KEY: "mock-key",
    ...extraVars,
  };
  const args = ["wrangler", "dev", "--port", String(port)];
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);

  const logs = [];
  const proc = spawn("npx", args, { cwd: WORKER_DIR, shell: true, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (d) => logs.push(String(d)));
  proc.stderr.on("data", (d) => logs.push(String(d)));

  // 初回ビルドや連続実行時は起動に時間がかかることがあるため余裕を持って待つ
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(`${base}/departments`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return { proc, base, logs };
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  killTree(proc);
  throw new Error(
    "wrangler dev が起動しませんでした。worker/wrangler.toml があるか確認してください:\n" +
    logs.join("").slice(-2000)
  );
}

// shell 経由で起動しているため、子だけ kill すると wrangler が孤児になり
// ポートを掴んだままになる。プロセスツリーごと落とす。
function killTree(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === "win32") {
    try {
      require("child_process").spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      return;
    } catch {}
  }
  try { process.kill(-proc.pid); } catch { try { proc.kill(); } catch {} }
}

function stopWorker(worker) {
  if (worker && worker.proc) killTree(worker.proc);
}

// 前回の残骸を回収し、今回の終了時にも復元されるようにする
function installCleanup() {
  recoverLeftovers();
  process.on("exit", restoreAll);
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129], ["SIGBREAK", 149]]) {
    try { process.on(sig, () => { restoreAll(); process.exit(code); }); } catch {}
  }
  process.on("uncaughtException", (e) => { restoreAll(); console.error(e); process.exit(1); });
  process.on("unhandledRejection", (e) => { restoreAll(); console.error(e); process.exit(1); });
}

module.exports = {
  patchProviders, patchFile, restoreAll,
  // 後方互換の別名
  restoreProviders: restoreAll, restoreFiles: restoreAll,
  startWorker, stopWorker, installCleanup, recoverLeftovers,
  ROOT, WORKER_DIR, PROVIDERS,
};
