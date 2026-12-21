import { randomId } from "./id";
import type { StructuredReply } from "./features/prompts/v2/reply";
import catalog from "./catalog.json";
export const names = Object.keys(catalog);
export const slug = (name: string) =>
  catalog[name as keyof typeof catalog] ?? name;
export const avatar = (name: string) =>
  "./avatars/" +
  encodeURIComponent(
    name === "管理员" ? "管理员_男" : names.includes(name) ? name : "管理员_女",
  ) +
  ".webp";
export type Room = {
  displayTitle?: string;
  favorite?: boolean;
  titleVersion?: string;
  favoriteVersion?: string;
  legacyPending?: boolean;
  placeholder?: boolean;
  alternateAdmin?: boolean;
  avatarRevision?: number;
  alternateOtherAdmin?: boolean;
  otherAvatarRevision?: number;
  id: string;
  name: string;
  members: string[];
  created?: number;
  stamp: number;
  mode: string;
  role: string;
  target: string;
  summary?: { text: string; through: number; source: string };
  started?: boolean;
  paused?: boolean;
  serverMemory?: boolean;
  serverBackup?: import("./serverBackup").ServerBackup;
  importKey?: string;
  topic?: string;
  pending?: Message[];
  delivery?: { host: string; username: string; inputs: Message[] };
  mirror?: { host: string; username: string; space: string };
  owner?: { host: string; username: string };
  weights?: Record<string, number>;
  contextAfter?: number;
  remote?: string;
  origin?: string;
  retired?: { origin: string; remote: string }[];
  restoreHistory?: { revision: string; before?: string[] };
};
export type Message = {
  id: string;
  roundId?: string;
  customOnly?: boolean;
  cloudKey?: string;
  cloudRevision?: number;
  room: string;
  side: "mine" | "other";
  summary?: boolean;
  autoMemory?: boolean;
  text: string;
  stamp: number;
  image?: string;
  topic?: boolean;
  speakerName?: string;
  tokens?: number;
  structuredReply?: StructuredReply;
  // Only v2 plain text opts out of legacy splitting. Unmarked history stays splittable.
  singleBubble?: boolean;
};
// Older single chats paired the user message with the first reply only.
export function assignRounds(rows: Message[], group: boolean) {
  let round: string | undefined;
  for (const message of rows) {
    if (message.side === "mine") round = message.id;
    message.roundId ??= round ?? message.id;
    if (!group && message.side === "other") round = undefined;
  }
}
export const makeRoom = (name: string, members: string[] = []): Room => ({
  id: randomId(),
  name,
  members,
  created: Date.now(),
  stamp: 0,
  mode: "weighted",
  role: "admin",
  target: "",
});
export type ListSettings = {
  pinnedCharacters: string[];
  openNewConversation: boolean;
  listVersions: Record<string, string>;
};
export const defaults = {
  id: "config",
  base: "",
  backupBase: "",
  alternateRoute: false,
  cloudSource: "",
  cloudLoginPending: false,
  ignoredBindings: [] as string[],
  pinnedCharacters: [] as string[],
  openNewConversation: true,
  listVersions: {} as Record<string, string>,
  listScope: "",
  savedLists: {} as Record<string, ListSettings>,
  custom: false,
  url: "",
  model: "",
  prompt: "",
  stream: true,
  think: false,
  time: true,
  immersive: false,
  scale: 16,
  bubbleInterval: 1500,
  strip: 0,
  temperature: 1,
  maxTokens: 2048,
  usage: false,
  recommend: true,
  compress: false,
  serverCompress: false,
  compressionMode: "story" as "legacy" | "story",
  serverCompressionMode: "story" as "legacy" | "story",
  longMemory: false,
  serverLongMemory: false,
  autoReflect: true,
  reflectRounds: 10,
  semantic: true,
  serverVectors: true,
  graph: true,
  profiles: true,
  decay: true,
  traceQuery: false,
  recallCount: 5,
  minSimilarity: 0.45,
  vectorUrl: "https://api.siliconflow.cn/v1",
  vectorModel: "BAAI/bge-m3",
  reflectionMode: null as "follow" | "custom" | null,
  reflectionModel: "",
  reflectionUrl: "",
  reflectionWindow: 0,
  reserveRounds: 6,
  preThreshold: 65,
  hardThreshold: 80,
  windowSize: 32768,
  threshold: 75,
  summarySize: 500,
  largeInput: true,
  ownActions: false,
  smartSplit: true,
  preferColor: false,
  legacyJson: false,
  speechReview: false,
  reviewLimit: 3,
  legacyTime: true,
  newPrompt: false,
  newActions: true,
  newPlainText: true,
  newRolePrompts: {} as Record<string, string>,
  newWorld: undefined as string | undefined,
  adminImpression: undefined as string | undefined,
  newRules: undefined as string | undefined,
  world: "",
  prompts: {} as Record<string, string>,
  alternateAdmin: false,
  announcementDismissedRevision: 0,
  clientVersionSnoozedRevision: 0,
  style: true,
  actionStyle: "off",
};
export type Config = typeof defaults;
export function thresholds(c: Partial<Config>, movingHard = false) {
  const clamp = (
    v: number | undefined,
    fallback: number,
    lo: number,
    hi: number,
  ) =>
    Math.min(hi, Math.max(lo, Number.isFinite(v) ? Math.round(v!) : fallback));
  let preThreshold = clamp(c.preThreshold, 65, 20, 94);
  let hardThreshold = clamp(c.hardThreshold, 80, 21, 95);
  if (movingHard) preThreshold = Math.min(preThreshold, hardThreshold - 1);
  else hardThreshold = Math.max(hardThreshold, preThreshold + 1);
  return { preThreshold, hardThreshold };
}
export function usesStoryCompression(c: Config) {
  return c.custom && c.compress && c.compressionMode === "story";
}
export function hasLongMemory(c: Config) {
  return c.custom && c.longMemory;
}
export function usesCustomReflection(c: Config) {
  // Older settings stored overrides without a mode.
  return (
    (c.reflectionMode ??
      (c.reflectionModel.trim() || c.reflectionUrl.trim()
        ? "custom"
        : "follow")) === "custom"
  );
}
export function failure(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
