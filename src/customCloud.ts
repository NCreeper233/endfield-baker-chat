import { z } from "zod";
import { origin, service } from "./api";
import { makeRoom, type Config, type Message, type Room } from "./domain";
import { commit, records, type Change } from "./storage";
import { randomId } from "./id";
import { structuredReply } from "./features/prompts/v2/reply";
import { invalidate } from "./features/memory/repository";

const entry = z.object({
  space: z.string().min(1),
  key: z.string().min(1),
  revision: z.number().int().positive(),
  payload: z
    .object({
      name: z.string().min(1),
      members: z.array(z.string()),
      role: z.string(),
      mode: z.string(),
      target: z.string(),
      weights: z.record(z.string(), z.number()).optional(),
      side: z.enum(["mine", "other"]),
      text: z.string(),
      stamp: z.number().int(),
      roundId: z.string().optional(),
      image: z
        .string()
        .regex(/^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,/)
        .optional(),
      speakerName: z.string().optional(),
      topic: z.boolean().optional(),
      tokens: z.number().optional(),
      structuredReply: structuredReply.optional(),
      singleBubble: z.boolean().optional(),
    })
    .or(z.object({ alternateAdmin: z.boolean() }))
    .nullable(),
});
type Entry = z.infer<typeof entry>;
type Pending = {
  id: string;
  room: string;
  stamp: number;
  host: string;
  username: string;
  data: Entry;
};
type Account = { base: string; username: string };

export function avatarChange(r: Room): Change[] {
  if (!r.mirror || !r.avatarRevision || r.alternateAdmin === undefined)
    return [];
  const { space, host, username } = r.mirror;
  const data: Entry = {
    space,
    key: "~avatar",
    revision: r.avatarRevision,
    payload: { alternateAdmin: r.alternateAdmin },
  };
  const value: Pending = {
    id: randomId(),
    room: r.id,
    stamp: r.avatarRevision,
    host,
    username,
    data,
  };
  return [{ kind: "customOutbox", id: value.id, value }];
}

// Persist the operation in the same transaction as the local message.
export function mirrorChange(r: Room, m: Message, remove = false): Change[] {
  if (!r.mirror || !m.customOnly) return [];
  const { host, username, space } = r.mirror;
  const revision = Math.max(Date.now(), (m.cloudRevision ?? 0) + 1);
  m.cloudKey ??= randomId();
  m.cloudRevision = revision;
  const { name, members, role, mode, target, weights } = r;
  const {
    side,
    text,
    stamp,
    roundId,
    image,
    speakerName,
    topic,
    tokens,
    structuredReply,
    singleBubble,
  } = m;
  const data: Entry = {
    space,
    key: m.cloudKey,
    revision,
    payload: remove
      ? null
      : {
          name,
          members,
          role,
          mode,
          target,
          weights,
          side,
          text,
          stamp,
          roundId,
          image,
          speakerName,
          topic,
          tokens,
          structuredReply,
          singleBubble,
        },
  };
  const value: Pending = {
    id: randomId(),
    room: r.id,
    stamp: revision,
    host,
    username,
    data,
  };
  return [{ kind: "customOutbox", id: value.id, value }];
}

const sending = new Map<string, Promise<void>>();
export function flushCustom(c: Config, account: Account, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const host = origin(c),
    username = account.username;
  if (host !== account.base) return Promise.resolve();
  const key = JSON.stringify([host, username]);
  const current = sending.get(key);
  if (current) return current.catch(() => undefined).then(() => flushCustom(c, account, signal));
  const work = (async () => {
    const pending = (await records<Pending>("customOutbox"))
      .filter((p) => p.host === host && p.username === username)
      .sort((a, b) => a.stamp - b.stamp);
    for (const p of pending) {
      signal.throwIfAborted();
      const result = await service(c, "/custom-history", {
        username,
        ...p.data,
      }, signal);
      z.object({ stored: z.literal(true) }).parse(await result.json());
      await commit([{ kind: "customOutbox", id: p.id }], signal);
    }
  })().finally(() => sending.delete(key));
  sending.set(key, work);
  return work;
}

export async function pullCustom(
  c: Config,
  account: Account,
  rooms: Room[],
  signal: AbortSignal,
) {
  const host = origin(c),
    username = account.username;
  if (host !== account.base) return 0;
  signal.throwIfAborted();
  await flushCustom(c, account, signal);
  const changes: Change[] = [];
  let count = 0,
    space = "",
    key = "";
  let room: Room | undefined;
  let known = new Map<string, Message>(),
    hidden = new Set<string>(),
    dirty: string[] = [];
  async function finish() {
    if (!room) return;
    if (dirty.length) {
      changes.push(...(await invalidate(room.id, dirty)));
      delete room.summary;
    }
    changes.push({ kind: "rooms", id: room.id, value: room });
  }
  while (true) {
    signal.throwIfAborted();
    const query = new URLSearchParams({ username, space, key });
    const result = await (await service(c, "/custom-history?" + query, undefined, signal)).json();
    const items = z.array(entry).parse(result.items);
    if (!items.length) break;
    for (const item of items) {
      if (item.space === space && item.key === key)
        throw Error("云端消息分页未推进");
      if (item.space !== space) {
        await finish();
        space = item.space;
        const existing = rooms.find(
          (r) =>
            r.mirror?.space === space &&
            r.mirror.host === host &&
            r.mirror.username === username,
        );
        room = existing ? { ...existing } : undefined;
        const [messages, context] = room
          ? await Promise.all([
              records<Message>("messages", room.id),
              records<Message>("context", room.id),
            ])
          : [[], []];
        hidden = new Set(context.map((m) => m.id));
        known = new Map(
          [...messages, ...context].flatMap((m) =>
            m.cloudKey ? [[m.cloudKey, m] as const] : [],
          ),
        );
        dirty = [];
      }
      key = item.key;
      const old = known.get(key);
      if (!item.payload) {
        if (old) {
          changes.push(
            { kind: "messages", id: old.id },
            { kind: "context", id: old.id },
          );
          dirty.push(old.id);
        }
        continue;
      }
      if ("alternateAdmin" in item.payload) {
        if (room && (room.avatarRevision ?? 0) < item.revision) {
          room.avatarRevision = item.revision;
          room.alternateAdmin = item.payload.alternateAdmin;
        }
        continue;
      }
      if (old && (old.cloudRevision ?? 0) >= item.revision) continue;
      const { name, members, role, mode, target, weights, ...message } =
        item.payload;
      if (!room)
        room = {
          ...makeRoom(name, members),
          role,
          mode,
          target,
          weights,
          owner: { host, username },
          mirror: { host, username, space },
        };
      const id = old?.id ?? randomId();
      const value: Message = {
        ...message,
        id,
        room: room.id,
        customOnly: true,
        cloudKey: key,
        cloudRevision: item.revision,
      };
      if (old) dirty.push(id);
      changes.push({
        kind: hidden.has(id) ? "context" : "messages",
        id,
        value,
      });
      room.stamp = Math.max(room.stamp, message.stamp);
      count++;
    }
  }
  await finish();
  signal.throwIfAborted();
  if (changes.length) await commit(changes, signal);
  return count;
}
