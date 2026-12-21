import type { Config, Room } from "../../domain";
import system from "./system.md?raw";
import style from "./response-style.md?raw";
import immersive from "./immersive.md?raw";
import summary from "./summary.md?raw";

const files = import.meta.glob<string>("./characters/*.md", {
  query: "?raw",
  import: "default",
});

export async function builtInPrompt(name: string) {
  const load = files[`./characters/${name}.md`];
  return load ? (await load()).trim() : "";
}

export async function characterPrompt(c: Config, name: string) {
  return c.prompts[name]?.trim() || builtInPrompt(name);
}

export const groupIdentity = "【群聊身份】以每条消息的发言人和实际回应对象为准。角色档案、示例、画像中的管理员专属称呼、关系和经历只属于管理员，不能套给其他成员。按角色间的关系称呼对方，不要求每轮点名。旁观者不发言，不替任何其他成员说话或行动。";

export async function styledPrompt(c: Config, speaker: string, group = false) {
  const role = await characterPrompt(c, speaker);
  const marker = "### 回复风格规则";
  const separator = role.indexOf(marker);
  const prompt = c.immersive
    ? [
        separator < 0 ? role : role.slice(0, separator).trimEnd(),
        immersive.trim(),
      ]
    : [role, separator < 0 ? style.trim() : ""];
  const length = ["埃特拉", "狼卫", "卡契尔"].some((name) =>
    speaker.includes(name),
  )
    ? "15~60 字(一两句话,能一句说清就不用第二句)"
    : "60~220 字(两到四句话)";
  const text = prompt
    .filter(Boolean)
    .join("\n\n")
    .replaceAll("{LENGTH_TARGET}", length);
  return group ? text.replaceAll("玩家/管理员", "管理员") : text;
}

export function chatSystem(c: Config, room: Room) {
  const sections = [
    room.members.length
      ? system.trim().replace(/^用户身份铁律：[^\n]*\n/m, "")
      : system.trim(),
    c.adminImpression?.trim() && "【管理员印象】\n" + c.adminImpression.trim(),
    c.world.trim() && "【世界观背景】\n" + c.world.trim(),
    c.prompt.trim(),
  ];
  if (room.members.length) {
    const identity =
      room.role === "observer"
        ? "玩家正在旁观，不参与对话。"
        : `玩家扮演「${room.role === "admin" ? "管理员" : room.role}」，由玩家输入该角色的发言。`;
    sections.push(
      `【群聊场景】这是「${room.name}」群，成员：${room.members.join("、")}。${identity}`,
      groupIdentity,
      "只输出当前角色的发言。像群聊一样简短、口语化，可点名回应。接续最近的对话，遵守与其他成员的关系，不代替别人发言。",
    );
  }
  return sections.filter(Boolean).join("\n\n");
}

export function summarySystem(size: number) {
  return summary
    .trim()
    .replaceAll("{memory_chars}", String(Math.floor(size * 0.5)))
    .replaceAll("{plot_chars}", String(Math.max(80, Math.floor(size * 0.4))))
    .replaceAll("{state_chars}", String(Math.max(60, Math.floor(size * 0.1))))
    .replaceAll("{char_limit}", String(size));
}
