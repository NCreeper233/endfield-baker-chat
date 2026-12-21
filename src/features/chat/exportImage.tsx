import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { CSSProperties } from "react";
import type { Config, Message, Room } from "../../domain";
import { historyFor } from "../../storage";
import { useApp } from "../../store";
import { MessageRow } from "./MessageRow";
import { previousLine } from "./messageLayout";
import { Frame } from "./Strip";

const WIDTH = 1323;
const MAX_PAGE_HEIGHT = 12000;
const PAGE_MESSAGES = 100;
const PIXEL_BUDGETS = [32, 16, 8, 4].map((size) => size * 1024 ** 2);
const EMPTY_IMAGE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

function ExportCanvas({
  room,
  rows,
  config,
}: {
  room: Room;
  rows: Message[];
  config: Config;
}) {
  return (
    <div className="chat exportCanvas">
      <div
        className="conversation"
        style={{ "--scale": config.scale / 16 } as CSSProperties}
      >
        <Frame exportMode />
        <header>
          <div className="strip">
            <img
              className="stripLayer"
              src={`./materials/head_0${config.strip + 1}.svg`}
              alt=""
            />
            <strong>{room.name}</strong>
          </div>
        </header>
        <div className="history">
          {rows.map((message, index) => (
            <MessageRow
              key={message.id}
              m={message}
              room={room}
              previous={previousLine(rows, index, room, config)}
              exportConfig={config}
            />
          ))}
          <img
            className="exportEndDeco"
            src="./materials/chat_end_deco.webp"
            alt=""
          />
        </div>
        <img
          className="exportBottomDeco"
          src="./materials/chat_bottom_deco.webp"
          alt=""
        />
      </div>
    </div>
  );
}

async function rasterize(svgUrl: string, height: number, signal: AbortSignal) {
  const image = new Image();
  image.src = svgUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  try {
    let previousRatio = 0;
    for (const budget of PIXEL_BUDGETS) {
      signal.throwIfAborted();
      const ratio = Math.min(1, Math.sqrt(budget / (WIDTH * height)));
      if (ratio === previousRatio) continue;
      previousRatio = ratio;
      canvas.width = Math.max(1, Math.floor(WIDTH * ratio));
      canvas.height = Math.max(1, Math.floor(height * ratio));
      const paint = canvas.getContext("2d");
      if (!paint) continue;
      paint.imageSmoothingQuality = "high";
      paint.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob | null>((finish) =>
        canvas.toBlob(finish, "image/png"),
      );
      if (png?.size) return png;
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
  throw new Error("截图尺寸超出设备支持范围");
}

export async function prepareChatImages(
  room: Room,
  ids: string[],
  signal: AbortSignal,
) {
  const { getFontEmbedCSS, toSvg } = await import("html-to-image");
  const selected = new Set(ids);
  const rows = (await historyFor(room.id)).filter(
    (m) => !selected.size || selected.has(m.id),
  );
  if (!rows.length) throw new Error("暂无可导出的消息");
  signal.throwIfAborted();

  const { config } = useApp.getState();
  const host = document.createElement("div");
  host.className = "exportHost";
  host.inert = true;
  host.setAttribute("aria-hidden", "true");
  document.body.append(host);
  const root = createRoot(host);
  const pages: Blob[] = [];
  let fontCss: string | undefined;
  try {
    async function render(page: Message[]) {
      signal.throwIfAborted();
      flushSync(() =>
        root.render(<ExportCanvas room={room} rows={page} config={config} />),
      );
      const stage = host.firstElementChild as HTMLElement;
      await Promise.all([
        document.fonts.ready,
        ...Array.from(stage.querySelectorAll("img"), (img) =>
          img.decode().catch(() => undefined),
        ),
      ]);
      // Let the shared frame and bubble observers measure the final fonts and images.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      signal.throwIfAborted();
      const height = Math.ceil(stage.getBoundingClientRect().height);
      if (height > MAX_PAGE_HEIGHT && page.length > 1) {
        const middle = Math.floor(page.length / 2);
        await render(page.slice(0, middle));
        await render(page.slice(middle));
        return;
      }
      fontCss ??= await getFontEmbedCSS(stage);
      const size = (config.scale / 16) * 20.88;
      // html-to-image rounds cloned font sizes down. Keep the line breaks used for layout.
      const svg = await toSvg(stage, {
        width: WIDTH,
        height,
        imagePlaceholder: EMPTY_IMAGE,
        includeQueryParams: true,
        fontEmbedCSS: `${fontCss}
          .exportCanvas .strip strong { font-size: 24.12px !important; }
          .exportCanvas :is(.bubble, .bubble span, .narration) { font-size: ${size}px !important; }
          .exportCanvas :is(.strip strong, .bubble span, .narration) { -webkit-text-fill-color: currentColor !important; }
        `,
      });
      pages.push(await rasterize(svg, height, signal));
    }

    for (let i = 0; i < rows.length; i += PAGE_MESSAGES) {
      await render(rows.slice(i, i + PAGE_MESSAGES));
    }
    signal.throwIfAborted();
    return pages;
  } finally {
    root.unmount();
    host.remove();
  }
}
