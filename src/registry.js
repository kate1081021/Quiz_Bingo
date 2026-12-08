// イベント(部屋)の一覧とクイズセットの保管庫
import { DurableObject } from "cloudflare:workers";
const normKey = (v) => String(v ?? "").normalize("NFKC").trim().toLowerCase();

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

    const pw = this.env.HOST_PASSWORD;
    if (!normKey(pw) || normKey(decodeURIComponent(request.headers.get("x-key") || "")) !== normKey(pw)) return json({ error: "forbidden" }, 403);
    const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    const name = (v, d) => String(v || "").trim().slice(0, 40) || d;

    if (path === "/api/rooms" && request.method === "GET") {
      const sets = ((await st.get("sets")) || []).map(({ questions, ...rest }) => ({ ...rest, count: questions.length }));
      return json({ rooms: await this.rooms(), active: await this.active(), sets });
    }
    if (path === "/api/rooms" && request.method === "POST") {
      const rooms = await this.rooms();
      const room = { id: rid(), name: name(body.name, "新しいイベント"), createdAt: Date.now() };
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
      await st.put("rooms", rooms);
      return json({ room: r });
    }
    if (path === "/api/rooms/activate") {
      const rooms = await this.rooms();
      if (!rooms.some((x) => x.id === body.id)) return json({ error: "not found" }, 404);
      await st.put("active", body.id);
      return json({ ok: true });
    }
    if (path === "/api/sets/get") {
      const set = ((await st.get("sets")) || []).find((x) => x.id === body.id);
      return set ? json({ set }) : json({ error: "not found" }, 404);
    }
    if (path === "/api/sets/save") {
      if (!Array.isArray(body.questions) || !body.questions.length) return json({ error: "問題がありません" }, 400);
      const sets = (await st.get("sets")) || [];
      let set = body.id && sets.find((x) => x.id === body.id);
      if (!set) sets.push((set = { id: rid(), createdAt: Date.now() }));
      Object.assign(set, { name: name(body.name, "クイズセット"), questions: body.questions, savedAt: Date.now() });
      await st.put("sets", sets);
      return json({ set: { id: set.id, name: set.name } });
    }
    if (path === "/api/sets/delete") {
      const sets = ((await st.get("sets")) || []).filter((x) => x.id !== body.id);
      await st.put("sets", sets);
      return json({ ok: true });
    }
    return json({ error: "not found" }, 404);
  }
}
