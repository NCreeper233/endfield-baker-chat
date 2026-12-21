import { isTauri } from "@tauri-apps/api/core";
import { z } from "zod";
import { archivedMessage } from "./archive";
import { readProject } from "./baker4";
import {
  assignRounds,
  defaults,
  makeRoom,
  type Config,
  type Message,
  type Room,
} from "./domain";
import { randomId } from "./id";
import { hasLegacyImport, importLegacy } from "./storage";

const source = "endfield-baker";
type Snapshot = Record<string, unknown>;

function openSource() {
  return new Promise<IDBDatabase | undefined>((resolve, reject) => {
    const request = indexedDB.open(source);
    let absent = false;
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(Error("旧库正在被占用"));
    };
    request.onupgradeneeded = () => {
      // Browsers without databases() also take this path on a fresh install.
      absent = true;
      request.transaction!.abort();
    };
    request.onerror = () =>
      absent ? resolve(undefined) : reject(request.error);
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

async function snapshot() {
  const db = await openSource();
  if (!db) return;
  try {
    if (!db.objectStoreNames.contains("data")) {
      if (!db.objectStoreNames.length) return;
      throw Error("旧库缺少 data 表");
    }
    return await new Promise<Snapshot>((resolve, reject) => {
      const tx = db.transaction("data", "readonly");
      const data: Snapshot = Object.create(null);
      const cursor = tx.objectStore("data").openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        data[String(row.key)] = row.value;
        row.continue();
      };
      tx.oncomplete = () => resolve(data);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const object = z.record(z.string(), z.unknown());
function localObject(key: string): Snapshot {
  try {
    return object.parse(JSON.parse(localStorage.getItem(key) ?? "{}"));
  } catch {
    return {};
  }
}

function oldSettings(data: Snapshot) {
  const prefix = "endfield-baker-settings-";
  const fallback: Snapshot = {};
  for (const [field, key] of Object.entries({
    apiConfig: "api",
    promptOverrides: "prompt-overrides",
    summaryConfig: "summary",
  }))
    fallback[field] = localObject(prefix + key);
  try {
    fallback.systemPromptOverride =
      localStorage.getItem(prefix + "system-prompt") ?? "";
    fallback.worldView = localStorage.getItem(prefix + "worldview") ?? "";
    for (const [field, key] of Object.entries({
      thinkEnabled: "think",
      choicesEnabled: "choices-enabled",
      sseStreaming: "sse-streaming",
      immersiveMode: "immersive",
      smartSplit: "smart-split",
      bracketCenter: "bracket-center",
      bracketColor: "bracket-color",
      centerMyBracket: "center-my-bracket",
      newInputPanel: "new-input-panel",
      noticeDismissed: "notice-dismissed",
    })) {
      const value = localStorage.getItem(prefix + key);
      if (value !== null) fallback[field] = value === "1";
    }
  } catch {
    // IndexedDB may still be available when localStorage is disabled.
  }
  return { ...fallback, ...object.safeParse(data.settings).data };
}

function settings(data: Snapshot, preferences: Partial<Config>): Config {
  const saved = object.safeParse(data.settings).data ?? {};
  const api = object.safeParse(saved.apiConfig).data ?? {};
  const summary = object.safeParse(saved.summaryConfig).data ?? {};
  const config = { ...defaults, ...preferences };
  if (api.apiMode === "custom") config.custom = true;
  if (typeof api.baseUrl === "string") config.url = api.baseUrl;
  if (typeof api.model === "string") config.model = api.model;
  if (typeof api.requestUsage === "boolean") config.usage = api.requestUsage;
  if (
    typeof api.temperature === "number" &&
    api.temperature >= 0 &&
    api.temperature <= 2
  )
    config.temperature = api.temperature;
  const positive = z.number().int().positive();
  config.maxTokens =
    positive.safeParse(api.maxTokens).data ?? defaults.maxTokens;
  config.windowSize =
    positive.safeParse(api.contextWindow).data ?? defaults.windowSize;
  config.threshold =
    positive.max(95).safeParse(summary.triggerPercent).data ??
    defaults.threshold;
  config.serverCompress = summary.enabled === true;
  config.compress = summary.enabled === true && api.autoCompact !== false;
  config.compressionMode = config.serverCompressionMode = "legacy";
  // Old local notice-dismissed flag belonged to a hardcoded welcome dialog.
  // The new backend-owned announcement is versioned, so old flags do not
  // suppress its current revision.
  if (preferences.actionStyle !== undefined) config.style = false;
  return config;
}

const entry = archivedMessage.extend({
  image: z
    .string()
    .regex(/^data:image\//i)
    .optional(),
});
type Entry = z.infer<typeof entry>;

function convert(
  room: Room,
  visible: Entry[],
  history: Entry[] | undefined,
  messages: Message[],
  context: Message[],
) {
  // A visible dialogue can be split into several bubbles while its context
  // still contains one unsplit reply. Only share an exact matching suffix.
  let shared = 0;
  if (history) {
    while (shared < Math.min(visible.length, history.length)) {
      const a = visible[visible.length - shared - 1];
      const b = history[history.length - shared - 1];
      if (
        a.summary ||
        a.side !== b.side ||
        a.text !== b.text ||
        a.image !== b.image ||
        (b.speakerName && b.speakerName !== a.speakerName)
      )
        break;
      shared++;
    }
  }
  const prefix = history?.slice(0, history.length - shared) ?? [];
  const boundary = history ? visible.length - shared : 0;
  let stamp = room.stamp - visible.length - prefix.length;
  const make = (row: Entry): Message => ({
    ...row,
    room: room.id,
    id: randomId(),
    stamp: ++stamp,
    autoMemory: false,
  });
  const rows = visible.slice(0, boundary).map(make);
  if (boundary) room.contextAfter = stamp;
  for (const row of prefix) context.push(make({ ...row, summary: undefined }));
  for (const row of visible.slice(boundary)) rows.push(make(row));
  assignRounds(rows, !!room.members.length);
  for (const row of rows) messages.push(row);
}

export async function migrateBrowser() {
  if (isTauri()) return;
  try {
    if (await hasLegacyImport()) return;
    const data = await snapshot();
    if (!data || !Object.keys(data).length) return;
    if (
      data.cards == null &&
      data.cardsV2 == null &&
      Object.keys(data).some((key) => key.startsWith("card:"))
    )
      throw Error("旧版分片索引缺失");
    const hasCards =
      data.cardsV2 != null ||
      (data.cards != null &&
        !(Array.isArray(data.cards) && data.cards.length === 0));
    data.settings = oldSettings(data);
    const project = readProject(
      hasCards ? data : { ...data, cards: [{ conversations: [] }] },
    );
    if (hasCards && !project.cards.some((card) => card.conversations.length))
      throw Error("旧版角色卡缺少子对话");
    const config = settings(data, project.config);
    const activity = object.safeParse(data.cardActivity).data ?? {};
    const rooms: Room[] = [];
    const messages: Message[] = [];
    const context: Message[] = [];
    const now = Date.now();
    const weights = localObject("baker_group_weights");
    for (const card of project.cards) {
      for (const conv of card.conversations) {
        const name = z.string().min(1).parse(conv.name);
        const room = makeRoom(name, card.members);
        const key = card.members.length
          ? "g:" + [...card.members].sort().join("|")
          : "s:" + name;
        const last = activity[key];
        room.created = now + rooms.length;
        room.alternateAdmin = config.alternateAdmin;
        room.legacyPending = true;
        room.restoreHistory = { revision: randomId() };
        if (card.members.length) {
          room.weights = Object.fromEntries(
            card.members.flatMap((name) => {
              const score = weights[name];
              return typeof score === "number" && score >= 1 && score <= 100
                ? [[name, score]]
                : [];
            }),
          );
          room.role = z.string().parse(card.myRole ?? "admin");
          room.mode = z.string().parse(card.speakMode ?? "smart");
          room.target = z
            .string()
            .parse(
              card.assignTarget ??
                card.members.find((n) => n !== room.role) ??
                "",
            );
          room.topic = z.string().optional().parse(card.groupTopic);
          room.started = card.groupRunning === true;
          room.paused = !room.started;
        }
        const visible = z.array(entry).parse(conv.messages);
        const history = z.array(entry).optional().parse(conv.contextHistory);
        // BakerAI 4 stored one activity timestamp per card, not per message.
        const size = visible.length + (history?.length ?? 0);
        room.stamp =
          typeof last === "number" && Number.isSafeInteger(last) && last > size
            ? Math.min(last, now)
            : Math.max(size + 1, now - 86400000);
        convert(room, visible, history, messages, context);
        rooms.push(room);
      }
    }
    await importLegacy(rooms, messages, context, config, data.usage);
  } catch (error) {
    const reason =
      error instanceof Error &&
      /quota|storage full/i.test(error.name + error.message)
        ? "浏览器可用空间不足，请先释放设备空间。"
        : "请关闭其他旧版页面后刷新重试。";
    throw Error(
      "BakerAI 4 本地数据迁移未完成，旧库已保留。" +
        reason +
        "请勿清除本站数据。",
    );
  }
}
