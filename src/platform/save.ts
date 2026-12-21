interface FilePort {
  postMessage(payload: string): void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
}
declare global {
  interface Window {
    BakerFiles?: FilePort;
    BakerCorners?: FilePort;
    BakerIme?: FilePort;
    BakerReplies?: FilePort;
  }
}
let saving = false;
export async function saveAndroid(port: FilePort, blob: Blob, name: string) {
  if (saving) throw Error("已有文件正在保存");
  saving = true;
  function send(message: object) {
    return new Promise<void>((resolve, reject) => {
      port.onmessage = (e) => {
        if (e.data === "ready" || e.data === "saved") resolve();
        else reject(Error(e.data === "cancelled" ? "已取消" : "文件保存失败"));
      };
      port.postMessage(JSON.stringify(message));
    });
  }
  try {
    await send({ action: "begin" });
    const size = 48 * 1024;
    for (let i = 0; i < blob.size; i += size) {
      const bytes = new Uint8Array(await blob.slice(i, i + size).arrayBuffer());
      await send({
        action: "write",
        chunk: btoa(String.fromCharCode(...bytes)),
      });
    }
    await send({ action: "finish", name });
  } catch (error) {
    // Release the private temporary archive if the transfer did not finish.
    try {
      port.postMessage(JSON.stringify({ action: "abort" }));
    } catch {
      // The native side also discards the temporary file when a write fails.
    }
    throw error;
  } finally {
    saving = false;
    port.onmessage = null;
  }
}
