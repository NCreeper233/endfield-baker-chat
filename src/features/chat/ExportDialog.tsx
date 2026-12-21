import { Sheet } from "../announcements/Startup";
import sheet from "../announcements/Startup.module.scss";
import { useEffect, useState } from "react";
import { saveFile } from "../../archive";
import type { Room } from "../../domain";
import "./export.scss";

export function ChatExportDialog({
  room,
  ids,
  close,
}: {
  room: Room;
  ids: string[];
  close: () => void;
}) {
  const [result, setResult] = useState<{ pages: Blob[]; urls: string[] }>();
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let urls: string[] = [];
    async function prepare() {
      try {
        const { prepareChatImages } = await import("./exportImage");
        const pages = await prepareChatImages(room, ids, signal);
        if (signal.aborted) return;
        urls = pages.map((image) => URL.createObjectURL(image));
        setResult({ pages, urls });
      } catch (cause) {
        if (!signal.aborted)
          setError(cause instanceof Error ? cause.message : "截图生成失败");
      }
    }
    void prepare();
    return () => {
      controller.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [room, ids]);

  async function download() {
    if (!result || saving) return;
    setSaving(true);
    setError("");
    try {
      const name = room.name.replace(/[\\/:*?"<>|]/g, "_") || "对话";
      const suffix = ids.length ? "选中消息" : "对话截图";
      if (result.pages.length === 1) {
        await saveFile(result.pages[0], `${name}-${suffix}.png`);
        return;
      }
      const { zip } = await import("fflate");
      const files: Record<string, Uint8Array> = {};
      for (const [index, image] of result.pages.entries()) {
        files[`${String(index + 1).padStart(4, "0")}.png`] = new Uint8Array(
          await image.arrayBuffer(),
        );
      }
      const packed = await new Promise<Uint8Array>((resolve, reject) => {
        zip(files, { level: 0 }, (cause, bytes) =>
          cause ? reject(cause) : resolve(bytes),
        );
      });
      await saveFile(
        new Blob([packed.slice()], { type: "application/zip" }),
        `${name}-${suffix}.zip`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "截图保存失败");
    } finally {
      setSaving(false);
    }
  }

  const count = result?.pages.length ?? 0;
  return (
    <Sheet
      title="导出聊天截图"
      icon="capture"
      close={close}
      buttons={() => (
        <div className="exportActions">
          {count > 1 && (
            <nav className="exportPagination" aria-label="截图分页">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
              >
                上一张
              </button>
              <span>
                {page + 1} / {count}
              </span>
              <button
                type="button"
                disabled={page + 1 === count}
                onClick={() => setPage(page + 1)}
              >
                下一张
              </button>
            </nav>
          )}
          <button
            className={sheet.dark}
            type="button"
            disabled={!result || saving}
            onClick={() => void download()}
          >
            {saving ? "保存中…" : count > 1 ? "下载 ZIP" : "下载 PNG"}
          </button>
        </div>
      )}
    >
      <p className="exportSubtitle">
        {room.name}
        {ids.length ? ` · 已选 ${ids.length} 条消息` : ""}
      </p>
      <div className="exportPreview" data-zoom={zoom}>
        {result ? (
          <button
            type="button"
            onClick={() => setZoom(!zoom)}
            aria-label={zoom ? "缩小预览" : "原尺寸预览"}
          >
            <img key={page} src={result.urls[page]} alt="聊天截图预览" />
          </button>
        ) : (
          <p role="status">{error ? "预览未生成" : "正在生成预览…"}</p>
        )}
      </div>
      {error && (
        <p className="exportError" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}
