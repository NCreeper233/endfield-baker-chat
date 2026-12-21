import Dexie from "dexie";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Message, Room, Config } from "./domain";
export type Change = {
  kind: string;
  id: string;
  value?: Room | Message | Config | { id: string; room: string; stamp: number };
  expected?: string;
  clearRoom?: boolean;
};
const db = new Dexie("baker-ai-chat");
db.version(1).stores({
  rooms: "id,stamp",
  messages: "id,[room+stamp]",
  settings: "id",
});
db.version(2).stores({ context: "id,[room+stamp]" });
export const memoryTables = [
  "documents",
  "atoms",
  "sources",
  "vectors",
  "terms",
  "entities",
  "edges",
  "profiles",
  "profile_history",
  "summaries",
  "cursors",
  "jobs",
  "settings",
  "tombstones",
].map((name) => "memory_" + name);
db.version(3).stores(
  Object.fromEntries(memoryTables.map((name) => [name, "id,[room+stamp]"])),
);
db.version(4).stores({ customOutbox: "id,[room+stamp]" });
db.version(5).stores({ migrations: "id" });

const legacyId = "endfield-baker/data";
export async function hasLegacyImport() {
  return !!(await db.table("migrations").get(legacyId));
}

export async function importLegacy(
  rooms: Room[],
  messages: Message[],
  context: Message[],
  config: Config,
  usage: unknown,
) {
  const tables = ["rooms", "messages", "context", "settings", "migrations"];
  await db.transaction("rw", tables, async () => {
    // Recheck under the write lock. Two tabs may have read the same snapshot.
    if (await hasLegacyImport()) return;
    const fresh =
      !(await db.table("settings").get("config")) &&
      !(await db.table("rooms").count());
    if (fresh) await db.table("settings").add(config);
    for (const [table, rows] of [
      ["rooms", rooms],
      ["messages", messages],
      ["context", context],
    ] as const) {
      for (let i = 0; i < rows.length; i += 256)
        await db.table(table).bulkAdd(rows.slice(i, i + 256));
    }
    await db.table("migrations").add({
      id: legacyId,
      rooms: rooms.length,
      messages: messages.length,
      context: context.length,
      usage,
    });
  });
}
export async function contextFor(
  room: Pick<Room, "id" | "contextAfter">,
  after = -1,
  limit = 2147483647,
) {
  const floor = Math.max(room.contextAfter ?? -1, after);
  const query = (kind: string): Promise<Message[]> =>
    isTauri()
      ? records<Message>(kind, room.id, limit)
      : db
          .table(kind)
          .where("[room+stamp]")
          .between([room.id, floor], [room.id, Dexie.maxKey], false, true)
          .reverse()
          .limit(limit)
          .toArray();
  const [saved, shown] = await Promise.all([
    query("context"),
    query("messages"),
  ]);
  return [...saved, ...shown]
    .filter((m) => m.stamp > floor && !m.summary)
    .sort((a, b) => a.stamp - b.stamp || a.id.localeCompare(b.id))
    .slice(-limit);
}
export async function commit(changes: Change[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  changes = changes.flatMap((change) =>
    change.kind === "rooms" && !change.value
      ? [change, clearMemory(change.id)]
      : [change],
  );
  if (isTauri())
    return invoke<void>("commit", {
      changes: nativeChanges(changes),
    });
  await db.transaction("rw", db.tables, async () => {
    signal?.throwIfAborted();
    for (const { kind, id, value, expected, clearRoom } of changes) {
      signal?.throwIfAborted();
      if (clearRoom) {
        for (const table of memoryTables)
          await db
            .table(table)
            .where("[room+stamp]")
            .between([id, 0], [id, Dexie.maxKey])
            .delete();
        continue;
      }
      if (
        expected !== undefined &&
        (!(await db.table("rooms").get(id)) ||
          ((await db.table(kind).get(id))?.version ?? "") !== expected)
      )
        throw Error("会话已变更，请重试");

      if (value) await db.table(kind).put(value);
      else await db.table(kind).delete(id);
    }
    signal?.throwIfAborted();
  });
}
function nativeChanges(changes: Change[]) {
  return changes.map((c) => {
    if (c.kind !== "memory_vectors" || !c.value) return c;
    const row = c.value as unknown as { vector: Float32Array };
    return {
      ...c,
      value: {
        ...row,
        vector: Array.from(
          new Uint8Array(
            row.vector.buffer,
            row.vector.byteOffset,
            row.vector.byteLength,
          ),
        ),
      },
    };
  });
}
export const clearMemory = (id: string): Change => ({
  kind: "memory_cursors",
  id,
  clearRoom: true,
});

// Archive restores allocate fresh ids. Insert-only batches keep collisions fatal
// and the entire replacement (including settings) in one transaction.
export async function writeArchive(
  changes: Change[],
  replace: Room[] = [],
  config?: Config,
  report?: (message: string) => void,
) {
  const tables = ["messages", "context", ...memoryTables];
  const groups = new Map<string, NonNullable<Change["value"]>[]>();
  const rooms = new Set(
    changes.filter((c) => c.kind === "rooms").map((c) => c.id),
  );
  for (const { kind, id, value, expected, clearRoom } of changes) {
    if (
      !value ||
      clearRoom ||
      value.id !== id ||
      (kind !== "rooms" &&
        (!tables.includes(kind) ||
          !("room" in value) ||
          !rooms.has(value.room))) ||
      (expected !== undefined &&
        (kind !== "memory_cursors" || expected !== "" || !rooms.has(id)))
    )
      throw Error("存档包含无效的写入或会话归属");
    const rows = groups.get(kind) ?? [];
    rows.push(value);
    groups.set(kind, rows);
  }
  if (!changes.length && !replace.length && !config) return;
  if (isTauri()) {
    report?.("正在写入本机存档…");
    await invoke<void>("write_archive", {
      changes: nativeChanges(changes),
      replace: replace.map(({ id }) => id),
      config: config ?? null,
    });
    return;
  }
  await db.transaction("rw", ["rooms", "settings", ...tables], async () => {
    if (replace.length) {
      // Only fetch keys in the current account's scope, never decode old images.
      for (const kind of tables) {
        const table = db.table(kind);
        for (let i = 0; i < replace.length; i += 32) {
          const keys = await Promise.all(
            replace
              .slice(i, i + 32)
              .map(({ id }) =>
                table
                  .where("[room+stamp]")
                  .between([id, Dexie.minKey], [id, Dexie.maxKey], true, true)
                  .primaryKeys(),
              ),
          );
          for (const ids of keys)
            for (let j = 0; j < ids.length; j += 512)
              await table.bulkDelete(ids.slice(j, j + 512));
        }
      }
      await db.table("rooms").bulkDelete(replace.map((r) => r.id));
    }
    let done = 0;
    for (const [kind, rows] of groups)
      for (let i = 0; i < rows.length; i += 512) {
        await db.table(kind).bulkAdd(rows.slice(i, i + 512));
        done += Math.min(512, rows.length - i);
        report?.(`正在写入本机存档 ${done} / ${changes.length}…`);
      }
    if (config) await db.table("settings").put(config);
  });
}
export async function records<T>(
  kind: string,
  room: string | null = null,
  limit = 2147483647,
  offset = 0,
): Promise<T[]> {
  if (isTauri()) {
    const rows = await invoke<T[]>("records", { kind, room, limit, offset });
    if (kind === "memory_vectors")
      for (const r of rows) {
        const row = r as { vector: number[] | Float32Array };
        row.vector = new Float32Array(Uint8Array.from(row.vector).buffer);
      }
    return rows;
  }
  const table = db.table(kind);
  const rows = room
    ? table.where("[room+stamp]").between([room, 0], [room, Dexie.maxKey])
    : table.toCollection();
  // Full-room reads can use IndexedDB getAll instead of a reverse cursor per row.
  if (room && !offset && limit === 2147483647)
    return (await rows.toArray()).reverse();
  if (room) rows.reverse();
  return rows.offset(offset).limit(limit).toArray();
}
export const historyFor = async (id: string, limit?: number, offset?: number) =>
  (await records<Message>("messages", id, limit, offset)).reverse();

// A local deletion must survive the next automatic cloud pull.
export function ignoredBindings(config: Config, rooms: Room[]) {
  const keys = new Set(config.ignoredBindings ?? []);
  for (const room of rooms) {
    if (room.mirror) {
      const { host, username, space } = room.mirror;
      keys.add(JSON.stringify([host, username, space]));
    }
    for (const { origin, remote } of [...(room.retired ?? []), room])
      if (origin && remote) keys.add(JSON.stringify([origin, remote]));
  }
  return [...keys];
}
