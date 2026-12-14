// クイズアプリ: Worker + Durable Object（枠ごとに1部屋）
import { DurableObject } from "cloudflare:workers";
import { parseQuestions, cleanQuestions } from "./questions.js";

export { Registry } from "./registry.js";

// 開発モードの設定を上書きしたとき、前の設定をいくつまで残すか
const CONFIG_HISTORY_MAX = 30;
// 一時的な復旧用の合言葉のハッシュ（復旧が終わったら /api/pitr ごと消す）
const PITR_HASH = "8c58fae5624d5e7efa531bfcaba4834f2f9093cef1b0d460682368d442aee207";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ws" || url.pathname === "/api/check" || url.pathname.startsWith("/api/pitr/")) {
      const room = (url.searchParams.get("room") || "main").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "main";
      const stub = env.ROOM.get(env.ROOM.idFromName(room === "main" ? "main" : "room:" + room));
      return stub.fetch(request);
    }
    if (url.pathname.startsWith("/api/")) {
      return env.REGISTRY.get(env.REGISTRY.idFromName("registry")).fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

// 全角/半角・前後の空白・大文字小文字の違いは同じとみなす
export const normKey = (v) => String(v ?? "").normalize("NFKC").trim().toLowerCase();

// 出した問題の問題文・種類・選択肢が同じままなら true（正解・配点だけの直し、後ろに足しただけ）
export function keepsProgress(oldQs, newQs, locked) {
  const shape = (q) => q && JSON.stringify([q.text, q.type, q.choices]);
  return locked.every((i) => newQs[i] && shape(newQs[i]) === shape(oldQs[i]));
}

// 問題の見分け（出さない設定は問題の中身で覚える。枠で並べ替えても付いてくる）
export const shapeKey = (q) => JSON.stringify([q.text, q.type, q.choices]);

export function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 特別問題（点数◯倍）。ふだんの流れ（出す順番）には入らず、主催が好きなときに出す
export const isBonus = (q) => !!q && q.bonus > 1;

// その時点の第何問か（答え合わせした問題の数＋1）
export function dispNum(st) {
  if (st.qi < 0) return 0;
  return Object.keys(st.revealed || {}).filter((k) => +k !== st.qi).length + 1;
}

const DEFAULT_LIMIT = 20; // 制限時間なしのときの点数計算の基準秒数
const RANK_PHASES = ["ranking", "final", "end"]; // 順位を配る画面
const HISTORY_MAX = 30;
// スマホは25秒ごとに"ping"を送る(サーバーは起きずに"pong"を自動返信)。
// これより長く音沙汰がない接続は切れたものとみなして閉じる。
const STALE_MS = 70 * 1000;

function rid() {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/[+/=]/g, "x");
}

function initialState() {
  return {
    phase: "lobby", // lobby | rules | question | answering | closed | reveal | ranking | final | end | number
    qi: -1,
    mode: "full", // full: 問題文+選択肢 / buttons: ボタンのみ
    timer: 0, // 次に回答を開くときの制限時間(秒) 0=なし
    openedAt: 0,
    deadline: 0,
    limits: {}, // qi -> 早押し計算の基準秒
    revealed: {}, // qi -> true (答え合わせ済み=採点対象)
    rankingTop: 5,
    shuffle: true, // 出す順番と選択肢の並びをランダムにする
    skipKeys: [], // 出さない問題（shapeKey）
    order: [], // 出す順番（questionsの番号）
    perm: {}, // qi -> 選択肢の並び（元の番号の配列）
  };
}

// 進行をリセットしても残す設定
const keepSettings = (s) => ({ mode: s.mode, timer: s.timer, shuffle: s.shuffle !== false, skipKeys: s.skipKeys || [] });

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.hostTimer = null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      const st = this.ctx.storage;
      this.state = (await st.get("state")) || initialState();
      this.history = (await st.get("history")) || [];
      this.questions = (await st.get("questions")) || [];
      this.config = (await st.get("config")) || { texts: {}, style: {} };
      this.config = { texts: this.config.texts || {}, style: this.config.style || {} };
      this.configHistory = (await st.get("configHistory")) || [];
      this.players = new Map();
      for (const [, p] of await st.list({ prefix: "p:" })) this.players.set(p.id, p);
      this.answers = new Map(); // qi -> Map(pid -> {c, t})
      for (const [k, v] of await st.list({ prefix: "a:" })) {
        const [, qi, pid] = k.split(":");
        this.ansMap(+qi).set(pid, v);
      }
      if (!Array.isArray(this.state.order) || this.state.order.length !== this.questions.length) {
        this.ensurePlan(false);
        await st.put("state", this.state);
      }
    });
  }

  async deletePrefix(prefix) {
    const keys = [...(await this.ctx.storage.list({ prefix })).keys()];
    for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.delete(keys.slice(i, i + 128));
  }

  ansMap(qi) {
    let m = this.answers.get(qi);
    if (!m) this.answers.set(qi, (m = new Map()));
    return m;
  }

  checkKey(key) {
    // 合言葉ログインはなし（ケイトさん判断 2026-12-08）
    return true;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
      const role = url.searchParams.get("role") === "host" ? "host" : "player";
      if (role === "host" && !this.checkKey(url.searchParams.get("key"))) {
        return new Response("forbidden", { status: 403 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [role]);
      const pid = url.searchParams.get("pid") || "";
      server.serializeAttachment({ role, pid: role === "player" && this.players.has(pid) ? pid : "", at: Date.now() });
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname.startsWith("/api/pitr/")) return this.pitr(url);
    if (url.pathname === "/api/check") {
      const key = decodeURIComponent(request.headers.get("x-key") || "");
      return Response.json({ ok: this.checkKey(key) }, { status: this.checkKey(key) ? 200 : 403 });
    }
    return new Response("not found", { status: 404 });
  }

  // 一時的な復旧用（12/14 消えた見た目・文言を取り戻す。終わったら消す）
  // peek: 指定時刻に巻き戻して再起動 → read: 中身を見る → restore: peekで返った undo で今に戻す
  async pitr(url) {
    const tok = new TextEncoder().encode(url.searchParams.get("token") || "");
    const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", tok))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== PITR_HASH) return new Response("forbidden", { status: 403 });
    const st = this.ctx.storage, p = url.pathname;
    const restart = () => setTimeout(() => this.ctx.abort("pitr"), 300);
    if (p === "/api/pitr/peek") {
      const bm = await st.getBookmarkForTime(Number(url.searchParams.get("t")));
      const undo = await st.onNextSessionRestoreBookmark(bm);
      restart();
      return Response.json({ bm, undo });
    }
    if (p === "/api/pitr/read") {
      return Response.json({ config: this.config, questions: this.questions.length, players: this.players.size, phase: this.state.phase });
    }
    if (p === "/api/pitr/restore") {
      const undo = await st.onNextSessionRestoreBookmark(url.searchParams.get("bm"));
      restart();
      return Response.json({ undo });
    }
    return new Response("not found", { status: 404 });
  }

  // ---------- WebSocket ----------
  async webSocketOpen() {}

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() || {};
    if (msg.type === "hello") {
      return att.role === "host" ? this.sendHost(ws) : this.sendHello(ws, att);
    }
    if (att.role === "host") return this.onHost(ws, msg);
    return this.onPlayer(ws, att, msg);
  }

  async webSocketClose(ws) {
    try {
      ws.close();
    } catch {}
    this.scheduleHost();
  }
  async webSocketError(ws) {
    return this.webSocketClose(ws);
  }

  // 今つながっている参加者のpid。返事のない古い接続はここで閉じる
  onlinePids() {
    const now = Date.now();
    const online = new Set();
    for (const ws of this.ctx.getWebSockets("player")) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const a = ws.deserializeAttachment() || {};
      const last = Math.max(a.at || 0, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() || 0);
      if (now - last > STALE_MS) {
        try {
          ws.close(1000, "stale");
        } catch {}
        continue;
      }
      if (a.pid && this.players.has(a.pid)) online.add(a.pid);
    }
    return online;
  }

  send(ws, obj) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {}
  }

  sendHello(ws, att) {
    this.send(ws, { type: "config", config: this.config });
    if (!att.pid || !this.players.has(att.pid)) return this.send(ws, { type: "needName" });
    this.sendPlayerState(ws, att.pid);
  }

  // ---------- 参加者 ----------
  async onPlayer(ws, att, msg) {
    const now = Date.now();
    if (msg.type === "join") {
      const name = String(msg.name || "").trim().slice(0, 20);
      if (!name) return this.send(ws, { type: "error", code: "emptyName" });
      const existing = [...this.players.values()].find((p) => normKey(p.name) === normKey(name));
      let p;
      if (existing) {
        if (!msg.confirm) return this.send(ws, { type: "nameTaken", name });
        p = existing;
      } else {
        p = { id: rid(), name, number: null, joinedAt: now };
        this.players.set(p.id, p);
        await this.ctx.storage.put("p:" + p.id, p);
      }
      ws.serializeAttachment({ role: "player", pid: p.id, at: Date.now() });
      this.send(ws, { type: "joined", pid: p.id });
      this.sendPlayerState(ws, p.id);
      this.scheduleHost();
      return;
    }
    const p = this.players.get(att.pid);
    if (!p) return this.send(ws, { type: "needName" });

    if (msg.type === "answer") {
      const s = this.state;
      const q = this.questions[s.qi];
      const m = this.ansMap(s.qi);
      const c = msg.choice | 0;
      const late = s.deadline && now > s.deadline + 300;
      if (s.phase === "answering" && msg.qi === s.qi && q && !m.has(p.id) && !late && c >= 0 && c < q.choices.length) {
        // スマホの並び（ランダム）から元の選択肢の番号に直して保存する
        const a = { c: this.permOf(s.qi)[c], t: Math.max(0, now - s.openedAt) };
        m.set(p.id, a);
        await this.ctx.storage.put(`a:${s.qi}:${p.id}`, a);
        this.scheduleHost();
      }
      return this.sendPlayerState(ws, p.id);
    }
    if (msg.type === "number") {
      if (this.state.phase !== "number" || p.number !== null) return this.sendPlayerState(ws, p.id);
      const v = String(msg.value ?? "").replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "").slice(0, 12);
      if (!v) return this.send(ws, { type: "error", code: "badNumber" });
      p.number = v;
      p.numberAt = now;
      await this.ctx.storage.put("p:" + p.id, p);
      this.scheduleHost();
      return this.sendPlayerState(ws, p.id);
    }
  }

  // ---------- 採点 ----------
  computeScores() {
    const res = new Map();
    for (const p of this.players.values()) res.set(p.id, { score: 0, correct: 0, time: 0, answered: 0 });
    for (const qiStr of Object.keys(this.state.revealed)) {
      const qi = +qiStr;
      const q = this.questions[qi];
      if (!q) continue;
      const limit = (this.state.limits[qi] || DEFAULT_LIMIT) * 1000;
      const answers = this.ans(qi);
      for (const [pid, r] of res) {
        const a = answers.get(pid);
        // 答えなかった問題は制限時間いっぱいかかった扱い（答えない方が同点で得をしないように）
        r.time += a ? Math.min(a.t, limit) : limit;
        if (a) r.answered++;
        if (!a || a.c !== q.answer) continue;
        r.correct++;
        // 全問共通: 正解した人だけ、押すのが速いほど高得点（すぐ=配点、制限時間ギリギリ=配点の半分）
        // 特別問題は点数が◯倍
        r.score += Math.round(q.points * (1 - 0.5 * Math.min(a.t, limit) / limit)) * (isBonus(q) ? q.bonus : 1);
      }
    }
    const order = [...res.entries()].sort((x, y) => y[1].score - x[1].score || y[1].correct - x[1].correct || x[1].time - y[1].time);
    // 点数・正解数・合計時間が全部同じ人は同じ順位
    order.forEach(([, r], i) => {
      const prev = i && order[i - 1][1];
      r.rank = prev && prev.score === r.score && prev.correct === r.correct && prev.time === r.time ? prev.rank : i + 1;
    });
    return { res, order };
  }

  ans(qi) {
    return this.answers.get(qi) || new Map();
  }

  // ---------- 出す順番・選択肢の並び ----------
  permOf(qi) {
    const n = this.questions[qi]?.choices.length || 0;
    const p = this.state.perm?.[qi];
    return Array.isArray(p) && p.length === n ? p : [...Array(n).keys()];
  }

  skippedSet() {
    const keys = new Set(this.state.skipKeys || []);
    const out = new Set();
    this.questions.forEach((q, i) => keys.has(shapeKey(q)) && out.add(i));
    return out;
  }

  // 出す問題（出さない問題・まだ出していない特別問題は除く。ただし今の問題と答え合わせ済みの問題は数に入れる）
  playList() {
    const s = this.state, sk = this.skippedSet();
    return (s.order || []).filter((i) => (!sk.has(i) && !isBonus(this.questions[i])) || s.revealed[i] || i === s.qi);
  }

  // 次に出す問題: 今の問題がまだ答え合わせ前ならもう一度それ、でなければ順番で次のまだの問題
  nextQi() {
    const s = this.state;
    if (s.qi >= 0 && !s.revealed[s.qi] && !this.skippedSet().has(s.qi)) return s.qi;
    const sk = this.skippedSet();
    const n = (s.order || []).find((i) => !sk.has(i) && !isBonus(this.questions[i]) && !s.revealed[i] && i !== s.qi);
    return n ?? -1;
  }

  // reshuffle=true: もう出した問題の順番と並びはそのまま、まだの問題を並べ直す
  ensurePlan(reshuffle) {
    const s = this.state, n = this.questions.length;
    if (s.shuffle === undefined) s.shuffle = true;
    if (!Array.isArray(s.skipKeys)) s.skipKeys = [];
    const locked = new Set(this.lockedQs());
    const seen = new Set();
    const old = (s.order || []).filter((i) => Number.isInteger(i) && i >= 0 && i < n && !seen.has(i) && seen.add(i));
    const keep = reshuffle || !s.shuffle ? old.filter((i) => locked.has(i)) : old;
    for (const i of locked) if (i < n && !keep.includes(i)) keep.push(i);
    const rest = [...Array(n).keys()].filter((i) => !keep.includes(i));
    s.order = [...keep, ...(s.shuffle ? shuffled(rest) : rest)];
    const perm = {};
    for (let i = 0; i < n; i++) {
      const q = this.questions[i], len = q.choices.length, p = s.perm?.[i];
      const ok = Array.isArray(p) && p.length === len;
      if (ok && (locked.has(i) || !reshuffle)) perm[i] = p;
      else if (!locked.has(i) && s.shuffle && q.type !== "ox") perm[i] = shuffled([...Array(len).keys()]);
      else perm[i] = [...Array(len).keys()];
    }
    s.perm = perm;
  }

  // ---------- 参加者への配信 ----------
  publicState() {
    const s = this.state;
    const q = this.questions[s.qi];
    const out = { phase: s.phase, mode: s.mode, qi: s.qi, qn: dispNum(s), total: this.playList().length, deadline: s.deadline, span: s.deadline ? s.deadline - s.openedAt : 0, now: Date.now() };
    if (q && ["question", "answering", "closed", "reveal"].includes(s.phase)) {
      out.q = { text: q.text, type: q.type };
      if (isBonus(q)) out.q.bonus = q.bonus;
      const perm = this.permOf(s.qi);
      if (s.phase !== "question") out.q.choices = perm.map((i) => q.choices[i]);
      if (s.phase === "reveal") out.correct = perm.indexOf(q.answer);
    }
    // まだ出していない特別問題がある（全問おわっても「結果発表まで」にしない）
    if (this.questions.some((x, i) => isBonus(x) && !s.revealed[i] && i !== s.qi)) out.more = true;
    return out;
  }

  playerMe(pid, pub, scores) {
    const p = this.players.get(pid);
    const me = { name: p.name, number: p.number };
    const s = this.state;
    if (["answering", "closed", "reveal"].includes(s.phase)) {
      const a = this.ans(s.qi).get(pid);
      me.answer = a ? this.permOf(s.qi).indexOf(a.c) : null;
      // 回答が始まったあとに参加した人（答えていない）は「ざんねん」「未回答」を出さない
      if (!a && s.openedAt && p.joinedAt > s.openedAt) me.late = true;
    }
    if (RANK_PHASES.includes(s.phase) && scores) {
      const r = scores.res.get(pid);
      // 1問も答えていない人（終わってから参加した人など）には順位を出さない
      if (r && r.answered) Object.assign(me, { rank: r.rank, score: r.score });
    }
    return me;
  }

  rankingTop(scores) {
    // 0点の人は順位表に並べない（並んでも意味がないので）
    return scores.order.filter(([, r]) => r.score > 0).slice(0, this.state.rankingTop).map(([pid, r]) => ({ name: this.players.get(pid)?.name, score: r.score, rank: r.rank }));
  }

  sendPlayerState(ws, pid) {
    const pub = this.publicState();
    let scores = null;
    if (RANK_PHASES.includes(this.state.phase)) {
      scores = this.computeScores();
      if (this.state.phase !== "end") pub.top = this.rankingTop(scores);
    }
    this.send(ws, { type: "state", s: pub, me: this.playerMe(pid, pub, scores) });
  }

  broadcastPlayers() {
    const pub = this.publicState();
    let scores = null;
    if (RANK_PHASES.includes(this.state.phase)) {
      scores = this.computeScores();
      if (this.state.phase !== "end") pub.top = this.rankingTop(scores);
    }
    for (const ws of this.ctx.getWebSockets("player")) {
      const att = ws.deserializeAttachment() || {};
      if (!att.pid || !this.players.has(att.pid)) {
        this.send(ws, { type: "needName" });
        continue;
      }
      this.send(ws, { type: "state", s: pub, me: this.playerMe(att.pid, pub, scores) });
    }
  }

  broadcastConfig() {
    for (const ws of this.ctx.getWebSockets()) this.send(ws, { type: "config", config: this.config });
  }

  // ---------- 主催 ----------
  scheduleHost() {
    if (this.hostTimer) return;
    this.hostTimer = setTimeout(() => {
      this.hostTimer = null;
      for (const ws of this.ctx.getWebSockets("host")) this.sendHost(ws);
    }, 300);
  }

  hostView() {
    const s = this.state;
    const scores = this.computeScores();
    const online = this.onlinePids();
    const cur = this.ans(s.qi);
    const counts = (this.questions[s.qi]?.choices || []).map(() => 0);
    for (const a of cur.values()) if (counts[a.c] !== undefined) counts[a.c]++;
    const players = [...this.players.values()]
      .map((p) => {
        const r = scores.res.get(p.id) || {};
        return { id: p.id, name: p.name, number: p.number, online: online.has(p.id), score: r.score || 0, correct: r.correct || 0, rank: r.rank, answered: cur.has(p.id) };
      })
      .sort((a, b) => a.rank - b.rank);
    const next = this.nextQi();
    const sk = this.skippedSet();
    return {
      state: s, questions: this.questions, players, counts, answeredCount: cur.size, now: Date.now(), canUndo: this.history.length > 0, undoTo: this.undoTarget(), locked: this.lockedQs(), fastest: this.fastest(),
      // 進行用: 今の問題の選択肢の並び（スマホと同じ）・第何問・次の問題・出す順番の一覧
      perm: s.qi >= 0 ? this.permOf(s.qi) : [], qn: dispNum(s), total: this.playList().length,
      next, nextNum: next < 0 ? 0 : dispNum({ ...s, qi: next }),
      plan: (s.order || []).filter((qi) => !isBonus(this.questions[qi])).map((qi) => ({ qi, skip: sk.has(qi), done: !!s.revealed[qi] })),
      // 特別問題（作った順）。好きなときに「出す」
      bonus: this.questions.map((q, qi) => (isBonus(q) ? { qi, x: q.bonus, done: !!s.revealed[qi] } : null)).filter(Boolean),
    };
  }

  // 締め切り・答え合わせのとき、正解した人を速い順に（司会が「一番早かったのは…」と読む用）
  fastest() {
    const s = this.state, q = this.questions[s.qi];
    if (!q || !["closed", "reveal"].includes(s.phase)) return null;
    const ok = [...this.ans(s.qi).entries()].filter(([, a]) => a.c === q.answer).sort((x, y) => x[1].t - y[1].t);
    return { count: ok.length, top: ok.slice(0, 5).map(([pid, a]) => ({ name: this.players.get(pid)?.name || "?", t: a.t })) };
  }

  // もう出した・答えがある問題の番号。ここの問題文と選択肢が変わらなければ、正解や配点を直しても回答と点数は残せる
  lockedQs() {
    const set = new Set(Object.keys(this.state.revealed).map(Number));
    for (const [qi, m] of this.answers) if (m.size) set.add(qi);
    for (const h of [this.state, ...this.history]) if (h.qi >= 0) set.add(h.qi);
    return [...set].sort((a, b) => a - b);
  }

  keepsProgress(questions) {
    return keepsProgress(this.questions, questions, this.lockedQs());
  }

  // 「1つ戻す」で戻る先（主催のボタンに表示する）
  undoTarget() {
    const h = this.history;
    let prev = h[h.length - 1];
    if (!prev) return null;
    if (prev.phase === "answering" && prev.deadline && prev.deadline <= Date.now() && h.length > 1) prev = h[h.length - 2];
    return { phase: prev.phase, qi: prev.qi, n: dispNum(prev) };
  }

  sendHost(ws) {
    this.send(ws, { type: "host", v: this.hostView(), config: this.config, configHistory: this.configHistory });
  }

  async pushHistory() {
    this.history.push(JSON.parse(JSON.stringify(this.state)));
    if (this.history.length > HISTORY_MAX) this.history.shift();
  }

  async commit() {
    await this.ctx.storage.put({ state: this.state, history: this.history });
    if (this.state.phase === "answering" && this.state.deadline) await this.ctx.storage.setAlarm(this.state.deadline);
    else await this.ctx.storage.deleteAlarm();
    this.broadcastPlayers();
    for (const ws of this.ctx.getWebSockets("host")) this.sendHost(ws);
  }

  async alarm() {
    const s = this.state;
    if (s.phase === "answering" && s.deadline && Date.now() >= s.deadline - 50) {
      await this.pushHistory();
      s.phase = "closed";
      await this.commit();
    }
  }

  // 回答・点数・進行を消して、出す順番もまっさらに（チェックも全部戻して並べ直す）。参加者・数字・問題は残す
  async resetRound() {
    this.answers.clear();
    await this.deletePrefix("a:");
    this.state = { ...initialState(), ...keepSettings(this.state), skipKeys: [] };
    this.history = [];
    this.ensurePlan(true);
  }

  async applyQuestions(ws, questions, errors, quiet) {
    const s = this.state;
    if (this.lockedQs().length && this.keepsProgress(questions)) {
      // 正解・配点の直しや、後ろへの問題の追加だけなら、回答と進行はそのまま（点数は計算し直し）
      this.questions = questions;
      this.ensurePlan(true);
      await this.ctx.storage.put("questions", questions);
      this.send(ws, { type: "toast", message: "問題の直しを反映しました（回答と点数はそのまま、計算し直しました）" });
      return this.commit();
    }
    this.questions = questions;
        // 問題を入れ替えたら回答と進行はリセット(参加者は残す)
    this.answers.clear();
    await this.deletePrefix("a:");
    this.state = { ...initialState(), ...keepSettings(s) };
    this.history = [];
    this.ensurePlan(true);
    await this.ctx.storage.put("questions", questions);
    if (!quiet) this.send(ws, { type: "toast", message: `${questions.length}問を読み込みました` + (errors.length ? `（${errors.length}件の注意あり）` : "") });
    return this.commit();
  }

  async onHost(ws, msg) {
    const s = this.state;
    const err = (m) => this.send(ws, { type: "error", message: m });
    if (msg.type !== "cmd") return;
    const a = msg.action;
    // 進行ボタンは押したときの画面(at)を一緒に送る。二度押しや、画面が古いまま押したときは無視する
    if (msg.at && (msg.at.phase !== s.phase || msg.at.qi !== s.qi)) return this.sendHost(ws);
    const busy = () => s.phase === "answering" && (err("回答を受付中です。先に締め切ってください"), true);

    // 状態遷移系
    const go = async (fn) => {
      await this.pushHistory();
      fn();
      await this.commit();
    };

    switch (a) {
      case "showQuestion": {
        const qi = msg.qi ?? this.nextQi();
        if (!this.questions[qi]) return err("その問題はありません");
        if (busy()) return;
        return go(() => Object.assign(s, { phase: "question", qi, openedAt: 0, deadline: 0 }));
      }
      case "open": {
        if (!this.questions[s.qi]) return err("問題が選ばれていません");
        if (s.phase !== "question") return this.sendHost(ws);
        // 同じ問題をもう一度出し直したときは、前の回答を消してやり直し
        const old = this.ans(s.qi);
        if (old.size) {
          await this.ctx.storage.delete([...old.keys()].map((pid) => `a:${s.qi}:${pid}`));
          old.clear();
        }
        return go(() => {
          const now = Date.now();
          delete s.revealed[s.qi];
          s.phase = "answering";
          s.openedAt = now;
          s.deadline = s.timer > 0 ? now + s.timer * 1000 : 0;
          s.limits[s.qi] = s.timer > 0 ? s.timer : DEFAULT_LIMIT;
        });
      }
      case "close":
        if (s.phase !== "answering") return;
        return go(() => (s.phase = "closed"));
      case "reveal":
        if (!this.questions[s.qi] || !["closed", "reveal"].includes(s.phase)) return this.sendHost(ws);
        return go(() => {
          s.phase = "reveal";
          s.revealed[s.qi] = true;
        });
      case "ranking":
        if (busy()) return;
        return go(() => {
          s.phase = "ranking";
          s.rankingTop = Math.max(1, Math.min(50, msg.top | 0 || s.rankingTop || 5));
        });
      case "final":
        // 途中で終えるとき（early）は受付中でもそのまま最終結果へ。答え合わせしていない問題は点数に入らない
        if (!msg.early && busy()) return;
        return go(() => {
          s.phase = "final";
          s.rankingTop = Math.max(1, Math.min(50, msg.top | 0 || s.rankingTop || 5));
        });
      case "end":
        return go(() => (s.phase = "end"));
      case "lobby":
        // おつかれさまのあとに待機へ戻したら、次の回として最初から（点数リセット・並べ直し）
        if (s.phase === "end") {
          await this.resetRound();
          this.send(ws, { type: "toast", message: "点数をリセットして、問題を並べ直しました" });
          return this.commit();
        }
        return go(() => (s.phase = "lobby"));
      case "rules":
        // 第1問の前に、スマホへ軽いルール説明を出す
        if (busy()) return;
        return go(() => {
          s.phase = "rules";
          s.rulesShown = true;
        });
      case "number":
        if (busy()) return;
        return go(() => (s.phase = "number"));
      case "mode":
        s.mode = msg.mode === "buttons" ? "buttons" : "full";
        return this.commit();
      case "shuffle":
        s.shuffle = !!msg.on;
        this.ensurePlan(true);
        return this.commit();
      case "reshuffle":
        this.ensurePlan(true);
        return this.commit();
      case "skip": {
        const q = this.questions[msg.qi];
        if (!q) return;
        const k = shapeKey(q);
        s.skipKeys = (s.skipKeys || []).filter((x) => x !== k);
        if (msg.on) s.skipKeys.push(k);
        return this.commit();
      }
      case "timer":
        s.timer = Math.max(0, Math.min(600, msg.sec | 0));
        return this.commit();
      case "undo": {
        let prev = this.history.pop();
        if (!prev) return err("これ以上戻れません");
        // 時間切れで締め切った回答受付には戻れない（すぐまた締め切られる）ので、もう1つ前（問題を表示中）へ
        if (prev.phase === "answering" && prev.deadline && prev.deadline <= Date.now() && this.history.length) prev = this.history.pop();
        // スマホの表示・制限時間・出す順番の設定は戻さない
        this.state = { ...prev, ...keepSettings(s), order: s.order, perm: s.perm };
        return this.commit();
      }
      case "rename": {
        const p = this.players.get(msg.id);
        const name = String(msg.name || "").trim().slice(0, 20);
        if (!p || !name) return err("名前が空です");
        if ([...this.players.values()].some((x) => normKey(x.name) === normKey(name) && x.id !== p.id)) return err("同じ名前の人がいます");
        p.name = name;
        await this.ctx.storage.put("p:" + p.id, p);
        this.broadcastPlayers();
        return this.sendHost(ws);
      }
      case "removePlayer": {
        if (!this.players.delete(msg.id)) return;
        const keys = ["p:" + msg.id];
        for (const [qi, m] of this.answers) if (m.delete(msg.id)) keys.push(`a:${qi}:${msg.id}`);
        await this.ctx.storage.delete(keys);
        this.broadcastPlayers();
        return this.sendHost(ws);
      }
      case "clearNumber": {
        const p = this.players.get(msg.id);
        if (!p) return;
        p.number = null;
        await this.ctx.storage.put("p:" + p.id, p);
        this.broadcastPlayers();
        return this.sendHost(ws);
      }
      case "importQuestions": {
        let text = msg.text || "";
        if (Array.isArray(msg.questions)) {
          // 枠が空のときは問題なしにする（前の問題が残ると紛らわしいので）
          return this.applyQuestions(ws, cleanQuestions(msg.questions), [], msg.quiet);
        }
        if (msg.url) {
          try {
            const r = await fetch(msg.url, { redirect: "follow" });
            if (!r.ok) return err(`読み込みに失敗しました (${r.status})`);
            text = await r.text();
          } catch (e) {
            return err("読み込みに失敗しました: " + e.message);
          }
        }
        const { questions, errors } = parseQuestions(text);
        if (!questions.length) return err("問題が見つかりませんでした" + (errors.length ? "\n" + errors.join("\n") : ""));
        if (msg.dryRun) return this.send(ws, { type: "preview", questions, errors });
        return this.applyQuestions(ws, questions, errors);
      }
      case "saveConfig": {
        // 上書きする前の設定を履歴に残す（まちがえて消しても開発モードから戻せるように）
        const before = this.config;
        const next = { texts: msg.config?.texts || {}, style: msg.config?.style || {} };
        // 古い画面からの保存で、ほかの画面で保存した設定を消さないように
        if (msg.base !== undefined && JSON.stringify(msg.base) !== JSON.stringify(before)) {
          this.sendHost(ws);
          return this.send(ws, { type: "error", message: "ほかの画面で設定が変わっていました。最新を読み込んだので、もう一度直して保存してください" });
        }
        if (JSON.stringify(before) !== JSON.stringify(next)) {
          if (Object.keys(before.texts || {}).length || Object.keys(before.style || {}).length) {
            this.configHistory = [{ at: Date.now(), config: before }, ...this.configHistory].slice(0, CONFIG_HISTORY_MAX);
          }
          this.config = next;
          await this.ctx.storage.put({ config: this.config, configHistory: this.configHistory });
          this.broadcastConfig();
          for (const w of this.ctx.getWebSockets("host")) this.sendHost(w);
        }
        return this.send(ws, { type: "toast", message: "保存しました" });
      }
      case "resetScores": {
        // 回答と採点をリセット(参加者・数字・問題は残す)
        await this.resetRound();
        this.send(ws, { type: "toast", message: "点数をリセットしました" });
        return this.commit();
      }
      case "resetAll": {
        // リハ後用: 参加者・回答・数字・進行を全部消す(問題と開発モード設定は残す)
        await this.deletePrefix("a:");
        await this.deletePrefix("p:");
        this.answers.clear();
        this.players.clear();
        this.state = { ...initialState(), ...keepSettings(s), skipKeys: [] };
        this.history = [];
        this.ensurePlan(true);
        for (const w of this.ctx.getWebSockets("player")) w.serializeAttachment({ ...(w.deserializeAttachment() || {}), role: "player", pid: "" });
        this.send(ws, { type: "toast", message: "全データをリセットしました" });
        return this.commit();
      }
    }
  }
}
