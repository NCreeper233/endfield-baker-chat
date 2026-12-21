import { randomId } from "./id";
import { replyText, structuredReply } from "./features/prompts/v2/reply";
import { saveAndroid } from "./platform/save";
import { zip, unzip, strFromU8, strToU8, type Unzipped } from "fflate";
import { z } from "zod";
import {
  assignRounds,
  names,
  makeRoom,
  type Room,
  type Message,
} from "./domain";
import { preferences, readProject } from "./baker4";
import {
  archive,
  memoryChanges,
  snapshotMemory,
} from "./features/memory/backup";
import { serverBackup, checkRoom } from "./serverBackup";
import type { Fact } from "./features/memory/model";
import { indexed } from "./features/memory/repository";
import { origin, service } from "./api";
import { defaults, type Config } from "./domain";
import {
  records,
  historyFor,
  writeArchive,
  ignoredBindings,
  type Change,
} from "./storage";
export const archivedMessage = z.object({
  sourceId: z.string().optional(),
  stamp: z.number().optional(),
  autoMemory: z.boolean().optional(),
  roundId: z.string().optional(),
  customOnly: z.boolean().optional(),
  singleBubble: z.boolean().optional(),
  isError: z.boolean().optional(),
  summary: z.boolean().optional(),
  text: z.string().default(""),
  side: z.enum(["mine", "other"]),
  image: z.string().optional(),
  speakerName: z.string().optional(),
  topic: z.boolean().optional(),
  tokens: z.number().nonnegative().optional(),
  structuredReply: structuredReply.optional(),
});
const schema = z.object({
  conversations: z.array(
    z.object({
      name: z.string().min(1),
      archiveId: z.string().min(1).optional(),
      alternateAdmin: z.boolean().optional(),
      alternateOtherAdmin: z.boolean().optional(),
      memory: archive.omit({ messages: true }).optional(),
      serverBackup: serverBackup.optional(),
      checksum: z.string().optional(),
      summary: z.object({ text: z.string(), through: z.number() }).optional(),
      messages: z.array(archivedMessage),
      contextHistory: z.array(archivedMessage).optional(),
      contextStart: z.number().int().nonnegative().optional(),
    }),
  ),
  members: z.array(z.string()).optional(),
  myRole: z.string().optional(),
  speakMode: z.string().optional(),
  assignTarget: z.string().optional(),
  groupRunning: z.boolean().optional(),
  groupTopic: z.string().optional(),
  speakerWeights: z.record(z.string(), z.number().min(1).max(100)).optional(),
});
export function saveFile(blob: Blob, name: string) {
  if (window.BakerFiles) return saveAndroid(window.BakerFiles, blob, name);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function digest(value: unknown) {
  const raw = JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return hashText(raw);
}
async function hashText(raw: string) {
  if (!crypto.subtle) return undefined;
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function remoteMemory(r: Room, c: Config, signal?: AbortSignal) {
  if (r.serverBackup) return r.serverBackup;
  if (!r.remote) return;
  if (r.origin !== origin(c)) throw Error("请切回原服务线路后备份：" + r.name);
  const response = await service(
    c,
    "/conversations/" + encodeURIComponent(r.remote) + "/memory/backup",
    undefined,
    signal,
  );
  const { memory } = z
    .object({ version: z.literal(1), memory: serverBackup.nullable() })
    .parse(await response.json());
  if (memory) checkRoom(r, memory);
  return memory ?? undefined;
}

export async function packCards(rooms: Room[], config?: Config) {
  async function pack(r: Room) {
    const snapshot = config ? await snapshotMemory(r) : undefined;
    const rows = snapshot?.messages ?? (await historyFor(r.id));
    const saved = config ? await remoteMemory(r, config) : undefined;
    const first = rows.findIndex((m) => m.stamp > (r.contextAfter ?? -1));
    const card = {
      members: r.members.length ? r.members : undefined,
      speakMode: r.mode,
      myRole: r.role,
      assignTarget: r.target,
      groupTopic: r.topic,
      groupRunning: r.started && !r.paused,
      speakerWeights: r.weights,
      conversations: [
        {
          name: r.name,
          archiveId: r.id,
          alternateAdmin: r.alternateAdmin ?? config?.alternateAdmin,
          alternateOtherAdmin: r.alternateOtherAdmin,
          memory: snapshot
            ? archive.omit({ messages: true }).parse(snapshot)
            : undefined,
          serverBackup: saved,
          summary:
            config && r.summary
              ? { text: r.summary.text, through: r.summary.through }
              : undefined,
          checksum: undefined as string | undefined,
          contextHistory: snapshot
            ? [
                ...snapshot.context,
                ...rows.slice(first < 0 ? rows.length : first),
              ]
                .filter((m) => m.stamp > (r.contextAfter ?? -1))
                .sort((a, b) => a.stamp - b.stamp)
                .map((m) => ({
                  side: m.side,
                  text: m.text,
                  image: m.image,
                  speakerName: m.speakerName,
                }))
            : undefined,
          contextStart: first < 0 ? rows.length : first,
          messages: rows.map((m, i) => ({
            sourceId: m.id,
            summary: m.summary,
            stamp: m.stamp,
            autoMemory: m.autoMemory,
            roundId: m.roundId,
            customOnly: m.customOnly,
            singleBubble: m.singleBubble,
            side: m.side,
            text: m.text,
            speakerName: m.speakerName,
            topic: m.topic,
            tokens: m.tokens,
            structuredReply: m.structuredReply,
            image: m.image,
            id: i + 1,
          })),
        },
      ],
    };
    if (config) card.conversations[0].checksum = await digest(card);
    return card;
  }
  const cards: Awaited<ReturnType<typeof pack>>[] = [];
  for (let i = 0; i < rooms.length; i += 4)
    cards.push(...(await Promise.all(rooms.slice(i, i + 4).map(pack))));
  return cards;
}
export async function backup(
  rooms: Room[],
  compressed: boolean,
  config: Config,
) {
  const cards = await packCards(rooms, config);
  const project = {
    version: 1,
    bakerArchive: 2,
    roomCount: cards.length,
    ...preferences(config),
    exportedAt: new Date().toISOString(),
  };
  if (!compressed) {
    const blob = new Blob([JSON.stringify({ ...project, cards })], {
      type: "application/json",
    });
    if (blob.size > 200 * 1024 * 1024)
      throw Error("JSON 超过导入上限，请选择 ZIP");
    return saveFile(blob, "Baker.json");
  }
  const files: Unzipped = {};
  for (const [name, value] of Object.entries(config.prompts))
    if (names.includes(name))
      files["prompts/characters/" + name + ".txt"] = strToU8(value);
  const meta = cards.map(({ conversations, ...group }, i) => {
    files[
      "cards/" + String(i).padStart(2, "0") + "/conversations/00-chat.json"
    ] = strToU8(JSON.stringify(conversations[0]));
    return group;
  });
  files["project.json"] = strToU8(
    JSON.stringify({
      ...project,
      cards: meta,
    }),
  );
  if (
    Object.values(files).reduce((n, f) => n + f.length, 0) >
    300 * 1024 * 1024
  )
    throw Error("展开后超过 300 MB，超出当前导入上限");
  const bytes = await new Promise<Uint8Array>((resolve, reject) =>
    zip(files, (e, b) => (e ? reject(e) : resolve(b))),
  );
  if (bytes.byteLength > 200 * 1024 * 1024) throw Error("ZIP 超过导入上限");
  return saveFile(new Blob([bytes.slice()], { type: "application/zip" }), "Baker.zip");
}
export async function prepare(
  file: File,
  progress?: (message: string) => void,
) {
  progress?.("正在读取存档…");
  if (file.size > 200 * 1024 * 1024) throw Error("导入文件超过 200 MB");
  let cards: unknown;
  let meta: Record<string, unknown> = {};
  let files: Unzipped = {};
  if (/\.zip$/i.test(file.name)) {
    const input = new Uint8Array(await file.arrayBuffer());
    let total = 0;
    files = await new Promise<Unzipped>((resolve, reject) =>
      unzip(
        input,
        {
          filter: (f) => {
            total += f.originalSize;
            return total <= 300 * 1024 * 1024;
          },
        },
        (e, d) => (e ? reject(e) : resolve(d)),
      ),
    );
    if (total > 300 * 1024 * 1024 || !files["project.json"])
      throw Error("压缩包过大或缺少 project.json");
    const project = JSON.parse(strFromU8(files["project.json"]));
    const overrides = Object.entries(files).flatMap(([path, content]) => {
      const match = /^prompts\/characters\/([^/]+)\.txt$/.exec(path);
      return match ? [[match[1], strFromU8(content)]] : [];
    });
    meta = {
      ...project,
      ...(overrides.length
        ? { promptOverrides: Object.fromEntries(overrides) }
        : {}),
    };
    cards = Object.keys(files)
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .flatMap((path) => {
        const match = /^cards\/(\d+)\/conversations\/[^/]+\.json$/.exec(path);
        return match
          ? [
              {
                ...project.cards?.[Number(match[1])],
                conversations: [JSON.parse(strFromU8(files[path]))],
              },
            ]
          : [];
      });
  } else {
    const data = JSON.parse(await file.text());
    meta = data;
    cards = data;
  }
  if (/\.zip$/i.test(file.name)) cards = { ...meta, cards };
  progress?.("正在校验存档完整性…");
  if (meta.bakerArchive !== undefined && meta.bakerArchive !== 2)
    throw Error("暂不支持该备份版本");
  const modern = meta.bakerArchive === 2;
  const originals = new Map<string, { id: string; checksum?: string }>();
  if (modern) {
    const raw = z
      .array(
        z
          .object({
            conversations: z
              .array(z.looseObject({ checksum: z.string().optional() }))
              .length(1),
          })
          .loose(),
      )
      .parse((cards as { cards: unknown }).cards);
    if (meta.roomCount !== raw.length)
      throw Error("备份缺少部分会话，已停止导入");
    for (const card of raw) {
      const [conv] = card.conversations;
      const expected = conv.checksum;
      delete conv.checksum;
      if (expected && (await digest(card)) !== expected)
        throw Error("备份校验失败，请检查文件完整性或使用 HTTPS");
    }
  }
  const project = readProject(cards);
  const changes: Change[] = [];
  // Index each fact independently in bounded batches, keeping its room id.
  const facts: Fact[] = [];
  async function flushIndex() {
    for (let i = 0; i < facts.length; i += 2048)
      for (const change of await indexed(facts.slice(i, i + 2048)))
        changes.push(change);
    facts.length = 0;
  }
  const scopes = new Set<string>();
  let count = 0;
  for (const card of z.array(schema).min(1).parse(project.cards)) {
    if (count % 10 === 0)
      progress?.(`正在整理消息和记忆，已处理 ${count} 段会话…`);
    for (const conv of card.conversations) {
      if (modern || conv.memory) {
        if (!conv.memory || !conv.archiveId || scopes.has(conv.archiveId))
          throw Error("会话标识重复或缺少完整记忆数据");
        scopes.add(conv.archiveId);
        const snapshot = archive.parse({
          ...conv.memory,
          messages: conv.messages.map((m) => ({
            ...m,
            id: m.sourceId,
            room: conv.archiveId,
          })),
        });
        const restored = await memoryChanges(snapshot, conv.archiveId, facts);
        if (facts.length >= 2048) await flushIndex();
        const r = restored.room;
        r.alternateAdmin = conv.alternateAdmin ?? r.alternateAdmin;
        r.alternateOtherAdmin = conv.alternateOtherAdmin ?? r.alternateOtherAdmin;
        if (
          r.name !== conv.name ||
          JSON.stringify(r.members) !== JSON.stringify(card.members ?? [])
        )
          throw Error("会话归属不一致");
        if (conv.serverBackup) {
          checkRoom(r, conv.serverBackup);
          r.serverBackup = conv.serverBackup;
        }
        if (conv.summary) r.summary = { ...conv.summary, source: "imported" };
        r.importKey = await digest(conv);
        originals.set(r.id, { id: conv.archiveId, checksum: conv.checksum });
        for (const change of restored.changes) changes.push(change);
        count++;
        continue;
      }
      const room = makeRoom(conv.name, card.members);
      room.alternateAdmin = conv.alternateAdmin;
      room.alternateOtherAdmin = conv.alternateOtherAdmin;
      room.started = card.groupRunning;
      room.paused = card.groupRunning === false;
      room.role = card.myRole || room.role;
      room.mode = card.speakMode || room.mode;
      room.weights = card.speakerWeights;
      room.topic = card.groupTopic;
      const speakers = room.members.filter((n) => n !== room.role);
      room.target =
        room.mode === "assign"
          ? (speakers.find((n) => n === card.assignTarget) ?? speakers[0] ?? "")
          : "";
      room.stamp = Date.now();
      room.restoreHistory = { revision: randomId() };
      changes.push({ kind: "rooms", id: room.id, value: room });
      count++;
      const rounds = new Map<string, string>();
      const visible: Message[] = [];
      for (const m of conv.messages)
        if (m.structuredReply && replyText(m.structuredReply) !== m.text)
          throw Error("气泡与消息正文不一致");
      const history = conv.messages.filter((m) => !m.isError && !m.summary);
      const summary = conv.messages
        .map((m) => !!m.summary && !m.isError)
        .lastIndexOf(true);
      const preserved =
        conv.contextHistory?.filter((m) => !m.isError) ??
        (summary < 0
          ? undefined
          : conv.messages.slice(summary).filter((m) => !m.isError));
      // Old saves repeat visible messages at the end of contextHistory.
      // Only the unmatched prefix belongs in the hidden context store.
      let overlap = 0;
      if (preserved) {
        while (overlap < Math.min(history.length, preserved.length)) {
          const a = history[history.length - 1 - overlap];
          const b = preserved[preserved.length - 1 - overlap];
          if (
            a.side !== b.side ||
            (a.text !== b.text && !(a.image && b.text === "[图片]"))
          )
            break;
          overlap++;
        }
      }
      const prefix = preserved?.slice(0, preserved.length - overlap) ?? [];
      const start = preserved
        ? history.length - overlap
        : Math.min(conv.contextStart ?? 0, history.length);
      const firstStamp = room.stamp - history.length - prefix.length;
      if (start) room.contextAfter = firstStamp + start - 1;
      const combined = [
        ...history.slice(0, start),
        ...prefix,
        ...history.slice(start),
      ];
      for (const [index, m] of combined.entries()) {
        let image = m.image;
        if (image && files[image]) {
          const type = image.split(".").pop()?.replace("jpg", "jpeg");
          const blob = new Blob([files[image].slice()], {
            type: "image/" + type,
          });
          image = await asData(blob);
        }
        if (image && !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(image))
          throw Error("图片缺失或格式异常");
        const hidden = index >= start && index < start + prefix.length;
        const id = randomId();
        if (m.roundId && !rounds.has(m.roundId)) rounds.set(m.roundId, id);
        const value: Message = {
          ...m,
          image,
          id,
          roundId: m.roundId ? rounds.get(m.roundId) : undefined,
          autoMemory: false,
          room: room.id,
          stamp: firstStamp + index,
        };
        if (!hidden) visible.push(value);
        changes.push({
          kind: hidden ? "context" : "messages",
          id: value.id,
          value,
        });
      }
      assignRounds(visible, !!room.members.length);
    }
  }
  await flushIndex();
  return {
    count,
    apply: async (
      replace = false,
      visible?: Room[],
      report?: (message: string) => void,
    ) => {
      if (!count) throw Error("存档没有有效会话");
      report?.(replace ? "正在准备覆盖本机存档…" : "正在比对本机会话…");
      const prior = visible ?? (await records<Room>("rooms"));
      if (replace) {
        const placeholders: Change[] = [];
        const present = new Set(
          changes.flatMap((c) =>
            c.kind === "rooms" && !(c.value as Room).members.length
              ? [(c.value as Room).name]
              : [],
          ),
        );
        for (const n of names)
          if (!present.has(n)) {
            const value = { ...makeRoom(n), placeholder: true };
            placeholders.push({ kind: "rooms", id: value.id, value });
          }
        const [current] = await records<Config>("settings");
        const settings = {
          ...defaults,
          ...current,
          ...project.config,
          ignoredBindings: ignoredBindings(current ?? defaults, prior),
        };
        await writeArchive(
          [...placeholders, ...changes],
          prior,
          settings,
          report,
        );
        return count;
      }
      const metadata = (r: Room) => [
        r.name,
        r.members,
        r.role,
        r.mode,
        r.topic,
        r.target,
        r.weights,
      ];
      const signature = async (
        r: Room,
        messages: Message[],
        context: Message[],
      ) => {
        const encoded = JSON.stringify([
          ...metadata(r),
          context.map((m) => [
            m.side,
            m.text,
            m.image,
            m.speakerName,
            m.structuredReply,
          ]),
          messages.map((m) => [
            m.stamp > (r.contextAfter ?? -1),
            m.side,
            m.text,
            m.image,
            m.topic,
            m.speakerName,
            m.structuredReply,
          ]),
        ]);
        return (await hashText(encoded)) ?? encoded;
      };
      const byId = new Map(prior.map((r) => [r.id, r]));
      const imported = new Set(prior.map((r) => r.importKey).filter(Boolean));
      const candidates = new Map<string, Room[]>();
      if (!modern)
        for (const r of prior) {
          const key = JSON.stringify(metadata(r));
          const group = candidates.get(key) ?? [];
          group.push(r);
          candidates.set(key, group);
        }
      const contexts = new Map<string, Message[]>();
      const incoming = new Map<string, Message[]>();
      for (const change of modern ? [] : changes)
        if (change.kind === "messages" || change.kind === "context") {
          const m = change.value as Message;
          const target = change.kind === "messages" ? incoming : contexts;
          const rows = target.get(m.room) ?? [];
          rows.push(m);
          target.set(m.room, rows);
        }
      const accepted = new Set<string>();
      const pending = new Map<string, Map<string, string[]>>();
      const comparisons: { current: Room; restored: Room; checksum: string }[] =
        [];
      for (const change of changes)
        if (change.kind === "rooms") {
          const r = change.value as Room;
          if (modern || r.importKey) {
            if (r.importKey && imported.has(r.importKey)) continue;
            const original = originals.get(r.id);
            const current = original && byId.get(original.id);
            if (current && original?.checksum) {
              comparisons.push({
                current,
                restored: r,
                checksum: original.checksum,
              });
              continue;
            }
            accepted.add(r.id);
            continue;
          }
          accepted.add(r.id);
          const group = JSON.stringify(metadata(r));
          if (!candidates.has(group)) continue;
          const matches = pending.get(group) ?? new Map<string, string[]>();
          pending.set(group, matches);
          const key = await signature(
            r,
            incoming.get(r.id) ?? [],
            contexts.get(r.id) ?? [],
          );
          const ids = matches.get(key) ?? [];
          ids.push(r.id);
          matches.set(key, ids);
        }
      // Compare only plausible duplicates. Each existing room can match once.
      for (const [key, matches] of pending) {
        for (const ids of matches.values()) ids.reverse();
        const rooms = candidates.get(key) ?? [];
        for (let i = 0; i < rooms.length && matches.size; i += 4) {
          await Promise.all(
            rooms.slice(i, i + 4).map(async (room) => {
              const [messages, context] = await Promise.all([
                historyFor(room.id),
                records<Message>("context", room.id),
              ]);
              const hash = await signature(room, messages, context.reverse());
              const ids = matches.get(hash);
              if (!ids) return;
              accepted.delete(ids.pop()!);
              if (!ids.length) matches.delete(hash);
            }),
          );
        }
      }
      if (comparisons.length) {
        const [config] = await records<Config>("settings");
        for (let i = 0; i < comparisons.length; i += 4) {
          report?.(`正在核对同源备份 ${i + 1} / ${comparisons.length}…`);
          const batch = comparisons.slice(i, i + 4);
          await Promise.all(
            batch.map(async ({ current, restored, checksum }) => {
              // Compare the local portion first. A changed room needs no cloud lookup.
              const remote = current.remote && !current.serverBackup;
              const local = remote
                ? {
                    ...current,
                    remote: undefined,
                    serverBackup: restored.serverBackup,
                  }
                : current;
              // Local labels and favorites alone must not fork a conversation on merge.
              const [card] = await packCards([{
                ...local,
                displayTitle: restored.displayTitle,
                favorite: restored.favorite,
              }], config ?? defaults);
              const conv = card.conversations[0];
              if (conv.checksum !== checksum) {
                accepted.add(restored.id);
              } else if (remote) {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 12000);
                try {
                  conv.serverBackup = await remoteMemory(
                    current,
                    config ?? defaults,
                    controller.signal,
                  );
                } catch (error) {
                  if (controller.signal.aborted)
                    throw Error("云端记忆比对超时，本机数据未修改，请稍后重试");
                  throw error;
                } finally {
                  clearTimeout(timer);
                }
                conv.checksum = undefined;
                if ((await digest(card)) !== checksum)
                  accepted.add(restored.id);
              }
            }),
          );
        }
      }
      await writeArchive(
        changes.filter((c) =>
          accepted.has(c.kind === "rooms" ? c.id : (c.value as Message).room),
        ),
        [],
        undefined,
        report,
      );
      return accepted.size;
    },
  };
}
export function asData(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
