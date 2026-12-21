import { useState, useEffect } from "react";
import { Sheet } from "../announcements/Startup";
import { z } from "zod";
import { origin, service } from "../../api";
import { configure, saveRoom, useApp, report } from "../../store";
import { failure, type Room } from "../../domain";
import { CompressionSettings } from "./MemorySettings";
import { storyCheckpoint } from "../../serverBackup";
import { scene, storyText } from "./model";
import { TaskPanel } from "./TaskPanel";
import { Switch } from "../settings/Controls";
import { SiliconFlowProvider } from "./providers";
import { ConfirmSheet } from "../announcements/ConfirmSheet";

const snapshot = z.object({
  story: scene.nullable(),
  summary: z.object({ text: z.string(), through: z.number() }).nullish(),
  checkpoint: storyCheckpoint.nullish(),
  cursor: z.number(),
  failures: z.number(),
  items: z.array(
    z.object({
      id: z.string(),
      subject: z.string(),
      predicate: z.string(),
      value: z.string(),
      status: z.string(),
      pinned: z.boolean(),
      profile: z.boolean().optional(),
      type: z.string().optional(),
    }),
  ),
});

export function ServerMemory() {
  const { config, rooms, active, latestByRoom, busy } = useApp();
  const [chosen, pick] = useState(active?.id);
  const room = rooms.find((r) => r.id === chosen) ?? rooms[0];
  if (!room) return null;
  return (
    <>
      <h3>上下文压缩</h3>
      <CompressionSettings />
      <h3>长期记忆</h3>
      <article>
        <div>
          启用长期记忆
          <small>
            默认模式下所有单聊和群聊通用，各子对话独立记忆。每 10 轮自动整理，使用内置模型和硅基流动向量服务。关闭后保留已有记忆。
          </small>
        </div>
        <Switch
          value={config.serverLongMemory ? 0 : 1}
          disabled={busy}
          set={(i) => void configure({ serverLongMemory: !i }).catch(report)}
        />
      </article>
      <h3>管理单个对话</h3>
      <article>
        <div>
          选择子对话<small>查看、回溯和清空仅作用于所选对话。</small>
        </div>
        <select
          aria-label="记忆所属对话"
          value={room.id}
          onChange={(e) => pick(e.target.value)}
        >
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.favorite && "★ "}{r.name} · {r.displayTitle || latestByRoom[r.id]?.text.slice(0, 56) || "暂无消息"}
            </option>
          ))}
        </select>
      </article>
      <Controls
        key={JSON.stringify([origin(config), room.id, room.remote])}
        room={room}
      />
      <TaskPanel key={room.id} room={room} />
    </>
  );
}

const questions = {
  clear: [
    "清空会话记忆",
    "删除当前会话的剧情、画像与长期记忆。原始聊天仍用于最近上下文。",
  ],
  backfill: [
    "整理历史",
    "将当前会话的历史文字交给整理模型重新分析，可能产生额外用量。",
  ],
  forget: [
    "遗忘此条",
    "同时移除使用相同证据的记忆和滚动剧情，原始消息仍保留。",
  ],
};
function Controls({ room }: { room: Room }) {
  const { config, busyRooms } = useApp();
  const busy = busyRooms.has(room.id);
  const [loading, wait] = useState(false);
  const [view, show] = useState(false);
  const [status, setStatus] = useState("");
  const [connection, setConnection] = useState("");
  const [ask, confirm] = useState<{
    action: keyof typeof questions;
    id?: string;
  }>();
  const remote = room.origin === origin(config) ? room.remote : undefined;
  const locked = busy || loading;
  async function run(action: string, id?: string) {
    if (locked) return;
    wait(true);
    try {
      const path =
        "/conversations/" + encodeURIComponent(remote ?? "") + "/memory";
      if (action === "clear" && !remote && room.serverBackup) {
        const backup = room.serverBackup;
        await saveRoom({
          ...room,
          serverBackup: {
            ...backup,
            story: null,
            checkpoint: null,
            summary: null,
            items: [],
            floor: backup.messages.length,
            cursor: backup.messages.length,
          },
        });
        return;
      }
      if (remote) await service(config, path, { action, id });
      if (remote) {
        setStatus(
          action === "backfill"
            ? "已加入整理队列，稍后刷新查看。"
            : "已清空会话记忆。",
        );
      }
    } catch (error) {
      report(error);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {ask && (
        <ConfirmSheet
          title={questions[ask.action][0]}
          message={questions[ask.action][1]}
          confirmLabel="确认"
          danger={ask.action === "clear" || ask.action === "forget"}
          close={() => confirm(undefined)}
          accept={() => void run(ask.action, ask.id)}
        />
      )}
      <article>
        <div>
          内置向量服务
          <small role="status">
            {connection || "硅基流动 · BAAI/bge-m3，无需填写密钥。"}
          </small>
        </div>
        <button
          disabled={locked}
          onClick={async () => {
            wait(true);
            setConnection("正在连接…");
            try {
              const size = await new SiliconFlowProvider(
                { ...config, serverVectors: true },
                "测试向量",
              ).testConnection();
              setConnection("已连接 · " + size + " 维");
            } catch (e) {
              setConnection(e instanceof Error ? e.message : "连接失败");
            } finally {
              wait(false);
            }
          }}
        >
          测试连接
        </button>
      </article>
      {!remote && room.serverBackup && (
        <article>
          <div>
            已导入 {room.serverBackup.items.length} 条服务端记忆
            <small>
              将在使用内置服务续聊时恢复到独立会话。
              {room.serverBackup.story?.plot.join(" · ")}
            </small>
          </div>
          <button
            disabled={locked}
            onClick={() => confirm({ action: "clear" })}
          >
            清空记忆
          </button>
        </article>
      )}
      {view && <ServerMemoryDialog room={room} close={() => show(false)} />}
      <article className="memoryButtons">
        <button onClick={() => show(true)}>查看记忆</button>
        {remote && config.serverLongMemory && (
          <button
            disabled={locked}
            onClick={() => confirm({ action: "backfill" })}
          >
            整理历史
          </button>
        )}
      </article>
      {remote && (
        <article>
          <div>
            服务端记录
            <small>
              {status || "查看当前剧情和已有记忆，或整理过往聊天。"}
            </small>
          </div>
          <button
            disabled={locked}
            onClick={() => confirm({ action: "clear" })}
          >
            清空记忆
          </button>
        </article>
      )}
    </>
  );
}

type View = "记忆" | "剧情" | "画像" | "关系" | "归档";
export function ServerMemoryDialog({
  room,
  initial = "记忆",
  close,
}: {
  room: Room;
  initial?: "记忆" | "剧情";
  close: () => void;
}) {
  const { config, busyRooms } = useApp();
  const busy = busyRooms.has(room.id);
  const remote = room.origin === origin(config) ? room.remote : undefined;
  const path = "/conversations/" + encodeURIComponent(remote ?? "") + "/memory";
  const [tab, setTab] = useState<View>(initial);
  const [data, setData] = useState<z.infer<typeof snapshot>>();
  const [query, search] = useState("");
  const [limit, more] = useState(40);
  const [error, tell] = useState("");
  const [loading, wait] = useState(!!remote);
  const [refresh, reload] = useState(0);
  const [deleting, ask] = useState<string>();
  const backup = remote ? undefined : room.serverBackup;
  const source = data ?? backup;
  const entries =
    data?.items ??
    backup?.items.map(({ data, status, pinned }, i) => ({
      ...data,
      id: String(i),
      status,
      pinned,
    })) ??
    [];
  const items = entries.filter((m) => {
    if (tab === "画像" && !m.profile) return false;
    if (tab === "关系" && m.type !== "relational") return false;
    if (tab === "归档" ? m.status === "active" : m.status !== "active")
      return false;
    return [m.subject, m.predicate, m.value]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  useEffect(() => {
    if (!remote) return;
    const ctrl = new AbortController();
    wait(true);
    tell("");
    void service(config, path, undefined, ctrl.signal)
      .then((r) => r.json())
      .then((raw) => {
        if (!ctrl.signal.aborted) setData(snapshot.parse(raw));
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) tell(failure(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) wait(false);
      });
    return () => ctrl.abort();
  }, [config, remote, path, refresh]);
  async function change(action: "pin" | "unpin" | "forget", id: string) {
    if (!remote || busy || loading) return;
    wait(true);
    try {
      await service(config, path, { action, id });
      setData(undefined);
      reload((n) => n + 1);
    } catch (e) {
      tell(failure(e));
      wait(false);
    }
  }
  return (
    <Sheet
      title={room.name + " · 对话记忆"}
      icon="memory"
      close={close}
      buttons={(leave) => <button onClick={() => leave(close)}>完成</button>}
    >
      <div className="memoryView">
        <nav>
          {(["记忆", "剧情", "画像", "关系", "归档"] as const).map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                setTab(t);
                search("");
                more(40);
              }}
            >
              {t}
            </button>
          ))}
        </nav>
        {remote && (
          <div className="memoryActions">
            <button disabled={loading} onClick={() => reload((n) => n + 1)}>
              {loading ? "读取中…" : "刷新"}
            </button>
            {data && <small>已整理至第 {data.cursor} 条消息</small>}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {backup && <p>已导入的记忆可在此预览，使用默认模式续聊后即可管理。</p>}
        {!remote && !backup && (
          <p>此对话还没有内置服务记录。使用默认模式发送消息后即可查看。</p>
        )}
        {source &&
          (tab === "剧情" ? (
            <>
              {source.summary && (
                <div className="memoryItem">
                  旧版总结 · {source.summary.text}
                </div>
              )}
              {source.checkpoint && (
                <div className="memoryItem">
                  剧情压缩 · 已整理至第 {source.checkpoint.through} 条{"\n"}
                  {storyText(source.checkpoint.story)}
                </div>
              )}
              {source.story &&
                (!source.checkpoint ||
                  storyText(source.story) !==
                    storyText(source.checkpoint.story)) && (
                  <div className="memoryItem">
                    长期记忆中的剧情{"\n"}
                    {storyText(source.story)}
                  </div>
                )}
              {!source.summary && !source.checkpoint && !source.story && (
                <p>暂未生成剧情摘要</p>
              )}
            </>
          ) : (
            <>
              <input
                placeholder="搜索当前对话记忆"
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  more(40);
                }}
              />
              {!items.length && (
                <p>
                  {query ? "没有匹配的记录" : "暂无" + tab + "记录"}
                  {!query &&
                    !config.serverLongMemory &&
                    "。长期记忆已关闭，已有记忆会保留。"}
                </p>
              )}
              {items.slice(0, limit).map((m) => (
                <div key={m.id} className="memoryItem">
                  <strong>
                    {m.subject} · {m.predicate}
                  </strong>
                  {m.pinned && "（固定）"}
                  {m.status !== "active" && (
                    <small>
                      {m.status === "expired"
                        ? "已过期"
                        : m.status === "dormant"
                          ? "休眠"
                          : "历史记录"}
                    </small>
                  )}
                  <div>{m.value}</div>
                  {remote && (
                    <div className="memoryActions">
                      <button
                        disabled={busy || loading}
                        onClick={() =>
                          void change(m.pinned ? "unpin" : "pin", m.id)
                        }
                      >
                        {m.pinned ? "取消固定" : "固定"}
                      </button>
                      <button
                        disabled={busy || loading}
                        onClick={() => ask(m.id)}
                      >
                        遗忘
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {items.length > limit && (
                <button onClick={() => more((n) => n + 40)}>加载更多</button>
              )}
            </>
          ))}
      </div>
      {deleting && (
        <ConfirmSheet
          title={questions.forget[0]}
          message={questions.forget[1]}
          confirmLabel="遗忘"
          danger
          close={() => ask(undefined)}
          accept={() => void change("forget", deleting)}
        />
      )}
    </Sheet>
  );
}
