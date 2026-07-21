// Agentic Inc. フロントエンド共通設定
//
// index.html / app.html の両方がこのファイルを読み込む。
// Worker を作り直した場合など URL を変えるときは、ここ1箇所だけ書き換える。
// （ビルドツールを使わない構成のため、グローバル変数として渡している）
window.WORKER_URL = "https://agentic-inc-worker.inverted-triangle-leef.workers.dev";
