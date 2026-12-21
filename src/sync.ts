import { structuredReply } from "./features/prompts/v2/reply";
import { z } from "zod";
import { origin, service, verifyCloudAccount } from "./api";
import {
  names,
  slug,
  makeRoom,
  type Config,
  type Room,
  type Message,
} from "./domain";
import { historyFor, records, commit, type Change } from "./storage";
import { asData } from "./archive";
import { invalidate } from "./features/memory/repository";
const remoteRoom = z.object({
  client_space: z.string().nullish(),
  id: z.string().min(1),
  mode: z.string(),
  title: z.string().nullish(),
  character_id: z.string().nullish(),
  members: z.array(z.string()).nullish(),
  speak_mode: z.string().nullish(),
  player_role: z.string().nullish(),
  group_topic: z.string().optional(),
  assign_target: z.string().optional(),
  speaker_weights: z.record(z.string(), z.number()).optional(),
});
const remoteMessage = z.object({
  client_id: z.string().nullish(),
  seq: z.number().int().positive(),
  text: z.string().nullish(),
  side: z.string(),
  speaker: z.string().nullish(),
  structured_reply: structuredReply.nullish(),
  single_bubble: z.boolean().optional(),
  attachment_url: z.string().nullish(),
  round_id: z.string().nullish(),
  tokens: z.number().nullish(),
  created_at: z.string().nullish(),
});
function nameOf(id: string) {
  return names.find((n) => slug(n) === id) || id;
}
export async function pull(
  config: Config,
  rooms: Room[],
  signal: AbortSignal,
  username: string,
) {
  if (!username) throw Error("请先登录账号");
  await verifyCloudAccount(config, username, signal);
  const source = origin(config);
  const result = await (await service(config, "/conversations", undefined, signal)).json();
  const list = z.array(remoteRoom).parse(result.items);
  const changes: Change[] = [];
  let added = 0,
    skipped = 0;
  const ignored = new Set(config.ignoredBindings);
  const seen = new Set<string>();
  for (const item of list) {
    signal.throwIfAborted();
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (ignored.has(JSON.stringify([source, item.id]))) continue;
    if (
      rooms.some((r) =>
        r.retired?.some((b) => b.origin === source && b.remote === item.id),
      )
    )
      continue;
    const space = item.client_space || "remote:" + item.id;
    const existing =
      rooms.find((r) => r.origin === source && r.remote === item.id) ??
      (username
        ? rooms.find(
            (r) =>
              !r.remote &&
              !r.restoreHistory &&
              r.mirror?.space === space &&
              r.mirror.host === source &&
              r.mirror.username === username,
          )
        : undefined);
    const members = (item.members || []).map(nameOf);
    const title =
      item.mode === "group"
        ? item.title || members.join("、")
        : nameOf(item.character_id || item.title || "");
    if (!title) continue;
    const room = existing || {
      ...makeRoom(title, members),
      origin: source,
      remote: item.id,
      mode: item.speak_mode || "weighted",
      role: item.player_role || "admin",
      topic: item.group_topic,
      target: nameOf(
        item.assign_target || members.find((n) => n !== item.player_role) || "",
      ),
      weights: Object.fromEntries(
        Object.entries(item.speaker_weights ?? {}).map(([key, v]) => [
          nameOf(key),
          v,
        ]),
      ),
    };
    const [hidden, shown] = await Promise.all([
      records<Message>("context", room.id),
      historyFor(room.id),
    ]);
    const local = [...hidden, ...shown];
    const hiddenIds = new Set(hidden.map((m) => m.id));
    const known = new Map(local.map((m) => [m.id, m]));
    const updated: string[] = [];
    const unsynced = local.filter(
      (m) => !m.customOnly && !m.id.startsWith(room.id + ":"),
    );
    let cursor = 0;
    const incoming: Message[] = [];
    while (true) {
      const url =
        "/conversations/" +
        encodeURIComponent(item.id) +
        "/messages?after_seq=" +
        cursor +
        "&limit=100";
      const page = await (await service(config, url, undefined, signal)).json();
      const messages = z.array(remoteMessage).parse(page.items);
      if (!messages.length) break;
      const next = Math.max(...messages.map((m) => m.seq));
      if (next <= cursor) throw Error("云端消息分页未推进");
      cursor = next;
      for (const m of messages) {
        if (m.side === "system") continue;
        const id = room.id + ":" + m.seq;
        const side = m.side === "user" ? "mine" : "other";
        const found = known.get(id);
        if (found) {
          if (side === "other" && m.text && found.text !== m.text) {
            updated.push(id);
            changes.push({
              kind: hiddenIds.has(id) ? "context" : "messages",
              id,
              value: {
                ...found,
                text: m.text,
                structuredReply: m.structured_reply ?? undefined,
                singleBubble: m.single_bubble,
                tokens: m.tokens ?? undefined,
              },
            });
          }
          continue;
        }
        const speaker = nameOf(
          m.speaker || (side === "other" ? title : "管理员"),
        );
        const topic = !!members.length && !!m.text?.startsWith("【新话题】");
        const text = topic ? m.text!.slice(5) : m.text || "";
        const stable = m.client_id || m.round_id;
        const index = unsynced.findIndex(
          (row) =>
            row.side === side &&
            (!stable ||
              (m.client_id
                ? row.id === m.client_id
                : row.roundId === m.round_id)) &&
            row.text === text &&
            !!row.topic === topic &&
            (!members.length ||
              !row.speakerName ||
              row.speakerName === speaker) &&
            (!m.attachment_url || !!row.image),
        );
        if (index >= 0) {
          unsynced.splice(index, 1);
          continue;
        }
        let image;
        if (m.attachment_url) {
          if (!/^\/v1\/attachments\/[a-zA-Z0-9_-]+$/.test(m.attachment_url))
            throw Error("云端附件路径无效");
          const response = await service(config, m.attachment_url.slice(3), undefined, signal);
          image = await asData(await response.blob());
        }
        if (!text && !image) {
          skipped++;
          continue;
        }
        const stamp = Date.parse(m.created_at || "");
        incoming.push({
          id,
          side,
          text,
          image,
          topic,
          tokens: m.tokens ?? undefined,
          roundId: m.round_id ? room.id + ":round:" + m.round_id : undefined,
          structuredReply: m.structured_reply ?? undefined,
          singleBubble: m.single_bubble,
          speakerName: speaker,
          room: room.id,
          stamp: Number.isFinite(stamp) ? stamp : 0,
        });
      }
      if (messages.length < 100 && !page.next_after_seq) break;
    }
    if (updated.length) changes.push(...(await invalidate(room.id, updated)));
    if (
      !existing ||
      !existing.remote ||
      incoming.length ||
      updated.length ||
      (username && (!room.owner || !room.mirror))
    ) {
      const now = Date.now();
      let stamp = room.stamp;
      incoming.forEach((value, i) => {
        stamp = Math.max(stamp + 1, value.stamp || now - incoming.length + i);
        changes.push({
          kind: "messages",
          id: value.id,
          value: { ...value, stamp },
        });
      });
      const topic = incoming.filter((m) => m.topic).at(-1)?.text ?? room.topic;
      changes.push({
        kind: "rooms",
        id: room.id,
        value: {
          ...room,
          stamp,
          topic,
          origin: source,
          remote: item.id,
          mirror:
            room.mirror ??
            (username ? { host: source, username, space } : undefined),
          summary: updated.length ? undefined : room.summary,
          owner: username ? { host: source, username } : room.owner,
        },
      });
      added += incoming.length;
    }
  }
  signal.throwIfAborted();
  await verifyCloudAccount(config, username, signal);
  if (changes.length) await commit(changes, signal);
  return "已补齐 " + added + " 条消息，跳过 " + skipped + " 条空记录";
}
export async function push(config: Config, rooms: Room[], username: string, signal: AbortSignal) {
  const cards = [];
  for (const r of rooms) {
    signal.throwIfAborted();
    const messages = (await historyFor(r.id)).map((m) => ({
      side: m.side,
      speakerName: m.speakerName,
      structuredReply: m.structuredReply,
      singleBubble: m.singleBubble,
      topic: m.topic,
      stamp: m.stamp,
      tokens: m.tokens,
      roundId: m.roundId,
      text: m.image ? m.text || "[图片]" : m.text,
    }));
    if (messages.length)
      cards.push({
        members: r.members,
        myRole: r.role,
        speakMode: r.mode,
        groupTopic: r.topic,
        assignTarget: r.target,
        speakerWeights: r.weights,
        conversations: [{ archiveId: r.id, name: r.name, messages }],
      });
  }
  if (!cards.length) return "没有可上传的消息";
  const body = new FormData();
  body.append(
    "file",
    new Blob([JSON.stringify({ version: 1, myGender: "male", cards })], {
      type: "application/json",
    }),
    "history.json",
  );
  body.append("mode", "merge");
  signal.throwIfAborted();
  await verifyCloudAccount(config, username, signal);
  const data = await (await service(config, "/imports", body, signal)).json();
  return data.duplicate
    ? "该存档已经上传"
    : "已导入 " + data.conversations + " 段会话";
}
