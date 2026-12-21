import type { Config, Message, Room } from "../domain";
import { dialoguePreview, messageParts } from "../features/chat/reveal";

const port = typeof window === "undefined" ? undefined : window.BakerReplies;
export const androidReplies = !!port;
let status = { enabled: true, allowed: true, interval: 3000 };
const listeners = new Set<() => void>();
export const replyStatus = () => status;
export function watchReplies(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function post(data: object) {
  try {
    port?.postMessage(JSON.stringify(data));
  } catch {
    return;
  }
}

export function connectReplies(open: (id: string) => void) {
  if (!port) return;
  port.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.room) open(message.room);
    if (typeof message.enabled === "boolean") {
      status = { enabled: message.enabled, allowed: message.allowed, interval: message.interval ?? 3000 };
      listeners.forEach((listener) => listener());
    }
  };
  post({ action: "ready" });
  return () => { port.onmessage = null; };
}

export function configureReplies(enabled: boolean) {
  post({ action: "configure", enabled });
}

export function setReplyInterval(interval: number) {
  status = { ...status, interval };
  listeners.forEach((listener) => listener());
  post({ action: "interval", interval });
}

export function setWaiting(count: number) {
  post({ action: "waiting", count });
}

export function resetReplies() {
  post({ action: "reset" });
}

export function viewReplies(room?: string) {
  post({ action: "view", room: room ?? "" });
}

export function notifyReply(
  room: Room, message: Message, config: Config, active?: string,
  from = 0, until?: number, existing?: ReturnType<typeof messageParts>,
) {
  if (!port || !status.enabled) return;
  const speaker = message.speakerName || room.name;
  const parts = existing ?? messageParts(message, config);
  for (let i = from; i < (until ?? parts.length); i++) {
    const text = dialoguePreview(parts[i]);
    if (!text) continue;
    post({
      action: "reply",
      room: room.id,
      tag: message.id + ":" + i,
      visible: active === room.id && !document.hidden,
      title: room.members.length ? room.name : speaker,
      text: (room.members.length ? speaker + "：" : "") + text.slice(0, 400),
      avatar: speaker === "管理员" ? (room.alternateOtherAdmin ? "管理员_女" : "管理员_男") : speaker,
    });
  }
}
