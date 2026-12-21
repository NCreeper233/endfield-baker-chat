import type { Config, Message } from "../../domain";
import { segments } from "./segments";
import { replyText } from "../prompts/v2/reply";

type Part = { text: string; centered: boolean };
export type ReplyReveal = {
  id: string;
  room: string;
  shown: number;
  typing: boolean;
  at?: number;
  speaker?: string;
};

// Imported or older records can contain stale bubble metadata. The original
// message body must remain visible even when that metadata no longer matches.
function matchingReply(message: Message): Message["structuredReply"] {
  const reply = message.structuredReply;
  return reply && replyText(reply) === message.text ? reply : undefined;
}

export function centersLegacy(message: Message, config: Config) {
  return (
    !message.singleBubble &&
    !matchingReply(message) &&
    !message.image &&
    (message.side === "mine"
      ? config.ownActions
      : (config.newPrompt || !config.immersive) && config.actionStyle !== "off")
  );
}

export function messageParts(message: Message, config: Config): Part[] {
  const reply = matchingReply(message);
  if (reply)
    return [
      ...("scenario" in reply && reply.scenario
        ? [{ text: reply.scenario, centered: true }]
        : []),
      ...reply.bubbles.map(({ text }) => ({ text, centered: false })),
    ];
  if (message.singleBubble || message.image)
    return [{ text: message.text, centered: false }];
  return segments(
    message.text,
    config.smartSplit,
    centersLegacy(message, config),
    message.side === "mine",
  );
}

export function withoutMessagePart(
  message: Message,
  config: Config,
  index: number,
) {
  const reply = matchingReply(message);
  if (reply) {
    const scenario = "scenario" in reply ? reply.scenario : undefined;
    const bubbles = reply.bubbles.filter(
      (_, i) => i !== index - Number(!!scenario),
    );
    const kept = scenario && index !== 0 ? { scenario, bubbles } : { bubbles };
    if (!("scenario" in kept) && !bubbles.length) return undefined;
    return { ...message, structuredReply: kept, text: replyText(kept) };
  }
  if (message.singleBubble || message.image || message.topic || message.summary)
    return undefined;
  const part = segments(
    message.text,
    config.smartSplit,
    centersLegacy(message, config),
    message.side === "mine",
  )[index];
  if (!part) return undefined;
  const text = (
    message.text.slice(0, part.start) + message.text.slice(part.end)
  ).trim();
  return text ? { ...message, text, structuredReply: undefined } : undefined;
}

export function dialoguePreview(part: Part) {
  if (part.centered) return "";
  return segments(part.text, false, true, false)
    .filter((segment) => !segment.centered)
    .map((segment) => segment.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export function makeReveal(message: Message, config: Config) {
  const parts = messageParts(message, config);
  if (
    parts.length < 2 ||
    document.hidden ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return undefined;
  return {
    parts,
    interval: config.bubbleInterval,
    state: {
      id: message.id,
      room: message.room,
      shown: 1,
      typing: false,
      speaker: message.speakerName,
    },
  };
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted || document.hidden) {
      resolve();
      return;
    }
    const finished = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finished);
      document.removeEventListener("visibilitychange", finished);
      resolve();
    };
    const timer = setTimeout(finished, ms);
    signal.addEventListener("abort", finished, { once: true });
    document.addEventListener("visibilitychange", finished, { once: true });
  });
}

export async function revealReply(
  reveal: ReturnType<typeof makeReveal>,
  signal: AbortSignal,
  publish: (state: ReplyReveal | undefined) => void,
) {
  if (!reveal) return;
  const { parts, state, interval } = reveal;
  const gap = Math.min(interval, 30000 / (parts.length - 1));
  try {
    for (let i = 1; i < parts.length; i++) {
      const typing = parts[i].centered ? 0 : Math.round(gap * 0.6);
      await wait(gap - typing, signal);
      if (signal.aborted || document.hidden) return;
      if (typing) {
        publish({ ...state, shown: i, typing: true });
        await wait(typing, signal);
        if (signal.aborted || document.hidden) return;
      }
      publish({ ...state, shown: i + 1, typing: false, at: performance.now() });
    }
    await wait(200, signal);
  } finally {
    publish(undefined);
  }
}
