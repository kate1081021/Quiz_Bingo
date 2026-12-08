// 参加者スマホの文言と見た目の初期値。開発モードで上書きできる。
// {name} {n} {rank} {score} は自動で置きかわる
window.DEFAULT_TEXTS = {
  title: ["タイトル", "成人式クイズ"],
  joinLead: ["参加画面の説明", "名前を入れて参加してね"],
  namePlaceholder: ["名前の入力欄", "名前"],
  joinButton: ["参加ボタン", "参加する"],
  nameTaken: ["名前が被ったとき", "「{name}」さんはもう参加しています。あなたですか？"],
  nameTakenYes: ["被ったとき：はい", "はい、自分です"],
  nameTakenNo: ["被ったとき：いいえ", "いいえ、名前を変える"],
  joined: ["待機画面：あいさつ", "{name}さん、参加OK！"],
  waiting: ["待機画面：説明", "はじまるまで少し待ってね"],
  questionLabel: ["問題番号", "第{n}問"],
  listen: ["問題を聞く画面", "問題をよく聞いてね"],
  answered: ["回答後", "回答しました"],
  closed: ["締め切り", "締め切り！"],
  noAnswer: ["未回答のとき", "未回答"],
  yourAnswer: ["あなたの回答", "あなたの回答"],
  correct: ["正解のとき", "正解！"],
  wrong: ["不正解のとき", "ざんねん…"],
  correctIs: ["正解の案内", "正解は"],
  rankingTitle: ["順位：見出し", "ただいまの順位"],
  yourRank: ["順位：あなた", "あなたは {rank}位"],
  points: ["点数", "{score}点"],
  numberTitle: ["数字：見出し", "来て欲しい数字は？"],
  numberButton: ["数字：送信ボタン", "この数字で送る"],
  numberSent: ["数字：送信後", "送信しました！"],
  reconnecting: ["通信が切れたとき", "つながり直しています…"],
};

window.DEFAULT_STYLE = {
  bg: ["背景の色", "#ffffff"],
  text: ["文字の色", "#1f2328"],
  sub: ["うすい文字の色", "#8a8f98"],
  accent: ["メインの色（参加ボタンなど）", "#ff5a5f"],
  c1: ["選択肢1の色", "#e8424f"],
  c2: ["選択肢2の色", "#2f7de1"],
  c3: ["選択肢3の色", "#e9a321"],
  c4: ["選択肢4の色", "#2aa876"],
  good: ["正解の色", "#e8424f"],
  bad: ["不正解の色", "#2f7de1"],
  font: ["文字の大きさ（倍率）", "1"],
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
