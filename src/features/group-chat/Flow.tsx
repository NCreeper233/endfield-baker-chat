import { useState, useRef, useEffect } from "react";
import { useApp, saveRoom, send, report, stop } from "../../store";
import type { Room } from "../../domain";
export function Assign({ room }: { room: Room }) {
  const [open, toggle] = useState(false),
    busy = useApp((s) => s.busy),
    root = useRef<HTMLDivElement>(null);
  const members = room.members.filter((n) => n !== room.role);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) toggle(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        toggle(false);
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    root.current?.scrollIntoView({ block: "nearest" });
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
  const target = room.target || members[0];
  return (
    <div className="assign" ref={root}>
      <button
        disabled={busy}
        aria-label={`让 ${target} 发言一次`}
        onClick={() => {
          toggle(false);
          void send();
        }}
      >
        {busy ? "发言中…" : "指定发言"}
      </button>
      <button
        disabled={busy}
        aria-label={"指定发言角色：" + target}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        {target}
        <svg viewBox="0 0 12 8">
          <path d="M0 0H12L6 8Z" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="actionMenu" role="listbox" aria-label="选择回复成员">
          <div>
            MEMBERS<span>指定发言</span>
          </div>
          {members.map((n) => (
            <button
              key={n}
              role="option"
              aria-selected={n === target}
              onClick={() => {
                toggle(false);
                saveRoom({ ...room, target: n }).catch(report);
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
export function Run({ room }: { room: Room }) {
  const busy = useApp((s) => s.busy);
  const label = busy ? "暂停对话" : room.started ? "恢复对话" : "开启对话";
  return (
    <button
      className="runGroup"
      title={label}
      aria-label={label}
      aria-pressed={busy}
      onClick={() => {
        if (busy) stop();
        else if (room.role === "observer" && !room.topic)
          report("请先设置话题");
        else void send(undefined, undefined, undefined, Infinity);
      }}
    >
      <i />
    </button>
  );
}
