import { expect, test } from "vitest";
import { defaults, makeRoom, type Message } from "../src/domain";
import {
  bubblePlacement,
  previousLine,
  speakerFor,
} from "../src/features/chat/messageLayout";
import { dialoguePreview, messageParts, withoutMessagePart } from "../src/features/chat/reveal";

test("通知跟随台词气泡，跳过独立和行内动作", () => {
  expect(defaults.bubbleInterval).toBe(1500);
  const m: Message = {
    id: "reply", room: "room", side: "other", stamp: 1,
    text: "（微笑）你好（抬手），出发吧！（点头）",
  };
  function previews(message: Message, actionStyle = "mono") {
    return messageParts(message, { ...defaults, actionStyle }).map(dialoguePreview).filter(Boolean);
  }
  expect(previews(m)).toEqual(["你好", "，出发吧！"]);
  expect(previews(m, "off")).toEqual(["你好，出发吧！"]);
  expect(previews({ ...m, text: "（微笑）" })).toEqual([]);
  expect(previews({ ...m, text: "微笑\n你好\n走吧（挥手）", structuredReply: {
    scenario: "微笑", bubbles: [{ text: "你好" }, { text: "走吧（挥手）" }],
  } })).toEqual(["你好", "走吧"]);
});

test("切换 JSON 后，旧回复仍按原文分条、动作居中并可单独删除", () => {
  const old = { ...defaults, actionStyle: "mono" };
  const json = { ...old, newPrompt: true };
  const m: Message = {
    room: "a",
    id: "b",
    side: "other",
    stamp: 1,
    text: "今天说好要一起去食堂吃饭。（抬头）出发之前记得带上你的外套。",
  };
  const parts = messageParts(m, json);
  expect(parts).toHaveLength(3);
  expect(parts).toEqual(messageParts(m, old));
  expect(parts[1]).toMatchObject({ text: "抬头", centered: true });
  expect(withoutMessagePart(m, json, 1)?.text).toBe(
    m.text.replace("（抬头）", ""),
  );
  expect(messageParts({ ...m, singleBubble: true }, old)).toHaveLength(1);
  const bubbles = [{ text: "你好" }, { text: "走吧" }];
  expect(
    messageParts(
      { ...m, text: "你好\n走吧", structuredReply: { bubbles } },
      old,
    ).map((p) => p.text),
  ).toEqual(["你好", "走吧"]);
});

test("同角色连续对白省略头像，居中描写后重新显示", () => {
  const room = makeRoom("明河");
  const config = { ...defaults, actionStyle: "mono" };
  const line = (text: string): Message => ({
    id: text,
    room: room.id,
    side: "other",
    text,
    stamp: 1,
  });
  const speaker = speakerFor(line("下一句"), room);
  const placement = (text: string) =>
    bubblePlacement(previousLine([line(text)], 1, room, config), speaker);
  expect(placement("继续说。").avatar).toBe(false);
  expect(placement("说完，他停了一下。（转身望向窗外）")).toEqual({
    avatar: true,
    separation: "cross",
  });
});

test("超长纯文本、未结束句子及过时气泡数据均保留正文", () => {
  const text =
    "洗好了就把水里这点冷清全驱散掉，以后只要有姐姐在，什么初雪，什么寒冬，都没法把你从" +
    "我身边带走。".repeat(2000) +
    "（抬起头）最后一句尚未结束";
  const m: Message = {
    id: "long",
    room: "room",
    side: "other",
    stamp: 1,
    text,
    structuredReply: { bubbles: [{ text: "过时的部分正文" }] },
  };
  for (const smartSplit of [true, false]) {
    const parts = messageParts(m, {
      ...defaults,
      smartSplit,
      actionStyle: "mono",
    });
    expect(
      parts
        .map(({ text, centered }) => (centered ? "（" + text + "）" : text))
        .join(""),
    ).toBe(text);
  }
  expect(messageParts({ ...m, singleBubble: true }, defaults)[0].text).toBe(
    text,
  );
});

test("双方的句首、句中、句尾和连续括号动作都按原顺序居中", () => {
  const text = "（走近）你好。(微笑)今天过得怎么样？（抬手（轻轻）挥了挥）（转身）";
  const expected = [
    { text: "走近", centered: true },
    { text: "你好。", centered: false },
    { text: "微笑", centered: true },
    { text: "今天过得怎么样？", centered: false },
    { text: "抬手（轻轻）挥了挥", centered: true },
    { text: "转身", centered: true },
  ];
  for (const side of ["mine", "other"] as const) {
    const message: Message = { id: side, room: "r", stamp: 1, side, text };
    for (const smartSplit of [false, true]) {
      const config = {
        ...defaults,
        smartSplit,
        ownActions: true,
        actionStyle: "mono",
      };
      expect(messageParts(message, config)).toMatchObject(expected);
      expect(withoutMessagePart(message, config, 2)?.text).toBe(
        text.replace("(微笑)", ""),
      );
      expect(withoutMessagePart(message, config, 5)?.text).toBe(
        text.replace("（转身）", ""),
      );
      expect(
        messageParts({ ...message, text: "你好。（挥手）" }, config),
      ).toMatchObject([
        { text: "你好。", centered: false },
        { text: "挥手", centered: true },
      ]);
      expect(
        messageParts({ ...message, text: "你好。（还没写完" }, config),
      ).toMatchObject([{ text: "你好。（还没写完", centered: false }]);
    }
  }
});
