import {
  hasLongMemory,
  usesStoryCompression,
  usesCustomReflection,
  type Config,
  type Room,
  type Message,
} from "../../domain";
import { contextFor } from "../../storage";
import { legacySummaryFor } from "../../api";
import {
  cursor,
  roundIndex,
  list,
  write,
  drop,
  put,
  row,
  messageCost,
  type Exclusion,
  type Job,
  type Summary,
} from "./model";
import { extract } from "./providers";
import { maintain, merge, reindex } from "./repository";

import { blocked, mark } from "./tasks";
const tasks = new Map<string, AbortController>();
const precompression = new Map<string, AbortController>();
const pending = new Set<string>();
export function interrupt(id?: string) {
  for (const [key, controller] of precompression)
    if (!id || id === key) controller.abort();
  for (const [key, controller] of tasks)
    if (!id || id === key) controller.abort();
}
export function bridgeStory(c: Config, room: Room, prior?: Summary) {
  const old = legacySummaryFor(c, room);
  if (
    !usesStoryCompression(c) ||
    !old?.text.trim() ||
    old.through <= (prior?.stamp ?? -1) ||
    old.through <= (room.contextAfter ?? -1)
  )
    return prior;
  return {
    ...row(room.id, old.through),
    evidence: [],
    story: {
      plot: old.text.match(/[\s\S]{1,2400}/g) ?? [],
      scene: { location: "", activity: "", atmosphere: "" },
      pending: [],
      relationship: [],
      characters: [],
    },
  } satisfies Summary;
}
export async function precompress(c: Config, room: Room) {
  if (
    !usesStoryCompression(c) ||
    tasks.has(room.id) ||
    precompression.has(room.id)
  )
    return;
  const controller = new AbortController();
  precompression.set(room.id, controller);
  try {
    const prior = bridgeStory(
      c,
      room,
      (await list<Summary>("summaries", room.id))[0],
    );
    const rows = await contextFor(room, prior?.stamp ?? -1);
    controller.signal.throwIfAborted();
    const batch = rows.slice(0, cutIndex(rows, c.reserveRounds));
    if (batch.length)
      await compressSegment(c, room, batch, prior?.story, controller.signal);
  } finally {
    precompression.delete(room.id);
  }
}
function segmentBudget(c: Config) {
  const window =
    usesCustomReflection(c) && c.reflectionWindow
      ? c.reflectionWindow
      : c.windowSize;
  return Math.floor(window * 0.55);
}
export function segment(messages: Message[], max: number, manual = false) {
  const result: Message[] = [];
  let cost = 0;
  for (const message of messages) {
    const last = result.at(-1);
    const amount = messageCost(message) + 80;
    if (last && (result.length >= 120 || cost + amount > max)) break;
    result.push(message);
    cost += amount;
    if (
      manual &&
      result.length >= 20 &&
      message.side === "other" &&
      messages[result.length]?.side !== "other"
    )
      break;
  }
  if (cost > max) throw Error("单条消息超出整理模型预算，请调大上下文窗口");
  return result;
}
export function cutIndex(messages: Message[], reserve: number) {
  let completed = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (
      messages[i].side === "mine" &&
      messages[i + 1]?.side === "other" &&
      ++completed === reserve
    )
      return i;
  }
  return Math.max(0, messages.length - 2 * reserve);
}
export async function compressSegment(
  c: Config,
  room: Room,
  rows: Message[],
  previous: Summary["story"] | undefined,
  signal: AbortSignal,
) {
  const state = await cursor(room.id);
  if (blocked(state.tasks?.story)) return;
  let early: Message[];
  try {
    early = segment(rows, segmentBudget(c));
  } catch (e) {
    await mark(room.id, "story", signal, e, rows.length);
    throw e;
  }
  if (!early.length) return;
  const hidden = new Set(
    (await list<Exclusion>("tombstones", room.id)).flatMap((x) => x.evidence),
  );
  const visible = early.filter((m) => !hidden.has(m.id));
  const reflect =
    hasLongMemory(c) &&
    !state.tasks?.reflection?.reason &&
    c.autoReflect &&
    early.every((m) => m.autoMemory) &&
    early[0].stamp > state.through &&
    roundIndex(visible).count >= c.reflectRounds &&
    !(await list<Exclusion>("sources", room.id)).some((s) =>
      s.evidence.some((id) => early.some((m) => m.id === id)),
    );
  const { story, result } = visible.length
    ? await extract(c, room, visible, previous, true, reflect, signal).catch(
        async (e) => {
          if (!signal.aborted)
            await mark(room.id, "story", signal, e, early.length);
          throw e;
        },
      )
    : {
        story: previous ?? {
          plot: [],
          scene: { location: "", activity: "", atmosphere: "" },
          characters: [],
          pending: [],
          relationship: [],
        },
        result: undefined,
      };
  const checkpoint: Summary = {
    ...row(room.id, early.at(-1)!.stamp),
    evidence: early.map((m) => m.id),
    story: story!,
  };
  const changes = [put("summaries", checkpoint)];
  if (result) {
    changes.push(
      ...(await merge(room, visible, result, c)),
      coverage(room.id, early),
    );
    // Leave the reflection cursor to walk over any earlier unprocessed segments.
  }
  signal.throwIfAborted();
  await write(state, changes);
  await mark(room.id, "story", signal);
  if (result) await mark(room.id, "reflection", signal);
  return checkpoint;
}
function coverage(room: string, part: Message[]) {
  const source = {
    ...row(room, part[0].stamp, "segment:" + part[0].id),
    evidence: part.map((m) => m.id),
  };
  return put("sources", source);
}
export async function backfill(
  room: Room,
  start: number,
  end: number,
  total: number,
  migrate = false,
) {
  interrupt(room.id);
  const state = await cursor(room.id);
  const job: Job = {
    ...row(room.id, Date.now(), room.id),
    start,
    end,
    cursor: start - 1,
    total,
    done: 0,
    paused: false,
    migrate,
  };
  await write({ ...state, retryAt: 0, error: undefined }, [put("jobs", job)]);
}
export async function changeJob(room: string, job: Job, cancel = false) {
  interrupt(room);
  const state = await cursor(room);
  const value = { ...job, paused: !job.paused };
  await write({ ...state, retryAt: 0, error: undefined }, [
    cancel ? drop("jobs", room) : put("jobs", value),
  ]);
}
async function process(
  c: Config,
  r: Room,
  signal: AbortSignal,
  force: boolean,
) {
  const initial = await cursor(r.id);
  if (!force && blocked(initial.tasks?.reflection)) return false;
  const retrying = !!initial.tasks?.reflection?.reason;
  const [activeJob] = await list<Job>("jobs", r.id);
  if (
    activeJob?.paused ||
    (!activeJob && !force && !retrying && !c.autoReflect)
  )
    return false;
  const start = activeJob?.cursor ?? initial.through;
  const messages = (await contextFor(r, start)).filter(
    (m) => activeJob || m.autoMemory,
  );
  const last = messages.at(-1);
  if (!last) {
    if (activeJob) await write(initial, [drop("jobs", r.id)]);
    if (retrying) await mark(r.id, "reflection", signal);
    return false;
  }
  const covered = new Set(
    (await list<Exclusion>("sources", r.id))
      .filter((s) => s.id.startsWith("segment:"))
      .flatMap((s) => s.evidence),
  );
  const excluded = new Set(
    (await list<Exclusion>("tombstones", r.id)).flatMap((x) => x.evidence),
  );
  const rawTail = activeJob?.migrate
    ? (await contextFor(r)).filter((m) => m.stamp <= activeJob.end)
    : [];
  const lastEarly =
    rawTail[cutIndex(rawTail, c.reserveRounds) - 1]?.stamp ?? -1;
  const limit = Math.max(lastEarly, legacySummaryFor(c, r)?.through ?? -1);
  for (let pass = 0; pass < 10; pass++) {
    signal.throwIfAborted();
    const state = await cursor(r.id);
    if (pass === 0 && state.version !== initial.version) return true;
    if (state.retryAt && state.retryAt > Date.now() && !force) return false;
    const [job] = await list<Job>("jobs", r.id);
    if (job?.paused) return false;
    if (!job && !force && !retrying && !c.autoReflect) return false;
    const through = job ? job.cursor : state.through;
    const migrating = !!job?.migrate && usesStoryCompression(c);
    const prior = migrating
      ? (await list<Summary>("summaries", r.id))[0]
      : undefined;
    const needsStory = (m: Message) =>
      migrating && m.stamp > (prior?.stamp ?? -1) && m.stamp <= limit;
    const remaining = messages.filter(
      (m) =>
        m.stamp > through &&
        (!job || m.stamp <= job.end) &&
        !excluded.has(m.id) &&
        (!covered.has(m.id) || needsStory(m)),
    );
    if (!remaining.length) {
      if (job) await write(state, [drop("jobs", r.id)]);
      if (state.tasks?.reflection?.reason)
        await mark(r.id, "reflection", signal);
      return false;
    }
    if (
      !job &&
      !force &&
      !retrying &&
      !state.resume &&
      (roundIndex(remaining, state.throughRound).count < c.reflectRounds ||
        remaining.at(-1)?.side === "mine")
    )
      return false;
    const toSummarize = needsStory(remaining[0]);
    const reflect = !covered.has(remaining[0].id);
    const split = remaining.findIndex(
      (m) => needsStory(m) !== toSummarize || covered.has(m.id) === reflect,
    );
    const part = segment(
      split < 0 ? remaining : remaining.slice(0, split),
      segmentBudget(c),
      !!job,
    );
    const { result, story } = await extract(
      c,
      r,
      part,
      toSummarize ? prior?.story : undefined,
      toSummarize,
      reflect,
      signal,
    );
    const changes = result ? await merge(r, part, result, c) : [];
    signal.throwIfAborted();
    if (result) changes.push(coverage(r.id, part));
    const end = part.at(-1)!.stamp;
    if (story) {
      const checkpoint: Summary = {
        ...row(r.id, end),
        evidence: part.map((m) => m.id),
        story,
      };
      changes.push(put("summaries", checkpoint));
    }
    const more = remaining.length > part.length;
    if (job) {
      job.cursor = end;
      job.done += part.length;
      changes.push(more ? put("jobs", job) : drop("jobs", r.id));
    } else {
      state.through = end;
      state.throughRound =
        part.at(-1)?.side === "other" ? part.at(-1)?.roundId : undefined;
    }
    await write(
      { ...state, error: undefined, retryAt: 0, resume: false },
      changes,
    );
    await mark(r.id, "reflection", signal);
    if (!more) return false;
  }
  return true;
}
export async function runMemory(
  c: Config,
  room: Room,
  force = false,
  rebuild = false,
) {
  const initial = await cursor(room.id);
  const story = initial.tasks?.story;
  const storyRetry =
    usesStoryCompression(c) && story?.reason && !blocked(story);
  if (!hasLongMemory(c) && !storyRetry) return;
  if (tasks.has(room.id) || precompression.has(room.id)) {
    if (force || rebuild) throw Error("当前对话正在整理中");
    pending.add(room.id);
    return;
  }
  if (storyRetry) await precompress(c, room).catch(() => {});
  if (!hasLongMemory(c) || tasks.has(room.id)) return;
  const ctrl = new AbortController();
  tasks.set(room.id, ctrl);
  try {
    if (!rebuild) {
      try {
        await maintain(room, c);
        if (await process(c, room, ctrl.signal, force)) pending.add(room.id);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        if ((e as Error).message === "会话已变更，请重试") pending.add(room.id);
        else {
          await mark(room.id, "reflection", ctrl.signal, e, 1);
          if (force) throw Error("本次整理未完成，详情见干员记忆");
        }
      }
    }
    if (
      ctrl.signal.aborted ||
      !c.semantic ||
      (!rebuild && blocked(initial.tasks?.vector))
    )
      return;
    try {
      if (
        (await reindex(c, room.id, ctrl.signal, rebuild)) ||
        initial.tasks?.vector?.reason
      )
        await mark(room.id, "vector", ctrl.signal);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      if ((e as Error).message === "会话已变更，请重试") pending.add(room.id);
      else {
        await mark(room.id, "vector", ctrl.signal, e, 1);
        if (rebuild) throw Error("索引未完成，详情见干员记忆");
      }
    }
  } finally {
    tasks.delete(room.id);
    if (pending.delete(room.id) && !ctrl.signal.aborted)
      setTimeout(() => wake(room.id), 1000);
  }
}
export const wake = (room?: string) =>
  window.dispatchEvent(new CustomEvent("memory-wake", { detail: room }));
