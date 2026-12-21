import { Weights } from "./Weights";
import { remoteMemory } from "../../archive";
import { randomId } from "../../id";
import { useState, useLayoutEffect, useRef } from "react";
import {
  avatar,
  makeRoom,
  names,
  slug,
  type Room,
  failure,
} from "../../domain";
import { saveRoom, select, useApp } from "../../store";
import { Sheet } from "../announcements/Startup";
import ui from "../announcements/Startup.module.scss";
import "./group.scss";
const modes = [
  ["round", "轮流模式", "我发言后，成员按顺序依次回复"],
  ["weighted", "加权模式", "权重越高越可能先发言，每轮每人一次"],
  ["smart", "智能模式", "由系统判断下一个发言的成员"],
  ["assign", "指定模式", "我指定成员，被点名者单独回复"],
];
function titleOf(members: string[], role: string) {
  const mine = role === "admin" ? "管理员" : role === "observer" ? "" : role;
  const others = members.filter((name) => name !== mine);
  const suffix = role === "observer" ? "的群聊（旁观）" : "的群聊";
  if (others.length > 3) {
    return `${others.slice(0, 3).join("、")}等${others.length}人${mine ? `和${mine}` : ""}${suffix}`;
  }
  const participants = mine ? [...others, mine] : others;
  return `${participants.slice(0, -1).join("、")}${participants.length > 1 ? "和" : ""}${participants.at(-1) ?? ""}${suffix}`;
}
function Members({
  items,
  chosen,
  role,
  toggle,
  remove = false,
}: {
  items: string[];
  chosen: string[];
  role: string;
  toggle: (n: string) => void;
  remove?: boolean;
}) {
  const [page, setPage] = useState(0),
    [limit, setLimit] = useState(10);
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = grid.current!,
      frame = el.closest<HTMLElement>('[role="dialog"]')!;
    const resize = () => {
      if (!el.offsetWidth) return;
      const css = getComputedStyle(el);
      const columns = css.gridTemplateColumns.split(" ").length;
      const scroller = el.closest(".groupDialog")!.parentElement!;
      const pages = el.nextElementSibling?.matches("nav") ? 38 : 0;
      const space =
        innerHeight -
        32 -
        frame.offsetHeight +
        el.offsetHeight -
        (scroller.scrollHeight - scroller.clientHeight) +
        pages -
        38;
      const rows = Math.max(
        1,
        Math.floor((space + 6) / (parseFloat(css.gridAutoRows) + 6)),
      );
      setLimit(columns * rows);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(frame);
    ro.observe(el);
    window.addEventListener("resize", resize);
    resize();
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);
  const pages = Math.max(1, Math.ceil(items.length / limit)),
    current = Math.min(page, pages - 1);
  return (
    <>
      <div className="memberGrid" ref={grid}>
        {items.slice(current * limit, (current + 1) * limit).map((n) => (
          <button
            key={n}
            aria-label={remove ? "移除 " + n : n}
            aria-pressed={!remove && chosen.includes(n)}
            disabled={remove && (chosen.length <= 2 || role === n)}
            onClick={() => toggle(n)}
          >
            <img src={avatar(n)} alt="" />
            <span>{n}</span>
            <small>
              {role === n
                ? "扮演中"
                : remove
                  ? "×"
                  : chosen.includes(n)
                    ? "✓"
                    : ""}
            </small>
          </button>
        ))}
      </div>
      {pages > 1 && (
        <nav aria-label="成员分页">
          <button disabled={!current} onClick={() => setPage(current - 1)}>
            上一页
          </button>
          {current + 1} / {pages}
          <button
            disabled={current === pages - 1}
            onClick={() => setPage(current + 1)}
          >
            下一页
          </button>
        </nav>
      )}
    </>
  );
}
export function Create({
  existing,
  close,
}: {
  existing?: Room;
  close: () => void;
}) {
  const [created, finish] = useState<Room>();
  const [members, set] = useState(existing?.members ?? []),
    [role, identify] = useState(existing?.role ?? "admin"),
    [mode, change] = useState(existing?.mode ?? "weighted"),
    [name, rename] = useState(existing?.name ?? "");
  const [section, tab] = useState(0),
    [hint, warn] = useState(""),
    [picker, pick] = useState(false),
    [weights, adjust] = useState(existing?.weights ?? {}),
    [draft, weigh] = useState<Record<string, number>>(),
    [saving, lock] = useState(false);
  const busy = useApp((s) => !!existing && s.busyRooms.has(existing.id));
  const label =
    role === "admin" ? "管理员" : role === "observer" ? "旁观" : "扮演 " + role;
  function toggle(n: string) {
    if (existing && members.includes(n) && members.length <= 2)
      return warn("群聊至少保留 2 位成员");
    if (n === role) return warn(`正在扮演「${n}」，如需取消请先切换身份`);
    warn("");
    set(members.includes(n) ? members.filter((m) => m !== n) : [...members, n]);
  }
  async function save() {
    if (saving || busy || members.length < 2) return;
    lock(true);
    try {
      const title = name.trim() || titleOf(members, role);
      const room = existing
        ? { ...existing, name: title, members }
        : makeRoom(title, members);
      if (
        existing &&
        (existing.mode !== mode ||
          existing.role !== role ||
          existing.members.join() !== members.join())
      ) {
        if (existing.remote && existing.origin) {
          room.serverBackup = await remoteMemory(
            existing,
            useApp.getState().config,
          );
          room.retired = [
            ...(existing.retired ?? []),
            { origin: existing.origin, remote: existing.remote },
          ];
          room.restoreHistory = { revision: randomId() };
        }
        delete room.remote;
        if (room.serverBackup)
          room.serverBackup = {
            ...room.serverBackup,
            members: members.map(slug),
          };
        room.paused = false;
      }
      room.role = role;
      room.mode = mode;
      room.weights = Object.fromEntries(
        members.map((n) => [n, weights[n] ?? 50]),
      );
      const candidates = members.filter((n) => n !== role);
      room.target =
        mode === "assign"
          ? candidates.includes(room.target)
            ? room.target
            : candidates[0]
          : "";
      await saveRoom(room);
      if (!existing) {
        await select(room);
        finish(room);
        return;
      }
      close();
    } catch (e) {
      warn(failure(e));
      lock(false);
    }
  }
  if (created)
    return (
      <Weights
        members={created.members}
        initial={weights}
        close={close}
        save={(scores) => saveRoom({ ...created, weights: scores })}
      />
    );
  const sections = existing
    ? ["群聊资料", "群聊成员", "发言设置"]
    : ["选择成员", "我的身份", "发言模式"];
  const list = (
    <section hidden={section !== Number(!!existing)}>
      <p>
        {existing ? "群聊成员" : "已选"} {members.length} 人
        {!existing && "（至少 2 人成组）"}
      </p>
      <Members
        items={existing ? members : names}
        chosen={members}
        role={role}
        toggle={toggle}
        remove={!!existing}
      />
      {existing && <button onClick={() => pick(true)}>＋ 添加成员</button>}
    </section>
  );
  return (
    <Sheet
      title={existing ? "群聊设置" : "创建群聊"}
      icon={existing && !picker ? "groupSettings" : "group"}
      close={existing ? (picker ? () => pick(false) : save) : close}
      buttons={(leave) => (
        <>
          {!existing && <button onClick={() => leave(close)}>取消</button>}
          <button
            className={ui.dark}
            disabled={members.length < 2 || saving || busy}
            onClick={() => (picker ? pick(false) : leave(save))}
          >
            {picker ? "返回设置" : existing ? "完成" : "创建群聊"}
          </button>
        </>
      )}
    >
      <div className="groupDialog" data-edit={!!existing}>
        {picker ? (
          <Members
            items={names.filter((n) => !members.includes(n))}
            chosen={members}
            role={role}
            toggle={toggle}
          />
        ) : (
          <>
            <nav className="compactGroup">
              {sections.map((v, i) => (
                <button
                  key={v}
                  aria-pressed={section === i}
                  onClick={() => tab(i)}
                >
                  {v}
                </button>
              ))}
            </nav>
            {!existing && list}
            <section hidden={section !== Number(!existing)}>
              {existing && (
                <label>
                  群聊名称
                  <input
                    value={name}
                    placeholder="输入群聊名称"
                    onChange={(e) => rename(e.target.value)}
                  />
                </label>
              )}
              <label>
                我的身份
                {existing ? (
                  <span>{label}</span>
                ) : (
                  <select
                    value={role}
                    onChange={(e) => {
                      const n = e.target.value;
                      identify(n);
                      warn("");
                      if (names.includes(n) && !members.includes(n))
                        set([...members, n]);
                    }}
                  >
                    <option value="admin">管理员</option>
                    <option value="observer">旁观</option>
                    {names.map((n) => (
                      <option key={n} value={n}>
                        扮演 {n}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            </section>
            {existing && list}
            <section hidden={section !== 2}>
              聊天形式
              <div className="modeGrid">
                {modes.map(([id, text, desc]) => (
                  <button
                    key={id}
                    aria-pressed={mode === id}
                    onClick={() => change(id)}
                  >
                    {text}
                    <small>{desc}</small>
                  </button>
                ))}
              </div>
              {mode === "assign" && (
                <small>
                  指定谁发言请到聊天区最后一条消息下方的「指定发言」里选择
                </small>
              )}
              {existing && mode === "weighted" && (
                <button onClick={() => weigh({ ...weights })}>
                  调整发言权重…
                </button>
              )}
            </section>
            {!existing && (
              <p>
                {members.length >= 2
                  ? `将创建：${titleOf(members, role)}（我的身份：${label}）`
                  : "请至少选择 2 个角色"}
              </p>
            )}
          </>
        )}
        {hint && <p role="alert">{hint}</p>}
      </div>
      {draft && (
        <Weights
          members={members}
          initial={draft}
          close={() => weigh(undefined)}
          save={async (scores) => {
            adjust(scores);
            if (existing) await saveRoom({ ...existing, weights: scores });
          }}
        />
      )}
    </Sheet>
  );
}
