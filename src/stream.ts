import { contentText } from "./customProtocol";

export type StreamMetadata = {
  speaker?: string;
  done?: boolean;
  silent?: boolean;
  structured_reply?: unknown;
  finish_reason?: string | null;
  reply?: unknown;
};

// A finish marker only confirms transport completion. Some finish reasons
// explicitly indicate that the model was unable to finish its answer.
export function replyWarning(reason: unknown, custom: boolean) {
  if (
    reason === "length" ||
    reason === "max_tokens" ||
    reason === "max_output_tokens"
  )
    return custom
      ? "回复达到模型的输出 Token 上限。可在设置中调高最大 Token 数，或让角色继续说。"
      : "回复达到服务的输出 Token 上限。可让角色继续说。";
  if (reason === "content_filter" || reason === "safety")
    return "回复因模型的内容过滤提前结束。";
  if (reason === "tool_calls" || reason === "function_call")
    return "模型以工具调用结束回复，可能未生成完整的对白。";
  return "";
}

export async function readStream(
  response: Response,
  onText: (full: string) => void,
  onUsage?: (
    tokens: number,
    info?: { prompt_tokens?: number; completion_tokens?: number },
  ) => void,
  protocol?: "openai",
  onDone?: (metadata: StreamMetadata) => void,
  onActivity?: () => void,
) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("服务未返回数据流");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "",
    full = "",
    done = false,
    finishReason: string | null = null;
  let previousCR = false;
  function append(delta: string) {
    if (!delta) return;
    full += delta;
    onText(full);
  }
  function complete(text: string) {
    if (text === full) return;
    full = text;
    onText(full);
  }
  function usage(item: {
    usage?: {
      total_tokens?: number;
      prompt_tokens?: number;
      completion_tokens?: number;
    };
  }) {
    const count = item.usage?.total_tokens;
    if (typeof count === "number" && Number.isSafeInteger(count))
      onUsage?.(count, item.usage);
  }
  try {
    while (!done) {
      let part: ReadableStreamReadResult<Uint8Array> | undefined;
      let settleTimer: number | ReturnType<typeof setTimeout> | undefined;
      try {
        const next = reader.read();
        // The selected choice is complete. Allow a short window for a
        // separate usage frame, even when a gateway never closes the stream.
        part = finishReason
          ? await Promise.race([
              next,
              new Promise<undefined>((resolve) => {
                settleTimer = setTimeout(resolve, 1500);
              }),
            ])
          : await next;
      } catch (error) {
        if (!finishReason) throw error;
        break;
      } finally {
        clearTimeout(settleTimer);
      }
      if (!part) break;
      if (part.value?.length) onActivity?.();
      let decoded = decoder.decode(part.value, { stream: !part.done });
      // A CR alone is already a line ending. If the next chunk begins with
      // LF, consume it as the second half of the same CRLF.
      if (decoded) {
        const skipLF = previousCR && decoded.startsWith("\n");
        previousCR = decoded.endsWith("\r");
        if (skipLF) decoded = decoded.slice(1);
        buffer += decoded.replace(/\r\n?/g, "\n");
      }
      // Some gateways ignore stream:true and return a regular JSON completion.
      if (buffer.trimStart().startsWith("{")) {
        if (!part.done) continue;
        const item = JSON.parse(buffer);
        if (item.error) throw Error(item.error.message || "生成失败");
        usage(item);
        const choice = item.choices?.find(
          (entry: { index?: number }, index: number) =>
            (entry.index ?? index) === 0,
        );
        onDone?.({
          ...item,
          finish_reason: choice?.finish_reason ?? item.finish_reason,
        });
        return contentText(choice?.message?.content ?? item.reply);
      }
      if (part.done) buffer += "\n\n";
      const frames = buffer.split("\n\n");
      buffer = frames.pop()!;
      for (const frame of frames) {
        const event = frame.match(/^event:\s*(\S+)/m)?.[1];
        const data = frame
          .split(/\r?\n/)
          .filter((s) => s.startsWith("data:"))
          .map((s) => s.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        if (data === "[DONE]") {
          if (protocol === "openai") onDone?.({ finish_reason: finishReason });
          done = true;
          break;
        }
        const item = JSON.parse(data);
        usage(item);
        if (item.error || event === "error")
          throw Error(item.error?.message || item.message || "生成失败");
        const choice = item.choices?.find(
          (entry: { index?: number }, index: number) =>
            (entry.index ?? index) === 0,
        );
        if (protocol === "openai")
          finishReason =
            choice?.finish_reason ?? item.finish_reason ?? finishReason;
        // Terminal events may carry the last text fragment or the complete
        // reply. Process those fields before ending the stream.
        append(contentText(choice?.delta?.content ?? item.text));
        const message = contentText(choice?.message?.content);
        if (message) complete(message);
        if (event === "done") {
          if (typeof item.reply === "string") complete(item.reply);
          onDone?.({
            ...item,
            ...(finishReason && !item.finish_reason
              ? { finish_reason: finishReason }
              : {}),
          });
          done = true;
          break;
        }
      }
      if (part.done) break;
    }
    if (!done) {
      if (!finishReason) throw Error("回复数据流中断，未收到完整回复，请重试");
      onDone?.({ finish_reason: finishReason });
    }
    return full;
  } finally {
    // Once the terminal frame is read, a stalled gateway close handshake
    // must not delay saving or displaying the complete response.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
