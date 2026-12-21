import type { Room, Message, Config } from "../../domain";
import { commit, contextFor, clearMemory, type Change } from "../../storage";
import {
  cursor,
  clearRoundIndex,
  conversationRounds,
  roundIndex,
  drop,
  facts,
  guard,
  list,
  normalize,
  put,
  removeFact,
  row,
  saveFact,
  write,
  life,
  speaker,
  describe,
  type Fact,
  type Reflection,
  type Exclusion,
  type Summary,
  type Job,
  type Vector,
  type Cursor,
} from "./model";
import { buildIndex } from "./worker";
import { SiliconFlowProvider, space, hasVectors } from "./providers";
import type { Document } from "./search";

export async function indexed(items: Fact[]) {
  if (!items.length) return [];
  const docs = await buildIndex(items);
  return items.flatMap((item, i) => [
    ...saveFact(item),
    put("terms", { ...row(item.room, item.stamp, item.id), ...docs[i] }),
  ]);
}
const date = (value?: string | null) =>
  value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : undefined;
export async function merge(
  room: Room,
  rows: Message[],
  result: Reflection,
  c: Config,
) {
  const [all, excluded] = await Promise.all([
    facts(room.id),
    list<Exclusion>("tombstones", room.id),
  ]);
  const denied = new Set(excluded.flatMap((e) => e.evidence));
  const allowed = new Map(rows.map((m) => [m.id, m]));
  const player = room.role === "admin" ? "管理员" : room.role;
  const participants = new Set(
    [
      room.name,
      player,
      ...room.members,
      ...rows.map((m) => speaker(room, m)),
    ].map(normalize),
  );
  const stamp = rows.at(-1)!.stamp;
  const changes: Change[] = [];
  const dirty = new Map<string, Fact>();
  const items: Fact[] = [];
  function create(a: Reflection["atoms"][number], kind: Fact["kind"]) {
    if (a.evidence.some((id) => denied.has(id))) return;
    const ids = a.evidence.filter((id) => allowed.has(id));
    const sources = ids.map((id) => allowed.get(id)!);
    const time = Math.max(...sources.map((m) => m.stamp), 0) || stamp;
    const user = room.role !== "observer" && sources.some(
      (m) => m.side === "mine" && speaker(room, m) === player,
    );
    const pending =
      ids.length !== a.evidence.length ||
      a.confidence < 0.6 ||
      !participants.has(normalize(a.subject)) ||
      ((kind === "profiles" ||
        (a.subject === player && a.type === "preference")) &&
        !user);
    const item: Fact = {
      ...row(room.id, time),
      ...a,
      kind,
      pending,
      pinned: false,
      hits: [],
      archived: false,
      confirmations: 0,
      reinforced: 0,
      event: date(a.eventTime) ?? time,
      expiresAt: date(a.expires),
      evidence: ids.length ? ids : rows.map((m) => m.id),
    };
    items.push(item);
  }
  if (result.summary.trim() && result.importance >= 0.25) {
    create(
      {
        subject: room.name,
        predicate: "经历",
        value: result.summary,
        type: "episodic",
        importance: result.importance,
        confidence: result.participants.every((p) =>
          participants.has(normalize(p)),
        )
          ? 0.85
          : 0.4,
        evidence: rows.map((m) => m.id),
        entities: [...result.topics, ...result.participants],
        operation: "append",
      },
      "documents",
    );
  }
  for (const a of result.atoms) create(a, "atoms");
  if (c.profiles)
    for (const p of result.profile_updates)
      create(
        {
          subject: player,
          predicate: p.field,
          value: p.value,
          type: "preference",
          importance: 0.8,
          confidence: p.confidence,
          evidence: p.evidence,
          entities: [p.section],
          operation: p.operation === "remove" ? "cancel" : p.operation,
        },
        "profiles",
      );
  for (const f of items) {
    const related = all.filter(
      (x) =>
        x.kind === f.kind &&
        normalize(x.subject) === normalize(f.subject) &&
        normalize(x.predicate) === normalize(f.predicate) &&
        !x.superseded &&
        !x.pending,
    );
    const same = related.find((x) => normalize(x.value) === normalize(f.value));
    const finished = ["cancel", "complete"].includes(f.operation);
    if (same && !finished && !f.pending) {
      if (!f.evidence.every((id) => same.evidence.includes(id))) {
        same.evidence = [...new Set([...same.evidence, ...f.evidence])].slice(
          -120,
        );
        same.reinforced = Math.max(same.reinforced, f.stamp);
        same.confirmations++;
        same.archived = false;
        dirty.set(same.id, same);
      }
      continue;
    }
    if (f.operation !== "append" && !f.pending) {
      for (const prior of related) {
        if (prior.stamp > f.stamp) {
          f.superseded = prior.id;
          continue;
        }
        if (prior.pinned || (f.kind === "profiles" && !finished)) {
          f.pending = true;
          break;
        }
        prior.superseded = f.id;
        if (prior.kind === "profiles") {
          changes.push(drop(prior.kind, prior.id));
          prior.kind = "profile_history";
        }
        dirty.set(prior.id, prior);
      }
    }
    if (finished && !f.pending) {
      f.archived = true;
    }
    all.push(f);
    dirty.set(f.id, f);
  }
  const trim = (set: Fact[], limit: number) => {
    for (const old of set.sort((a, b) => b.stamp - a.stamp).slice(limit)) {
      dirty.delete(old.id);
      changes.push(...removeFact(old));
    }
  };
  trim(
    all.filter((f) => f.kind === "profile_history"),
    20,
  );
  trim(
    all.filter((f) => f.pending && f.kind === "profiles"),
    50,
  );
  return [...changes, ...(await indexed([...dirty.values()]))];
}

export async function invalidate(room: string, ids: string[]) {
  clearRoundIndex(room);
  const state = await cursor(room);
  const [all, summaries, jobs, covered] = await Promise.all([
    facts(room),
    list<Summary>("summaries", room),
    list<Job>("jobs", room),
    list<Exclusion>("sources", room),
  ]);
  const bad = new Set(ids);
  const changes: Change[] = [];
  const removed = new Set<string>();
  let rewind = Infinity;
  for (const f of all)
    if (f.evidence.some((id) => bad.has(id))) {
      changes.push(...removeFact(f));
      removed.add(f.id);
    }
  for (const f of all)
    if (f.superseded && removed.has(f.superseded) && !removed.has(f.id)) {
      if (f.kind === "profile_history") {
        changes.push(drop(f.kind, f.id));
        f.kind = "profiles";
      }
      delete f.superseded;
      changes.push(...saveFact(f));
    }
  for (const source of covered)
    if (
      source.id.startsWith("segment:") &&
      source.evidence.some((id) => bad.has(id))
    ) {
      rewind = Math.min(rewind, source.stamp);
      changes.push(drop("sources", source.id));
    }
  const earlier = await contextFor({ id: room });
  const changedAt = Math.min(
    ...earlier.filter((m) => bad.has(m.id)).map((m) => m.stamp),
  );
  const boundary = Math.min(
    changedAt,
    ...summaries
      .filter((s) => s.evidence.some((id) => bad.has(id)))
      .map((s) => s.stamp),
  );
  for (const s of summaries)
    if (s.stamp >= boundary) changes.push(drop("summaries", s.id));
  if (Number.isFinite(rewind)) {
    state.through = Math.min(state.through, rewind - 1);
    state.throughRound = undefined;
    state.resume = true;
  }
  for (const j of jobs) changes.push(drop("jobs", j.id));
  state.traces = [];
  return [guard({ ...state, generation: row(room).id }), ...changes];
}
export function reset(room: string) {
  clearRoundIndex(room);
  const clean: Cursor = {
    ...row(room, 0, room),
    through: 0,
    traces: [],
    version: "",
  };
  return [clearMemory(room), guard(clean)];
}
export async function modify(
  f: Fact,
  action: "delete" | "restore" | "pin" | "confirm" | "edit",
  value?: string,
  latestMessage?: string,
) {
  const state = await cursor(f.room);
  const all = await facts(f.room);
  const current = all.find((x) => x.id === f.id);
  if (!current) throw Error("该记忆已变更");
  if (value && value.trim().length > 2500)
    throw Error("记忆最多可编辑 2500 字");
  const changes: Change[] = [];
  if (action === "edit" || action === "delete") {
    const excluded = { ...row(f.room), evidence: current.evidence };
    changes.push(put("tombstones", excluded));
    const summaries = await list<Summary>("summaries", f.room);
    const start = Math.min(
      ...summaries
        .filter((s) => s.evidence.some((id) => current.evidence.includes(id)))
        .map((s) => s.stamp),
    );
    for (const s of summaries)
      if (s.stamp >= start) changes.push(drop("summaries", s.id));
  }
  if (action === "delete") {
    for (const x of all)
      if (
        x.id === f.id ||
        (x.evidence.some((id) => current.evidence.includes(id)) &&
          (x.kind === "documents" ||
            normalize(x.value) === normalize(current.value)))
      )
        changes.push(...removeFact(x));
    state.traces = [];
  } else {
    if (action === "pin") current.pinned = !current.pinned;
    else {
      if (action === "edit" && value?.trim()) {
        // An earlier aggregate must not keep the corrected wording alive.
        for (const other of all) {
          if (
            other.id === current.id ||
            !other.evidence.some((id) => current.evidence.includes(id))
          )
            continue;
          if (other.kind === "documents") changes.push(...removeFact(other));
          else if (normalize(other.value) === normalize(current.value)) {
            other.value = value.trim();
            changes.push(
              drop("vectors", other.id),
              ...(await indexed([other])),
            );
          }
        }
        current.value = value.trim();
        changes.push(drop("vectors", f.id));
      }
      if (action === "restore" || action === "confirm" || action === "edit") {
        for (const other of all)
          if (
            other.id !== current.id &&
            other.kind ===
              (current.kind === "profile_history"
                ? "profiles"
                : current.kind) &&
            other.predicate === current.predicate &&
            other.subject === current.subject &&
            !other.superseded &&
            !other.pending &&
            current.operation === "set"
          ) {
            other.superseded = current.id;
            if (other.kind === "profiles") {
              changes.push(drop(other.kind, other.id));
              other.kind = "profile_history";
            }
            changes.push(...saveFact(other));
          }
        if (current.kind === "profile_history") {
          changes.push(drop(current.kind, current.id));
          current.kind = "profiles";
        }
        current.pending = false;
        current.archived = false;
        current.expiresAt = undefined;
        current.superseded = undefined;
        current.reinforced = Date.now();
        current.renewedAtMessage = latestMessage;
      }
    }
    changes.push(...(await indexed([current])));
  }
  const oldVersions = (await list<Fact>("profile_history", f.room)).filter(
    (f) => !changes.some((x) => x.id === f.id && !x.value),
  );
  const additions = changes.filter(
    (x) => x.kind === "memory_profile_history" && x.value,
  ).length;
  for (const old of oldVersions.slice(Math.max(0, 20 - additions)))
    changes.push(...removeFact(old));
  await write(state, changes);
}
export async function reindex(
  c: Config,
  room: string,
  signal: AbortSignal,
  rebuild = false,
) {
  if (!c.longMemory || !c.semantic) return;
  const state = await cursor(room);
  if (!hasVectors(c)) {
    if (state.tasks?.vector?.reason || rebuild)
      throw Error("请填写向量 API Key");
    return;
  }
  const [all, vectors] = await Promise.all([
    facts(room),
    list<Vector>("vectors", room),
  ]);
  const known = new Map(
    vectors.filter((v) => v.model === space(c)).map((v) => [v.id, v.vector]),
  );
  const eligible = all.filter(
    (f) =>
      !f.pending &&
      !f.archived &&
      f.kind !== "profile_history" &&
      (f.kind === "documents" || f.importance >= 0.4),
  );
  const pending = eligible.filter((f) => rebuild || !known.has(f.id));
  if (!pending.length && !rebuild) return;
  const changes: Change[] = rebuild
    ? vectors.map((v) => drop("vectors", v.id))
    : [];
  const provider = new SiliconFlowProvider(
    c,
    rebuild ? "重建索引" : "向量索引",
  );
  const cache = new Map<string, Float32Array>();
  if (!rebuild)
    for (const f of eligible)
      if (known.has(f.id)) cache.set(normalize(describe(f)), known.get(f.id)!);
  let expected = state.version;
  let size = rebuild ? undefined : known.values().next().value?.length;
  try {
    do {
      const batch = pending.splice(0, 8);
      const texts = [
        ...new Set(
          batch.map((f) => normalize(describe(f))).filter((s) => !cache.has(s)),
        ),
      ];
      if (texts.length) {
        const result = await provider.embed(texts, signal);
        size ??= result[0].length;
        if (result[0].length !== size)
          throw Error("向量维度已变化，请重建索引");
        texts.forEach((s, i) => cache.set(s, result[i]));
      }
      for (const f of batch) {
        const v: Vector = {
          ...row(room, f.stamp, f.id),
          model: space(c),
          vector: cache.get(normalize(describe(f)))!,
        };
        changes.push(put("vectors", v));
      }
      signal.throwIfAborted();
      const next = guard({
        ...state,
        generation: row(room).id,
        version: expected,
        indexError: undefined,
      });
      await commit([next, ...changes.splice(0)]);
      expected = (next.value as Cursor).version;
      if (pending.length === 0 || pending.length % 80 < 8)
        window.dispatchEvent(
          new CustomEvent("memory-change", { detail: room }),
        );
    } while (pending.length);
    return true;
  } finally {
    cache.clear();
  }
}
export async function inventory(room: Room, c: Config) {
  const [state, items, summaries, jobs, vectors, docs, history] =
    await Promise.all([
      cursor(room.id),
      facts(room.id),
      list<Summary>("summaries", room.id),
      list<Job>("jobs", room.id),
      list<Vector>("vectors", room.id),
      list<Document>("terms", room.id),
      contextFor(room),
    ]);
  return {
    state,
    items,
    summaries,
    jobs,
    vectors: vectors.filter((v) => v.model === space(c)),
    docs,
    history,
    rounds: roundIndex(history),
  };
}
export async function maintain(r: Room, c: Config) {
  if (!c.decay) return;
  const room = r.id;
  const state = await cursor(room);
  const rounds = await conversationRounds(r);
  if (rounds.count - (state.maintainedRound ?? 0) < 10) return;
  const changes: Change[] = [];
  const groups = new Map<string, Fact[]>();
  for (const f of await facts(room)) {
    const { status, age } = life(f, c, rounds);
    if (status === "归档" && !f.archived) {
      f.archived = true;
      changes.push(put(f.kind, f));
    }
    if (
      f.kind !== "documents" ||
      f.consolidated ||
      f.pinned ||
      f.importance > 0.5 ||
      !["活跃", "休眠"].includes(status) ||
      age < 70 ||
      !f.entities.length
    )
      continue;
    const topic = normalize(f.entities[0]);
    if (!groups.has(topic)) groups.set(topic, []);
    groups.get(topic)!.push(f);
  }
  // Compact older low-importance episodes by topic, keeping every source recoverable.
  const combined: Fact[] = [];
  for (const group of groups.values()) {
    const batch: Fact[] = [];
    let count = 0,
      length = 0;
    for (const doc of group) {
      if (
        count + doc.evidence.length > 120 ||
        length + doc.value.length + 1 > 2500
      )
        continue;
      count += doc.evidence.length;
      length += doc.value.length + 1;
      batch.push(doc);
      if (batch.length === 5) break;
    }
    if (batch.length < 3) continue;
    const latest = batch[0];
    combined.push({
      ...latest,
      ...row(room, latest.stamp),
      consolidated: true,
      evidence: [...new Set(batch.flatMap((f) => f.evidence))],
      entities: [...new Set(batch.flatMap((f) => f.entities))].slice(0, 120),
      value: batch
        .map((f) => f.value)
        .reverse()
        .join("；"),
      importance: Math.max(...batch.map((f) => f.importance)),
      reinforced: Date.now(),
      renewedAtMessage: rounds.last,
      hitSources: [],
      hits: [],
    });
    for (const original of batch) {
      original.archived = true;
      changes.push(put(original.kind, original));
    }
    if (combined.length === 5) break;
  }
  changes.push(...(await indexed(combined)));
  await write({ ...state, maintainedRound: rounds.count }, changes);
}
