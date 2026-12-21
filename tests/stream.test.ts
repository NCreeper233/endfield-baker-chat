import { it, expect } from "vitest";
import { readStream, replyWarning } from "../src/stream";
it("群聊从末帧取得实际发言人及停轮标记", async () => {
  const response = new Response(
    'data: {"text":"收到"}\n\nevent: done\ndata: {"speaker":"si","done":false}\n\n',
  );
  let result;
  expect(
    await readStream(
      response,
      () => {},
      undefined,
      undefined,
      (value) => {
        result = value;
      },
    ),
  ).toBe("收到");
  expect(result).toEqual({ speaker: "si", done: false });
});
it("跨字节、CRLF 和结束帧", async () => {
  const bytes = new TextEncoder().encode(
    'event: delta\r\ndata: {"text":"你好"}\r\n\r\nevent: done\ndata: {}\n\n',
  );
  const response = new Response(
    new ReadableStream({
      start(c) {
        for (const b of bytes) c.enqueue(new Uint8Array([b]));
        c.close();
      },
    }),
  );
  expect(await readStream(response, () => {})).toBe("你好");
});
it("中途断线", async () => {
  await expect(
    readStream(new Response('data: {"text":"a"}\n\n'), () => {}),
  ).rejects.toThrow("中断");
});
it("兼容自定义流", async () => {
  expect(
    await readStream(
      new Response(
        'data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\n',
      ),
      () => {},
    ),
  ).toBe("好");
});
it("兼容没有 DONE 但有 finish_reason 的自定义流", async () => {
  const response = new Response(
    'data: {"choices":[{"delta":{"content":"收到"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
  );
  expect(await readStream(response, () => {}, undefined, "openai")).toBe(
    "收到",
  );
});

it("保留重复的合法增量，包括纯文本最后一段", async () => {
  const text = "这句话再说一次。";
  const frames = [{ text }, { text }, { text: "都没法把你从我身边带走。" }];
  const body =
    frames
      .map((frame) => `event: delta\ndata: ${JSON.stringify(frame)}\n\n`)
      .join("") + "event: done\ndata: {}\n\n";
  expect(await readStream(new Response(body), () => {})).toBe(
    text + text + frames[2].text,
  );
});

it("保留自定义 API 结束帧中的正文，并报告长度上限", async () => {
  const frames = [
    {
      choices: [
        { index: 0, delta: { content: "洗好了就把水里这点冷清全驱散掉，" } },
      ],
    },
    {
      choices: [
        { index: 1, delta: { content: "其他候选" } },
        { index: 0, delta: { content: "以后只要有姐姐在，" } },
      ],
    },
    {
      choices: [
        {
          index: 0,
          delta: { content: [{ type: "text", text: "都没法把你从" }] },
          finish_reason: "length",
        },
      ],
    },
  ];
  const body =
    frames.map((frame) => `data: ${JSON.stringify(frame)}\r\n\r\n`).join("") +
    "data: [DONE]";
  const activity: number[] = [];
  let reason: unknown;
  const result = await readStream(
    new Response(body),
    () => {},
    undefined,
    "openai",
    (meta) => {
      reason = meta.finish_reason;
    },
    () => activity.push(1),
  );
  expect(result).toBe(
    "洗好了就把水里这点冷清全驱散掉，以后只要有姐姐在，都没法把你从",
  );
  expect(reason).toBe("length");
  expect(replyWarning(reason, true)).toContain("输出 Token 上限");
  expect(activity.length).toBeGreaterThan(0);
});

it("服务末帧中的最后片段和完整回复均可恢复", async () => {
  const first = 'data: {"text":"没有什么能把你从"}\n\n';
  await expect(
    readStream(
      new Response(first + 'event: done\ndata: {"text":"我身边带走。"}'),
      () => {},
    ),
  ).resolves.toBe("没有什么能把你从我身边带走。");
  await expect(
    readStream(
      new Response(
        first + 'event: done\ndata: {"reply":"没有什么能把你从我身边带走。"}',
      ),
      () => {},
    ),
  ).resolves.toBe("没有什么能把你从我身边带走。");
});

it("流式请求实际返回普通 JSON 时保留完整文本与结束原因", async () => {
  let reason: unknown;
  const response = new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: [
              { type: "text", text: "第一句。" },
              { type: "text", text: "最后一句。" },
            ],
          },
          finish_reason: "length",
        },
      ],
    }),
  );
  expect(
    await readStream(
      response,
      () => {},
      undefined,
      "openai",
      (meta) => {
        reason = meta.finish_reason;
      },
    ),
  ).toBe("第一句。最后一句。");
  expect(reason).toBe("length");
});
