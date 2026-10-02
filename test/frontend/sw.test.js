// Service Worker（frontend/sw.js）のキャッシュ方針の検証
//
// 実ファイルの sw.js を vm 上で実行し、caches / fetch / self をモックして
// install・activate・fetch の各イベントを直接発火させる。
// 確認すること:
//   - プリキャッシュ対象が実在し、install で全件キャッシュされる
//   - activate で旧バージョンのキャッシュだけが消える
//   - 別オリジン（Worker API）と GET 以外は横取りしない（会話やトークンをキャッシュしない）
//   - オンラインはネットワーク優先、オフライン時のみキャッシュを返す
//   - 両HTMLが register-sw.js を読み込んでいる
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { check, section, report } = require("../lib/check");
const { FRONTEND_DIR } = require("../lib/jsdom-app");

const ORIGIN = "https://example.github.io";
const BASE = `${ORIGIN}/agentic-inc/`;
const SW_SRC = fs.readFileSync(path.join(FRONTEND_DIR, "sw.js"), "utf8");

const abs = (u) => new URL(typeof u === "string" ? u : u.url, BASE).href;
const noSearch = (u) => u.split("?")[0];

function fakeResponse(body, { ok = true, type = "basic" } = {}) {
  return { body, ok, type, clone() { return fakeResponse(body, { ok, type }); } };
}

// sw.js を新しい環境で読み込む。network(url) が null を返すとオフライン扱い
function loadSW({ network, existingCaches = [] } = {}) {
  const store = new Map(existingCaches.map((k) => [k, new Map()]));
  const fetched = [];
  const cacheOf = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      async addAll(urls) {
        for (const u of urls) {
          const r = await sandbox.fetch(abs(u));
          if (!r.ok) throw new Error(`addAll failed: ${u}`);
          m.set(abs(u), r);
        }
      },
      async put(req, res) { m.set(abs(req), res); },
      async match(req, opts = {}) {
        const key = abs(req);
        if (m.has(key)) return m.get(key);
        if (opts.ignoreSearch) {
          for (const [k, v] of m) if (noSearch(k) === noSearch(key)) return v;
        }
        return undefined;
      },
    };
  };
  const listeners = {};
  const sandbox = {
    URL,
    console,
    self: {
      location: new URL("sw.js", BASE),
      addEventListener: (t, fn) => (listeners[t] = fn),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: {
      open: async (n) => cacheOf(n),
      keys: async () => [...store.keys()],
      delete: async (n) => store.delete(n),
    },
    fetch: async (req) => {
      const url = abs(req);
      fetched.push(url);
      const r = network ? network(url) : fakeResponse(`net:${url}`);
      if (r === null) throw new TypeError("Failed to fetch");
      return r;
    },
  };
  vm.runInNewContext(SW_SRC, sandbox);
  const cacheName = vm.runInNewContext("CACHE", sandbox);
  const precache = vm.runInNewContext("PRECACHE", sandbox);

  // イベント発火ヘルパー
  async function lifecycle(type) {
    let p;
    listeners[type]({ waitUntil: (x) => (p = x) });
    await p;
  }
  async function request(url, { method = "GET", mode = "cors" } = {}) {
    let responded = null;
    listeners.fetch({ request: { url: abs(url), method, mode }, respondWith: (p) => (responded = p) });
    return responded; // null なら横取りしていない
  }
  return { store, fetched, cacheName, precache, lifecycle, request };
}

(async () => {
  section("プリキャッシュ対象");
  {
    const sw = loadSW();
    const missing = sw.precache.filter((u) => u !== "./" && !fs.existsSync(path.join(FRONTEND_DIR, u)));
    check("PRECACHE のファイルがすべて frontend/ に実在する", missing.length === 0, `missing: ${missing}`);
    const manifest = JSON.parse(fs.readFileSync(path.join(FRONTEND_DIR, "manifest.webmanifest"), "utf8"));
    const notCached = manifest.icons.map((i) => i.src).filter((s) => !sw.precache.includes(s));
    check("manifest のアイコンがすべてプリキャッシュ対象", notCached.length === 0, `not cached: ${notCached}`);

    await sw.lifecycle("install");
    const cached = sw.store.get(sw.cacheName);
    check("install で全件キャッシュされる", cached && cached.size === sw.precache.length, `size=${cached && cached.size}`);
  }

  section("activate");
  {
    const sw = loadSW({ existingCaches: ["agentic-inc-v0", "other-app-cache"] });
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    const keys = [...sw.store.keys()];
    check("旧バージョン agentic-inc-v0 が削除される", !keys.includes("agentic-inc-v0"), keys);
    check("現行キャッシュは残る", keys.includes(sw.cacheName), keys);
    check("無関係なキャッシュは消さない", keys.includes("other-app-cache"), keys);
  }

  section("横取りしないリクエスト");
  {
    const sw = loadSW();
    await sw.lifecycle("install");
    const api = await sw.request("https://agentic-inc-worker.inverted-triangle-leef.workers.dev/departments");
    check("Worker API（別オリジン）は横取りしない", api === null);
    const font = await sw.request("https://fonts.googleapis.com/css2?family=Syne");
    check("Google Fonts（別オリジン）は横取りしない", font === null);
    const post = await sw.request("app.html", { method: "POST" });
    check("GET 以外は横取りしない", post === null);
    const apiCached = [...sw.store.get(sw.cacheName).keys()].some((k) => !k.startsWith(ORIGIN));
    check("キャッシュに別オリジンの項目が無い", !apiCached);
  }

  section("オンライン（ネットワーク優先）");
  {
    let version = "v1";
    const sw = loadSW({ network: (u) => fakeResponse(`${version}:${u}`) });
    await sw.lifecycle("install");
    version = "v2";
    const res = await (await sw.request("app.html", { mode: "navigate" }));
    check("最新のネットワーク応答を返す", res.body === `v2:${BASE}app.html`, res.body);
    const cached = sw.store.get(sw.cacheName).get(`${BASE}app.html`);
    check("取得した応答でキャッシュを更新する", cached.body === `v2:${BASE}app.html`, cached.body);
  }
  {
    let fail = false;
    const sw = loadSW({ network: (u) => (fail ? fakeResponse("error page", { ok: false }) : fakeResponse(`ok:${u}`)) });
    await sw.lifecycle("install");
    fail = true;
    await sw.request("config.js");
    const cached = sw.store.get(sw.cacheName).get(`${BASE}config.js`);
    check("エラー応答（404等）でキャッシュを上書きしない", cached.body === `ok:${BASE}config.js`, cached.body);
  }

  section("オフライン");
  {
    let online = true;
    const sw = loadSW({ network: (u) => (online ? fakeResponse(`cached:${u}`) : null) });
    await sw.lifecycle("install");
    online = false;
    const res = await sw.request("app.html", { mode: "navigate" });
    check("キャッシュ済みページを返す", res.body === `cached:${BASE}app.html`, res.body);
    const q = await sw.request("index.html?from=pwa", { mode: "navigate" });
    check("クエリ付きURLでもキャッシュに当たる", q.body === `cached:${BASE}index.html`, q.body);
    const nav = await sw.request("unknown.html", { mode: "navigate" });
    check("未キャッシュのページ遷移は index.html で代替", nav.body === `cached:${BASE}index.html`, nav.body);
    let threw = false;
    try { await sw.request("unknown.js"); } catch { threw = true; }
    check("未キャッシュのサブリソースはエラーのまま返す", threw);
  }

  section("登録スクリプト");
  for (const page of ["index.html", "app.html"]) {
    const html = fs.readFileSync(path.join(FRONTEND_DIR, page), "utf8");
    check(`${page} が register-sw.js を読み込む`, /<script src="register-sw\.js"/.test(html));
  }
  const reg = fs.readFileSync(path.join(FRONTEND_DIR, "register-sw.js"), "utf8");
  check("sw.js を相対パスで登録する（サブパス配信対応）", /register\("sw\.js"\)/.test(reg));

  process.exit(report() ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
