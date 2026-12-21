import { invalidate, reset } from "./features/memory/repository";
import {
  interrupt,
  runMemory,
  wake,
  precompress,
} from "./features/memory/scheduler";
import { cursor } from "./features/memory/model";
import { scheduleRetry } from "./features/memory/tasks";
import { visited } from "./features/memory/recall";
import { randomId } from "./id";
import { notifyReply, resetReplies, setWaiting } from "./platform/replies";
import { create } from "zustand";
import {
  defaults,
  thresholds,
  failure,
  hasLongMemory,
  makeRoom,
  names,
  usesStoryCompression,
  type Room,
  type Config,
  type Message,
  assignRounds,
} from "./domain";
import {
  commit,
  records,
  historyFor,
  ignoredBindings,
  contextFor,
  type Change,
} from "./storage";
import { generate, origin, prepareLegacy, syncInputs } from "./api";
import { groupRun } from "./group";
import { avatarChange, flushCustom, mirrorChange } from "./customCloud";
import { exchangeList, markListEdits, mergeList, nextVersion, scopedList } from "./listCloud";
import {
  makeReveal,
  revealReply,
  withoutMessagePart,
  type ReplyReveal,
} from "./features/chat/reveal";
type LatestMessage = { text: string; stamp: number };
type ChatRetry = { kind: "send" | "regenerate"; room: string; message: string };

type State = {
  account?: { base: string; nickname: string; username: string };
  cloudLoginRequired: boolean;
  checkingAccount: boolean;
  latestByRoom: Record<string, LatestMessage>;
  rooms: Room[];
  active?: Room;
  config: Config;
  rows: Message[];
  busyRooms: ReadonlySet<string>;
  busy: boolean;
  generating: boolean;
  arrival?: { id: string; at: number; streamed: boolean };
  partial: string;
  reveal?: ReplyReveal;
  error: string;
  chatRetry?: ChatRetry;
  loaded: boolean;
};
export const useApp = create<State>(() => ({
  cloudLoginRequired: false,
  checkingAccount: false,
  latestByRoom: {},
  rooms: [],
  config: defaults,
  rows: [],
  busyRooms: new Set(),
  busy: false,
  generating: false,
  partial: "",
  error: "",
  loaded: false,
}));
const { setState: set, getState: get } = useApp;
type Progress = Pick<State, "generating" | "partial" | "reveal" | "error" | "chatRetry">;
type Job = {
  controller: AbortController;
  receiving: boolean;
  progress: Progress;
  replacement?: { text: string; image?: string };
};
const jobs = new Map<string, Job>();
let session = 0;
export const accountSession = () => session;
const notices = new Map<string, Pick<Progress, "error" | "chatRetry">>();
const idle: Progress = {
  partial: "", generating: false, reveal: undefined, error: "", chatRetry: undefined,
};
export const anyBusy = (s: State) => s.busy || s.busyRooms.size > 0;

function updateWaiting() {
  setWaiting([...jobs.values()].filter((job) => job.receiving).length);
}

function begin(id: string, kind: "send" | "regenerate" | "edit") {
  const job: Job = {
    controller: new AbortController(),
    receiving: kind !== "edit",
    progress: { ...idle, generating: kind === "regenerate" },
  };
  jobs.set(id, job);
  notices.delete(id);
  if (job.receiving) updateWaiting();
  set((s) => ({
    busyRooms: new Set(jobs.keys()),
    ...(s.active?.id === id && { busy: true, ...job.progress }),
  }));
  return job;
}

function publish(id: string, job: Job, change: Partial<Progress>) {
  if (jobs.get(id) !== job) return;
  Object.assign(job.progress, change);
  if (get().active?.id === id) set(change);
}

function finish(id: string, job: Job) {
  if (jobs.get(id) !== job) return;
  jobs.delete(id);
  const { error, chatRetry } = job.progress;
  if (error) notices.set(id, { error, chatRetry });
  if (job.receiving) updateWaiting();
  set((s) => ({
    busyRooms: new Set(jobs.keys()),
    ...(s.active?.id === id && {
      busy: false, generating: false, partial: "", reveal: undefined,
    }),
  }));
}

function resetSession() {
  session++;
  revision++;
  for (const job of jobs.values()) job.controller.abort();
  jobs.clear();
  notices.clear();
  resetReplies();
  set({ ...idle, busyRooms: new Set(), busy: false, active: undefined, rows: [], rooms: [], latestByRoom: {} });
}

export const report = (e: unknown) =>
  set({ error: failure(e), chatRetry: undefined });
export function dismissChatNotice() {
  const id = get().active?.id;
  if (id) notices.delete(id);
  set({ error: "", chatRetry: undefined });
}

export function retryChatNotice() {
  const { active, busy, chatRetry, rows } = get();
  if (busy || !chatRetry || active?.id !== chatRetry.room) return;
  const message = rows.at(-1);
  if (message?.id !== chatRetry.message) {
    dismissChatNotice();
    return;
  }
  if (chatRetry.kind === "send") void send(undefined, undefined, message);
  else void regenerate(message);
}

export async function init(signal?: AbortSignal) {
  const pendingSettings = settingsQueue;
  await pendingSettings.catch(report);
  const account = get().account;
  const [allRooms, settings] = await Promise.all([
    records<Room>("rooms"),
    records<Config>("settings"),
  ]);
  signal?.throwIfAborted();
  if (account !== get().account) return;
  const rooms = allRooms.filter(
    (r) =>
      !r.owner ||
      (r.owner.host === account?.base && r.owner.username === account.username),
  );
  // Migrate the old per-room preference once, before cloud history can replace it.
  if (settings[0] && settings[0].serverLongMemory === undefined) {
    settings[0].serverLongMemory = rooms.some((room) => room.serverMemory === true);
    await commit([{ kind: "settings", id: "config", value: settings[0] }], signal);
  }
  if (!settings.length && !allRooms.length) {
    rooms.push(...names.map((name) => ({ ...makeRoom(name), placeholder: true })));
    settings.push(defaults);
    await commit([
      ...rooms.map((value) => ({ kind: "rooms", id: value.id, value })),
      { kind: "settings", id: "config", value: defaults },
    ]);
  } else {
    const missing = names
      .filter(
        (name) => !rooms.some((r) => r.name === name && !r.members.length),
      )
      .map((name) => ({ ...makeRoom(name), placeholder: true }));
    rooms.push(...missing);
    if (missing.length)
      await commit(
        missing.map((value) => ({ kind: "rooms", id: value.id, value })),
      );
  }
  const occupied = new Set(
    rooms.filter((r) => !r.placeholder && !r.members.length).map((r) => r.name),
  );
  const visible = rooms.filter((r) => {
    if (!r.placeholder) return true;
    if (occupied.has(r.name)) return false;
    occupied.add(r.name);
    return true;
  });
  const rank = new Map(get().rooms.map((r, i) => [r.id, i]));
  visible.sort(
    (a, b) =>
      names.indexOf(a.name) - names.indexOf(b.name) ||
      (rank.get(a.id) ?? a.created ?? 0) - (rank.get(b.id) ?? b.created ?? 0),
  );
  const latestByRoom: State["latestByRoom"] = {};
  await Promise.all(
    visible.map(async (r) => {
      const [latest] = await historyFor(r.id, 1);
      if (latest) latestByRoom[r.id] = latestMessage(latest);
    }),
  );
  signal?.throwIfAborted();
  if (account !== get().account) return;
  const requireLogin = !get().loaded && !account &&
    (!!settings[0]?.cloudSource || settings[0]?.cloudLoginPending === true);
  set({
    latestByRoom,
    rooms: visible,
    config: scopedList({
      ...defaults,
      ...settings[0],
      ...thresholds(settings[0] ?? {}),
      serverCompressionMode: settings[0]?.serverCompressionMode ?? "legacy",
      compressionMode:
        settings[0]?.compressionMode ??
        (settings[0]?.newPrompt && settings[0]?.compress ? "story" : "legacy"),
      reviewLimit: [1, 2, 3].includes(settings[0]?.reviewLimit)
        ? settings[0].reviewLimit
        : 3,
      speechReview: settings[0]?.speechReview === true,
      // Do not reroute existing private indexes without the user's choice.
      serverVectors:
        settings[0]?.serverVectors ??
        !(
          settings[0]?.longMemory ||
          (settings[0]?.vectorUrl &&
            settings[0].vectorUrl !== defaults.vectorUrl) ||
          (settings[0]?.vectorModel &&
            settings[0].vectorModel !== defaults.vectorModel)
        ),
      // The old server variant flag did not select the new client prompts.
      newPrompt:
        settings[0]?.newActions !== undefined && settings[0].newPrompt === true,
      // A preference chosen while history was loading wins over its snapshot.
      ...(settingsQueue !== pendingSettings && get().config),
      cloudSource: account?.base ?? "",
      cloudLoginPending: !account && (requireLogin || get().cloudLoginRequired),
    }, account),
    ...(requireLogin && {
      cloudLoginRequired: true,
      checkingAccount: true,
    }),
    loaded: true,
  });
  wake();
}
let settingsQueue = Promise.resolve();
export function requestCloudLogin() {
  if (!get().account && !get().cloudLoginRequired) {
    set({ cloudLoginRequired: true });
    void configure({ cloudSource: "" }).catch(report);
  }
}

export async function dismissCloudLogin() {
  if (get().account) return;
  set({ cloudLoginRequired: false, checkingAccount: false });
  await configure({ cloudSource: "" });
}

export async function setAccount(
  base: string,
  user?: { username: string; display_name?: string } | null,
  signedIn = false,
) {
  if (!base || origin(get().config) !== base) return;
  const nickname = user?.display_name?.trim() || user?.username;
  const previous = get().account;
  const account = nickname && user?.username
    ? previous?.base === base && previous.username === user.username && previous.nickname === nickname && !signedIn
      ? previous
      : { base, nickname, username: user.username }
    : undefined;
  const changed = previous?.base !== account?.base || previous?.username !== account?.username;
  const cloudLoginRequired = !account && !signedIn &&
    (!!previous || !!get().config.cloudSource || get().cloudLoginRequired);
  set({ account, cloudLoginRequired, checkingAccount: false });
  if (changed) {
    interrupt();
    resetSession();
  }
  localStorage.setItem("weight-owner:" + base, account?.username || "guest");
  if (signedIn) localStorage.setItem("account-change:" + base, randomId());
  if (changed || signedIn || get().config.cloudSource !== (account?.base ?? "") || cloudLoginRequired)
    await configure({ cloudSource: account?.base ?? "" });
  if (changed) await init();
}
export function configure(change: Partial<Config>) {
  let value = { ...get().config, ...change };
  const editList = "pinnedCharacters" in change || "openNewConversation" in change;
  if (editList) markListEdits(get().config, value);
  const changedHost = origin(value) !== origin(get().config);
  if (changedHost) {
    const cloudLoginRequired = !!get().account || !!get().config.cloudSource || get().cloudLoginRequired;
    resetSession();
    set({ account: undefined, cloudLoginRequired, checkingAccount: cloudLoginRequired });
  }
  const account = get().account;
  value.cloudSource = account && account.base === origin(value) ? account.base : "";
  if (!account && change.cloudSource) set({ cloudLoginRequired: true });
  value.cloudLoginPending = !account && get().cloudLoginRequired;
  value = scopedList(value, account);
  Object.assign(value, thresholds(value, "hardThreshold" in change));
  if (
    [
      "longMemory",
      "compressionMode",
      "compress",
      "semantic",
      "custom",
      "url",
      "model",
      "reflectionMode",
      "reflectionUrl",
      "reflectionModel",
      "vectorUrl",
      "serverVectors",
      "base",
      "backupBase",
      "alternateRoute",
      "vectorModel",
      "autoReflect",
    ].some((key) => key in change)
  )
    interrupt();
  set({ config: value });
  settingsQueue = settingsQueue
    .catch(report)
    .then(() => commit([{ kind: "settings", id: value.id, value }]));
  if (editList) {
    const account = get().account;
    void settingsQueue.then(() => {
      if (account === get().account) pushList([]);
    }, report);
  }
  if (!value.custom || (!value.longMemory && !value.compress))
    memoryQueue.clear();
  else if ("custom" in change || "longMemory" in change || "compress" in change)
    wake();
  return changedHost ? settingsQueue.then(() => init()) : settingsQueue;
}
let listRetry: ReturnType<typeof setTimeout> | undefined;
function retryList() {
  clearTimeout(listRetry);
  listRetry = setTimeout(() => void refreshList(), 30000);
}
function pushList(rooms: Room[]) {
  const { account, config } = get();
  if (!account || config.cloudSource !== account.base) return;
  const controller = new AbortController();
  const unsubscribe = useApp.subscribe((s) => {
    if (s.account !== account || s.config.cloudSource !== account.base) controller.abort();
  });
  const timer = setTimeout(() => controller.abort(), 12000);
  void exchangeList(config, rooms, account, false, controller.signal)
    .catch(() => {
      if (get().account === account) retryList();
    })
    .finally(() => { clearTimeout(timer); unsubscribe(); });
}

export async function refreshList() {
  const { account, config, rooms } = get();
  if (!account || config.cloudSource !== account.base) return;
  if (anyBusy(get())) return retryList();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const unsubscribe = useApp.subscribe((s) => {
    if (s.account !== account || anyBusy(s) || s.rooms !== rooms ||
        s.config.listVersions !== config.listVersions) controller.abort();
  });
  try {
    const items = await exchangeList(config, rooms, account, true, controller.signal);
    controller.signal.throwIfAborted();
    const stored = await records<Room>("rooms");
    controller.signal.throwIfAborted();
    const { changes, settings } = mergeList(config, stored, account, items);
    if (!changes.length && settings.openNewConversation === config.openNewConversation &&
        JSON.stringify(settings.pinnedCharacters) === JSON.stringify(config.pinnedCharacters) &&
        JSON.stringify(settings.listVersions) === JSON.stringify(config.listVersions)) return;
    const write = settingsQueue.catch(report).then(async () => {
      controller.signal.throwIfAborted();
      const value = { ...get().config, ...settings };
      await commit([...changes, { kind: "settings", id: value.id, value }], controller.signal);
    });
    settingsQueue = write.catch(() => undefined);
    await write;
    controller.signal.throwIfAborted();
    if (!changes.length) {
      set({ config: { ...get().config, ...settings } });
      return;
    }
    const active = get().active;
    await init(controller.signal);
    const current = get();
    if (active && current.active === active && !current.busy)
      set({ active: current.rooms.find((r) => r.id === active.id) ?? active });
  } catch {
    if (get().account === account) retryList();
  } finally {
    clearTimeout(timer);
    unsubscribe();
  }
}

export async function editConversation(id: string, change: Pick<Room, "displayTitle" | "favorite">) {
  const { rooms, account } = get();
  const current = rooms.find((room) => room.id === id);
  if (!current || jobs.has(id) || current.members.length) return;
  const room = { ...current, ...change, placeholder: false };
  if ("displayTitle" in change) room.titleVersion = nextVersion(room.titleVersion);
  if ("favorite" in change) room.favoriteVersion = nextVersion(room.favoriteVersion);
  if (account && !room.mirror && (!room.origin || room.origin === account.base)) {
    room.owner = { host: account.base, username: account.username };
    room.mirror = {
      ...room.owner,
      space: room.remote ? "remote:" + room.remote : randomId(),
    };
  }
  await saveRoom(room);
  if (account === get().account) pushList([room]);
}

let avatarQueue = Promise.resolve();
export function toggleAdminAvatar(id: string, side: Message["side"] = "mine") {
  const change = avatarQueue.catch(() => {}).then(() => switchAdminAvatar(id, side));
  avatarQueue = change;
  return change;
}
async function switchAdminAvatar(id: string, side: Message["side"]) {
  const room = get().rooms.find((r) => r.id === id);
  if (!room) return;
  if (side === "other") {
    await saveRoom({
      ...room,
      placeholder: false,
      alternateOtherAdmin: !room.alternateOtherAdmin,
      otherAvatarRevision: Math.max(Date.now(), (room.otherAvatarRevision ?? 0) + 1),
    });
    return;
  }
  const next = {
    ...room,
    placeholder: false,
    alternateAdmin: !(room.alternateAdmin ?? get().config.alternateAdmin),
    avatarRevision: Math.max(Date.now(), (room.avatarRevision ?? 0) + 1),
  };
  await saveRoom(next, avatarChange(next));
  if (next.mirror) flushCopies();
}
function withLatestAvatar(value: Room) {
  const current = get().rooms.find((r) => r.id === value.id);
  if (!current) return value;
  return {
    ...value,
    ...((current.avatarRevision ?? 0) > (value.avatarRevision ?? 0) && {
      alternateAdmin: current.alternateAdmin,
      avatarRevision: current.avatarRevision,
    }),
    ...((current.otherAvatarRevision ?? 0) > (value.otherAvatarRevision ?? 0) && {
      alternateOtherAdmin: current.alternateOtherAdmin,
      otherAvatarRevision: current.otherAvatarRevision,
    }),
  };
}
export async function saveRoom(value: Room, extra: Change[] = []) {
  const ownerSession = session;
  value = withLatestAvatar(value);
  await commit([...extra, { kind: "rooms", id: value.id, value }]);
  if (session !== ownerSession) return;
  set((s) => ({
    rooms: s.rooms.some((r) => r.id === value.id)
      ? s.rooms.map((r) => (r.id === value.id ? value : r))
      : value.members.length
        ? [value, ...s.rooms]
        : [...s.rooms, value],
    active: s.active?.id === value.id ? value : s.active,
  }));
}
let revision = 0;
export async function select(active?: Room) {
  const ticket = ++revision;
  const id = active?.id;
  let rows: Message[] = [];
  if (id) {
    let latest;
    do {
      latest = get().latestByRoom[id];
      rows = await historyFor(id, 80);
      if (ticket !== revision) return;
    } while (latest !== get().latestByRoom[id]);
    active = get().rooms.find((r) => r.id === id);
    if (!active) return;
  }
  const job = id ? jobs.get(id) : undefined;
  set({
    active, rows, arrival: undefined, busy: !!job,
    ...idle, ...(id && notices.get(id)), ...job?.progress,
  });
}
export async function older() {
  const { active, rows } = get();
  if (!active) return;
  const page = await historyFor(active.id, 80, rows.length);
  if (page.length && rows === get().rows) set({ rows: page.concat(rows) });
}
export type DeleteKind = "conversation" | "history" | "context" | "both";
export async function clearRooms(ids: string[], kind: DeleteKind) {
  const { rooms } = get();
  if (!ids.length) return;
  const selected = new Set(ids);
  if (ids.some((id) => jobs.has(id))) throw Error("请先停止所选对话的生成");
  const changes: Change[] = [];
  const targets = rooms.filter((r) => selected.has(r.id));
  if (!targets.length) return;
  const kept = rooms.filter((r) => !selected.has(r.id));
  const restored: Room[] = [];
  for (const room of targets) {
    interrupt(room.id);
    if (kind === "context" || kind === "both") changes.push(...reset(room.id));
    const clearVisible = kind !== "context";
    const clearMemory = kind !== "history";
    const previous = await records<Message>("context", room.id);
    changes.push(...previous.map((m) => ({ kind: "context", id: m.id })));
    if (!clearMemory) {
      const history = await contextFor(room);
      for (const value of history)
        changes.push({ kind: "context", id: value.id, value });
    }
    if (clearVisible) {
      const rows = await historyFor(room.id);
      if (clearMemory)
        for (const m of [...rows, ...previous])
          if (m.cloudKey) changes.push(...mirrorChange(room, m, true));
      changes.push(...rows.map((m) => ({ kind: "messages", id: m.id })));
    }
    if (kind === "conversation") {
      changes.push({ kind: "rooms", id: room.id });
      if (
        !room.members.length &&
        names.includes(room.name) &&
        ![...kept, ...restored].some(
          (r) => !r.members.length && r.name === room.name,
        )
      )
        restored.push({ ...makeRoom(room.name), placeholder: true });
    } else {
      const value = { ...room };
      delete value.importKey;
      if (clearMemory) {
        value.contextAfter = Date.now();
        delete value.origin;
        delete value.remote;
        delete value.restoreHistory;
        delete value.serverBackup;
        delete value.pending;
        delete value.delivery;
        delete value.mirror;
        delete value.topic;
        delete value.summary;
      }
      if (clearVisible) value.stamp = 0;
      restored.push(value);
    }
  }
  for (const value of restored)
    changes.push({ kind: "rooms", id: value.id, value });
  const current = new Set(get().rooms);
  if (targets.some((r) => jobs.has(r.id) || !current.has(r)))
    throw Error("所选对话正在更新，请稍后重试");
  const lock: Job = { controller: new AbortController(), receiving: false, progress: { ...idle } };
  for (const r of targets) jobs.set(r.id, lock);
  set((s) => ({ busyRooms: new Set(jobs.keys()), busy: s.busy || (!!s.active && selected.has(s.active.id)) }));
  try {
    const config = get().config;
    const ignored = kind === "history" ? undefined : ignoredBindings(config, targets);
    if (ignored) changes.push({ kind: "settings", id: config.id, value: { ...config, ignoredBindings: ignored } });
    await commit(changes, lock.controller.signal);
    if (lock.controller.signal.aborted) return;
    const restoredById = new Map(restored.map((r) => [r.id, r]));
    for (const id of selected) notices.delete(id);
    flushCopies();
    set((s) => {
      const latestByRoom = { ...s.latestByRoom };
      if (kind !== "context") for (const id of ids) delete latestByRoom[id];
      const affected = s.active && selected.has(s.active.id);
      const active = restored.find((r) => r.id === s.active?.id);
      return {
        latestByRoom,
        rooms: kind === "conversation"
          ? [...s.rooms.filter((r) => !selected.has(r.id)), ...restored]
          : s.rooms.map((r) => restoredById.get(r.id) ?? r),
        ...(affected && {
          ...idle, active, arrival: undefined, rows: kind === "context" ? s.rows : [],
        }),
        ...(ignored && { config: { ...s.config, ignoredBindings: ignored } }),
      };
    });
  } finally {
    if (jobs.get(targets[0].id) === lock) {
      for (const r of targets) jobs.delete(r.id);
      set((s) => ({ busyRooms: new Set(jobs.keys()), busy: !!s.active && jobs.has(s.active.id) }));
    }
  }
}
function latestMessage(message: Message): LatestMessage {
  return {
    text: message.image ? "[图片]" : message.text,
    stamp: message.stamp,
  };
}

let lastStamp = 0;
function nextMessageStamp(room: Room) {
  let stamp = Math.max(Date.now(), lastStamp + 1, (room.contextAfter ?? 0) + 1);
  for (const latest of Object.values(get().latestByRoom))
    stamp = Math.max(stamp, latest.stamp + 1);
  lastStamp = stamp;
  return stamp;
}
export async function removeMessages(
  ids: string[],
  wholeRound = false,
  part?: number,
) {
  const { active: current, busy, config } = get();
  if (!current || busy || !ids.length) return;
  const room = current.id;
  const job = begin(room, "edit");
  try {
    const [rows, hidden] = await Promise.all([
      historyFor(room),
      records<Message>("context", room),
    ]);
    assignRounds(rows, !!current.members.length);
    const selected = new Set(ids);
    const targets = rows.filter((m) => selected.has(m.id));
    if (!targets.length) return;
    const edited =
      !wholeRound && part !== undefined && targets.length === 1
        ? withoutMessagePart(targets[0], config, part)
        : undefined;
    const rounds = new Set(targets.map((m) => m.roundId));
    const affected = wholeRound
      ? rows.filter((m) => rounds.has(m.roundId))
      : targets;
    const deleted = edited ? [] : affected;
    const removed = new Set(deleted.map((m) => m.id));
    // Freeze inferred pairs only where a deletion could change adjacency.
    const neighbors = rows.filter(
      (m, i) =>
        !removed.has(m.id) &&
        (removed.has(rows[i - 1]?.id) || removed.has(rows[i + 1]?.id)),
    );
    const earliest = Math.min(...affected.map((m) => m.stamp));
    const oldSummaries = hidden.filter(
      (m) => m.stamp >= earliest && m.text.startsWith("【对话总结】"),
    );
    for (const m of oldSummaries) removed.add(m.id);
    interrupt(room);
    const value: Room = {
      ...current,
      importKey: undefined,
      summary: undefined,
      pending: current.pending
        ?.filter((m) => !removed.has(m.id))
        .map((m) => (edited?.id === m.id ? edited : m)),
    };
    if (deleted.some((m) => m.topic)) delete value.topic;
    if (value.delivery) {
      const inputs = value.delivery.inputs.filter((m) => !removed.has(m.id));
      value.delivery = inputs.length
        ? { ...value.delivery, inputs }
        : undefined;
    }
    if (affected.some((m) => !m.customOnly)) delete value.serverBackup;
    if (
      current.origin &&
      current.remote &&
      affected.some(
        (m) => !m.customOnly && m.stamp > (current.contextAfter ?? -1),
      )
    ) {
      value.retired = [
        ...(current.retired ?? []),
        { origin: current.origin, remote: current.remote },
      ];
      delete value.remote;
    }
    if (value.restoreHistory || (current.remote && !value.remote))
      value.restoreHistory = { revision: randomId() };
    await commit([
      ...deleted.flatMap((m) =>
        m.cloudKey ? mirrorChange(current, m, true) : [],
      ),
      ...(edited?.cloudKey ? mirrorChange(current, edited) : []),
      ...(await invalidate(
        room,
        edited ? [edited.id, ...removed] : [...removed],
      )),
      ...(edited
        ? [
            { kind: "messages", id: edited.id, value: edited },
            ...hidden
              .filter((m) => m.id === edited.id && !removed.has(m.id))
              .map(() => ({ kind: "context", id: edited.id, value: edited })),
          ]
        : []),
      ...neighbors.map((value) => ({ kind: "messages", id: value.id, value })),
      ...[...removed].flatMap((id) => [
        { kind: "messages", id },
        { kind: "context", id },
      ]),
      { kind: "rooms", id: room, value },
    ], job.controller.signal);
    if (jobs.get(room) !== job) return;
    const kept = rows
      .filter((m) => !removed.has(m.id))
      .map((m) => (edited?.id === m.id ? edited : m));
    flushCopies();
    const last = kept.at(-1);
    set((s) => {
      const latestByRoom = { ...s.latestByRoom };
      if (last) latestByRoom[room] = latestMessage(last);
      else delete latestByRoom[room];
      return {
        latestByRoom,
        rooms: s.rooms.map((r) => (r.id === room ? value : r)),
        ...(s.active?.id === room
          ? {
              active: value,
              rows: kept.slice(-Math.max(80, s.rows.length)),
              chatRetry: undefined,
              arrival: undefined,
              error: "",
            }
          : {}),
      };
    });
  } finally {
    finish(room, job);
    wake(room);
  }
}
let recovering: Promise<void> | undefined;
let retryDelivery: ReturnType<typeof setTimeout> | undefined;
export function recoverInputs() {
  if (recovering) return recovering;
  const { account, config, rooms } = get();
  if (!account || account.base !== origin(config) || config.cloudSource !== account.base) return;
  recovering = (async () => {
    for (let room of rooms) {
      if (
        !room.delivery ||
        room.delivery.host !== account.base ||
        room.delivery.username !== account.username
      )
        continue;
      if (get().account !== account) break;
      if (jobs.has(room.id) || !get().rooms.includes(room)) continue;
      const controller = new AbortController();
      const unsubscribe = useApp.subscribe((s) => {
        if (s.account !== account || origin(s.config) !== account.base || s.config.cloudSource !== account.base || s.busyRooms.has(room.id))
          controller.abort();
      });
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        await syncInputs(
          { ...config, custom: false },
          room,
          controller.signal,
          async (updated) => {
            controller.signal.throwIfAborted();
            if (!get().rooms.includes(room)) throw Error("会话已变更");
            room = updated;
            await saveRoom(room);
          },
        );
      } catch {
        if (get().account === account && !jobs.has(room.id)) {
          const error = "消息已保存在本机，云端暂未确认，将自动补传。";
          if (!notices.has(room.id)) {
            notices.set(room.id, { error });
            if (get().active?.id === room.id) set({ error });
          }
          clearTimeout(retryDelivery);
          retryDelivery = setTimeout(() => void recoverInputs(), 30000);
        }
      } finally {
        clearTimeout(timer);
        unsubscribe();
      }
    }
  })().finally(() => {
    recovering = undefined;
  });
  return recovering;
}
let retryCopies: ReturnType<typeof setTimeout> | undefined;
function flushCopies() {
  const { config, account } = get();
  if (!account || config.cloudSource !== account.base) return;
  const controller = new AbortController();
  const unsubscribe = useApp.subscribe((s) => {
    if (s.account !== account || s.config.cloudSource !== account.base) controller.abort();
  });
  void flushCustom(config, account, controller.signal).catch(() => {
    if (account !== get().account) return;
    set({ error: "消息已保存在本机，云端同步失败，将自动重试。" });
    clearTimeout(retryCopies);
    retryCopies = setTimeout(flushCopies, 30000);
  }).finally(unsubscribe);
}
async function append(room: Room, value: Message, job: Job, reveal?: ReplyReveal) {
  if (jobs.get(room.id) !== job) return;
  room = withLatestAvatar(room);
  const copies = value.customOnly ? mirrorChange(room, value) : [];
  if (room.mirror && !get().rooms.find((r) => r.id === room.id)?.mirror)
    copies.push(...avatarChange(room));
  await commit([
    ...copies,
    { kind: "rooms", id: room.id, value: room },
    { kind: "messages", id: value.id, value },
  ]);
  if (jobs.get(room.id) !== job) return;
  if (copies.length) flushCopies();
  if (room.mirror && !get().rooms.find((r) => r.id === room.id)?.mirror &&
      (room.displayTitle || room.favorite)) pushList([room]);
  const streamed = !!job.progress.partial;
  Object.assign(job.progress, { partial: "", reveal, generating: false });
  set((s) => ({
    latestByRoom: { ...s.latestByRoom, [value.room]: latestMessage(value) },
    rooms: s.rooms.map((r) => r.id === room.id ? room : r),
    ...(value.room === s.active?.id
      ? {
          active: room,
          rows: [...s.rows.filter((m) => m.id !== value.id), value],
          reveal,
          arrival: {
            id: value.id,
            at: performance.now(),
            streamed,
          },
          partial: "",
          ...(value.side === "other" ? { generating: false } : {}),
        }
      : {}),
  }));
}

async function playReply(room: Room, message: Message, config: Config, job: Job, reveal: ReturnType<typeof makeReveal>) {
  let announced = 0;
  const announce = (until?: number) => {
    if (jobs.get(room.id) !== job || job.controller.signal.aborted || announced === until) return;
    notifyReply(room, message, config, get().active?.id, announced, until, reveal?.parts);
    announced = until ?? Infinity;
  };
  announce(reveal?.state.shown);
  await revealReply(reveal, job.controller.signal, (state) => {
    publish(room.id, job, { reveal: state });
    announce(state?.shown);
  });
}
export function speak(text: string, image?: string) {
  const { busy, active } = get();
  if (!active) return false;
  if (!busy) {
    void send(text, image);
    return true;
  }
  const job = jobs.get(active.id);
  if (
    !job ||
    !job.receiving ||
    job.controller.signal.aborted ||
    job.replacement ||
    !active.members.length ||
    active.mode === "assign" ||
    active.role === "observer"
  )
    return false;
  job.replacement = { text, image };
  job.controller.abort();
  return true;
}

export function stop() {
  const id = get().active?.id;
  const job = id ? jobs.get(id) : undefined;
  if (job?.receiving) job.controller.abort(new Error("已停止生成"));
}

function replyDeadline(controller: AbortController, config: Config) {
  return setTimeout(
    () => controller.abort(new Error("长时间未收到回复数据，连接超时，请重试")),
    120000 +
      (!config.custom && config.speechReview ? config.reviewLimit * 90000 : 0) +
      (!config.custom &&
      (config.newPrompt ? !config.newPlainText : config.legacyJson)
        ? 150000
        : 0),
  );
}
export async function send(
  text?: string,
  image?: string,
  retry?: Message,
  turns = 1,
) {
  const id = get().active?.id;
  if (id) await sendTo(id, text, image, retry, turns);
}

async function sendTo(id: string, text?: string, image?: string, retry?: Message, turns = 1) {
  const { config, account, rooms } = get();
  const active = rooms.find((r) => r.id === id);
  if (!active || jobs.has(id) || (retry && retry.room !== id)) return;
  if (retry && !!retry.customOnly !== config.custom)
    return report("请切回原来的 API 模式后重试");
  let room = { ...active, stamp: Date.now() };
  delete room.legacyPending;
  delete room.placeholder;
  const host = origin(config);
  if (
    room.owner &&
    (room.owner.host !== host || room.owner.username !== account?.username)
  )
    return report("请先登录该对话所属账号");
  if (account && host === account.base) {
    room.owner = { host, username: account.username };
    if (!room.mirror) {
      room.alternateAdmin ??= config.alternateAdmin;
      room.avatarRevision ??= Date.now();
    }
    room.mirror ??= {
      ...room.owner,
      space: room.remote ? "remote:" + room.remote : randomId(),
    };
  }
  let completed = false;
  let pre = false;
  const job = begin(id, "send");
  const { controller } = job;
  const update = (change: Partial<Progress>) => publish(id, job, change);
  const persist = async (updated: Room) => {
    if (jobs.get(id) !== job) throw Error("会话已切换");
    room = updated;
    await saveRoom(room);
  };
  const group = active.members.length > 0 && active.mode !== "assign";
  const observer = group && room.role === "observer";
  const run = group ? groupRun(room, retry?.text ?? text ?? "") : undefined;
  const continuous = group && turns === Infinity;
  const advanceAll = turns > 1 && !continuous;
  if (run && !continuous) {
    if (turns > 1) turns = run.size;
    else if ((text !== undefined || retry) && !observer)
      turns =
        active.mode === "smart" && config.custom
          ? Math.max(1, run.mentions.length)
          : run.size;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const activity = () => {
    clearTimeout(timer);
    timer = replyDeadline(controller, config);
  };
  let retryAction: ChatRetry | undefined;
  try {
    const input =
      retry ??
      (text !== undefined
        ? {
            id: randomId(),
            room: room.id,
            stamp: nextMessageStamp(room),
            side: "mine" as const,
            speakerName:
              room.members.length && room.role !== "observer"
                ? room.role === "admin"
                  ? "管理员"
                  : room.role
                : undefined,
            autoMemory: hasLongMemory(config),
            text,
            topic: observer,
            image,
          }
        : undefined);
    let roundId = input?.id ?? randomId();
    if (input && !retry) {
      const message = { ...input, roundId, customOnly: config.custom };
      if (!config.custom && room.owner)
        room.delivery = {
          ...room.owner,
          inputs: [...(room.delivery?.inputs ?? []), message],
        };
      await append(room, message, job);
    }
    if (group && input && !retry && (observer || room.paused)) {
      if (observer) room.topic = input.text;
      if (!config.custom && !room.delivery)
        room.pending = [...(room.pending ?? []), input];
      await persist(room);
      if (room.delivery && !config.custom)
        await syncInputs(config, room, controller.signal, persist);
      return;
    }
    if (group) {
      room.started = true;
      room.paused = false;
    }
    await persist(room);
    let nextAt = 0;
    for (let turn = 0; turn < turns; turn++) {
      if (continuous && turn && run?.size && turn % run.size === 0)
        roundId = randomId();
      const gap = nextAt - performance.now();
      if (gap > 0 && !controller.signal.aborted) {
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(delay);
            controller.signal.removeEventListener("abort", finish);
            resolve();
          };
          const delay = setTimeout(finish, gap);
          controller.signal.addEventListener("abort", finish, { once: true });
        });
        if (controller.signal.aborted) break;
      }
      if (controller.signal.aborted) return;
      update({ generating: true });
      retryAction =
        !turn && input
          ? { kind: "send", room: room.id, message: input.id }
          : undefined;
      activity();
      const reply = await generate(
        config,
        room,
        turn ? undefined : input,
        controller.signal,
        (partial) => update({ partial }),
        persist,
        undefined,
        run,
        { round_id: roundId, continuous, advance_all: advanceAll },
        activity,
      );
      clearTimeout(timer);
      if (jobs.get(id) !== job)
        throw Error("登录状态已变化，请重新打开对话");
      if (!config.custom && room.delivery) {
        room = { ...room, delivery: undefined };
        await persist(room);
      }
      controller.signal.throwIfAborted();
      if (reply.done && !reply.text && !reply.warning) {
        if (active.mode === "assign")
          update({ error: "该成员本轮已经发过言，请先发送一条新消息" });
        break;
      }
      if (!reply.text.trim()) throw Error(reply.warning || "本轮没有回复");
      const value: Message = {
        id: randomId(),
        room: room.id,
        side: "other",
        roundId,
        customOnly: config.custom,
        autoMemory: hasLongMemory(config),
        text: reply.text,
        structuredReply: reply.structuredReply,
        singleBubble: config.newPrompt && config.newPlainText && !config.newActions,
        speakerName: reply.speaker,
        tokens: reply.tokens,
        stamp: nextMessageStamp(room),
      };
      const reveal = get().active?.id === id ? makeReveal(value, config) : undefined;
      await append(room, value, job, reveal?.state);
      run?.commit(reply.speaker);
      // Count bubble playback towards the reading pause between speakers.
      nextAt = performance.now() + Math.min(900, 300 + reply.text.length * 10);
      completed = true;
      pre ||= !!reply.memory?.pre;
      retryAction = undefined;
      await playReply(room, value, config, job, reveal);
      if (reply.memory?.trace)
        await visited(room.id, reply.memory.trace, value.id).catch(() => {});
      if (reply.warning) {
        update({ error: reply.warning });
        // Stop automatic group turns so the incomplete reply can be seen and
        // the user can decide how the group should proceed.
        if (group) {
          room.paused = true;
          await persist(room);
        }
        break;
      }
      if (controller.signal.aborted) break;
      if (reply.done) break;
    }
  } catch (e) {
    if (!job.replacement)
      update({
        error: failure(controller.signal.aborted ? controller.signal.reason : e),
        chatRetry: retryAction,
      });
  } finally {
    clearTimeout(timer);
    const queued = job.replacement;
    if (jobs.get(id) === job && group && controller.signal.aborted && !queued)
      await persist({ ...room, paused: true }).catch((e) => update({ error: failure(e) }));
    if (jobs.get(id) === job) {
      finish(id, job);
      if (completed && config.custom && !queued) void afterTurn(room, pre);
      if (!queued && room.delivery) void recoverInputs();
      if (queued) void sendTo(id, queued.text, queued.image);
    }
  }
}

// Keep the original reply until the replacement is complete and durably saved.
export async function regenerate(message: Message) {
  const { busy, active, config, rows } = get();
  if (!!message.customOnly !== config.custom)
    return report("请切回原来的 API 模式后重新生成");
  const input = rows.at(-2);
  if (
    busy ||
    !active ||
    active.members.length ||
    message.id !== rows.at(-1)?.id ||
    (message.roundId && message.roundId !== input?.id) ||
    input?.side !== "mine"
  )
    return;
  const id = active.id;
  const job = begin(id, "regenerate");
  const { controller } = job;
  const update = (change: Partial<Progress>) => publish(id, job, change);
  let timeout = replyDeadline(controller, config);
  const activity = () => {
    clearTimeout(timeout);
    timeout = replyDeadline(controller, config);
  };
  try {
    const reply = await generate(
      config,
      active,
      config.custom ? input : { ...input, id: randomId() },
      controller.signal,
      (partial) => update({ partial }),
      async (updated) => {
        controller.signal.throwIfAborted();
        await saveRoom(updated);
      },
      message.id,
      undefined,
      undefined,
      activity,
    );
    controller.signal.throwIfAborted();
    if (!reply.text.trim())
      throw Error(reply.warning || "未生成新回复，已保留原消息");
    const value = {
      ...message,
      autoMemory: hasLongMemory(config),
      text: reply.text,
      tokens: reply.tokens,
      structuredReply: reply.structuredReply,
      singleBubble: config.newPrompt && config.newPlainText && !config.newActions,
    };
    clearTimeout(timeout);
    const reveal = get().active?.id === id ? makeReveal(value, config) : undefined;
    interrupt(active.id);
    await commit([
      ...(config.custom ? mirrorChange(active, value) : []),
      ...(await invalidate(active.id, [message.id])),
      { id: value.id, kind: "messages", value },
    ], controller.signal);
    if (jobs.get(id) !== job) return;
    if (config.custom) {
      flushCopies();
      wake(active.id);
    }
    const streamed = !!job.progress.partial;
    Object.assign(job.progress, { reveal: reveal?.state, generating: false, partial: "" });
    set((s) => ({
      ...(s.active?.id === id && {
        ...job.progress,
        arrival: { id: value.id, at: performance.now(), streamed },
        rows: s.rows.map((row) => (row.id === value.id ? value : row)),
      }),
      latestByRoom: { ...s.latestByRoom, [value.room]: latestMessage(value) },
    }));
    await playReply(active, value, config, job, reveal);
    if (reply.memory?.trace)
      await visited(active.id, reply.memory.trace, value.id).catch(() => {});
    if (reply.warning) update({ error: reply.warning });
  } catch (e) {
    update({
      error: failure(controller.signal.aborted ? controller.signal.reason : e),
      chatRetry: { kind: "regenerate", room: id, message: message.id },
    });
  } finally {
    clearTimeout(timeout);
    finish(id, job);
  }
}

async function afterTurn(room: Room, pre: boolean) {
  const c = get().config;
  if (!c.custom) return;
  if (pre && usesStoryCompression(c)) {
    try {
      await precompress(c, room);
    } catch {
      /* A later request retries from the durable checkpoint. */
    }
  }
  wake(room.id);
}
const memoryQueue = new Set<string>();
let draining = false;
async function drainMemory() {
  if (draining) return;
  draining = true;
  try {
    while (memoryQueue.size) {
      const { rooms, config } = get();
      if (!config.custom || (!config.longMemory && !config.compress)) {
        memoryQueue.clear();
        break;
      }
      const id = [...memoryQueue].find((key) => !jobs.has(key));
      if (!id) {
        setTimeout(drainMemory, 2000);
        break;
      }
      memoryQueue.delete(id);
      const room = rooms.find((x) => x.id === id);
      if (room && !room.legacyPending) {
        // Re-arm persisted network retries after a reload without scanning idle rooms every minute.
        const state = await cursor(room.id);
        for (const task of Object.values(state.tasks ?? {}))
          scheduleRetry(room.id, task);
        if (jobs.has(id) || config !== get().config) {
          memoryQueue.add(id);
          continue;
        }
        if (config.compress && config.compressionMode === "legacy") {
          const ctrl = new AbortController();
          const unsubscribe = useApp.subscribe((s) => {
            if (s.config !== config || s.busyRooms.has(id) || !s.rooms.includes(room))
              ctrl.abort();
          });
          try {
            await prepareLegacy(
              config,
              room,
              ctrl.signal,
              async (updated) => {
                ctrl.signal.throwIfAborted();
                unsubscribe();
                await saveRoom(updated);
              },
              undefined,
              true,
            );
          } catch (e) {
            if (!ctrl.signal.aborted) report(e);
          } finally {
            unsubscribe();
          }
        }
        if (!jobs.has(id) && config === get().config)
          await runMemory(config, room).catch(report);
      }
    }
  } finally {
    draining = false;
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    flushCopies();
    void recoverInputs();
  });
  window.addEventListener("memory-wake", (event) => {
    const { config, rooms } = get();
    if (!config.custom || (!config.longMemory && !config.compress)) return;
    const id = (event as CustomEvent<string>).detail;
    if (id) memoryQueue.add(id);
    else
      for (const r of rooms)
        if (r.stamp || get().latestByRoom[r.id]) memoryQueue.add(r.id);
    void drainMemory();
  });
  window.addEventListener("pageshow", () => wake());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) wake();
  });
}
