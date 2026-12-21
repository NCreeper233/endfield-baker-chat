import { useEffect, useState } from "react";
import { origin, service } from "../../api";
import { useApp } from "../../store";
import type { Room } from "../../domain";
import { contextFor } from "../../storage";
import { ChatNotice } from "../chat/Notice";
import { cursor, list, type Job, type Exclusion } from "./model";
import { active, labels, retryLocal, type Task } from "./tasks";

type Status = { pending: number; tasks: Task[] };

export function TaskPanel({
  room,
  notice = false,
}: {
  room: Room;
  notice?: boolean;
}) {
  const c = useApp((s) => s.config);
  const base = origin(c);
  const remote = !c.custom && room.origin === base ? room.remote : undefined;
  const key = JSON.stringify([room.id, c.custom, base, remote]);
  const path =
    "/conversations/" + encodeURIComponent(remote || "") + "/memory/tasks";
  const [state, set] = useState<Status & { key: string }>();
  const [expanded, expand] = useState("");
  const [hidden, hide] = useState<string[]>([]);
  const [refresh, reload] = useState(0);
  const [actionError, say] = useState("");
  const [sending, send] = useState(false);
  const enabled = c.custom
    ? c.longMemory || c.compress
    : !!remote && (c.serverLongMemory || c.serverCompress);
  useEffect(() => {
    if (!enabled) return;
    let ticket = 0;
    const ctrl = new AbortController();
    async function read() {
      if (document.hidden) return;
      const n = ++ticket;
      try {
        let value: Status;
        if (c.custom) {
          const current = await cursor(room.id);
          let pending = 0;
          if (!notice && c.longMemory) {
            const [job] = await list<Job>("jobs", room.id);
            const after = job?.cursor ?? current.through;
            const covered = new Set(
              (await list<Exclusion>("sources", room.id))
                .filter((x) => x.id.startsWith("segment:"))
                .flatMap((x) => x.evidence),
            );
            for (const x of await list<Exclusion>("tombstones", room.id))
              for (const id of x.evidence) covered.add(id);
            pending = (await contextFor(room, after)).filter(
              (m) =>
                (job ? m.stamp <= job.end : m.autoMemory) && !covered.has(m.id),
            ).length;
          }
          value = {
            pending,
            tasks: Object.values(current.tasks ?? {}).filter((t) =>
              active(c, t.kind),
            ),
          };
        } else {
          const result: Status = await (
            await service(
              c,
              path + (notice ? "?brief=true" : ""),
              undefined,
              ctrl.signal,
            )
          ).json();
          value = {
            ...result,
            tasks: result.tasks.filter((t) =>
              t.kind === "legacy" || t.kind === "story"
                ? c.serverCompress && c.serverCompressionMode === t.kind
                : c.serverLongMemory,
            ),
          };
        }
        if (n === ticket && !ctrl.signal.aborted) set({ ...value, key });
      } catch {
        if (n === ticket && !ctrl.signal.aborted && !notice) set(undefined);
      }
    }
    function changed(e: Event) {
      if ((e as CustomEvent).detail === room.id) void read();
    }
    void read();
    const timer = remote ? setInterval(read, notice ? 15000 : 5000) : undefined;
    if (c.custom) window.addEventListener("memory-change", changed);
    document.addEventListener("visibilitychange", read);
    return () => {
      ctrl.abort();
      clearInterval(timer);
      window.removeEventListener("memory-change", changed);
      document.removeEventListener("visibilitychange", read);
    };
  }, [room, c, key, notice, refresh, enabled, path, remote]);
  if (!enabled || state?.key !== key) return null;
  const failed = state.tasks.filter((t) => t.reason && !t.due);
  const token = (t: Task) => key + t.kind + t.changed;
  async function retry(t: Task) {
    send(true);
    say("");
    try {
      if (c.custom) await retryLocal(room.id, t.kind);
      else await service(c, path + "/" + t.kind + "/retry", {});
      reload((n) => n + 1);
    } catch {
      say("未能提交重试，请检查连接后再试");
    } finally {
      send(false);
    }
  }
  if (notice) {
    const task = failed.find((t) => !hidden.includes(token(t)));
    if (!task) return null;
    const id = token(task);
    const open = expanded === id;
    return (
      <ChatNotice
        tone="error"
        text={labels[task.kind] + "暂未完成"}
        detail={
          actionError ||
          (open
            ? task.reason + "。原始消息已保留。"
            : "不影响继续聊天，原始消息已保留。")
        }
        action={{
          label: open ? "重新处理" : "查看原因",
          disabled: sending,
          run: () => (open ? void retry(task) : expand(id)),
        }}
        dismiss={() => {
          say("");
          hide((old) => [...old.slice(-8), id]);
        }}
      />
    );
  }
  return (
    <>
      <article>
        <div>
          后台任务
          <small>
            {(c.custom ? c.longMemory : c.serverLongMemory)
              ? "待整理 " + state.pending + " 条消息"
              : "长期记忆已关闭"}
            {actionError && " · " + actionError}
          </small>
        </div>
      </article>
      {state.tasks.map((t) => (
        <article key={t.kind}>
          <div>
            {labels[t.kind]}
            <small>
              上次成功 ·{" "}
              {t.success ? new Date(t.success).toLocaleString() : "暂无记录"}
            </small>
            {t.reason && !t.due && (
              <small data-tone="warn">
                {t.reason} · 已尝试 {t.attempts} 次
              </small>
            )}
          </div>
          {t.reason && !t.due && (
            <button disabled={sending} onClick={() => void retry(t)}>
              重新处理
            </button>
          )}
        </article>
      ))}
    </>
  );
}
