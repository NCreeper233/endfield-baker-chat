import { useState, useEffect } from "react";
import { Sheet } from "../announcements/Startup";
import { ConfirmSheet } from "../announcements/ConfirmSheet";
import { legacySummaryFor } from "../../api";
import { type Room, failure, usesStoryCompression } from "../../domain";
import { useApp } from "../../store";
import { inventory, modify } from "./repository";
import {
  describe,
  life,
  roundIndex,
  storyText,
  type Trace,
  type Fact,
} from "./model";
import { backfill, changeJob, runMemory, wake } from "./scheduler";
import { recall } from "./recall";
import "./memory.scss";

const tabs = ["记忆", "剧情", "画像", "关系", "归档", "回溯", "诊断"] as const;
export type Tab = (typeof tabs)[number];
type Snapshot = Awaited<ReturnType<typeof inventory>>;
const time = (stamp: number) =>
  new Date(stamp).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
function Diagnostics({ trace, items }: { trace: Trace; items: Fact[] }) {
  return (
    <details>
      <summary>
        {time(trace.stamp)} · 召回{" "}
        {trace.results.filter((h) => !h.reason).length} 条 · {trace.elapsed} ms
      </summary>
      {trace.query && <p>{trace.query}</p>}
      <p>
        向量 {trace.vector}　关键词 {trace.keyword}　图谱 {trace.graph}
      </p>
      <p>
        估算 Token　记忆 {trace.memory}　剧情 {trace.summary}　最近消息{" "}
        {trace.history}
      </p>
      {trace.results.map((h) => {
        const f = items.find((x) => x.id === h.id);
        return (
          <div className="memoryItem" key={h.id}>
            <strong>
              {h.reason || "选中"} · {h.score.toFixed(3)}
            </strong>
            <div>{f ? describe(f) : "来源已移除"}</div>
            {f && h.graph > 0 && (
              <small>关联实体　{[f.subject, ...f.entities].join(" · ")}</small>
            )}
            <small>
              语义 {h.similarity.toFixed(3)}　BM25 {h.bm25.toFixed(2)}　图谱{" "}
              {h.graph.toFixed(2)}　{f && time(f.stamp)}
            </small>
          </div>
        );
      })}
    </details>
  );
}
type MemoryDialogProps = {
  room: Room;
  initial: Tab;
  close: () => void;
};

export function MemoryDialog({ room, initial, close }: MemoryDialogProps) {
  const { config: c, busyRooms } = useApp();
  const busy = busyRooms.has(room.id);
  const [tab, setTab] = useState<Tab>(initial);
  const [deleting, setDeleting] = useState<Fact>();
  const [data, setData] = useState<Snapshot>();
  const [error, tell] = useState("");
  const [query, search] = useState("");
  const [preview, show] = useState<Trace>();
  const [range, pick] = useState("100");
  const [migrate, confirmMigration] = useState(false);
  const [from, start] = useState("");
  const [to, end] = useState("");
  const [limit, more] = useState(40);
  const [editing, edit] = useState<{ id: string; value: string }>();
  const [working, setWorking] = useState(false);
  useEffect(() => {
    let ticket = 0;
    function load() {
      const id = ++ticket;
      void inventory(room, c)
        .then((s) => {
          if (id === ticket) setData(s);
        })
        .catch((e) => tell(failure(e)));
    }
    load();
    const changed = (e: Event) => {
      if ((e as CustomEvent<string>).detail === room.id) load();
    };
    window.addEventListener("memory-change", changed);
    return () => {
      ticket++;
      window.removeEventListener("memory-change", changed);
    };
  }, [room, c]);
  async function run(fn: () => Promise<void>) {
    tell("");
    setWorking(true);
    try {
      await fn();
    } catch (e) {
      tell(failure(e));
    } finally {
      setWorking(false);
    }
  }
  const history = data?.history ?? [];
  const rounds = data?.rounds ?? roundIndex([]);
  const rangeRows =
    range === "custom"
      ? history.filter(
          (m) =>
            m.stamp >= new Date(from + "T00:00:00").getTime() &&
            m.stamp <= new Date(to + "T23:59:59.999").getTime(),
        )
      : history.slice(-Number(range));
  const job = data?.jobs[0];
  const items = (data?.items ?? []).filter((f) => {
    const status = life(f, c, rounds).status;
    if (!describe(f).toLowerCase().includes(query.trim().toLowerCase()))
      return false;
    if (tab === "归档") return !["活跃", "待确认"].includes(status);
    if (!["活跃", "待确认"].includes(status)) return false;
    if (tab === "画像") return f.kind === "profiles";
    if (tab === "关系")
      return (
        f.kind === "atoms" && (f.entities.length || f.type === "relational")
      );
    return f.kind !== "profiles";
  });
  function item(f: Fact) {
    const { status, age } = life(f, c, rounds);
    return (
      <div className="memoryItem" key={f.id}>
        <strong>
          {f.pinned ? "◆ " : ""}
          {f.predicate} · {status}
        </strong>
        <div>
          {tab === "关系"
            ? [f.subject, f.predicate, f.value, ...f.entities].join(" → ")
            : describe(f)}
        </div>
        <small>
          {time(f.stamp)} · 已过 {age} 轮 · 重要性{" "}
          {Math.round(f.importance * 100)}% · 可信度{" "}
          {Math.round(f.confidence * 100)}% · 确认 {f.confirmations} 次
          {f.hits.length ? " · 最近想起 " + time(f.hits.at(-1)!) : ""}
        </small>
        <details>
          <summary>查看原文</summary>
          {history
            .filter((m) => f.evidence.includes(m.id))
            .map((m) => (
              <p key={m.id}>
                {m.speakerName || (m.side === "mine" ? "我" : room.name)}　
                {m.text || "[图片]"}
              </p>
            ))}
        </details>
        <div className="memoryActions">
          {tab === "归档" ? (
            <button
              onClick={() =>
                run(() => modify(f, "restore", undefined, rounds.last))
              }
            >
              恢复
            </button>
          ) : (
            <>
              {f.pending && (
                <button
                  onClick={() =>
                    run(() => modify(f, "confirm", undefined, rounds.last))
                  }
                >
                  确认
                </button>
              )}
              {editing?.id === f.id ? (
                <>
                  <textarea
                    aria-label="纠正记忆"
                    maxLength={2500}
                    rows={4}
                    value={editing.value}
                    onChange={(e) => edit({ id: f.id, value: e.target.value })}
                  />
                  <button
                    disabled={working || !editing.value.trim()}
                    onClick={() =>
                      run(async () => {
                        await modify(f, "edit", editing.value, rounds.last);
                        edit(undefined);
                      })
                    }
                  >
                    保存修改
                  </button>
                  <button onClick={() => edit(undefined)}>取消</button>
                </>
              ) : (
                <button onClick={() => edit({ id: f.id, value: f.value })}>
                  编辑
                </button>
              )}
              <button onClick={() => run(() => modify(f, "pin"))}>
                {f.pinned ? "取消固定" : "固定"}
              </button>
            </>
          )}
          <button onClick={() => setDeleting(f)}>删除</button>
        </div>
      </div>
    );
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
          {tabs.map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                setTab(t);
                edit(undefined);
                search("");
                more(40);
                tell("");
              }}
            >
              {t}
            </button>
          ))}
        </nav>
        {error && <p role="alert">{error}</p>}
        {data && (
          <>
            {data.state.error && <p>{data.state.error}</p>}
            {data.state.indexError && (
              <p>{data.state.indexError}，当前可用本地检索。</p>
            )}
            {tab === "剧情" ? (
              <div className="memoryItem">
                {legacySummaryFor(c, room) && (
                  <p>旧版总结 · {legacySummaryFor(c, room)?.text}</p>
                )}
                {data.summaries.length
                  ? storyText(data.summaries[0].story)
                  : legacySummaryFor(c, room)
                    ? ""
                    : "暂未生成剧情摘要"}
              </div>
            ) : tab === "回溯" ? (
              <>
                <p>
                  只整理当前子对话，所选文字会发送至整理模型，可能产生额外费用。
                </p>
                {usesStoryCompression(c) &&
                  c.longMemory &&
                  !job &&
                  history.length > 0 && (
                    <button
                      disabled={busy || working}
                      onClick={() => confirmMigration(true)}
                    >
                      迁移本对话的剧情和长期记忆
                    </button>
                  )}
                {migrate && (
                  <ConfirmSheet
                    title="迁移当前子对话"
                    message={`将分批处理本对话的 ${history.length} 条有效历史，预计约 ${Math.ceil(history.length / 20)} 次整理请求。历史文字会发送至整理模型，可能产生费用。迁移期间保留旧摘要，可暂停后继续。`}
                    confirmLabel="开始迁移"
                    close={() => confirmMigration(false)}
                    accept={() =>
                      void run(async () => {
                        await backfill(
                          room,
                          history[0].stamp,
                          history[history.length - 1].stamp,
                          history.length,
                          true,
                        );
                        wake(room.id);
                      })
                    }
                  />
                )}
                <select
                  aria-label="回溯范围"
                  value={range}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="100">最近 100 条</option>
                  <option value="500">最近 500 条</option>
                  <option value="0">全部聊天记录</option>
                  <option value="custom">自定义时间范围</option>
                </select>
                {range === "custom" && (
                  <div className="memoryActions">
                    <input
                      type="date"
                      value={from}
                      onChange={(e) => start(e.target.value)}
                    />
                    <input
                      type="date"
                      value={to}
                      onChange={(e) => end(e.target.value)}
                    />
                  </div>
                )}
                <p>
                  所选 {rangeRows.length} 条 · 预计约{" "}
                  {Math.ceil(rangeRows.length / 20)}{" "}
                  次整理请求，已处理部分将跳过。
                </p>
                {job ? (
                  <>
                    <p>
                      {job.paused ? "已暂停" : "整理中"} · {job.done} /{" "}
                      {job.total}
                    </p>
                    <div className="memoryActions">
                      <button
                        onClick={() =>
                          run(async () => {
                            await changeJob(room.id, job);
                            wake(room.id);
                          })
                        }
                      >
                        {job.paused ? "继续" : "暂停"}
                      </button>
                      <button
                        onClick={() => run(() => changeJob(room.id, job, true))}
                      >
                        取消整理
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    disabled={
                      working || busy || !c.longMemory || !rangeRows.length
                    }
                    onClick={() =>
                      run(async () => {
                        await backfill(
                          room,
                          rangeRows[0].stamp,
                          rangeRows.at(-1)!.stamp,
                          rangeRows.length,
                        );
                        wake(room.id);
                      })
                    }
                  >
                    开始整理
                  </button>
                )}
              </>
            ) : tab === "诊断" ? (
              <>
                <p>
                  向量 {data.vectors.length} · 本地索引 {data.docs.length} ·{" "}
                  {job ? (job.paused ? "已暂停" : "整理中") : "无待回溯任务"}
                </p>
                <input
                  placeholder="输入问题测试召回"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <button
                  disabled={!c.longMemory || working || !query.trim()}
                  onClick={() =>
                    run(async () =>
                      show(
                        (
                          await recall(
                            c,
                            room,
                            query,
                            room.name,
                            new AbortController().signal,
                          )
                        ).trace,
                      ),
                    )
                  }
                >
                  检索测试
                </button>
                {preview && <Diagnostics trace={preview} items={data.items} />}
                <h4>最近召回</h4>
                {data.state.traces.map((t) => (
                  <Diagnostics key={t.stamp} trace={t} items={data.items} />
                ))}
              </>
            ) : (
              <>
                <input
                  placeholder="搜索当前对话记忆"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {!items.length && <p>暂无{tab}记录</p>}
                {items.slice(0, limit).map(item)}
                {items.length > limit && (
                  <button onClick={() => more(limit + 40)}>加载更多</button>
                )}
                {tab === "记忆" && (
                  <button
                    disabled={working || busy || !c.longMemory}
                    onClick={() => run(() => runMemory(c, room, true))}
                  >
                    {working ? "正在整理…" : "整理本次对话"}
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
      {deleting && (
        <ConfirmSheet
          title="删除记忆"
          danger
          message="删除这条记忆及同源摘要，保留原始聊天记录。"
          confirmLabel="确认删除"
          close={() => setDeleting(undefined)}
          accept={() => void run(() => modify(deleting, "delete"))}
        />
      )}
    </Sheet>
  );
}
