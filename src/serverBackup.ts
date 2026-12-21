import { z } from "zod";
import { slug, type Room } from "./domain";
import { replyText, structuredReply } from "./features/prompts/v2/reply";
import { scene } from "./features/memory/model";

const natural = z.number().int().nonnegative();
const text = z.string().min(1).max(2500);
const unit = z.number().min(0).max(1);
const atom = z.object({
  type: z.enum([
    "episodic",
    "factual",
    "relational",
    "preference",
    "planned",
    "unknown",
  ]),
  subject: text,
  predicate: text,
  value: text,
  profile: z.boolean(),
  hit_seqs: z.array(natural.positive()).max(10).optional(),
  operation: z.enum(["set", "append", "cancel", "complete"]),
  evidence: z.array(text).min(1).max(120),
  confidence: unit,
  importance: unit,
  entities: z.array(text).max(32),
  expires: z.iso.datetime({ offset: true }).nullable(),
  eventTime: z.iso.datetime({ offset: true }).nullable(),
});
const message = z.object({
  side: z.enum(["user", "assistant", "system"]),
  text: z.string().max(100000),
  speakerName: z.string().nullish(),
  stamp: natural.nullish(),
  tokens: natural.nullish(),
  image: z
    .string()
    .regex(/^data:image\/(jpeg|png|gif|webp);base64,/)
    .nullish(),
  structuredReply: structuredReply.nullish(),
  singleBubble: z.boolean().optional(),
  roundId: z.string().nullish(),
  forgotten: z.boolean(),
  eligible: z.boolean(),
});
export const storyCheckpoint = z.object({
  through: natural.positive(),
  story: scene,
});
export const serverBackup = z
  .object({
    version: z.literal(1),
    enabled: z.boolean(),
    floor: natural,
    cursor: natural,
    story: scene.nullable(),
    checkpoint: storyCheckpoint.nullish(),
    summary: z
      .object({
        text: z.string().min(1).max(10000),
        through: natural.positive(),
      })
      .nullish(),
    members: z.array(z.string()),
    character: z.string(),
    messages: z.array(message).max(50000),
    items: z.array(
      z.object({
        data: atom,
        created: z.number().nonnegative(),
        last_hit: z.number().nonnegative(),
        hits: natural,
        pinned: z.boolean(),
        status: z.enum(["active", "superseded"]),
      }),
    ),
  })
  .refine(
    (b) =>
      b.floor <= b.cursor &&
      (!b.checkpoint || b.checkpoint.through <= b.messages.length) &&
      (!b.summary || b.summary.through <= b.messages.length) &&
      b.cursor <= b.messages.length &&
      b.messages.every(
        (m) =>
          !m.structuredReply ||
          (m.side === "assistant" && replyText(m.structuredReply) === m.text),
      ) &&
      b.items.every((a) =>
        a.data.evidence.every(
          (id) =>
            /^[1-9]\d*$/.test(id) &&
            b.messages[Number(id) - 1]?.forgotten === false,
        ),
      ),
    "云端记忆的来源、游标或气泡无效",
  );
export type ServerBackup = z.infer<typeof serverBackup>;
export function checkRoom(room: Room, b: ServerBackup) {
  if (
    JSON.stringify(room.members.map(slug)) !== JSON.stringify(b.members) ||
    b.character !== (room.members.length ? "" : slug(room.name))
  )
    throw Error("云端记忆归属不匹配，已中止");
}
