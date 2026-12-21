import { randomId } from "./id";
import { Channel, invoke } from "@tauri-apps/api/core";
export async function nativeHttp(
  url: string,
  headers: Headers,
  body: BodyInit | undefined,
  signal?: AbortSignal,
  method = body ? "POST" : "GET",
  replayable = false,
) {
  const id = randomId();
  const encoded = new Response(body, { headers });
  const bytes = body
    ? Array.from(new Uint8Array(await encoded.arrayBuffer()))
    : null;
  return new Promise<Response>((resolve, reject) => {
    let output: ReadableStreamDefaultController<Uint8Array>;
    const cancel = () => {
      if (closed) return;
      closed = true;
      const reason = signal?.reason ?? new DOMException("已取消", "AbortError");
      output.error(reason);
      reject(reason);
      void invoke("cancel", { id }).catch(() => {});
    };
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        output = c;
      },
      cancel,
    });
    const events = new Channel<{
      status?: number;
      headers?: Record<string, string>;
      bytes?: number[];
      end?: boolean;
    }>();
    let closed = false;
    events.onmessage = (e) => {
      if (closed) return;
      if (e.status)
        resolve(
          new Response([204, 205, 304].includes(e.status) ? null : stream, {
            status: e.status,
            headers: e.headers,
          }),
        );
      if (e.bytes) output.enqueue(new Uint8Array(e.bytes));
      if (e.end) {
        closed = true;
        output.close();
      }
    };
    if (signal?.aborted) return reject(signal.reason);
    signal?.addEventListener("abort", cancel, { once: true });
    invoke("http", {
      id,
      replayable,
      url,
      method,
      headers: Object.fromEntries(encoded.headers),
      body: bytes,
      events,
    })
      .catch((err) => {
        if (closed) return;
        closed = true;
        const failure = typeof err === "string" ? new TypeError(err) : err;
        output.error(failure);
        reject(failure);
      })
      .finally(() => signal?.removeEventListener("abort", cancel));
  });
}
