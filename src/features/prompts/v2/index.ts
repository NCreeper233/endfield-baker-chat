import type { Config, Message, Room } from "../../../domain";
import { builtInPrompt, groupIdentity } from "../index";
import boundary from "../v2-rules/boundary.txt?raw";
import world from "../v2-rules/world.txt?raw";
import normal from "../v2-rules/normal.txt?raw";
import normalJson from "../v2-rules/normal-json.txt?raw";
import immersive from "../v2-rules/immersive.txt?raw";
import tailNormal from "../v2-rules/tail-normal.txt?raw";
import tailImmersive from "../v2-rules/tail-immersive.txt?raw";
import jsonActions from "../v2-rules/json-actions.txt?raw";
import jsonDialogue from "../v2-rules/json-dialogue.txt?raw";

export const modernRules = {
  boundary: boundary.trim(),
  world: world.trim(),
  normal: normal.trim(),
  immersive: immersive.trim(),
  tailNormal: tailNormal.trim(),
  tailImmersive: tailImmersive.trim(),
};

export async function newRolePrompt(name: string) {
  const role = await builtInPrompt(name);
  return role.split("### 回复风格规则", 1)[0].replace(/\r\n/g, "\n").trim();
}

export function outputRules(actions: boolean) {
  return (actions ? jsonActions : jsonDialogue).trim();
}

function groupRules(text: string) {
  return text
    .replace("正文里用“管理员”称呼玩家，不用“你”“用户”“玩家”指代对方", "按实际身份称呼群成员，不用“用户”“玩家”指代对方")
    .replace(/对方是【管理员】。[^\n]*/g, "按当前回应对象的身份和角色关系称呼，不混淆群成员。")
    .replace(/玩家只用“管理员”[^\n]*/g, "角色自称、性别和对各成员的称呼保持设定。")
    .replace(/对话里始终有对方在。回话时称管理员[^\n]*/g, "回应具体发言人，结合上下文分辨称呼和指代。")
    .replace("管理员，早上好！", "早上好！")
    .replaceAll("管理员", "对方");
}

export function modernSegments(persona: string, c: Pick<Config, "newActions" | "newPlainText">, group = false) {
  const normalStyle = c.newPlainText ? modernRules.normal : normalJson.trim();
  const style = c.newActions ? normalStyle : modernRules.immersive;
  let tail = c.newActions ? modernRules.tailNormal : modernRules.tailImmersive;
  if (!c.newPlainText) {
    tail = tail
      .replace("只输出纯文本，不用 Markdown。台词不加引号。", "台词内容不用 Markdown，不额外加引号。")
      .replace("动作写在话后面，放全角括号里", "动作单独写入 scenario，不放进台词");
    tail += "\n\n" + outputRules(c.newActions);
  }
  return group
    ? { role: [persona.replaceAll("玩家/管理员", "管理员"), groupIdentity, groupRules(style)].join("\n\n"), tail: groupRules(tail) }
    : { role: persona + "\n\n" + style, tail };
}

type TextPart = { type: "text"; text: string };
type ImagePart = { type: "image_url"; image_url: { url: string } };
export type ModelMessage = {
  role: "system" | "user" | "assistant";
  content: string | (TextPart | ImagePart)[];
};

function label(message: Message, room: Room) {
  return (
    message.speakerName ||
    (message.side === "mine"
      ? room.role === "admin"
        ? "管理员"
        : room.role === "observer" ? "旁观者" : room.role
      : room.members.length
        ? "群成员"
        : room.name)
  );
}

function groupContext(room: Room, speaker: string) {
  const identity = room.role === "observer"
    ? "玩家正在旁观，不参与发言。"
    : `玩家扮演「${room.role === "admin" ? "管理员" : room.role}」。`;
  return [
    `【群聊场景】这是「${room.name}」群，成员：${room.members.join("、")}。${identity}`,
    "群聊中根据实际发言人和玩家身份理解对话，单聊规则中对管理员的称呼只适用于管理员。只写当前角色自己的发言。",
    `本轮由「${speaker}」发言，不添加姓名前缀。`,
    room.topic && "【当前话题】" + room.topic,
  ].filter(Boolean).join("\n");
}

export async function newPromptMessages(
  c: Config,
  room: Room,
  speaker: string,
  history: Message[],
  input: Message | undefined,
  time: string,
  memory = "",
): Promise<ModelMessage[]> {
  const persona = await newRolePrompt(speaker);
  if (!persona) throw Error(`「${speaker}」缺少角色提示词。`);
  const group = room.members.length > 0;
  const { role, tail } = modernSegments(persona, c, group);
  const worldText = group
    ? modernRules.world.replace(/^2\. 用户身份铁律：[^\n]*\n/m, "") + "\n\n" + groupContext(room, speaker)
    : modernRules.world;
  const messages: ModelMessage[] = [
    { role: "system", content: group ? groupRules(modernRules.boundary) : modernRules.boundary },
    { role: "system", content: worldText },
    { role: "system", content: role },
    { role: "system", content: tail },
  ];
  if (time) messages.push({ role: "user", content: "【当前时间】" + time });
  if (memory) messages.push({ role: "user", content: memory });
  const recent = history.filter((message) => message.id !== input?.id);
  if (input) recent.push(input);
  for (const message of recent) {
    const currentImage = message.id === input?.id ? message.image : undefined;
    const text = (group ? label(message, room) + "：" : "") + message.text +
      (message.image && !currentImage ? " [图片]" : "");
    messages.push({
      role: message.side === "other" && (!group || label(message, room) === speaker)
        ? "assistant"
        : "user",
      content: currentImage
        ? [
            { type: "text", text },
            { type: "image_url", image_url: { url: currentImage } },
          ]
        : text,
    });
  }
  if (!input) messages.push({ role: "user", content: group ? `现在轮到「${speaker}」发言。` : "请继续。" });
  return messages;
}
