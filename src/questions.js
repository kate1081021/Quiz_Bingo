// スプレッドシート(CSV/TSV)から問題を読み込む
// 列: 種類 | 問題文 | 選択肢1 | 選択肢2 | 選択肢3 | 選択肢4 | 正解 | 配点 | 採点
//   種類: 4択 / 3択 / 2択 / ○×   (空なら選択肢の数で判断)
//   正解: 番号(1〜4) か 選択肢の文字そのもの。○×なら ○ か ×
//   配点: 空なら1000
//   採点: いまは使っていない（全問「速いほど高得点」）
//   特別: 「2倍」「3」など。点数がその倍率になる特別問題（ふだんの流れには出ず、主催が好きなときに出す）。空=ふつう

export function parseTable(text) {
  text = String(text || "").replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const sep = firstLine.includes("\t") ? "\t" : ",";
  const rows = [];
  let row = [],
    cell = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

const OX = ["○", "×"];
const normOX = (s) => {
  s = String(s).trim();
  if (/^(○|〇|◯|o|O|まる|マル)$/.test(s)) return "○";
  if (/^(×|✕|✖|x|X|ばつ|バツ)$/.test(s)) return "×";
  return s;
};

// 特別問題の倍率（「2倍」「2」「×2」「ｘ３」など）。ふつうの問題は 0
export const BONUS_MAX = 100;
export function parseBonus(v) {
  const m = String(v ?? "").normalize("NFKC").match(/\d+(\.\d+)?/);
  const x = m ? Math.round(+m[0]) : 0;
  return x > 1 ? Math.min(BONUS_MAX, x) : 0;
}
const cleanBonus = (v) => (Math.round(+v) > 1 ? Math.min(BONUS_MAX, Math.round(+v)) : 0);

export function parseQuestions(text) {
  const rows = parseTable(text);
  const errors = [];
  const questions = [];
  if (!rows.length) return { questions, errors };

  // 見出し行があれば列の位置をそこから決める
  let col = { type: 0, text: 1, c: [2, 3, 4, 5], answer: 6, points: 7, scoring: 8, bonus: 9 };
  let start = 0;
  const head = rows[0];
  if (head.some((h) => /問題/.test(h))) {
    start = 1;
    const find = (re) => head.findIndex((h) => re.test(h));
    const choiceCols = head.map((h, i) => (/選択肢|^[A-DＡ-Ｄ]$/.test(h) ? i : -1)).filter((i) => i >= 0);
    col = {
      type: find(/種類|形式|タイプ/),
      text: find(/問題/),
      c: choiceCols.length ? choiceCols : [2, 3, 4, 5],
      answer: find(/正解|答え/),
      points: find(/配点|点数|ポイント/),
      scoring: find(/採点|方式|早押し/),
      bonus: find(/特別|倍率|ボーナス/),
    };
  }
  const get = (r, i) => (i >= 0 && i < r.length ? r[i] : "");

  for (let n = start; n < rows.length; n++) {
    const r = rows[n];
    const line = n + 1;
    const qtext = get(r, col.text);
    let type = get(r, col.type).replace(/\s/g, "");
    let choices = col.c.map((i) => get(r, i)).filter((c) => c !== "");
    if (/○|〇|◯|×|マル|まる|OX|ox/i.test(type)) {
      type = "ox";
      choices = OX.slice();
    } else {
      if (!choices.length) {
        errors.push(`${line}行目: 選択肢がありません`);
        continue;
      }
      type = choices.length === 2 ? "2" : String(choices.length);
    }
    if (choices.length < 2 || choices.length > 4) {
      errors.push(`${line}行目: 選択肢は2〜4個にしてください`);
      continue;
    }
    const ansRaw = get(r, col.answer);
    let answer = -1;
    const asNum = parseInt(ansRaw.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)), 10);
    if (type === "ox") answer = OX.indexOf(normOX(ansRaw));
    if (answer < 0) answer = choices.indexOf(ansRaw);
    if (answer < 0 && asNum >= 1 && asNum <= choices.length && String(asNum) === ansRaw.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))) answer = asNum - 1;
    if (answer < 0) {
      errors.push(`${line}行目: 正解「${ansRaw}」が選択肢と合いません`);
      continue;
    }
    const pts = parseInt(get(r, col.points), 10);
    const bonus = parseBonus(get(r, col.bonus)) || parseBonus((get(r, col.scoring).match(/\d+\s*倍/) || [""])[0]);
    questions.push({
      text: qtext,
      type,
      choices,
      answer,
      points: pts > 0 ? pts : 1000,
      speed: /早押し|はやおし|スピード|speed/i.test(get(r, col.scoring)),
      ...(bonus > 1 ? { bonus } : {}),
    });
  }
  return { questions, errors };
}

// 主催画面・枠から届いた問題を安全な形にそろえる
export function cleanQuestions(list) {
  return (Array.isArray(list) ? list : [])
    .filter((q) => q && Array.isArray(q.choices) && q.choices.length >= 2 && q.choices.length <= 4 && q.answer >= 0 && q.answer < q.choices.length)
    .slice(0, 500)
    .map((q) => ({
      ...(cleanBonus(q.bonus) ? { bonus: cleanBonus(q.bonus) } : {}),
      text: String(q.text ?? "").slice(0, 300),
      type: q.type === "ox" ? "ox" : String(q.choices.length),
      choices: q.type === "ox" ? ["○", "×"] : q.choices.map((c) => String(c ?? "").slice(0, 80)),
      answer: q.answer | 0,
      points: Math.round(+q.points) > 0 ? Math.min(100000, Math.round(+q.points)) : 1000,
      speed: !!q.speed,
    }));
}
