// Agentic Inc. Service Worker
//
// 方針:
// - 対象は同一オリジンの静的ファイル（HTML / JS / manifest / アイコン）の GET のみ。
//   Worker API（別オリジン）や Google Fonts は横取りしない。会話内容やトークンを
//   含むレスポンスがキャッシュに残らないようにするため。
// - ネットワーク優先。成功したらキャッシュを更新し、オフライン時のみキャッシュを返す。
//   デプロイした変更はオンラインなら即反映される（キャッシュ版の固定化を避ける）。
// - プリキャッシュの内容を変えたら CACHE のバージョンを上げる（古いキャッシュは activate で削除）。
const CACHE = "agentic-inc-v1";

const PRECACHE = [
  "./",
  "index.html",
  "app.html",
  "config.js",
  "register-sw.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-192.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "icons/favicon-32.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith("agentic-inc-") && k !== CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    // 正常な同一オリジン応答だけ保存する（エラーページ等で上書きしない）
    if (res.ok && res.type === "basic") cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    // 未キャッシュのページ遷移はログイン画面で代替する
    if (req.mode === "navigate") {
      const fallback = await cache.match("index.html");
      if (fallback) return fallback;
    }
    throw err;
  }
}
