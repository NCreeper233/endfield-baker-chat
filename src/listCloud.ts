import { z } from "zod";
import { origin, service } from "./api";
import { makeRoom, type Config, type ListSettings, type Room } from "./domain";
import { randomId } from "./id";
import type { Change } from "./storage";

type Account = { base: string; username: string };
const preference = z.object({
  field: z.enum(["autoOpen", "pin", "title", "favorite"]),
  space: z.string().min(1),
  name: z.string().default(""),
  value: z.union([z.boolean(), z.string().max(60)]),
  version: z.string().regex(/^(0|[0-9]{16}-[0-9a-f-]{36})$/),
});
type Preference = z.infer<typeof preference>;
const reply = z.object({ stored: z.literal(true), items: z.array(preference) });

// A stable tie-breaker makes retries and simultaneous edits converge.
export function nextVersion(previous = "0") {
  const stamp = Math.max(Date.now(), Number(previous.slice(0, 16)) + 1);
  return String(stamp).padStart(16, "0") + "-" + randomId();
}

function listSettings(c: Config): ListSettings {
  return {
    pinnedCharacters: c.pinnedCharacters,
    openNewConversation: c.openNewConversation,
    listVersions: c.listVersions,
  };
}

export function scopedList(c: Config, account?: Account) {
  const scope = account ? JSON.stringify([account.base, account.username]) : "";
  if (scope === c.listScope) return c;
  const savedLists = { ...c.savedLists, [c.listScope]: listSettings(c) };
  const initial = savedLists[scope] ?? {
    pinnedCharacters: savedLists[""]?.pinnedCharacters ?? [],
    openNewConversation: savedLists[""]?.openNewConversation ?? true,
    listVersions: {},
  };
  return { ...c, ...initial, listScope: scope, savedLists };
}

export function markListEdits(before: Config, after: Config) {
  const versions = { ...before.listVersions };
  if (before.openNewConversation !== after.openNewConversation)
    versions.autoOpen = nextVersion(versions.autoOpen);
  const old = new Set(before.pinnedCharacters);
  const pins = new Set(after.pinnedCharacters);
  for (const name of new Set([...old, ...pins])) {
    const key = "pin:" + name;
    if (old.has(name) !== pins.has(name)) versions[key] = nextVersion(versions[key]);
  }
  after.listVersions = versions;
}

function belongs(room: Room, account: Account) {
  return room.mirror?.host === account.base &&
    room.mirror.username === account.username && !room.members.length &&
    (!room.owner || (room.owner.host === account.base && room.owner.username === account.username));
}

function collect(c: Config, rooms: Room[], account: Account) {
  const items: Preference[] = [];
  const pins = new Set(c.pinnedCharacters);
  const names = new Set(pins);
  for (const key of Object.keys(c.listVersions))
    if (key.startsWith("pin:")) names.add(key.slice(4));
  for (const space of names)
    items.push({
      field: "pin", space, name: "", value: pins.has(space),
      version: c.listVersions["pin:" + space] ?? "0",
    });
  if (!c.openNewConversation || c.listVersions.autoOpen)
    items.push({
      field: "autoOpen", space: "account", name: "",
      value: c.openNewConversation, version: c.listVersions.autoOpen ?? "0",
    });
  for (const room of rooms) {
    if (!belongs(room, account) || !room.mirror) continue;
    const { space } = room.mirror;
    const name = room.name;
    if (room.displayTitle || room.titleVersion)
      items.push({
        field: "title", space, name, value: room.displayTitle ?? "",
        version: room.titleVersion ?? "0",
      });
    if (room.favorite || room.favoriteVersion)
      items.push({
        field: "favorite", space, name, value: !!room.favorite,
        version: room.favoriteVersion ?? "0",
      });
  }
  return items;
}

export async function exchangeList(
  c: Config, rooms: Room[], account: Account, pull: boolean, signal?: AbortSignal,
) {
  if (origin(c) !== account.base || c.listScope !== JSON.stringify([account.base, account.username]))
    throw Error("账号线路已切换");
  const items = collect(c, rooms, account);
  if (!pull && !items.length) return [];
  for (let offset = 0; ; offset += 500) {
    const last = offset + 500 >= items.length;
    const result = await service(c, "/list-preferences", {
      username: account.username,
      items: items.slice(offset, offset + 500),
      pull: last && pull,
    }, signal);
    const response = reply.parse(await result.json());
    if (last) return response.items;
  }
}

export function mergeList(c: Config, rooms: Room[], account: Account, items: Preference[]) {
  const pins = new Set(c.pinnedCharacters);
  const versions = { ...c.listVersions };
  let auto = c.openNewConversation;
  const bySpace = new Map<string, Room>();
  const changed = new Map<string, Room>();
  const ignored = new Set(c.ignoredBindings);
  for (const r of rooms)
    if (belongs(r, account) && r.mirror) bySpace.set(r.mirror.space, { ...r });
  for (const { field, space, value, name, version } of items) {
    if (field === "pin" || field === "autoOpen") {
      const key = field === "pin" ? "pin:" + space : "autoOpen";
      if (typeof value !== "boolean" || versions[key] > version) continue;
      versions[key] = version;
      if (field === "autoOpen") auto = value;
      else if (value) pins.add(space);
      else pins.delete(space);
      continue;
    }
    if (!name || (field === "title") !== (typeof value === "string")) continue;
    let room = bySpace.get(space);
    if (!room) {
      if (!value || space.startsWith("remote:") ||
          ignored.has(JSON.stringify([account.base, account.username, space]))) continue;
      const owner = { host: account.base, username: account.username };
      room = { ...makeRoom(name), owner, mirror: { ...owner, space } };
      bySpace.set(space, room);
    }
    if (room.name !== name) continue;
    if (typeof value === "string") {
      if (room.titleVersion && room.titleVersion >= version) continue;
      room.titleVersion = version;
      room.displayTitle = value || undefined;
    } else {
      if (room.favoriteVersion && room.favoriteVersion >= version) continue;
      room.favoriteVersion = version;
      room.favorite = value;
    }
    changed.set(room.id, room);
  }
  const changes: Change[] = Array.from(changed.values(), (value) => ({
    kind: "rooms", id: value.id, value,
  }));
  return {
    changes,
    settings: { pinnedCharacters: [...pins], openNewConversation: auto, listVersions: versions },
  };
}
