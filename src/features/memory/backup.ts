import { z } from "zod";
import { saveFile } from "../../archive";
import { makeRoom, type Room, type Message } from "../../domain";
import { randomId } from "../../id";
import { commit, records, type Change } from "../../storage";
import { replyText, structuredReply } from "../prompts/v2/reply";
import {
  base,
  checkpoint,
  cursor,
  fact,
  facts,
  guard,
  jobSchema,
  list,
  put,
  row,
  type Exclusion,
  type Fact,
  type Summary,
} from "./model";
import { indexed } from "./repository";
const message = base.extend({
  roundId: z.string().optional(),
  autoMemory: z.boolean().optional(),
  customOnly: z.boolean().optional(),
  singleBubble: z.boolean().optional(),
  text: z.string(),
  image: z
    .string()
    .regex(/^data:image\//)
    .optional(),
  speakerName: z.string().optional(),
  side: z.enum(["mine", "other"]),
  tokens: z.number().optional(),
  structuredReply: structuredReply.optional(),
  topic: z.boolean().optional(),
  summary: z.boolean().optional(),
});
export const archive = z.object({
  format: z.literal("baker-memory-1"),
  room: z.object({
    displayTitle: z.string().max(60).optional(),
    favorite: z.boolean().optional(),
    alternateAdmin: z.boolean().optional(),
    alternateOtherAdmin: z.boolean().optional(),
    name: z.string().min(1),
    created: z.number().optional(),
    started: z.boolean().optional(),
    paused: z.boolean().optional(),
    serverMemory: z.boolean().optional(),
    members: z.array(z.string()),
    role: z.string(),
    mode: z.string(),
    target: z.string(),
    topic: z.string().optional(),
    weights: z.record(z.string(), z.number()).optional(),
    contextAfter: z.number().optional(),
    stamp: z.number(),
  }),
  messages: z.array(message),
  context: z.array(message),
  items: z.array(fact),
  summaries: z.array(checkpoint),
  exclusions: z.array(base.extend({ evidence: z.array(z.string()) })),
  sources: z.array(base.extend({ evidence: z.array(z.string()) })),
  pending: z.array(z.string()).optional(),
  job: jobSchema.optional(),
  through: z.number(),
  throughRound: z.string().optional(),
});
export async function snapshotMemory(room: Room) {
  const before = await cursor(room.id);
  const [messages, context, items, summaries, exclusions, sources, jobs] =
    await Promise.all([
      records<Message>("messages", room.id),
      records<Message>("context", room.id),
      facts(room.id),
      list<Summary>("summaries", room.id),
      list<Exclusion>("tombstones", room.id),
      list<Exclusion>("sources", room.id),
      list("jobs", room.id),
    ]);
  const state = await cursor(room.id);
  if (before.version !== state.version) throw Error("记忆正在更新，请重新导出");
  const data = archive.parse({
    pending: room.pending?.map((m) => m.id),
    job: jobs[0],
    format: "baker-memory-1",
    room,
    messages: messages.reverse(),
    context: context.reverse(),
    items,
    summaries,
    exclusions,
    sources: sources.filter((x) => x.id.startsWith("segment:")),
    through: state.through,
    throughRound: state.throughRound,
  });
  validate(data, room.id);
  return data;
}
export async function saveMemory(room: Room) {
  const data = await snapshotMemory(room);
  return saveFile(
    new Blob([JSON.stringify(data)], { type: "application/json" }),
    "Baker-记忆-" + room.name + "-" + Date.now() + ".json",
  );
}
function validate(data: z.infer<typeof archive>, scope?: string) {
  const all = [
    ...data.messages,
    ...data.context,
    ...data.items,
    ...data.summaries,
    ...data.sources,
    ...data.exclusions,
    ...(data.job ? [data.job] : []),
  ];
  if (new Set([...all.map((x) => x.room), ...(scope ? [scope] : [])]).size > 1)
    throw Error("存档混入了其他对话的记录");
  for (const m of [...data.messages, ...data.context])
    if (
      m.structuredReply &&
      (m.side !== "other" || replyText(m.structuredReply) !== m.text)
    )
      throw Error("气泡和消息正文不匹配");
  const sources = new Set([...data.messages, ...data.context].map((m) => m.id));
  if (
    sources.size !== data.messages.length + data.context.length ||
    new Set(data.items.map((f) => f.id)).size !== data.items.length ||
    data.pending?.some((id) => !sources.has(id)) ||
    [...data.items, ...data.summaries, ...data.sources].some((item) =>
      item.evidence.some((id) => !sources.has(id)),
    )
  ) {
    throw Error("备份包含重复标识或缺失的记忆来源");
  }
}

export async function memoryChanges(
  data: z.infer<typeof archive>,
  scope?: string,
  deferredIndex?: Fact[],
) {
  validate(data, scope);
  const room: Room = {
    ...makeRoom(data.room.name, data.room.members),
    ...data.room,
    restoreHistory: { revision: randomId() },
  };
  const map = new Map<string, string>();
  const pending = new Set(data.pending);
  function remap(id: string) {
    if (!map.has(id)) map.set(id, randomId());
    return map.get(id)!;
  }
  const changes: Change[] = [{ kind: "rooms", id: room.id, value: room }];
  if (data.job) {
    const job = { ...data.job, id: room.id, room: room.id, paused: true };
    changes.push(put("jobs", job));
  }
  for (const kind of ["context", "messages"] as const)
    for (const m of data[kind]) {
      const value = {
        ...m,
        room: room.id,
        id: remap(m.id),
        roundId: m.roundId ? remap(m.roundId) : undefined,
      };
      if (pending.has(m.id)) (room.pending ??= []).push(value);
      changes.push({ kind, id: value.id, value });
    }
  const items = data.items.map((f) => ({
    ...f,
    room: room.id,
    id: remap(f.id),
    superseded: f.superseded ? remap(f.superseded) : undefined,
    evidence: f.evidence.map(remap),
    hitSources: f.hitSources?.map(remap),
    renewedAtMessage: f.renewedAtMessage
      ? remap(f.renewedAtMessage)
      : undefined,
  }));
  if (deferredIndex) {
    for (const item of items) deferredIndex.push(item);
  } else {
    for (const change of await indexed(items)) changes.push(change);
  }
  for (const kind of ["summaries", "exclusions", "sources"] as const)
    for (const item of data[kind]) {
      const value = {
        ...item,
        room: room.id,
        id: (kind === "sources" ? "segment:" : "") + randomId(),
        evidence: item.evidence.map(remap),
      };
      changes.push(put(kind === "exclusions" ? "tombstones" : kind, value));
    }
  changes.push(
    guard({
      ...row(room.id, 0, room.id),
      through: data.through,
      throughRound: data.throughRound ? remap(data.throughRound) : undefined,
      traces: [],
      version: "",
    }),
  );
  return { room, changes, count: items.length, stories: data.summaries.length };
}
export async function restoreMemory(file: File) {
  const { changes, ...result } = await memoryChanges(
    archive.parse(JSON.parse(await file.text())),
  );
  await commit(changes);
  return result;
}
