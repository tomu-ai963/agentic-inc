// P2-11: 部署データ（icon / color / id / name）経由の XSS / CSSインジェクション対策
//
// Phase 2 で部署が編集可能になると stored XSS の入口になるため、
// 悪意ある部署データを流し込んでもHTMLとして解釈されないことを検証する。
const http = require("http");
const { check, section, report, sleep } = require("../lib/check");
const { bootApp } = require("../lib/jsdom-app");

const PORT = 8913;
const WORKER_URL = `http://127.0.0.1:${PORT}`;

const SAFE_DEPTS = [
  { id: "strategy", name: "経営企画部", icon: "🏛️", color: "#c084fc", provider: "anthropic", model: "claude-sonnet-4-6" },
  { id: "engineering", name: "開発部", icon: "💻", color: "#10b981", provider: "openai", model: "gpt-4o" },
];

// 攻撃用データ
const EVIL_DEPTS = [
  { id: "evil1", name: '<img src=x onerror="alert(1)">名前', icon: "<script>alert(1)</script>", color: "#000", provider: "openai", model: "gpt-4o" },
  { id: "evil2", name: "色攻撃", icon: '" onerror="alert(1)', color: "red; } * { display:none } /*", provider: "openai", model: "gpt-4o" },
  { id: "evil3", name: "JS文脈攻撃", icon: "🙂", color: "javascript:alert(1)", provider: "openai", model: "gpt-4o" },
  // id 自体が不正なもの（描画対象から除外されるべき）
  { id: 'a" onmouseover="alert(1)', name: "不正ID1", icon: "x", color: "#fff", provider: "openai", model: "gpt-4o" },
  { id: "has space", name: "不正ID2", icon: "x", color: "#fff", provider: "openai", model: "gpt-4o" },
  { id: "<img src=x>", name: "不正ID3", icon: "x", color: "#fff", provider: "openai", model: "gpt-4o" },
  { id: "'); alert(1); //", name: "不正ID4", icon: "x", color: "#fff", provider: "openai", model: "gpt-4o" },
];

let departments = SAFE_DEPTS;
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const head = { "Content-Type": "application/json" };
    res.writeHead(200, head);
    if (req.url === "/departments") return res.end(JSON.stringify({ ok: true, departments }));
    if (req.url === "/meeting") {
      const body = JSON.parse(raw || "{}");
      const results = {};
      for (const id of body.dept_ids || []) results[id] = { ok: true, text: "回答" };
      return res.end(JSON.stringify({ ok: true, results }));
    }
    res.end(JSON.stringify({ ok: true, messages: [], cleared: 1 }));
  });
});

async function boot() {
  const r = await bootApp({ workerUrl: WORKER_URL, token: "t" });
  await sleep(400);
  return r;
}

async function run() {
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  section("通常の部署データ（既存動作に影響がないこと）");
  departments = SAFE_DEPTS;
  {
    const { w, errors } = await boot();
    const doc = w.document;
    check("部署が2件描画される", doc.querySelectorAll("#deptList .dept-item").length === 2);
    check("部署名が表示される", doc.getElementById("deptList").textContent.includes("経営企画部"));
    check("色が style に反映される",
      doc.querySelector("#deptList .dot").getAttribute("style").includes("#c084fc"));
    check("先頭部署が自動選択される", doc.getElementById("chatHead").textContent.includes("経営企画部"));

    // イベント委譲（インラインonclickを廃止したので、ここが壊れると操作不能になる）
    doc.querySelectorAll("#deptList .dept-item")[1]
      .dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await sleep(200);
    check("クリックで部署が切り替わる（イベント委譲）",
      doc.getElementById("chatHead").textContent.includes("開発部"));

    const cb = doc.querySelector("#meetingChecks input");
    cb.checked = true;
    cb.dispatchEvent(new w.Event("change", { bubbles: true }));
    check("チェックで .on が付く（イベント委譲）", cb.closest(".check").classList.contains("on"));
    cb.checked = false;
    cb.dispatchEvent(new w.Event("change", { bubbles: true }));
    check("外すと .on が消える", !cb.closest(".check").classList.contains("on"));
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("悪意ある部署データ");
  departments = EVIL_DEPTS;
  {
    const { w, errors, alerts } = await boot();
    const doc = w.document;
    const html = doc.getElementById("deptList").innerHTML;

    check("alert が発火しない", alerts.length === 0, JSON.stringify(alerts));
    // 注意: jsdom は innerHTML 経由の <script> を実行しないため、alert だけでは
    // 検知しきれない。要素・属性が生成されていないことを構造的に確認する。
    check("描画領域に script が注入されていない",
      doc.querySelectorAll("#deptList script, #meetingChecks script, #meetingGrid script").length === 0);
    const scripts = [...doc.querySelectorAll("script")].map((s) => s.getAttribute("src") || "(inline)");
    check("ページ全体の script が想定どおり（config.js + register-sw.js + inline）",
      JSON.stringify(scripts) === JSON.stringify(["config.js", "register-sw.js", "(inline)"]), JSON.stringify(scripts));
    check("img 要素が注入されていない", doc.querySelectorAll("#deptList img").length === 0);
    check("onerror 属性を持つ要素が無い",
      [...doc.querySelectorAll("#deptList *")].every((el) => !el.hasAttribute("onerror")));
    check("onmouseover 属性を持つ要素が無い",
      [...doc.querySelectorAll("#deptList *")].every((el) => !el.hasAttribute("onmouseover")));

    check("HTMLタグが文字列として表示される（name）",
      doc.getElementById("deptList").textContent.includes('<img src=x onerror="alert(1)">名前'));
    check("HTMLソース上でエスケープされている",
      html.includes("&lt;img src=x") && html.includes("&lt;scr"), html.slice(0, 200));
    check("生のタグがHTMLソースに現れない",
      !html.includes("<script") && !html.includes("<img"), html.slice(0, 200));

    const renderedIds = [...doc.querySelectorAll("#deptList .dept-item")].map((el) => el.dataset.deptId);
    check("不正なIDの部署は表示から除外される", renderedIds.length === 3, JSON.stringify(renderedIds));
    check("除外後も正当な部署は残る", renderedIds.join(",") === "evil1,evil2,evil3", JSON.stringify(renderedIds));

    const styles = [...doc.querySelectorAll("#deptList .dot")].map((e) => e.getAttribute("style"));
    check("不正なcolorは既定色にフォールバックする",
      styles.every((s) => /^background:#[0-9A-Fa-f]{3,8}$/.test(s)), JSON.stringify(styles));
    check("CSSインジェクション文字列が style に入らない",
      styles.every((s) => !s.includes("display:none") && !s.includes("javascript:")), JSON.stringify(styles));
    check("正当なcolorはそのまま使われる", styles[0] === "background:#000", styles[0]);
    check("JSエラーなし", errors.length === 0, errors.join(" | "));
  }

  section("会議室グリッドのエスケープ");
  departments = EVIL_DEPTS;
  {
    const { w, alerts } = await boot();
    const doc = w.document;
    const checksHtml = doc.getElementById("meetingChecks").innerHTML;
    check("チェック欄でエスケープされている",
      checksHtml.includes("&lt;scr") && !checksHtml.includes("<script") && !checksHtml.includes("<img"),
      checksHtml.slice(0, 200));

    doc.querySelectorAll("#meetingChecks input").forEach((cb) => { cb.checked = true; });
    doc.getElementById("meetingInput").value = "議題";
    await w.sendMeeting();
    await sleep(400);

    const gridHtml = doc.getElementById("meetingGrid").innerHTML;
    check("招集結果グリッドで script が実行されない", alerts.length === 0, JSON.stringify(alerts));
    check("招集結果グリッドがエスケープされている", !gridHtml.includes("<script>alert(1)</script>"));
    check("グリッドに img 注入が無い", doc.querySelectorAll("#meetingGrid img").length === 0);
    check("グリッドのstyleにCSSインジェクションが無い",
      [...doc.querySelectorAll("#meetingGrid [style]")].every((e) =>
        /^color:#[0-9A-Fa-f]{3,8}$/.test(e.getAttribute("style"))));
    check("各部署の回答セルが取得できている（id が壊れていない）",
      [...doc.querySelectorAll("#meetingGrid .mpanel-body")].every((c) => c.textContent.includes("回答")));
  }

  await new Promise((r) => server.close(r));
  process.exit(report() ? 0 : 1);
}
run().catch((e) => { console.error("harness error:", e); process.exit(2); });
