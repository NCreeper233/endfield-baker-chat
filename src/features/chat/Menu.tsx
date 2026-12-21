import { useRef, useState, useLayoutEffect, type HTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { RotateCw, Camera, Trash2, Copy, ChevronRight } from "lucide-react";
import { removeMessages, report, useApp, regenerate } from "../../store";
import type { Message } from "../../domain";
export type Anchor = { m: Message; x: number; y: number; part?: number };
function partAt(target: EventTarget | null) {
  const index =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-message-part]")?.dataset.messagePart
      : undefined;
  return index === undefined ? undefined : Number(index);
}
export function useMessageMenu(
  open: (a?: Anchor) => void,
  selected: boolean,
  toggle: (id: string) => void,
) {
  const timer = useRef<number | undefined>(undefined),
    start = useRef({ x: 0, y: 0 }),
    held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useLayoutEffect(() => cancel, []);
  return (m: Message): HTMLAttributes<HTMLDivElement> => ({
    onPointerDown(e) {
      cancel();
      held.current = false;
      if (e.pointerType === "mouse" || !e.isPrimary) return;
      const { clientX: x, clientY: y } = e;
      const part = partAt(e.target);
      start.current = { x, y };
      timer.current = window.setTimeout(() => {
        held.current = true;
        open({ m, x, y, part });
      }, 500);
    },
    onPointerMove(e) {
      if (
        Math.max(
          Math.abs(e.clientX - start.current.x),
          Math.abs(e.clientY - start.current.y),
        ) > 10
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu(e) {
      e.preventDefault();
      cancel();
      if (!held.current)
        open({ m, x: e.clientX, y: e.clientY, part: partAt(e.target) });
    },
    onClickCapture(e) {
      if (held.current) {
        e.preventDefault();
        e.stopPropagation();
        held.current = false;
      } else if (
        selected &&
        !(e.target instanceof Element && e.target.closest(".portraitSwitch"))
      ) {
        toggle(m.id);
      }
    },
    onKeyDown(e) {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        const box = e.currentTarget.getBoundingClientRect();
        open({ m, x: box.left + 20, y: box.bottom, part: partAt(e.target) });
      }
    },
  });
}
export function MessageMenu({
  anchor,
  close,
  pick,
}: {
  anchor: Anchor;
  close: () => void;
  pick: () => void;
}) {
  const { x, y, m } = anchor;
  const [second, level] = useState(false),
    ref = useRef<HTMLDivElement>(null);
  const busy = useApp((s) => s.busy),
    canRetry = useApp(
      (s) =>
        s.rows.at(-1)?.id === m.id &&
        m.side === "other" &&
        !s.active?.members.length &&
        s.rows.at(-2)?.side === "mine" &&
        (!m.roundId || m.roundId === s.rows.at(-2)?.id),
    );
  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      el.style.left =
        Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top =
        Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + "px";
    };
    const away = (e: Event) => {
      if (!el.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    place();
    el.focus({ preventScroll: true });
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", away, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", away, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", place);
    };
  }, [x, y, second, close]);
  async function erase(round: boolean) {
    close();
    if (useApp.getState().active?.id === m.room)
      await removeMessages(
        [m.id],
        round,
        round ? undefined : (anchor.part ?? 0),
      );
  }
  return createPortal(
    <div
      ref={ref}
      className="actionMenu"
      tabIndex={-1}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div>
        MESSAGE
        <span>{second ? "删除方式" : m.side === "mine" ? "我" : "对方"}</span>
      </div>
      {second ? (
        <>
          <button
            disabled={busy}
            className="danger"
            onClick={() => erase(true).catch(report)}
          >
            删除此轮对话
          </button>
          <button
            disabled={busy}
            className="danger"
            onClick={() => erase(false).catch(report)}
          >
            删除此条对话
          </button>
          <button onClick={() => level(false)}>返回</button>
        </>
      ) : (
        <>
          {canRetry && (
            <button
              disabled={busy}
              onClick={() => {
                close();
                void regenerate(m);
              }}
            >
              <RotateCw />
              重新生成
            </button>
          )}
          <button
            onClick={() => {
              close();
              navigator.clipboard.writeText(m.text).catch(report);
            }}
          >
            <Copy />
            复制
          </button>
          <button
            onClick={() => {
              close();
              pick();
            }}
          >
            <Camera />
            导出聊天截图
          </button>
          <button
            className="danger"
            disabled={busy}
            onClick={() => level(true)}
          >
            <Trash2 />
            删除
            <ChevronRight />
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
