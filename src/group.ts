import { type Room, type Message } from "./domain";

export function mentionedMembers(room: Room, text: string) {
  const members = room.members
    .filter((n) => n !== room.role)
    .sort((a, b) => b.length - a.length);
  const found = new Set<string>();
  for (const part of text.split("@").slice(1)) {
    const member = members.find((n) => part.startsWith(n));
    if (member) found.add(member);
  }
  return [...found];
}

// One run belongs to one send. Only persisted replies consume a speaking slot.
export function groupRun(room: Room, text: string) {
  const eligible = room.members.filter((n) => n !== room.role);
  const mentions = mentionedMembers(room, text);
  const spoken = new Set<string>();
  return {
    size: eligible.length,
    mentions,
    requested: () => mentions.find((n) => !spoken.has(n)),
    next(history: Message[]) {
      const previous = history.at(-1)?.speakerName ?? "";
      const start = room.mode === "round" ? eligible.indexOf(previous) + 1 : 0;
      const members = eligible
        .slice(start)
        .concat(eligible.slice(0, start))
        .filter((n) => !spoken.has(n));
      return nextSpeaker({ ...room, members }, history, Math.random, mentions);
    },
    commit(speaker: string) {
      spoken.add(speaker);
      if (spoken.size === eligible.length) {
        spoken.clear();
        mentions.length = 0;
      }
    },
  };
}

function terms(text: string) {
  const words =
    text
      .slice(-1024)
      .toLowerCase()
      .match(/[a-z0-9]+|[\u3400-\u9fff]+/g) ?? [];
  return new Set(
    words.flatMap((word) =>
      /^[a-z0-9]/.test(word)
        ? [word]
        : Array.from({ length: word.length - 1 }, (_, i) =>
            word.slice(i, i + 2),
          ),
    ),
  );
}

// Use recent contributions as evidence of topic relevance. No extra model call.
function relevantSpeaker(members: string[], history: Message[], room: Room) {
  const recent = history.slice(-16).reverse();
  const cue = recent[0]?.text || room.topic || "";
  const query = terms(cue);
  function score(name: string) {
    const distance = recent.findIndex((m) => m.speakerName === name);
    const contribution = recent.slice(1).find((m) => m.speakerName === name);
    const overlap = [...terms(contribution?.text ?? "")].filter((t) =>
      query.has(t),
    );
    const freshness = distance < 0 ? 1 : Math.min(distance / 4, 1);
    return (
      (cue.includes(name) ? 2 : 0) +
      Math.min(overlap.length, 3) * 0.35 +
      freshness * 0.4 +
      (room.weights?.[name] ?? 50) / 200
    );
  }
  return members
    .map((name) => ({ name, score: score(name) }))
    .sort((a, b) => b.score - a.score)[0].name;
}

export function nextSpeaker(
  room: Room,
  history: Message[],
  random = Math.random,
  requests?: string[],
) {
  const members = room.members.filter((n) => n !== room.role);
  if (!members.length) throw Error("没有可发言的群成员");
  const last = history.at(-1);
  if (room.mode === "assign")
    return members.includes(room.target) ? room.target : members[0];
  const mentions =
    requests ?? mentionedMembers(room, last?.side === "mine" ? last.text : "");
  const requested = mentions.find((name) => members.includes(name));
  if (requested) return requested;
  const previous =
    [...history].reverse().find((m) => m.side === "other")?.speakerName || "";
  if (room.mode === "round")
    return members[(members.indexOf(previous) + 1) % members.length];
  if (room.mode === "smart" && last?.side === "mine")
    return relevantSpeaker(members, history, room);
  const candidates = members.filter(
    (n) => members.length === 1 || n !== previous,
  );
  if (room.mode === "smart") return relevantSpeaker(candidates, history, room);
  const weight = (name: string) => room.weights?.[name] ?? 50;
  let draw = random() * candidates.reduce((sum, name) => sum + weight(name), 0);
  return candidates.find((n) => (draw -= weight(n)) < 0) || candidates[0];
}
