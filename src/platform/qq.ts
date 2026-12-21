export type QqOpenResult = "qq" | "browser" | "failed";

interface QqPort {
  postMessage(payload: string): void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
}

declare global {
  interface Window {
    BakerQQ?: QqPort;
  }
}

/** Ask MainActivity to launch the installed QQ app, then fall back to the invite page. */
export function openQqGroup(code: string, url: string): Promise<QqOpenResult> {
  const port = window.BakerQQ;
  if (!port) return Promise.resolve("failed");
  return new Promise((resolve) => {
    let settled = false;
    const done = (result: QqOpenResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      port.onmessage = null;
      resolve(result);
    };
    const timeout = setTimeout(() => done("failed"), 4000);
    port.onmessage = (event) => {
      if (event.data === "qq" || event.data === "browser") done(event.data);
      else done("failed");
    };
    try {
      port.postMessage(JSON.stringify({ action: "openGroup", code, url }));
    } catch {
      done("failed");
    }
  });
}
