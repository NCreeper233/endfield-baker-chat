import type { Config, Message, Room } from "../../domain";
import { messageParts } from "./reveal";

type Speaker = { side: Message["side"]; name: string };
type PreviousLine = {
  speaker?: Speaker;
  spacing: "first" | "cross" | "normal";
};

export function speakerFor(message: Message, room: Room): Speaker {
  const name =
    message.side === "mine"
      ? (room.members.length && message.speakerName) ||
        (room.role && room.role !== "admin" && room.role !== "observer"
          ? room.role
          : "管理员")
      : message.speakerName || room.name;
  return { side: message.side, name };
}

export function previousLine(
  rows: Message[],
  end: number,
  room: Room,
  config: Config,
  shown?: number,
): PreviousLine {
  const message = rows[end - 1];
  if (!message) return { spacing: "first" };
  if (message.topic || message.summary) return { spacing: "cross" };
  const parts = messageParts(message, config).slice(0, shown);
  if (!parts.length || parts.at(-1)?.centered) return { spacing: "cross" };
  return { speaker: speakerFor(message, room), spacing: "normal" };
}

export function bubblePlacement(previous: PreviousLine, speaker: Speaker) {
  const sameSide = previous.speaker?.side === speaker.side;
  const sameSpeaker = sameSide && previous.speaker?.name === speaker.name;
  const separation =
    previous.spacing !== "normal"
      ? previous.spacing
      : sameSpeaker
        ? "same"
        : sameSide
          ? "speaker"
          : "cross";
  return { avatar: !sameSpeaker, separation };
}
