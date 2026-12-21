import { z } from "zod";
import { names, type Config } from "./domain";

const object = z.record(z.string(), z.unknown());
const decode = (value: unknown) =>
  typeof value === "string" ? JSON.parse(value) : value;

function message(m: Record<string, unknown>) {
  const side =
    m.role === "user" || m.side === "user"
      ? "mine"
      : m.role === "assistant" || m.side === "assistant"
        ? "other"
        : (m.side ?? "other");
  return {
    ...m,
    side,
    text: m.text ?? m.content ?? "",
    tokens: m.tokens ?? m.completionTokens,
    image: m.image || undefined,
  };
}

function normalizeCard(raw: unknown, index: number) {
  const card = object.parse(decode(raw));
  const nested =
    card.group ?? card.groupConfig ?? card.groupInfo ?? card.groupMeta;
  const g = { ...card, ...object.safeParse(nested).data };
  const children = z
    .array(object)
    .parse(card.conversations ?? card.subs ?? card.children);
  const conversations = children.map((c, i) => ({
    ...c,
    name: c.name || card.name || `干员${index + 1}-会话${i + 1}`,
    messages: z
      .array(object)
      .parse(c.messages ?? c.items ?? [])
      .map(message),
    contextHistory:
      c.contextHistory == null
        ? undefined
        : z.array(object).parse(c.contextHistory).map(message),
  }));
  const explicit =
    g.members ??
    g.groupMembers ??
    g.group_members ??
    g.memberNames ??
    g.memberList;
  let members = [
    ...new Set(
      z
        .array(z.string())
        .parse(explicit ?? [])
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ];
  const rows: Record<string, unknown>[] = conversations.flatMap((c) => c.messages);
  const topics = rows.filter((m) => m.topic);
  const actors = (side: string) => [
    ...new Set(
      rows.flatMap((m) =>
        !m.topic &&
        m.side === side &&
        typeof m.speakerName === "string" &&
        m.speakerName.trim()
          ? [m.speakerName.trim()]
          : [],
      ),
    ),
  ];
  const played = actors("mine").filter((n) => n !== "管理员");
  if (!members.length && !conversations.some((c) => "memory" in c)) {
    const speakers = actors("other");
    const title =
      String(conversations[0]?.name)
        .match(/^(.*?)(?:等\d+人)?的群聊$/)?.[1]
        .split(/[、和]/) ?? [];
    const named = title.every((n) => names.includes(n)) ? title : [];
    if (speakers.length >= 2 || topics.length || named.length >= 2) {
      const inferred = [...new Set([...named, ...speakers, ...played])];
      if (inferred.length >= 2) members = inferred;
    }
  }
  return {
    ...card,
    conversations,
    members,
    myRole:
      g.myRole ??
      g.role ??
      (members.length
        ? (played[0] ?? (topics.length ? "observer" : undefined))
        : undefined),
    speakMode: g.speakMode ?? g.mode,
    assignTarget: g.assignTarget ?? g.target,
    groupTopic: g.groupTopic ?? g.topic ?? topics.at(-1)?.text,
    groupRunning: g.groupRunning ?? g.running,
  };
}

export function readProject(raw: unknown) {
  const outer = object.safeParse(raw).data;
  const root = decode(
    outer?.cards == null && outer?.data != null ? outer.data : raw,
  );
  const meta = object.safeParse(root).data ?? {};
  let cards = decode(
    meta.cards ?? meta.characterCards ?? meta.characters ?? root,
  );
  if (meta.cardsV2 != null) {
    const { slots } = z
      .object({ slots: z.array(z.number().int().nonnegative()) })
      .parse(decode(meta.cardsV2));
    if (new Set(slots).size !== slots.length) throw Error("分片索引重复");
    const shards = slots.map((n) => object.parse(decode(meta["card:" + n])));
    // A legacy full snapshot may coexist with newer shards. Preserve divergent branches separately.
    const known = new Set(shards.map((c) => JSON.stringify(c)));
    cards = [
      ...shards,
      ...(Array.isArray(cards)
        ? cards.filter((c) => !known.has(JSON.stringify(c)))
        : []),
    ];
  }
  const list = z.array(object).min(1).parse(cards).map(normalizeCard);
  return { cards: list, config: readPreferences(meta) };
}

function readPreferences(meta: Record<string, unknown>) {
  const c: Partial<Config> = {};
  const s = object.safeParse(meta.settings).data ?? {};
  const gender = meta.myGender ?? meta.gender;
  if (typeof meta.isFemale === "boolean") c.alternateAdmin = meta.isFemale;
  else if (gender != null)
    c.alternateAdmin = ["female", "f", 1, true].includes(gender as string);
  const strip = Number(meta.stripVariantIndex ?? meta.stripVariant);
  if (Number.isInteger(strip)) c.strip = ((strip % 3) + 3) % 3;
  for (const [key, value] of Object.entries({
    think: s.thinkEnabled,
    immersive: s.immersiveMode,
    smartSplit: s.smartSplit,
    stream: s.sseStreaming,
    recommend: s.choicesEnabled,
    ownActions: s.centerMyBracket,
    largeInput: s.newInputPanel,
    preferColor: s.bracketColor,
  }))
    if (typeof value === "boolean") Object.assign(c, { [key]: value });
  if (typeof s.bracketCenter === "boolean")
    c.actionStyle = s.bracketCenter
      ? s.bracketColor
        ? "color"
        : "mono"
      : "off";
  if (typeof s.systemPromptOverride === "string")
    c.prompt = s.systemPromptOverride;
  if (typeof s.worldView === "string") c.world = s.worldView;
  const prompts = meta.promptOverrides ?? s.promptOverrides;
  if (prompts) c.prompts = z.record(z.string(), z.string()).parse(prompts);
  return {
    ...c,
    ...z
      .object({
        newRolePrompts: z.record(z.string(), z.string()).optional(),
        newWorld: z.string().optional(),
        newRules: z.string().optional(),
        adminImpression: z.string().optional(),
        legacyJson: z.boolean().optional(),
        newActions: z.boolean().optional(),
        newPlainText: z.boolean().optional(),
        legacyTime: z.boolean().optional(),
        time: z.boolean().optional(),
        newPrompt: z.boolean().optional(),
        compressionMode: z.enum(["story", "legacy"]).optional(),
        serverCompressionMode: z.enum(["story", "legacy"]).optional(),
        serverCompress: z.boolean().optional(),
        pinnedCharacters: z.array(z.string()).optional(),
        openNewConversation: z.boolean().optional(),
        compress: z.boolean().optional(),
        preThreshold: z.number().int().min(20).max(94).optional(),
        hardThreshold: z.number().int().min(21).max(95).optional(),
        reserveRounds: z.number().int().min(1).max(30).optional(),
        threshold: z.number().int().min(10).max(95).optional(),
        summarySize: z.number().int().min(100).max(2000).optional(),
      })
      .parse(s),
  };
}

export function preferences(c: Config) {
  return {
    myGender: c.alternateAdmin ? "female" : "male",
    stripVariantIndex: c.strip,
    promptOverrides: c.prompts,
    settings: {
      thinkEnabled: c.think,
      immersiveMode: c.immersive,
      smartSplit: c.smartSplit,
      sseStreaming: c.stream,
      choicesEnabled: c.recommend,
      centerMyBracket: c.ownActions,
      newInputPanel: c.largeInput,
      bracketColor: c.actionStyle === "color",
      bracketCenter: c.actionStyle !== "off",
      systemPromptOverride: c.prompt,
      worldView: c.world,
      newRolePrompts: c.newRolePrompts,
      newWorld: c.newWorld,
      newRules: c.newRules,
      adminImpression: c.adminImpression,
      legacyJson: c.legacyJson,
      newActions: c.newActions,
      newPlainText: c.newPlainText,
      newPrompt: c.newPrompt,
      compressionMode: c.compressionMode,
      serverCompressionMode: c.serverCompressionMode,
      serverCompress: c.serverCompress,
      pinnedCharacters: c.pinnedCharacters,
      openNewConversation: c.openNewConversation,
      compress: c.compress,
      preThreshold: c.preThreshold,
      hardThreshold: c.hardThreshold,
      reserveRounds: c.reserveRounds,
      threshold: c.threshold,
      summarySize: c.summarySize,
      legacyTime: c.legacyTime,
      time: c.time,
    },
  };
}
