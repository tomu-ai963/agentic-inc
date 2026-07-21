// テスト用のモックLLMプロバイダー。
// OpenAI / Anthropic 両方のレスポンス形状を返し、モードで挙動を切り替える。
//
//   ok        … 正常応答（受け取った model / max_tokens を本文に埋めて返す）
//   slow      … 1.5秒遅延してから正常応答（並行リクエストの読み書きを重ねる用）
//   hang      … 応答を返さない（タイムアウト検証用）
//   error401  … APIキー断片を含む“生々しい”エラー（漏洩しないことの検証用）
//   badshape  … 200 だが想定外の形の応答
const http = require("http");

// 実際のプロバイダーが返しがちな、鍵の断片を含むエラー文言
const LEAKY_MESSAGE =
  "Incorrect API key provided: sk-proj-SECRET123456789. You can find your API key at https://platform.openai.com/account/api-keys";

function createMockProvider(port = 8901) {
  let mode = "ok";
  const requests = []; // 受け取ったリクエストボディの記録

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body = {};
      try { body = JSON.parse(raw); } catch {}
      requests.push({ url: req.url, body });

      const head = { "Content-Type": "application/json" };
      if (mode === "hang") return; // 応答を返さずソケットを保持

      if (mode === "error401") {
        res.writeHead(401, head);
        return res.end(JSON.stringify({ error: { message: LEAKY_MESSAGE, type: "invalid_request_error" } }));
      }
      if (mode === "badshape") {
        res.writeHead(200, head);
        return res.end(JSON.stringify({ unexpected: true }));
      }

      const isAnthropic = req.url.includes("/v1/messages");
      const text = `MOCK-OK(model=${body.model},max_tokens=${body.max_tokens})`;
      const payload = isAnthropic
        ? { content: [{ type: "text", text }] }
        : { choices: [{ message: { role: "assistant", content: text } }] };

      setTimeout(() => {
        res.writeHead(200, head);
        res.end(JSON.stringify(payload));
      }, mode === "slow" ? 1500 : 0);
    });
  });

  return {
    base: `http://127.0.0.1:${port}`,
    start: () => new Promise((r) => server.listen(port, "127.0.0.1", r)),
    stop: () => new Promise((r) => server.close(r)),
    setMode: (m) => { mode = m; },
    requests,
    clear: () => { requests.length = 0; },
    LEAKY_MESSAGE,
  };
}

module.exports = { createMockProvider, LEAKY_MESSAGE };
