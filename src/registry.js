// イベント(部屋)の一覧と、問題の「枠」の保管庫
// 枠 = 問題の入れ物（例: X680x0同好会）。枠ごとに主催画面・参加URL・参加者・点数が分かれる
import { DurableObject } from "cloudflare:workers";
import { parseQuestions, cleanQuestions } from "./questions.js";
import { DEFAULT_GROUPS, DEFAULT_SLUGS, SEED_CSV, SEED2_CSV } from "./seed.js";

// URLの名前: 英数字と - _ だけ。ほかの画面のURLと被る名前は使えない
const RESERVED = ["host", "api", "ws", "index", "config", "preview"];
const cleanSlug = (v) => String(v || "").trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 30);

function rid(n = 6) {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map((x) => abc[x % abc.length]).join("");
}

export class Registry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
  }

  async rooms() {
    return (await this.ctx.storage.get("rooms")) || [{ id: "main", name: "最初のイベント", createdAt: 0 }];
  }
  async groups() {
    let g = await this.ctx.storage.get("groups");
    if (!g) {
      g = DEFAULT_GROUPS.map((name) => ({ id: rid(), name, questions: SEED_CSV[name] ? parseQuestions(SEED_CSV[name]).questions : [] }));
      // 前の「クイズセット」は枠として引き継ぐ
      for (const s of (await this.ctx.storage.get("sets")) || []) g.push({ id: s.id, name: s.name, questions: s.questions || [] });
      await this.ctx.storage.put("groups", g);
    }
    let changed = false;
    for (const x of g) if (!x.slug) { x.slug = this.freeSlug(g, DEFAULT_SLUGS[x.name] || x.id); changed = true; }
    if (!(await this.ctx.storage.get("seed2"))) {
      for (const [name, csv] of Object.entries(SEED2_CSV)) {
        const x = g.find((y) => y.name === name);
        if (!x) continue;
        for (const q of parseQuestions(csv).questions) if (!x.questions.some((y) => y.text === q.text)) x.questions.push(q);
      }
      await this.ctx.storage.put("seed2", true);
      changed = true;
    }
    if (changed) await this.ctx.storage.put("groups", g);
    return g;
  }
  freeSlug(groups, want, selfId) {
    let base = cleanSlug(want) || rid();
    if (RESERVED.includes(base.toLowerCase())) base += "-1";
    let s = base, i = 2;
    while (groups.some((x) => x.id !== selfId && (x.slug || "").toLowerCase() === s.toLowerCase())) s = `${base}-${i++}`;
    return s;
  }
  async active() {
    return (await this.ctx.storage.get("active")) || "main";
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const st = this.ctx.storage;
    const json = (o, status = 200) => Response.json(o, { status });

    if (path === "/api/resolve") {
      // URLの名前（または枠のid）から枠を探す。参加画面が使う
      const r = String(url.searchParams.get("r") || "").toLowerCase();
      const g = (await this.groups()).find((x) => x.id === r || (x.slug || "").toLowerCase() === r);
      return g ? json({ id: g.id, name: g.name, slug: g.slug }) : json({ error: "not found" }, 404);
    }
    if (path === "/api/active") {
      const rooms = await this.rooms();
      const id = await this.active();
      return json({ room: rooms.find((r) => r.id === id) || { id } });
    }

    const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    const name = (v, d) => String(v || "").trim().slice(0, 40) || d;

    if (path === "/api/rooms" && request.method === "GET") {
      return json({ rooms: await this.rooms(), active: await this.active(), groups: await this.groups() });
    }
    if (path === "/api/rooms" && request.method === "POST") {
      const rooms = await this.rooms();
      const room = { id: rid(), name: name(body.name, "新しいイベント"), createdAt: Date.now(), group: body.group || "" };
      rooms.push(room);
      await st.put("rooms", rooms);
      return json({ room });
    }
    if (path === "/api/rooms/update") {
      const rooms = await this.rooms();
      const r = rooms.find((x) => x.id === body.id);
      if (!r) return json({ error: "not found" }, 404);
      if (body.name !== undefined) r.name = name(body.name, r.name);
      if (body.archived !== undefined) r.archived = !!body.archived;
      if (body.group !== undefined) r.group = String(body.group || "");
      await st.put("rooms", rooms);
      return json({ room: r });
    }
    if (path === "/api/rooms/activate") {
      const rooms = await this.rooms();
      if (!rooms.some((x) => x.id === body.id)) return json({ error: "not found" }, 404);
      await st.put("active", body.id);
      return json({ ok: true });
    }
    // ---- 枠 ----
    if (path === "/api/groups" && request.method === "POST") {
      const groups = await this.groups();
      const g = { id: rid(), name: name(body.name, "新しい枠"), questions: [] };
      g.slug = this.freeSlug(groups, body.slug || g.id);
      groups.push(g);
      await st.put("groups", groups);
      return json({ group: g });
    }
    if (path === "/api/groups/rename") {
      const groups = await this.groups();
      const g = groups.find((x) => x.id === body.id);
      if (!g) return json({ error: "枠が見つかりません" }, 404);
      g.name = name(body.name, g.name);
      if (body.slug !== undefined) {
        const want = cleanSlug(body.slug);
        if (!want) return json({ error: "URLの名前は英数字で入れてください" }, 400);
        if (RESERVED.includes(want.toLowerCase())) return json({ error: `「${want}」はURLの名前に使えません` }, 400);
        if (groups.some((x) => x.id !== g.id && (x.slug || "").toLowerCase() === want.toLowerCase())) return json({ error: `「${want}」はほかの枠で使っています` }, 400);
        g.slug = want;
      }
      await st.put("groups", groups);
      return json({ group: g });
    }
    if (path === "/api/groups/save") {
      // 複数の枠の問題をまとめて保存（枠をまたいで問題を移したときも1回で済むように）
      const groups = await this.groups();
      const list = Array.isArray(body.groups) ? body.groups : [];
      // 古い画面からの保存で、ほかの画面で足した問題を消さないように。読み込んだときの版(rev)と違えば保存しない
      const stale = list.filter((u) => { const g = groups.find((x) => x.id === u.id); return g && u.base !== undefined && u.base !== (g.rev || 0); });
      if (stale.length) return json({ error: "ほかの画面で問題が書きかわっていました。最新を読み込んだので、もう一度直して保存してください", stale: stale.map((u) => u.id) }, 409);
      for (const u of list) {
        const g = groups.find((x) => x.id === u.id);
        if (g) { g.questions = cleanQuestions(u.questions); g.rev = (g.rev || 0) + 1; }
      }
      await st.put("groups", groups);
      return json({ groups });
    }
    if (path === "/api/groups/delete") {
      await st.put("groups", (await this.groups()).filter((x) => x.id !== body.id));
      const rooms = await this.rooms();
      for (const r of rooms) if (r.group === body.id) r.group = "";
      await st.put("rooms", rooms);
      return json({ ok: true });
    }
    return json({ error: "not found" }, 404);
  }
}
