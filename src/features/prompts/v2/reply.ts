import { z } from "zod";

const bubble = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .refine((s) => !/[\r\n]/.test(s)),
});

export const dialogueReply = z.strictObject({
  bubbles: z.array(bubble).min(1).max(6),
});
export const scenarioReply = z.strictObject({
  scenario: z.string().trim().max(240),
  bubbles: z.array(bubble).max(6),
}).refine((reply) => !!reply.scenario || reply.bubbles.length > 0);
export const structuredReply = z.union([dialogueReply, scenarioReply]);

const modelBubble = z.union([
  bubble,
  z
    .string()
    .transform((text) => ({ text }))
    .pipe(bubble),
]);
const modelBubbles = z.array(modelBubble).min(1).max(6);
const modelDialogue = z.strictObject({ bubbles: modelBubbles });
const modelScenario = z.strictObject({
  scenario: z
    .string()
    .trim()
    .max(240)
    .refine((text) => !/[\r\n]/.test(text)),
  bubbles: modelBubbles,
});

export type StructuredReply = z.infer<typeof structuredReply>;

export function parseReply(
  raw: string,
  actions: boolean,
): StructuredReply | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    const result = (actions ? modelScenario : modelDialogue).safeParse(value);
    if (!result.success) return undefined;
    return /[()（）]/.test(replyText(result.data)) ? undefined : result.data;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export function replyText(reply: StructuredReply) {
  const scenario = "scenario" in reply && reply.scenario ? [reply.scenario] : [];
  return [...scenario, ...reply.bubbles.map(({ text }) => text)].join("\n");
}
