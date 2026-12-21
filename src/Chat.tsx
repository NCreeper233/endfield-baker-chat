import { segments } from "./features/chat/segments";
import { bubblePlacement, previousLine } from "./features/chat/messageLayout";
import { Bubble, Portrait, RichText } from "./features/chat/MessageArt";
import { Strip, Frame } from "./features/chat/Strip";
import type { CSSProperties, ComponentProps } from "react";
import { MessageRow, portraitName } from "./features/chat/MessageRow";
import { ChatExportDialog } from "./features/chat/ExportDialog";
import { memo, useCallback, useState, useRef, useLayoutEffect, useMemo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Assign } from "./features/group-chat/Flow";
import { Composer } from "./features/chat/Composer";
import { bindAndroidKeyboard } from "./features/chat/androidKeyboard";
import { ChatNotice } from "./features/chat/Notice";
import { TaskPanel } from "./features/memory/TaskPanel";
import type { Room, Message } from "./domain";
import {
  useApp,
  removeMessages,
  older,
  report,
  retryChatNotice,
  dismissChatNotice,
} from "./store";

import { useMessageMenu, MessageMenu, type Anchor } from "./features/chat/Menu";

type RowProps = Omit<ComponentProps<typeof MessageRow>, "previous" | "m"> & {
  rows: Message[];
  index: number;
};

const HistoryRow = memo(function HistoryRow({ rows, index, ...props }: RowProps) {
  const config = useApp((s) => s.config);
  return (
    <MessageRow
      {...props}
      m={rows[index]}
      previous={previousLine(rows, index, props.room, config)}
    />
  );
});

function WaitingDots() {
  return (
    <span aria-label="正在回复" role="status" className="waiting">
      <i />
      <i />
      <i />
    </span>
  );
}
export function Chat({
  back,
  room,
  edit,
  settings,
}: {
  back: () => void;
  room: Room;
  edit: () => void;
  settings: () => void;
}) {
  const {
    config,
    rows,
    busy,
    generating,
    partial,
    error,
    chatRetry,
    arrival,
    reveal: activeReveal,
  } = useApp();
  const reveal = activeReveal?.room === room.id ? activeReveal : undefined;
  const centered = config.newPrompt
    ? config.newActions && (!config.newPlainText || config.actionStyle !== "off")
    : !config.immersive && config.actionStyle !== "off";
  const [menu, open] = useState<Anchor>();
  const [picking, pick] = useState(false);
  const noticeVisible = !picking && !!error;
  const [selected, choose] = useState<string[]>([]);
  const [exportRequest, previewExport] = useState<{
    room: Room;
    ids: string[];
  }>();
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const followedArrival = useRef<number | undefined>(undefined);
  const anchor = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (window.BakerIme && viewport.current) {
      return bindAndroidKeyboard(
        window.BakerIme,
        viewport.current,
        () => following.current && !anchor.current,
      );
    }
  }, []);
  const tail = useRef<HTMLDivElement>(null);
  const lastHeight = useRef({ id: "", height: 96 });
  // Keep the growing last reply in normal flow. A typing indicator must not
  // be replaced by a guessed virtual height before the first measurement.
  const virtual = useVirtualizer({
    count: Math.max(0, rows.length - 1),
    getScrollElement: () => viewport.current,
    estimateSize: (i) =>
      rows[i].id === lastHeight.current.id ? lastHeight.current.height : 96,
    getItemKey: useCallback((i: number) => rows[i].id, [rows]),
    overscan: 5,
  });
  const last = rows.at(-1);
  const size = virtual.getTotalSize();
  const rendered = virtual
    .getVirtualItems()
    .map(({ index, start }) => ({ index, start, live: false }));
  if (last) rendered.push({ index: rows.length - 1, start: size, live: true });
  const previewText = useMemo(() => {
    if (!partial || centered || config.newPrompt) return partial;
    // Later parts will be animated individually after the streamed reply ends.
    return segments(partial, config.smartSplit, false, false)[0].text;
  }, [partial, centered, config.newPrompt, config.smartSplit]);
  const pendingCentered = generating && centered;
  const pendingBubble = !pendingCentered && (generating || !!reveal?.typing);
  const waitingSpeaker = reveal?.typing
    ? reveal.speaker || room.name
    : !room.members.length
      ? room.name
      : room.mode === "assign"
        ? room.target
        : "";
  const waitingPlacement = useMemo(
    () => bubblePlacement(
      previousLine(rows, rows.length, room, config, reveal?.shown),
      { name: waitingSpeaker, side: "other" },
    ),
    [rows, room, config, reveal?.shown, waitingSpeaker],
  );
  const arrivalEffect = useMemo(
    () => arrival && { ...arrival, streamed: arrival.streamed && !centered },
    [arrival, centered],
  );
  useLayoutEffect(() => {
    const el = viewport.current;
    const live = tail.current;
    if (!el || !live || !last) return;
    const adjust = () => {
      lastHeight.current = { id: last.id, height: live.offsetHeight };
      if (following.current && !anchor.current) el.scrollTop = el.scrollHeight;
    };
    const observer = new ResizeObserver(adjust);
    observer.observe(el);
    observer.observe(live);
    adjust();
    return () => observer.disconnect();
  }, [last]);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || anchor.current) return;
    if (
      arrival &&
      arrival.id === last?.id &&
      last.side === "mine" &&
      followedArrival.current !== arrival.at
    ) {
      following.current = true;
      followedArrival.current = arrival.at;
    }
    if (!following.current) return;
    el.scrollTop = el.scrollHeight;
  }, [
    last,
    arrival,
    size,
    previewText,
    reveal,
    pendingCentered,
    pendingBubble,
    noticeVisible,
  ]);
  const change = (id: string) =>
    choose(
      selected.includes(id)
        ? selected.filter((x) => x !== id)
        : [...selected, id],
    );
  const handlers = useMessageMenu(open, picking, change);
  const more = async () => {
    following.current = false;
    anchor.current = rows[0]?.id;
    await older();
    if (useApp.getState().rows === rows) anchor.current = undefined;
  };
  useLayoutEffect(() => {
    if (!anchor.current) return;
    const index = rows.findIndex((m) => m.id === anchor.current);
    anchor.current = undefined;
    if (index > 0) virtual.scrollToIndex(index - 1, { align: "start" });
  }, [rows, virtual]);
  return (
    <div
      className="conversation"
      style={
        {
          fontSize: config.scale,
          "--scale": config.scale / 16,
        } as CSSProperties
      }
    >
      <Frame />
      <header>
        <Strip name={room.name} />
        <button
          className="mobileBack"
          type="button"
          onClick={back}
          aria-label="返回"
        >
          <svg viewBox="0 0 50 50" aria-hidden="true">
            <circle cx="25" cy="25" r="20" fill="#454545" />
            <path
              d="M29 17L19 25L29 33"
              fill="none"
              stroke="white"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </header>
      <div className="historyWindow">
        <div className="historyFade">
          <div
            className="history"
            ref={viewport}
            onScroll={(event) => {
              const el = event.currentTarget;
              following.current =
                el.scrollHeight - el.clientHeight - el.scrollTop <= 72;
            }}
          >
            {rows.length >= 80 && (
              <button className="loadEarlier" onClick={more}>
                加载更早的消息
              </button>
            )}
            <div style={{ paddingTop: size, position: "relative" }}>
              {rendered.map((v) => {
                const m = rows[v.index];
                return (
                  <div
                    {...handlers(m)}
                    ref={v.live ? tail : virtual.measureElement}
                    key={m.id}
                    data-index={v.index}
                    className={selected.includes(m.id) ? "selected" : ""}
                    style={
                      v.live
                        ? undefined
                        : {
                            position: "absolute",
                            width: "100%",
                            top: 0,
                            transform: "translateY(" + v.start + "px)",
                          }
                    }
                  >
                    <HistoryRow
                      rows={rows}
                      index={v.index}
                      room={room}
                      arrival={arrivalEffect?.id === m.id ? arrivalEffect : undefined}
                      reveal={reveal?.id === m.id ? reveal : undefined}
                    />
                  </div>
                );
              })}
            </div>
            {pendingCentered && (
              <div className="centeredLoading">
                <WaitingDots />
              </div>
            )}
            {pendingBubble && (
              <div
                className="row other pendingReply"
                data-separation={waitingPlacement.separation}
              >
                {waitingSpeaker && waitingPlacement.avatar && (
                  <Portrait
                    name={portraitName(waitingSpeaker, "other", room, config)}
                    switchAdmin={waitingSpeaker === "管理员" ? { room: room.id, side: "other" } : undefined}
                  />
                )}
                <Bubble pending>
                  {previewText ? <RichText text={previewText} /> : <WaitingDots />}
                </Bubble>
              </div>
            )}
            {room.mode === "assign" && !!room.members.length && (
              <Assign room={room} />
            )}
          </div>
        </div>
      </div>
      {picking && (
        <div
          className="deleteBar messageSelect"
          role="group"
          aria-label="导出聊天截图"
        >
          <span>已选 {selected.length} 条</span>
          <small>
            {selected.length
              ? `将按对话原顺序导出这 ${selected.length} 条消息，长图自动分页`
              : "点消息进行勾选"}
          </small>
          <div>
            <button
              onClick={() => {
                pick(false);
                choose([]);
              }}
            >
              取消
            </button>
            <button
              disabled={!selected.length}
              onClick={() => previewExport({ room, ids: selected })}
            >
              导出选中
            </button>
            <button onClick={() => previewExport({ room, ids: [] })}>
              导出全部
            </button>
            <button
              className="danger"
              disabled={busy || !selected.length}
              onClick={() =>
                removeMessages(selected)
                  .then(() => {
                    choose([]);
                    pick(false);
                  })
                  .catch(report)
              }
            >
              删除所选
            </button>
          </div>
        </div>
      )}
      {!picking &&
        (error ? (
          <ChatNotice
            tone={error === "已停止生成" ? "stopped" : "error"}
            text={error}
            action={
              chatRetry?.room === room.id && chatRetry.message === last?.id
                ? {
                    label: "重试",
                    run: retryChatNotice,
                    disabled: busy,
                  }
                : undefined
            }
            dismiss={dismissChatNotice}
          />
        ) : (
          <TaskPanel key={room.id} room={room} notice />
        ))}
      <Composer
        hidden={picking}
        room={room}
        settings={settings}
        edit={edit}
        exportImage={() => {
          pick(true);
          choose([]);
        }}
      />
      {exportRequest && (
        <ChatExportDialog
          {...exportRequest}
          close={() => previewExport(undefined)}
        />
      )}
      {menu && (
        <MessageMenu
          key={menu.m.id}
          anchor={menu}
          close={() => open(undefined)}
          pick={() => {
            choose([menu.m.id]);
            pick(true);
          }}
        />
      )}
    </div>
  );
}
