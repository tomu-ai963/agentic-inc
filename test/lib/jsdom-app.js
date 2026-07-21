// フロントエンドのHTMLを jsdom で起動する共通ヘルパー。
//
// 実ファイル（frontend/*.html）をそのまま読み込み、書き換えずに検証する。
// WORKER_URL は config.js（window.WORKER_URL）由来なので、jsdom では
// 外部スクリプトを読まず beforeParse でモックのURLを注入する。
// （config.js の読み込み自体を検証するテストは config.test.js で別途行う）
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const FRONTEND_DIR = path.join(__dirname, "..", "..", "frontend");

function frontendFile(name) {
  // APP_HTML 等の環境変数で差し替え可能（変更前後の比較検証に使う）
  const override = process.env[name === "app.html" ? "APP_HTML" : "INDEX_HTML"];
  return override || path.join(FRONTEND_DIR, name);
}

/**
 * app.html を jsdom で起動する。
 * @param {object} opts
 *   workerUrl  … window.WORKER_URL に入れる値（モックサーバーのURL）
 *   token      … sessionStorage に入れるセッショントークン
 *   pointer    … "fine" | "coarse" | undefined（matchMedia の差し替え）
 *   onWindow   … 追加でwindowをいじりたい場合のコールバック
 */
async function bootApp(opts = {}) {
  const { workerUrl, token = "test-token", pointer, onWindow } = opts;
  const html = fs.readFileSync(frontendFile("app.html"), "utf8");

  const errors = [];
  const alerts = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(String(e.message || e)));

  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    url: "http://localhost/app.html",
    virtualConsole: vc,
    pretendToBeVisual: true,
    // ページのスクリプトは構築中に走るため、依存物は beforeParse で先に入れる
    beforeParse(w) {
      if (workerUrl) w.WORKER_URL = workerUrl;
      if (token) w.sessionStorage.setItem("agentic_token", token);
      w.fetch = (...a) => fetch(...a); // jsdom には fetch が無いので Node のものを使う
      w.confirm = () => true;
      w.alert = (m) => alerts.push(String(m)); // XSS成功の検知に使う
      if (pointer) {
        w.matchMedia = (q) => ({
          media: q,
          matches: q.includes("pointer: coarse") ? pointer === "coarse" : pointer === "fine",
          addEventListener() {}, removeEventListener() {},
          addListener() {}, removeListener() {},
        });
      }
      if (onWindow) onWindow(w);
    },
  });

  const w = dom.window;
  await new Promise((r) => w.addEventListener("load", r));
  return { w, errors, alerts };
}

// 表示中のチャット吹き出しをテキスト配列で返す
const bubbles = (w) =>
  [...w.document.querySelectorAll("#messages .bubble")].map((b) => b.textContent.trim());

// 要素のテキスト
const text = (w, id) => (w.document.getElementById(id)?.textContent || "").trim();

module.exports = { bootApp, bubbles, text, FRONTEND_DIR, frontendFile };
