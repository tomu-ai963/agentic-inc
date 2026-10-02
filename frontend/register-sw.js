// Service Worker の登録（index.html / app.html の両方がこのファイルを読み込む）
//
// sw.js は相対パスで登録するため、スコープは配置ディレクトリ配下になる
// （GitHub Pages のサブパス配信でもそのまま動く）。
// 未対応ブラウザや file:// で開いた場合は何もしない。
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((e) => {
      console.warn("Service Worker の登録に失敗しました:", e);
    });
  });
}
