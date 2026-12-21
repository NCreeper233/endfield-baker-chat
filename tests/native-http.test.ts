import { expect, it, vi } from "vitest";
import { nativeHttp } from "../src/native";
import { readStream } from "../src/stream";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = vi.fn();
  },
}));

it("通过原生请求读取没有跨域响应头的自定义 API 流", async () => {
  const webFetch = vi.spyOn(globalThis, "fetch");
  try {
    invoke.mockImplementation(async (command, args) => {
      if (command !== "http") return;
      expect(args.url).toBe("https://relay.example/v1/chat/completions");
      expect(args.headers.authorization).toBe("Bearer test");
      args.events.onmessage({
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
      args.events.onmessage({
        bytes: Array.from(
          new TextEncoder().encode(
            'data: {"choices":[{"index":0,"delta":{"content":"你好"}}]}\n\ndata: [DONE]\n\n',
          ),
        ),
      });
      args.events.onmessage({ end: true });
    });
    const response = await nativeHttp(
      "https://relay.example/v1/chat/completions",
      new Headers({ Authorization: "Bearer test" }),
      '{"stream":true}',
    );
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await readStream(response, () => {}, undefined, "openai")).toBe("你好");
    expect(webFetch).not.toHaveBeenCalled();
  } finally {
    webFetch.mockRestore();
    invoke.mockReset();
  }
});
