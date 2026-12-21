import { type Config, type Room, type Message } from "../../domain";
import {
  cursor,
  conversationRounds,
  describe,
  facts,
  life,
  list,
  normalize,
  put,
  storyText,
  tokens,
  messageCost,
  write,
  type Fact,
  type Summary,
  type Trace,
  type Vector,
} from "./model";
import { blocked, mark } from "./tasks";
import { bridgeStory, compressSegment, cutIndex, interrupt } from "./scheduler";
import { space, SiliconFlowProvider, hasVectors, meter } from "./providers";
import { dot, type Document } from "./search";
import { lookup } from "./worker";
import injection from "./prompts/memory-injection.md?raw";
const cache = new Map<string, { vector: Float32Array; expires: number }>();
type Candidates = Awaited<ReturnType<typeof lookup>>;
let groupCache:
  | {
      key: string;
      result: Candidates;
      embeddings: Map<string, Float32Array>;
    }
  | undefined;
async function queryVector(
  c: Config,
  room: string,
  text: string,
  signal: AbortSignal,
) {
  const key = JSON.stringify([room, space(c), text]);
  const old = cache.get(key);
  if (old && old.expires > performance.now()) {
    meter("查询向量", 0, 0, false, true);
    return old.vector;
  }
  const [vector] = await new SiliconFlowProvider(c, "查询向量").embed(
    [text],
    signal,
  );
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  cache.set(key, { vector, expires: performance.now() + 45_000 });
  return vector;
}
const historical = /过去|以前|曾经|原先|当初|之前.*(习惯|喜欢)/;
function bias(f: Fact, q: string, speaker: string) {
  const involved = f.entities.includes(speaker) || f.subject === speaker;
  let weight = involved ? 1.15 : 1;
  if (/喜欢|忌|偏好|习惯/.test(q) && f.type === "preference") weight += 0.3;
  if (/明天|约|计划|答应/.test(q) && f.type === "planned") weight += 0.4;
  if (historical.test(q) && f.superseded) weight += 0.3;
  if (f.pinned) weight += 0.5;
  return weight;
}
export async function recall(
  c: Config,
  r: Room,
  q: string,
  speaker: string,
  signal: AbortSignal,
  recent: Message[] = [],
  summary = "",
  omit?: string,
  intent = q,
) {
  const start = performance.now();
  const trace: Trace = {
    stamp: Date.now(),
    elapsed: 0,
    keyword: 0,
    vector: 0,
    graph: 0,
    history: 0,
    memory: 0,
    summary: 0,
    results: [],
    query: c.traceQuery ? q : undefined,
  };
  const all = (await facts(r.id)).filter(
    (f) => !omit || !f.evidence.includes(omit),
  );
  const rounds = await conversationRounds(r);
  const valid = all.filter((f) => {
    const status = life(f, c, rounds).status;
    return (
      status === "活跃" ||
      (historical.test(intent) && status === "已替代") ||
      (status === "休眠" && /记得|上次|曾经|以前/.test(q))
    );
  });
  const invalidSources = new Set(
    all
      .filter(
        (f) =>
          f.superseded ||
          f.archived ||
          f.pending ||
          life(f, c, rounds).status === "已过期",
      )
      .flatMap((f) => f.evidence),
  );
  const profile = c.profiles
    ? valid.filter(
        (f) =>
          f.kind === "profiles" &&
          !f.superseded &&
          !all.some(
            (a) =>
              a.superseded &&
              a.evidence.some((id) => f.evidence.includes(id)) &&
              normalize(a.value) === normalize(f.value),
          ),
      )
    : [];
  const candidates = valid.filter(
    (f) => f.kind === "atoms" || f.kind === "documents",
  );
  const selected: Fact[] = [];
  if (q && candidates.length) {
    const ids = new Map(candidates.map((f) => [f.id, f]));
    const key = r.members.length
      ? JSON.stringify([
          r.id,
          rounds.count,
          (await cursor(r.id)).generation,
          q,
          historical.test(intent),
          space(c),
          c.graph,
          c.recallCount,
          c.minSimilarity,
          c.semantic && hasVectors(c),
        ])
      : "";
    const previous =
      key &&
      groupCache?.key === key &&
      groupCache.result.hits.every((h) => ids.has(h.id))
        ? groupCache
        : undefined;
    const embeddings = previous?.embeddings ?? new Map<string, Float32Array>();
    let result: Candidates;
    if (previous) {
      result = {
        ...previous.result,
        hits: previous.result.hits.map((h) => ({ ...h })),
      };
      meter("群聊候选", 0, 0, false, true);
    } else {
      const docs = (await list<Document>("terms", r.id)).filter((d) =>
        ids.has(d.id),
      );
      let vector: Float32Array | undefined;
      if (
        c.semantic &&
        hasVectors(c) &&
        !/^(嗯+|好呀|好的|好|行|哦+)[！？。!]*$/.test(q.trim())
      ) {
        const stored = (await list<Vector>("vectors", r.id)).filter(
          (v) => v.model === space(c) && ids.has(v.id),
        );
        if (stored.length) {
          try {
            vector = await queryVector(c, r.id, q, signal);
            if (vector.length !== stored[0].vector.length)
              throw Error("向量维度已变化，请重建索引");
            for (const v of stored) embeddings.set(v.id, v.vector);
            for (const d of docs) d.vector = embeddings.get(d.id)?.slice();
          } catch (e) {
            signal.throwIfAborted();
            vector = undefined;
            const state = await cursor(r.id);
            await write({ ...state, indexError: (e as Error).message }).catch(
              () => {},
            );
          }
        }
      }
      result = await lookup({
        docs,
        query: q,
        vector,
        graph: c.graph,
        min: c.minSimilarity,
        count: Math.min(10, c.recallCount),
      });
      if (key) {
        const subset = new Map<string, Float32Array>();
        for (const h of result.hits) {
          const vector = embeddings.get(h.id);
          if (vector) subset.set(h.id, vector);
        }
        groupCache = {
          key,
          result: { ...result, hits: result.hits.map((h) => ({ ...h })) },
          embeddings: subset,
        };
      }
    }
    trace.graph = result.graph;
    trace.keyword = result.keyword;
    trace.vector = result.vector;
    const recentIds = new Set(recent.map((m) => m.id));
    const history = normalize(summary);
    for (const h of result.hits) {
      const f = ids.get(h.id)!;
      h.score *=
        bias(f, q, speaker) *
        f.confidence *
        (0.6 + life(f, c, rounds).weight * 0.4);
      if (
        f.evidence.every((id) => recentIds.has(id)) ||
        history.includes(normalize(r.members.length ? describe(f) : f.value)) ||
        profile.some((p) => p.subject === f.subject && normalize(p.value) === normalize(f.value))
      )
        h.reason = "已在上下文";
      else if (
        !historical.test(intent) &&
        f.kind === "documents" &&
        f.evidence.some((id) => invalidSources.has(id))
      )
        h.reason = "包含旧事实";
    }
    for (const h of result.hits.sort((a, b) => b.score - a.score)) {
      const f = ids.get(h.id)!;
      if (
        !h.reason &&
        selected.some((x) => {
          const a = embeddings.get(x.id),
            b = embeddings.get(f.id);
          return (
            (x.subject === f.subject && (normalize(f.value) === normalize(x.value) ||
              (a && b && dot(a, b) >= 0.92))) ||
            ((x.kind === "documents" || f.kind === "documents") &&
              x.evidence.some((id) => f.evidence.includes(id)))
          );
        })
      )
        h.reason = "同源或重复";
      if (!h.reason && selected.length >= Math.min(10, c.recallCount))
        h.reason = "数量限制";
      if (!h.reason) selected.push(f);
    }
    trace.results = result.hits;
  }
  trace.elapsed = Math.round(performance.now() - start);
  return { profile, selected, trace };
}
export async function visited(room: string, trace: Trace, messageId: string) {
  const state = await cursor(room);
  const used = new Set(trace.results.filter((h) => !h.reason).map((h) => h.id));
  const changes = (await facts(room))
    .filter((f) => used.has(f.id))
    .map((f) => {
      f.hitSources = [
        ...(f.hitSources ?? []).filter((id) => id !== messageId).slice(-9),
        messageId,
      ];
      f.hits = [...f.hits.slice(-9), Date.now()];
      return put(f.kind, f);
    });
  await write(
    { ...state, traces: [trace, ...state.traces].slice(0, 50) },
    changes,
  );
}
export const factorKey = (c: Config) =>
  "memory.factor:" +
  JSON.stringify([c.url.trim().split(/[?#]/, 1)[0], c.model]);
export function inputBudget(c: Config, fixed: number) {
  const factor = Math.min(
    2,
    Math.max(1, Number(localStorage.getItem(factorKey(c))) || 1),
  );
  return Math.floor((c.windowSize * 0.95 - c.maxTokens) / factor) - fixed - 32;
}
export async function prepare(
  c: Config,
  r: Room,
  raw: Message[],
  fixed: number,
  speaker: string,
  signal: AbortSignal,
  omit?: string,
  priorNote = "",
) {
  const available = inputBudget(c, fixed);
  const last = raw.at(-1);
  if (available < (last ? messageCost(last) : 0))
    throw Error("角色设定与当前输入超过上下文窗口，请调大窗口或缩短输入");
  const overhead = c.longMemory || c.compress ? tokens(injection) + 24 : 0;
  const capacityForHistory = Math.max(
    last ? messageCost(last) : 0,
    available - overhead,
  );
  let saved = c.compress
    ? (await list<Summary>("summaries", r.id)).find(
        (s) => !omit || !s.evidence.includes(omit),
      )
    : undefined;
  if (
    c.compress &&
    (!omit || (raw.at(-1)?.stamp ?? -1) > (r.summary?.through ?? -1))
  )
    saved = bridgeStory(c, r, saved);
  let history = raw.filter((m) => m.stamp > (saved?.stamp ?? -1));
  let story = saved ? storyText(saved.story) : "";
  const cost = () =>
    history.reduce((sum, m) => sum + messageCost(m), tokens(story));
  const ratio = () => (100 * cost()) / Math.max(1, capacityForHistory);
  let pre = false;
  if (
    c.compress &&
    !omit &&
    ratio() >= c.preThreshold &&
    !blocked((await cursor(r.id)).tasks?.story)
  ) {
    let boundary = cutIndex(history, c.reserveRounds);
    if (ratio() >= c.hardThreshold && !boundary && history.length > 2)
      boundary = history.length - 2;
    const early = history.slice(0, boundary);
    if (early.length && ratio() < c.hardThreshold) pre = true;
    else if (early.length) {
      interrupt(r.id);
      signal.throwIfAborted();
      const deadline = new AbortController();
      const cancel = () => deadline.abort();
      signal.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(cancel, 12000);
      try {
        for (
          let i = 0;
          i < 10 && early.length && ratio() >= c.hardThreshold;
          i++
        ) {
          saved = await compressSegment(
            c,
            r,
            early,
            saved?.story,
            deadline.signal,
          );
          if (!saved) break;
          story = storyText(saved.story);
          early.splice(0, saved.evidence.length);
          history = history.filter((m) => m.stamp > saved!.stamp);
        }
      } catch {
        signal.throwIfAborted();
        if (deadline.signal.aborted)
          await mark(r.id, "story", signal, Error("超时"), early.length).catch(
            () => {},
          );
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
      }
    }
  }
  const storyBudget = Math.min(
    1600,
    Math.max(0, capacityForHistory - (last ? messageCost(last) : 0) - 100),
  );
  while (tokens(story) > storyBudget)
    story = story.slice(0, Math.floor(story.length * 0.85));
  let used = 0;
  const capacity = capacityForHistory - (story ? tokens(story) + 80 : 0);
  const preserved = history
    .slice(cutIndex(history, c.reserveRounds))
    .reduce((n, m) => n + messageCost(m), 0);
  // Reserve retrieval space before filling the entire window with old messages.
  const reserve = c.longMemory
    ? Math.min(
        2600,
        Math.floor(capacity * 0.2),
        Math.max(0, capacity - preserved),
      )
    : 0;
  const budget = capacity - reserve;
  let index = history.length;
  while (index > 0 && used + messageCost(history[index - 1]) <= budget)
    used += messageCost(history[--index]);
  if (index > 0) {
    const next = history.findIndex((m, i) => i >= index && m.side === "mine");
    // A long uninterrupted assistant/group run can fill the window on its own.
    if (next > index && next < history.length - 1) index = next;
  }
  history = history.slice(index);
  used = history.reduce((n, m) => n + messageCost(m), 0);
  let remaining = capacityForHistory - used - tokens(story) - 100;
  const parts: string[] = [];
  let trace: Trace | undefined;
  if (c.longMemory) {
    const input = r.members.length
      ? ([...raw].reverse().find((m) => m.side === "mine") ?? last)
      : last;
    const query =
      input &&
      (input.text.length >= 5 ||
        /^(嗯+|好呀|好的|好|行|哦+)[！？。!]*$/.test(input.text.trim())) &&
      !/那|上次|后来|这个/.test(input.text)
        ? input.text
        : raw
            .slice(-4)
            .map((m) => m.text)
            .join(" ");
    const q = r.members.length && r.topic ? r.topic + " " + query : query;
    const found = await recall(
      c,
      r,
      q.slice(-1000),
      speaker,
      signal,
      history,
      priorNote + story,
      omit,
      input?.text,
    );
    trace = found.trace;
    trace.history = used;
    trace.summary = tokens(story);
    let profile = "";
    for (const f of found.profile) {
      if (
        f.evidence.every((id) => history.some((m) => m.id === id)) ||
        normalize(priorNote + story).includes(normalize(r.members.length ? describe(f) : f.value))
      )
        continue;
      const line = describe(f) + "\n";
      if (
        profile.length + line.length <= 300 &&
        tokens(profile + line) < Math.min(500, remaining - 10)
      )
        profile += line;
    }
    if (profile) {
      parts.push("【已知画像】\n" + profile);
      remaining -= tokens(profile) + 10;
      trace.memory = tokens(profile);
    }
    for (const f of found.selected) {
      const time = (c.newPrompt ? c.time : c.legacyTime)
        ? new Date(f.event).toLocaleString("zh-CN", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }) + " "
        : "";
      const line = (f.superseded ? "【已被替代】" : "【相关往事】") + time + describe(f);
      const n = tokens(line) + 6;
      if (n > remaining || trace.memory + n > 2000) {
        trace.results.find((h) => h.id === f.id)!.reason = "预算限制";
        continue;
      }
      parts.push(line);
      remaining -= n;
      trace.memory += n;
    }
  }
  if (story)
    parts.splice(
      parts[0]?.startsWith("【已知画像】") ? 1 : 0,
      0,
      "【剧情前情】\n" + story,
    );
  return {
    history,
    trace,
    pre,
    note: parts.length
      ? [injection.trim(), ...parts, "【历史资料结束】"].join("\n")
      : "",
  };
}
