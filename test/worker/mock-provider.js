// テスト用のモックLLMプロバイダー。
// OpenAI / Anthropic 両方のレスポンス形状を返し、モードで挙動を切り替える。
//
//   ok           … 正常応答（受け取った model / max_tokens を本文に埋めて返す）
//   slow         … 1.5秒遅延してから正常応答（並行リクエストの読み書きを重ねる用）
//   hang         … 応答を返さない（タイムアウト検証用）
//   error401     … APIキー断片を含む“生々しい”エラー（漏洩しないことの検証用）
//   badshape     … 200 だが想定外の形の応答
//   thinking     … 推論モデル相当の応答。Anthropic は content 先頭に thinking ブロックが
//                  入り text ブロックが複数に割れる。OpenAI互換は message.reasoning が付く
//   thinkingonly … Anthropic で thinking ブロックのみ・text ブロックが1つも無い応答
const http = require("http");

// 実際のプロバイダーが返しがちな、鍵の断片を含むエラー文言
const LEAKY_MESSAGE =
  "Incorrect API key provided: sk-proj-SECRET123456789. You can find your API key at https://platform.openai.com/account/api-keys";

// thinking / reasoning の中身。ユーザーに見せてはいけない文字列として検証に使う
const THINKING_TEXT = "INTERNAL-THINKING-SHOULD-NOT-BE-SHOWN";
// text ブロックが複数に割れたとき、連結されているかを見るための2つ目のブロック
const TEXT_SUFFIX = "-TAIL";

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

      let payload;
      if (isAnthropic) {
        if (mode === "thinkingonly") {
          payload = { content: [{ type: "thinking", thinking: THINKING_TEXT }] };
        } else if (mode === "thinking") {
          // 実際の推論モデルと同じく、先頭が thinking で text が複数に割れる形
          payload = {
            content: [
              { type: "thinking", thinking: THINKING_TEXT },
              { type: "text", text },
              { type: "text", text: TEXT_SUFFIX },
            ],
          };
        } else {
          payload = { content: [{ type: "text", text }] };
        }
      } else if (mode === "thinking" || mode === "thinkingonly") {
        // OpenAI互換形式では推論内容は content ではなく reasoning に入る
        payload = {
          choices: [{ message: { role: "assistant", reasoning: THINKING_TEXT, content: text } }],
        };
      } else {
        payload = { choices: [{ message: { role: "assistant", content: text } }] };
      }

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
    THINKING_TEXT,
    TEXT_SUFFIX,
  };
}

module.exports = { createMockProvider, LEAKY_MESSAGE, THINKING_TEXT, TEXT_SUFFIX };
