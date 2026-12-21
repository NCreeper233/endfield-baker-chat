import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AtSign,
  Brain,
  BookOpen,
  NotebookPen,
  ImagePlus,
  Smile,
  Camera,
  MessageSquare,
  MessageCircleMore,
  SkipForward,
  ListOrdered,
  UsersRound,
  Settings,
} from "lucide-react";
import { Run } from "../group-chat/Flow";
import { send, speak, stop, useApp, report } from "../../store";
import { asData } from "../../archive";
import { Choices } from "./Choices";
import { hasLongMemory, type Room } from "../../domain";
import "./composer.scss";
import { MemoryDialog, type Tab } from "../memory/MemoryDialog";
import { ServerMemoryDialog } from "../memory/ServerMemory";
import { runMemory } from "../memory/scheduler";

const emojis = Array.from(
  { length: 37 },
  (_, i) => `sns_emoji_${String(i + 1).padStart(3, "0")}`,
);
type Popup = "tools" | "emoji" | "closing" | "mention" | "";
export function Composer({
  hidden,
  room,
  settings,
  edit,
  exportImage,
}: {
  hidden: boolean;
  room: Room;
  settings: () => void;
  edit: () => void;
  exportImage: () => void;
}) {
  const busy = useApp((s) => s.busy),
    config = useApp((s) => s.config);
  const [draft, write] = useState(""),
    [image, attach] = useState("");
  const [panel, popup] = useState<Popup>(""),
    [choices, toggleChoices] = useState(false);
  const [query, search] = useState(""),
    [index, highlight] = useState(0);
  const [expanded, expand] = useState(false),
    [overflow, mark] = useState(false);
  const run = room.members.length > 0 && room.mode !== "assign";
  const observer = run && room.role === "observer";
  const [memoryTab, showMemory] = useState<Tab>();
  const locked = busy && (!run || observer);
  const members = room.members.filter((n) => n.includes(query));
  const field = useRef<HTMLTextAreaElement>(null),
    file = useRef<HTMLInputElement>(null),
    shell = useRef<HTMLDivElement>(null);
  const measuredWidth = useRef(0);
  useLayoutEffect(() => {
    const input = field.current!;
    function grow() {
      const narrow = matchMedia(
        "(max-width:768px), (pointer:coarse) and (max-height:768px)",
      ).matches;
      if (!narrow || !config.largeInput) expand(false);
      if (expanded) return;
      input.style.height = "0px";
      const height = input.scrollHeight;
      input.style.height = height + "px";
      mark(config.largeInput && narrow && height > 59.4);
    }
    function onResize() {
      if (measuredWidth.current !== input.clientWidth) {
        measuredWidth.current = input.clientWidth;
        grow();
      }
    }
    measuredWidth.current = input.clientWidth;
    grow();
    const observer = new ResizeObserver(onResize);
    observer.observe(input);
    return () => observer.disconnect();
  }, [draft, hidden, expanded, config.largeInput]);
  useEffect(() => {
    if (!expanded) return;
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        expand(false);
      }
    }
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [expanded]);
  useEffect(() => {
    if (!panel) return;
    function dismiss() {
      popup(
        panel === "emoji" &&
          !matchMedia("(prefers-reduced-motion:reduce)").matches
          ? "closing"
          : "",
      );
    }
    function outside(e: PointerEvent) {
      if (!(e.target as Element).closest(".composePop,.moreTools")) dismiss();
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        dismiss();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [panel]);
  function insert(text: string, replace = 0) {
    const input = field.current!;
    input.focus({ preventScroll: true });
    input.setRangeText(
      text,
      Math.max(0, input.selectionStart - replace),
      input.selectionEnd,
      "end",
    );
    write(input.value);
  }
  function mention(name: string) {
    insert("@" + name + " ", query.length + 1);
    popup("");
  }
  function update() {
    const input = field.current!;
    write(input.value);
    const match = input.value
      .slice(0, input.selectionStart)
      .match(/@([^@\s]*)$/);
    if (match && room.members.some((n) => n.includes(match[1]))) {
      search(match[1]);
      highlight(0);
      popup("mention");
    } else popup("");
  }
  function submit() {
    if (
      locked ||
      (!draft.trim() && !image) ||
      !speak(draft, image || undefined)
    )
      return;
    expand(false);

    write("");
    attach("");
    popup("");
    toggleChoices(false);
  }
  return (
    <div
      className="composeShell"
      data-wide={expanded}
      style={hidden ? { display: "none" } : undefined}
      ref={shell}
    >
      {memoryTab &&
        (config.custom ? (
          <MemoryDialog
            key={room.id}
            initial={memoryTab}
            room={room}
            close={() => showMemory(undefined)}
          />
        ) : (
          <ServerMemoryDialog
            key={JSON.stringify([room.id, room.remote, room.origin])}
            room={room}
            initial={memoryTab === "剧情" ? "剧情" : "记忆"}
            close={() => showMemory(undefined)}
          />
        ))}
      {image && (
        <button
          className="attached"
          onClick={() => attach("")}
          aria-label="移除图片"
        >
          <img height={48} src={image} /> ×
        </button>
      )}
      <input
        hidden
        ref={file}
        type="file"
        accept="image/png,image/webp,image/jpeg"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f)
            try {
              attach(await asData(f));
            } catch (err) {
              report(err);
            }
        }}
      />
      {expanded && (
        <>
          <div className="wideMask" onClick={() => expand(false)} />
          <div className="wideSheet" />
        </>
      )}
      {(expanded || overflow) && !locked && (
        <button
          className="expandField"
          aria-label={expanded ? "收起输入框" : "扩大输入框"}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            popup("");
            expand(!expanded);
            field.current?.focus({ preventScroll: true });
          }}
        >
          <i />
        </button>
      )}
      <div className="textField">
        <textarea
          rows={1}
          placeholder={
            observer
              ? busy
                ? "对话进行中，暂停后可输入新话题"
                : "请先输入话题并发送"
              : "发消息"
          }
          aria-label={observer ? "话题输入框" : "发消息输入框"}
          ref={field}
          value={draft}
          readOnly={busy && (!run || observer)}
          onChange={update}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (panel === "mention" && members.length) {
              if (["ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                highlight(
                  (index + (e.key === "ArrowDown" ? 1 : -1) + members.length) %
                    members.length,
                );
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                mention(members[index]);
                return;
              }
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (locked) return;
              if (e.shiftKey || e.metaKey || e.ctrlKey) insert("\n");
              else submit();
            }
          }}
        />
        {busy && !run ? (
          <button aria-label="停止" onClick={stop}>
            <i />
          </button>
        ) : (
          <button
            disabled={locked}
            aria-label={observer ? "给出话题" : "发送"}
            onClick={submit}
          >
            <img alt="" src="./materials/icon_sns_chat_04.svg" />
          </button>
        )}
      </div>
      {run && <Run room={room} />}
      <button
        className="moreTools"
        aria-label="更多操作"
        aria-expanded={panel === "tools"}
        onClick={() => popup(panel === "tools" ? "" : "tools")}
      >
        <i />
      </button>
      {panel === "tools" && (
        <div
          className="actionMenu composePop toolsPop"
          role="group"
          aria-label="更多操作"
          onClick={(e) => {
            if ((e.target as Element).closest("button"))
              popup((v) => (v === "tools" ? "" : v));
          }}
        >
          <div>
            TOOLS<span>更多操作</span>
          </div>
          <button
            hidden={observer}
            disabled={locked}
            onClick={() => {
              toggleChoices(false);
              popup("emoji");
            }}
          >
            <Smile />
            表情
          </button>
          <button
            hidden={observer}
            disabled={locked}
            onClick={() => file.current?.click()}
          >
            <ImagePlus />
            上传图片
          </button>
          {!!room.members.length && (
            <button
              disabled={locked}
              onClick={() => {
                insert("@");
                update();
              }}
            >
              <AtSign />
              提及成员
            </button>
          )}
          {!observer && config.recommend && (
            <button
              aria-pressed={choices}
              disabled={busy}
              onClick={() => toggleChoices(!choices)}
            >
              <MessageSquare />
              推荐选项{config.custom && <small>（调用当前模型）</small>}
            </button>
          )}
          <button onClick={() => showMemory("记忆")}>
            <Brain />
            当前对话记忆
          </button>
          {hasLongMemory(config) && (
            <button
              disabled={busy}
              onClick={() => {
                showMemory("记忆");
                void runMemory(config, room, true).catch(report);
              }}
            >
              <NotebookPen />
              整理本次对话
            </button>
          )}
          <button onClick={() => showMemory("剧情")}>
            <BookOpen />
            当前剧情摘要
          </button>
          <button onClick={exportImage}>
            <Camera />
            导出聊天截图
          </button>
          <button disabled={busy} onClick={() => send()}>
            {room.members.length ? <SkipForward /> : <MessageCircleMore />}
            {room.members.length ? "下一句" : "继续说"}
          </button>
          {!!room.members.length && (
            <>
              {run && (
                <button
                  disabled={busy}
                  onClick={() =>
                    send(undefined, undefined, undefined, room.members.length)
                  }
                >
                  <ListOrdered />
                  依次推进一轮
                </button>
              )}
              <button disabled={busy} onClick={edit}>
                <UsersRound />
                群设置
              </button>
            </>
          )}
          <button className="mobileSettings" onClick={settings}>
            <Settings />
            设置
          </button>
        </div>
      )}
      {(panel === "emoji" || panel === "closing") && (
        <div
          className="emojiSheet composePop"
          role="group"
          aria-label="表情"
          data-leaving={panel === "closing"}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget && panel === "closing") popup("");
          }}
        >
          <div>
            {emojis.map((id) => (
              <button
                key={id}
                aria-label={`[${id}]`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(`[${id}]`)}
              >
                <img alt="" src={`./emojis/${id}.webp`} />
              </button>
            ))}
          </div>
        </div>
      )}
      {panel === "mention" && (
        <div className="actionMenu composePop mention">
          <div>
            MENTION<span>提及成员</span>
          </div>
          {members.map((n, i) => (
            <button
              aria-pressed={index === i}
              key={n}
              onClick={() => mention(n)}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      {config.recommend && !observer && (
        <Choices
          room={room}
          open={choices && !hidden && !busy}
          locked={locked}
          dismiss={() => toggleChoices(false)}
        />
      )}
    </div>
  );
}
