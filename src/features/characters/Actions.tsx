import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
} from "react";
import {
  clearRooms,
  configure,
  report,
  editConversation,
  useApp,
  type DeleteKind,
} from "../../store";
import type { Room } from "../../domain";
import { AlertCard } from "../../shared/ui/AlertCard";
import { ConfirmSheet } from "../announcements/ConfirmSheet";
import "./actions.scss";
export type Target = { room: Room; child: boolean; x: number; y: number };
export function useGesture(open: (target: Target, select: boolean) => void) {
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    timer: number;
  } | null>(null);
  const fired = useRef(false);
  function cancel() {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }
  useEffect(() => cancel, []);
  return (room: Room, child = false): HTMLAttributes<HTMLButtonElement> => ({
    onPointerDown(e) {
      cancel();
      fired.current = false;
      if (e.pointerType === "mouse" || !e.isPrimary || e.button !== 0) return;
      const { clientX: x, clientY: y, pointerId: id, currentTarget } = e;
      press.current = {
        id,
        x,
        y,
        timer: window.setTimeout(() => {
          if (currentTarget.isConnected) {
            fired.current = true;
            open({ room, child, x, y: y + 12 }, false);
          }
        }, 500),
      };
    },
    onPointerMove(e) {
      const p = press.current;
      if (
        p?.id === e.pointerId &&
        Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture(e) {
      if (fired.current && e.detail) {
        e.preventDefault();
        e.stopPropagation();
        fired.current = false;
      }
    },
    onContextMenu(e) {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      if (!fired.current)
        open(
          { room, child, x: e.clientX, y: e.clientY },
          (e.nativeEvent as PointerEvent).pointerType !== "touch",
        );
    },
    onKeyDown(e) {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        const box = e.currentTarget.getBoundingClientRect();
        open({ room, child, x: box.left + 12, y: box.bottom }, true);
      }
    },
  });
}
const labels = {
  conversation: "删除对话",
  history: "删除历史",
  context: "删除上下文",
};
const kinds = Object.keys(labels) as (keyof typeof labels)[];
const clearExplanation = {
  conversation:
    "移除对话、聊天记录、上下文和本地记忆。内置角色的最后一段会保留为空白对话。",
  history: "清空可见聊天记录，保留对话、上下文和本地记忆。",
  context: "清空上下文、本地剧情、画像和长期记忆，保留对话和聊天记录。",
};
function useClear(close: () => void, ids: string[]) {
  const [saving, set] = useState(false);
  const busy = useApp((s) => ids.some((id) => s.busyRooms.has(id)));
  return {
    blocked: saving || busy,
    run: async (ids: string[], kind: DeleteKind) => {
      if (saving || busy) return;
      set(true);
      try {
        await clearRooms(ids, kind);
        close();
      } catch (e) {
        report(e);
        set(false);
      }
    },
  };
}
export function CardMenu({
  target,
  close,
  create,
}: {
  target: Target;
  close: () => void;
  create: (name: string) => void;
}) {
  const { room, child, x, y } = target;
  const { rooms, latestByRoom, config } = useApp();
  const pinned = config.pinnedCharacters.includes(room.name);
  const [editing, edit] = useState(false);
  const [draft, setDraft] = useState(room.displayTitle ?? "");
  function updateChild(change: Pick<Room, "displayTitle" | "favorite">) {
    close();
    void editConversation(room.id, change).catch(report);
  }
  function togglePin() {
    const pinnedCharacters = pinned
      ? config.pinnedCharacters.filter((name) => name !== room.name)
      : [...config.pinnedCharacters, room.name];
    close();
    void configure({ pinnedCharacters }).catch(report);
  }
  const parent = !child && !room.members.length;
  const ids = parent
    ? rooms
        .filter((r) => !r.members.length && r.name === room.name)
        .map((r) => r.id)
    : [room.id];
  const title = child
    ? room.displayTitle || latestByRoom[room.id]?.text.trim() || "暂无消息"
    : room.name;
  const root = useRef<HTMLDivElement>(null);
  const [picked, pick] = useState<keyof typeof labels>();
  const confirming = useRef(false);
  const { blocked, run } = useClear(close, ids);
  const dismiss = useRef(close);
  useLayoutEffect(() => {
    dismiss.current = close;
  }, [close]);
  useLayoutEffect(() => {
    const el = root.current!,
      prior = document.activeElement;
    const place = () => {
      el.style.left =
        Math.max(8, Math.min(x, innerWidth - 8 - el.offsetWidth)) + "px";
      el.style.top =
        Math.max(8, Math.min(y, innerHeight - 8 - el.offsetHeight)) + "px";
    };
    const outside = (e: Event) => {
      if (
        !confirming.current &&
        e.target instanceof Node &&
        !el.contains(e.target)
      )
        dismiss.current();
    };
    const list = document.querySelector(".cards");
    const resize = new ResizeObserver(place);
    resize.observe(el);
    place();
    el.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    document.addEventListener("pointerdown", outside, true);
    list?.addEventListener("scroll", outside);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", outside, true);
      list?.removeEventListener("scroll", outside);
      if (el.contains(document.activeElement) && prior instanceof HTMLElement)
        prior.focus({ preventScroll: true });
    };
  }, [x, y]);
  useLayoutEffect(() => {
    confirming.current = !!picked || editing;
    if (!confirming.current) root.current?.focus({ preventScroll: true });
  }, [picked, editing]);
  const label = (k: keyof typeof labels) =>
    k === "context"
      ? "清空上下文"
      : k === "history"
        ? parent
          ? "清空所有消息历史"
          : "清空消息历史"
        : parent
          ? "删除所有对话"
          : "删除对话";
  return (
    <div
      className="actionMenu"
      style={editing ? { visibility: "hidden" } : undefined}
      role="group"
      aria-label={title}
      ref={root}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div>
        {parent ? "CHARACTER" : child ? "CONVERSATION" : "GROUP"}
        <span>{title}</span>
      </div>
      {parent && (
        <>
          <button onClick={() => create(room.name)}>
            新建对话
          </button>
          <button onClick={togglePin}>
            {pinned ? "取消置顶" : "置顶"}
          </button>
          <hr />
        </>
      )}
      {child && (
        <>
          <button disabled={blocked} onClick={() => edit(true)}>
            {room.displayTitle ? "重命名对话" : "命名对话"}
          </button>
          <button
            disabled={blocked}
            onClick={() => updateChild({ favorite: !room.favorite })}
          >
            {room.favorite ? "取消收藏" : "收藏对话"}
          </button>
          <hr />
        </>
      )}
      {editing && (
        <AlertCard
          title="对话名称"
          message="名称会固定显示在列表中。留空保存后恢复显示最后一条消息。"
          confirmLabel="保存"
          close={() => edit(false)}
          afterConfirm={() => updateChild({ displayTitle: draft.trim() || undefined })}
        >
          <input
            className="conversationTitleInput"
            aria-label="对话名称"
            placeholder="输入对话名称"
            maxLength={60}
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.closest('[role="alertdialog"]')
                ?.querySelector<HTMLButtonElement>('button[data-variant="primary"]')
                ?.click();
            }}
          />
        </AlertCard>
      )}
      {kinds.map((k) => (
        <button
          key={k}
          className="danger"
          disabled={blocked}
          onClick={() => pick(k)}
        >
          {label(k)}
        </button>
      ))}
      {picked && (
        <ConfirmSheet
          danger
          title={label(picked)}
          message={clearExplanation[picked]}
          confirmLabel={`确认${label(picked)}`}
          close={() => pick(undefined)}
          accept={() => void run(ids, picked)}
        />
      )}
    </div>
  );
}
export function DeleteBar({
  ids,
  close,
}: {
  ids: string[];
  close: () => void;
}) {
  const [kind, choose] = useState<keyof typeof labels>("conversation");
  const [linked, link] = useState(false);
  const { blocked, run } = useClear(close, ids);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!,
      list = document.querySelector<HTMLElement>(".cards")!;
    const obs = new ResizeObserver(() => {
      list.style.paddingBottom = el.offsetHeight + 80 + "px";
    });
    obs.observe(el);
    return () => {
      list.style.removeProperty("padding-bottom");
      obs.disconnect();
    };
  }, []);
  return (
    <div className="deleteBar" ref={ref}>
      <span>已选 {ids.length} 段</span>
      <div>
        {kinds.map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => choose(k)}>
            {labels[k]}
          </button>
        ))}
      </div>
      {kind !== "conversation" && (
        <label>
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => link(e.target.checked)}
          />
          {kind === "history" ? "同时删除上下文" : "同时清除历史"}
        </label>
      )}
      <small>
        {kind === "conversation"
          ? "整段对话连同聊天记录与 AI 记忆一起删除（内置角色的最后一段只清空）"
          : linked
            ? "聊天记录与 AI 记忆一起清空，对话本身保留"
            : kind === "history"
              ? "只清空聊天记录，AI 仍记得之前的对话"
              : "只清空 AI 的记忆，聊天记录保留"}
      </small>
      <div>
        <button onClick={close}>取消</button>
        <button
          className="danger"
          disabled={!ids.length || blocked}
          onClick={() =>
            run(ids, linked && kind !== "conversation" ? "both" : kind)
          }
        >
          删除
        </button>
      </div>
    </div>
  );
}
