// 参加者スマホの文言と見た目の初期値。開発モードで上書きできる。
// {group} {name} {n} {total} {rank} {score} {x} はどの文言でも自動で置きかわる（{x}=特別問題の倍率）
window.DEFAULT_TEXTS = {
  title: ["タイトル", "{group}クイズ"],
  joinLead: ["参加画面の説明", "名前を入れて参加してね"],
  namePlaceholder: ["名前の入力欄", "名前"],
  joinButton: ["参加ボタン", "参加する"],
  nameTaken: ["名前が被ったとき", "「{name}」さんはもう参加しています。あなたですか？"],
  nameTakenYes: ["被ったとき：はい", "はい、自分です"],
  nameTakenNo: ["被ったとき：いいえ", "いいえ、名前を変える"],
  joined: ["待機画面：あいさつ", "{name}さん、参加OK！"],
  waiting: ["待機画面：説明", "はじまるまで少し待ってね"],
  waitingNext: ["待機画面：クイズの途中", "次の問題まで少し待ってね"],
  waitingEnd: ["待機画面：全問おわったあと", "結果発表まで少し待ってね"],
  rulesTitle: ["ルール説明：見出し", "ルール"],
  rulesBody: ["ルール説明：本文（1行に1つ）", "正解すると点数ゲット\n速く答えるほど高得点\n押したら答えは変えられません\n同点なら速く答えた人が上", "multi"],
  questionLabel: ["問題番号", "第{n}問 / 全{total}問"],
  listen: ["問題を聞く画面", "問題をよく聞いてね"],
  bonus: ["特別問題の印（{x}=倍率）", "点数{x}倍！"],
  answered: ["回答後", "回答しました"],
  closed: ["締め切り", "締め切り！"],
  noAnswer: ["未回答のとき", "未回答"],
  yourAnswer: ["あなたの回答", "あなたの回答"],
  correct: ["正解のとき", "正解！"],
  wrong: ["不正解のとき", "ざんねん…"],
  correctIs: ["正解の案内", "正解は"],
  rankingTitle: ["順位：見出し", "ただいまの順位"],
  yourRank: ["順位：あなた", "あなたは {rank}位"],
  finalTitle: ["最終結果：見出し", "最終結果"],
  endTitle: ["おつかれさま画面：見出し", "おつかれさま！"],
  endThanks: ["おつかれさま画面：答えていない人", "参加ありがとう！"],
  lateNext: ["途中参加：問題の途中で入ったとき", "次の問題から参加できます"],
  points: ["点数", "{score}点"],
  numberTitle: ["数字：見出し", "来て欲しい数字は？"],
  numberButton: ["数字：送信ボタン", "この数字で送る"],
  numberSent: ["数字：送信後", "送信しました！"],
  reconnecting: ["通信が切れたとき", "つながり直しています…"],
};

// 見た目の初期値。[ラベル, 初期値, 種類]。種類: color / font / size / radius / onoff / pattern
window.DEFAULT_STYLE = {
  fontFamily: ["文字の種類（フォント）", "lineseed", "font"],
  font: ["文字の大きさ（全体）", "1", "size"],
  head: ["見出しの大きさ", "1", "size"],
  bg: ["背景の色", "#ffffff", "color"],
  pattern: ["背景の模様", "geo", "pattern"],
  patternDepth: ["模様の濃さ", "1", "size"],
  patternContrast: ["模様のコントラスト（幾何学）", "1", "size"],
  text: ["文字の色", "#2b2f36", "color"],
  sub: ["うすい文字の色", "#8a8f98", "color"],
  accent: ["メインの色（参加ボタンなど）", "#16a3dc", "color"],
  c1: ["選択肢1の色", "#f0465a", "color"],
  c2: ["選択肢2の色", "#2f86f0", "color"],
  c3: ["選択肢3の色", "#f3a712", "color"],
  c4: ["選択肢4の色", "#22b363", "color"],
  good: ["正解の色", "#f0465a", "color"],
  bad: ["不正解の色", "#2f86f0", "color"],
  radius: ["ボタンの角の丸み", "20", "radius"],
  shadow: ["ボタンの立体感", "on", "onoff"],
};

// フォント候補（Google Fonts）。[表示名, CSSのフォント名, 読み込む太さ]
window.FONTS = {
  lineseed: ["LINE Seed", "LINE Seed JP", "400;700;800"],
  mplus: ["まるゴシック（ゲーム機風）", "M PLUS Rounded 1c", "400;700;800;900"],
  zenmaru: ["やさしい丸文字", "Zen Maru Gothic", "400;700;900"],
  mochiy: ["ポップ太字", "Mochiy Pop One", ""],
  dot: ["ドット文字（レトロゲーム）", "DotGothic16", ""],
  dela: ["極太ゴシック", "Dela Gothic One", ""],
  rocknroll: ["ロックンロール", "RocknRoll One", ""],
  kiwi: ["手書きっぽい丸", "Kiwi Maru", "400;500"],
  system: ["スマホの標準", "", ""],
};

window.PATTERNS = { none: "なし", geo: "幾何学", dots: "水玉", stripe: "ななめ線", grid: "方眼" };
window.RADII = { "6": "ほぼ四角", "12": "少し丸", "20": "丸", "40": "まんまる" };

// 色テーマのプリセット。開発モードで1タップで当てられる
window.THEMES = [
  { name: "パーティー（白）", style: {} },
  { name: "レトロドット", style: { fontFamily: "dot", bg: "#f6f1e3", pattern: "grid", text: "#1d1d1d", sub: "#7d7465", accent: "#d82800", c1: "#d82800", c2: "#0058f8", c3: "#e39b00", c4: "#00a03c", good: "#d82800", bad: "#0058f8", radius: "6", shadow: "on" } },
  { name: "ポップ（赤）", style: { fontFamily: "mochiy", bg: "#fff8ec", pattern: "dots", text: "#3a2320", sub: "#9a8478", accent: "#e52521", c1: "#e52521", c2: "#049cd8", c3: "#f2a900", c4: "#43b047", good: "#e52521", bad: "#049cd8", radius: "20", shadow: "on" } },
  { name: "ピンクふわふわ", style: { fontFamily: "zenmaru", bg: "#fff3f8", pattern: "dots", text: "#4a2d3c", sub: "#a88796", accent: "#f25c9a", c1: "#f25c9a", c2: "#5b8def", c3: "#f2a23c", c4: "#3dbb8a", good: "#f25c9a", bad: "#5b8def", radius: "40", shadow: "on" } },
  { name: "森の冒険（緑）", style: { fontFamily: "zenmaru", bg: "#f3f6ec", pattern: "stripe", text: "#23301f", sub: "#7c8a72", accent: "#2f8f4e", c1: "#c4453a", c2: "#2f6fb0", c3: "#c9a227", c4: "#2f8f4e", good: "#c9a227", bad: "#6b7a8c", radius: "12", shadow: "on" } },
  { name: "よる（ダーク）", style: { fontFamily: "lineseed", bg: "#15171e", pattern: "dots", text: "#f2f3f5", sub: "#8b919c", accent: "#3fc1f0", c1: "#f0465a", c2: "#2f86f0", c3: "#f3a712", c4: "#22b363", good: "#ffd23f", bad: "#8b919c", radius: "20", shadow: "on" } },
  { name: "シンプル（v1）", style: { fontFamily: "system", bg: "#ffffff", pattern: "none", text: "#1f2328", sub: "#8a8f98", accent: "#ff5a5f", c1: "#e8424f", c2: "#2f7de1", c3: "#e9a321", c4: "#2aa876", good: "#e8424f", bad: "#2f7de1", radius: "20", shadow: "off" } },
];

// 見た目を画面に当てる（参加者画面・プレビュー共通）
window.applyLook = function (st, doc = document) {
  const r = doc.documentElement.style;
  for (const k of ["bg", "text", "sub", "accent", "c1", "c2", "c3", "c4", "good", "bad"]) r.setProperty("--" + k, st[k]);
  r.setProperty("--f", parseFloat(st.font) || 1);
  r.setProperty("--fh", parseFloat(st.head) || 1);
  r.setProperty("--pc", isNaN(parseFloat(st.patternContrast)) ? 1 : parseFloat(st.patternContrast));
  r.setProperty("--pd", isNaN(parseFloat(st.patternDepth)) ? 1 : parseFloat(st.patternDepth));
  r.setProperty("--r", (parseFloat(st.radius) || 0) + "px");
  r.setProperty("--sh", st.shadow === "off" ? "0" : "1");
  const f = FONTS[st.fontFamily] || FONTS.lineseed;
  r.setProperty("--ff", f[1] ? `"${f[1]}"` : "system-ui");
  doc.documentElement.dataset.pattern = st.pattern || "none";
  loadFont(st.fontFamily, doc);
};
window.loadFont = function (id, doc = document) {
  const f = FONTS[id];
  if (!f || !f[1]) return;
  const lid = "font-" + id;
  if (doc.getElementById(lid)) return;
  const l = doc.createElement("link");
  l.id = lid;
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=" + f[1].replace(/ /g, "+") + (f[2] ? ":wght@" + f[2] : "") + "&display=swap";
  doc.head.appendChild(l);
};

window.makeConfig = function (cfg) {
  const t = {},
    st = {};
  for (const k in DEFAULT_TEXTS) t[k] = (cfg?.texts?.[k] ?? "") !== "" ? cfg.texts[k] : DEFAULT_TEXTS[k][1];
  for (const k in DEFAULT_STYLE) st[k] = (cfg?.style?.[k] ?? "") !== "" ? cfg.style[k] : DEFAULT_STYLE[k][1];
  return { texts: t, style: st };
};

window.fill = function (s, vars) {
  return String(s).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? vars[k] : m));
};
