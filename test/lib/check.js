// テスト用の最小アサーションヘルパー（テストフレームワークは使わない）
let pass = 0;
let fail = 0;

function check(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}\n        ${String(detail).slice(0, 300)}`);
  }
}

function section(title) {
  console.log(`\n[${title}]`);
}

// 集計を出力し、失敗があれば非ゼロで終了する
function report() {
  console.log(`\n===== 結果: ${pass} passed, ${fail} failed =====`);
  return fail === 0;
}

function counts() {
  return { pass, fail };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { check, section, report, counts, sleep };
