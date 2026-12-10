// イベント(部屋)の一覧と、問題の「枠」の保管庫
// 枠 = 問題の入れ物（例: X680x0同好会 / 北中成人式）。イベントは枠を1つ選ぶと、その枠の問題が出る
import { DurableObject } from "cloudflare:workers";
import { parseQuestions, cleanQuestions } from "./questions.js";
import { DEFAULT_GROUPS, SEED_CSV } from "./seed.js";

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
    return g;
  }
  async active() {
    return (await this.ctx.storage.get("active")) || "main";
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const st = this.ctx.storage;
    const json = (o, status = 200) => Response.json(o, { status });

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
      groups.push(g);
      await st.put("groups", groups);
      return json({ group: g });
    }
    if (path === "/api/groups/rename") {
      const groups = await this.groups();
      const g = groups.find((x) => x.id === body.id);
      if (!g) return json({ error: "枠が見つかりません" }, 404);
      g.name = name(body.name, g.name);
      await st.put("groups", groups);
      return json({ group: g });
    }
    if (path === "/api/groups/save") {
      // 複数の枠の問題をまとめて保存（枠をまたいで問題を移したときも1回で済むように）
      const groups = await this.groups();
      for (const u of Array.isArray(body.groups) ? body.groups : []) {
        const g = groups.find((x) => x.id === u.id);
        if (g) g.questions = cleanQuestions(u.questions);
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
