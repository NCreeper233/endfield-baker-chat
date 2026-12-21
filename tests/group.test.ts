import { expect, it } from "vitest";
import { defaults, makeRoom } from "../src/domain";
import { chatSystem } from "../src/features/prompts";
import { newPromptMessages } from "../src/features/prompts/v2";
import { groupRun, nextSpeaker } from "../src/group";

it("群聊扮演小刻时保留管理员的背景，按发言人称呼", async () => {
  const room = { ...makeRoom("群", ["陈千语", "小刻", "管理员"]), role: "小刻" };
  expect(chatSystem(defaults, room)).not.toContain("用户身份铁律");
  for (const newActions of [false, true]) {
    for (const newPlainText of [false, true]) {
      const messages = await newPromptMessages(
        { ...defaults, newActions, newPlainText }, room, "陈千语", [],
        { id: "1", room: room.id, side: "mine", stamp: 1, text: "你好" }, "",
      );
      expect(messages[0].content).not.toContain("管理员");
      expect(messages[1].content).toContain("玩家扮演「小刻」");
      expect(messages[2].content).toContain("对管理员");
      expect(messages[2].content).not.toMatch(/玩家\/管理员|回话时称管理员|对方是【管理员】/);
      expect(messages.at(-1)?.content).toBe("小刻：你好");
    }
  }
});
it("轮转、权重、指定发言", () => {
  const room = { ...makeRoom("群", ["甲", "乙"]), weights: { 甲: 1, 乙: 99 } };
  expect(nextSpeaker(room, [], () => 0.1)).toBe("乙");
  expect(nextSpeaker({ ...room, mode: "round" }, [])).toBe("甲");
  expect(nextSpeaker({ ...room, mode: "assign", target: "乙" }, [])).toBe("乙");
});
it("按输入顺序处理多人点名，跳过自己和重复点名，轮转从刚回复的人继续", () => {
  const room = {
    ...makeRoom("群", ["甲", "乙", "丙", "丁", "甲乙"]),
    mode: "round",
    role: "丁",
  };
  const run = groupRun(room, "@丁 @甲乙 @乙 @乙");
  expect(run.mentions).toEqual(["甲乙", "乙"]);
  expect(run.next([])).toBe("甲乙");
  run.commit("甲乙");
  expect(run.requested()).toBe("乙");
  run.commit("乙");
  const row = {
    room: room.id,
    id: "1",
    side: "other" as const,
    stamp: 1,
    text: "收到",
    speakerName: "乙",
  };
  expect(run.next([row])).toBe("丙");
  run.commit("丙");
  expect(run.next([row])).toBe("甲");
});
it("智能模式优先当前话题，加权一轮不重复发言", () => {
  const room = makeRoom("群", ["甲", "乙", "丙"]);
  const row = {
    room: room.id,
    id: "1",
    side: "other" as const,
    stamp: 1,
    text: "今晚吃烧烤",
    speakerName: "乙",
  };
  expect(
    nextSpeaker({ ...room, mode: "smart" }, [
      row,
      { ...row, speakerName: "丙", text: "哪里有烧烤" },
    ]),
  ).toBe("乙");
  const run = groupRun(room, "");
  const speakers = room.members.map(() => {
    const speaker = run.next([]);
    run.commit(speaker);
    return speaker;
  });
  expect(new Set(speakers).size).toBe(3);
});
