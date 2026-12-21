import { z } from "zod";
import { randomId } from "../../id";
import type { Room, Message, Config } from "../../domain";
import { commit, contextFor, records, type Change } from "../../storage";

const text = z.string().trim().min(1).max(2500);
const unit = z.number().min(0).max(1);
const strings = z.array(text).max(120);
export const roundSpans = {
  episodic: 70,
  factual: 1800,
  relational: 900,
  preference: 600,
  planned: 20,
  unknown: 300,
};
const atom = z.object({
  type: z.enum([
    "episodic",
    "factual",
    "relational",
    "preference",
    "planned",
    "unknown",
  ]),
  subject: text,
  predicate: text,
  value: text,
  evidence: strings.min(1),
  confidence: unit,
  importance: unit,
  entities: strings.default([]),
  expires: z.string().nullish(),
  eventTime: z.string().nullish(),
  operation: z.enum(["append", "set", "cancel", "complete"]).default("append"),
});
const profile = z.object({
  section: text,
  field: text,
  value: text,
  confidence: unit,
  evidence: strings.min(1),
  operation: z.enum(["append", "set", "remove"]).default("set"),
});
export const scene = z.object({
  plot: strings,
  scene: z.object({
    location: z.string(),
    activity: z.string(),
    atmosphere: z.string(),
  }),
  characters: z.array(
    z.object({ name: text, emotion: z.string(), action: z.string() }),
  ),
  pending: strings,
  relationship: strings,
});
export const reflection = z.object({
  summary: z.string().max(2500),
  topics: strings.max(12),
  participants: strings.max(60),
  importance: unit,
  sentiment: z.string(),
  atoms: z.array(atom).max(50),
  profile_updates: z.array(profile).max(50).default([]),
  story: scene.optional(),
});
export type Reflection = z.infer<typeof reflection>;
export const base = z.object({
  id: text,
  room: text,
  stamp: z.number().nonnegative(),
});
export const fact = base.extend({
  ...atom.shape,
  kind: z.enum(["documents", "atoms", "profiles", "profile_history"]),
  pending: z.boolean(),
  pinned: z.boolean(),
  hits: z.array(z.number()),
  hitSources: z.array(text).max(10).optional(),
  renewedAtMessage: text.optional(),
  reinforced: z.number(),
  confirmations: z.number(),
  archived: z.boolean(),
  consolidated: z.boolean().optional(),
  superseded: z.string().optional(),
  event: z.number(),
  expiresAt: z.number().optional(),
});
export type Fact = z.infer<typeof fact>;
export const checkpoint = base.extend({ story: scene, evidence: strings });
export type Summary = z.infer<typeof checkpoint>;
export const jobSchema = base.extend({
  migrate:z.boolean().optional(),
  start: z.number(),
  end: z.number(),
  cursor: z.number(),
  total: z.number(),
  done: z.number(),
  paused: z.boolean(),
});
export type Job = z.infer<typeof jobSchema>;
export type Trace = {
  stamp: number;
  query?: string;
  elapsed: number;
  vector: number;
  keyword: number;
  graph: number;
  history: number;
  summary: number;
  memory: number;
  results: Hit[];
};
export type Hit = {
  id: string;
  score: number;
  bm25: number;
  similarity: number;
  graph: number;
  reason?: string;
};
export type Cursor = {
  tasks?: Partial<Record<import("./tasks").Kind, import("./tasks").Task>>;
  id: string;
  room: string;
  stamp: number;
  version: string;
  through: number;
  error?: string;
  retryAt?: number;
  indexError?: string;
  traces: Trace[];
  maintainedRound?: number;
  throughRound?: string;
  generation?: string;
  resume?: boolean;
};
export type Vector = {
  id: string;
  room: string;
  stamp: number;
  model: string;
  vector: Float32Array;
};
export type Exclusion = {
  id: string;
  room: string;
  stamp: number;
  evidence: string[];
};
export const row = (room: string, stamp = Date.now(), id = randomId()) => ({
  room,
  stamp,
  id,
});
export const put = (table: string, value: ReturnType<typeof row>): Change => ({
  kind: "memory_" + table,
  id: value.id,
  value,
});
export const drop = (table: string, id: string): Change => ({
  kind: "memory_" + table,
  id,
});
export const list = <T>(table: string, room: string) =>
  records<T>("memory_" + table, room);
export async function cursor(room: string): Promise<Cursor> {
  return (
    (await list<Cursor>("cursors", room))[0] ?? {
      ...row(room, 0, room),
      version: "",
      through: 0,
      traces: [],
    }
  );
}
export function guard(state: Cursor): Change {
  return {
    ...put("cursors", {
      ...state,
      stamp: Date.now(),
      version: randomId(),
    } as Cursor),
    expected: state.version,
  };
}
export async function write(state: Cursor, changes: Change[] = []) {
  const contentChanged = changes.some((x) => x.kind === "memory_terms");
  await commit([
    guard(contentChanged ? { ...state, generation: randomId() } : state),
    ...changes,
  ]);
  window.dispatchEvent(
    new CustomEvent("memory-change", { detail: state.room }),
  );
}
export async function facts(room: string) {
  return (
    await Promise.all(
      ["atoms", "profiles", "documents", "profile_history"].map((k) =>
        list<Fact>(k, room),
      ),
    )
  )
    .flat()
    .sort((a, b) => b.stamp - a.stamp);
}
export function describe(f: Fact) {
  return f.kind === "documents"
    ? f.value
    : [f.subject, f.predicate, f.value].join(" · ");
}
export function speaker(room: Room, m: Message) {
  return (
    m.speakerName ||
    (m.side === "mine"
      ? room.role === "admin"
        ? "管理员"
        : room.role
      : room.name)
  );
}
export const tokens = (s: string) =>
  Math.ceil(s.replace(/[^\x00-\x7f]/g, "xxxx").length / 4);
export const messageCost = (m: Message) =>
  tokens(m.text) + tokens(m.speakerName ?? "") + 12 + (m.image ? 1024 : 0);
export function storyText(s: Summary["story"]) {
  return [
    Object.values(s.scene).some(Boolean) ? "当时场景：" + Object.values(s.scene).filter(Boolean).join("，") : "",
    ...s.characters.map((c) => "当时人物状态：" + [c.name, c.emotion, c.action].join(" ")),
    s.pending.length ? "当时待办：" + s.pending.join("；") : "",
    s.relationship.length ? "关系：" + s.relationship.join("；") : "",
    s.plot.length ? "已发生：" + s.plot.join("；") : "",
  ]
    .filter(Boolean)
    .join("\n");
}
export const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replaceAll("刻露彼", "小刻")
    .replaceAll("管理者", "管理员");
type RoundRow = Pick<Message, "id" | "side" | "roundId" | "stamp">;
let cached: { room: string; floor?: number; rows: RoundRow[] } | undefined;
export function clearRoundIndex(room: string) {
  if (cached?.room === room) cached = undefined;
}
export async function conversationRounds(room: Room) {
  // Keep only identifiers for the active conversation, never image or text data.
  const prior = cached;
  const rows =
    prior?.room === room.id && prior.floor === room.contextAfter
      ? prior.rows
      : [];
  const extra = await contextFor(room, rows.at(-1)?.stamp);
  const combined = rows.concat(
    extra.map(({ id, side, roundId, stamp }) => ({ id, side, roundId, stamp })),
  );
  if (prior === cached)
    cached = { room: room.id, floor: room.contextAfter, rows: combined };
  return roundIndex(combined);
}
export function roundIndex(rows: RoundRow[], previous?: string) {
  const byId = new Map<string, number>();
  let count = 0;
  for (const m of rows) {
    if (m.side === "mine") previous = undefined;
    else {
      if (!m.roundId || previous !== m.roundId) count++;
      previous = m.roundId;
    }
    byId.set(m.id, count + Number(m.side === "mine"));
  }
  return { count, byId, last: rows.at(-1)?.id };
}
export type Rounds = ReturnType<typeof roundIndex>;
export function life(f: Fact, c: Pick<Config, "decay">, rounds: Rounds) {
  const start = Math.max(
    rounds.byId.get(f.renewedAtMessage ?? "") ?? 0,
    ...f.evidence.map((id) => rounds.byId.get(id) ?? 0),
  );
  const age = Math.max(0, rounds.count - start);
  const visits = new Set(
    (f.hitSources ?? [])
      .map((id) => rounds.byId.get(id))
      .filter((t) => t !== undefined && rounds.count - t < 300),
  ).size;
  const span = roundSpans[f.type];
  const protectedFact =
    f.pinned || !c.decay || f.importance >= 0.6 || f.kind === "profiles";
  const expired = f.type === "planned" && age >= span && !protectedFact;
  const scale = protectedFact
    ? 1
    : f.type === "relational"
      ? Math.max(0, 1 - age / span)
      : Math.pow(2, (-2 * age) / span);
  const weight =
    f.importance * scale * Math.exp((-0.0005 * age) / (1 + visits * 0.5)) +
    0.025 * Math.min(10, visits) +
    0.05 * Math.min(5, f.confirmations);
  const status = f.pending
    ? "待确认"
    : f.archived
      ? "归档"
      : f.superseded || f.kind === "profile_history"
        ? "已替代"
        : expired && !f.pinned
          ? "已过期"
          : !protectedFact && age >= 1200 && weight < 0.25
            ? "归档"
            : !protectedFact && age > span && weight < 0.15
              ? "休眠"
              : "活跃";
  return {
    status,
    age,
    weight: protectedFact ? Math.max(f.importance, weight) : weight,
  };
}
export function removeFact(f: Fact) {
  return [
    drop(f.kind, f.id),
    ...["vectors", "sources", "terms", "entities", "edges"].map((k) =>
      drop(k, f.id),
    ),
  ];
}
export function saveFact(f: Fact): Change[] {
  const nodes = [
    ...new Set([f.subject, ...f.entities].map(normalize).filter(Boolean)),
  ];
  const key = row(f.room, f.stamp, f.id);
  const sources = { ...key, evidence: f.evidence };
  const entities = { ...key, nodes };
  const edges = {
    ...key,
    from: nodes[0],
    to: nodes.slice(1),
    relation: f.predicate,
  };
  return [
    put(f.kind, f),
    put("sources", sources),
    put("entities", entities),
    put("edges", edges),
  ];
}
