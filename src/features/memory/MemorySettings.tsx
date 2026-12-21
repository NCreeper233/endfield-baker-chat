import { useState, useEffect, useRef, type ReactNode } from "react";
import { configure, init, report, select, useApp } from "../../store";
import { Switch } from "../settings/Controls";
import { SettingsFold } from "../settings/SettingsFold";
import { ConfirmSheet } from "../announcements/ConfirmSheet";
import {
  failure,
  usesCustomReflection,
  usesStoryCompression,
  type Config,
  type Room,
} from "../../domain";
import { ModelConnection } from "../settings/ModelConnection";
import { SiliconFlowProvider, vectorKey, space, hasVectors } from "./providers";
import { getCredential, saveCredential } from "../../credentials";
import { MemoryDialog, type Tab } from "./MemoryDialog";
import { TaskPanel } from "./TaskPanel";
import { runMemory, wake } from "./scheduler";
import { saveMemory, restoreMemory } from "./backup";
import { facts, list, type Vector } from "./model";
export function MemorySettings() {
  const { active, rooms, latestByRoom } = useApp();
  const [chosen, pick] = useState(active?.id ?? rooms[0]?.id);
  const room =
    rooms.find((r) => r.id === chosen) ??
    rooms.find((r) => r.id === active?.id) ??
    rooms[0];
  const selection = (
    <article>
      <div>
        选择子对话<small>未命名的对话显示最后一条消息。</small>
      </div>
      <select
        aria-label="记忆所属对话"
        value={room?.id ?? ""}
        onChange={(e) => pick(e.target.value)}
      >
        {rooms.map((r) => {
          const latest = latestByRoom[r.id]?.text.replace(/\s+/g, " ").trim();
          const preview =
            latest && latest.length > 56 ? latest.slice(0, 56) + "…" : latest;
          return (
            <option key={r.id} value={r.id}>
              {r.favorite && "★ "}
              {r.name} · {r.displayTitle || preview || "暂无消息"}
            </option>
          );
        })}
      </select>
    </article>
  );
  return (
    <ModernMemorySettings room={room} selection={selection} onRestore={pick} />
  );
}

export function CompressionSettings() {
  const { config: c, busy } = useApp();
  const on = c.custom ? c.compress : c.serverCompress;
  const mode = c.custom ? "compressionMode" : "serverCompressionMode";
  const story = c[mode] === "story";
  const storyParameters = [
    ["preThreshold", "预压缩阈值（后台总结）", 20, 94, 1, "%"],
    ["hardThreshold", "强制压缩阈值（先总结再回复）", 21, 95, 1, "%"],
    ["reserveRounds", "尽量保留的最近对话轮数", 1, 30, 1, " 轮"],
  ] as const;
  const parameters = [
    ["threshold", "总结触发阈值", 10, 95, 1, "%"],
    ["summarySize", "摘要字数", 100, 2000, 50, " 字"],
  ] as const;
  return (
    <>
      <article>
        <div>
          智能总结
          <small>
            适用于{c.custom ? "自定义 API" : "默认模式"}
            的所有对话。每个子对话独立总结，衔接前情。
          </small>
          <small>
            {story
              ? "在接近上下文上限时整理场景和剧情，额外调用整理模型。"
              : "达到可用窗口阈值或累积 78 条时，调用聊天模型分批总结，至少保留最近 4 条原文。"}
          </small>
        </div>
        <div role="group" aria-label="智能总结">
          <Switch
            value={on ? 0 : 1}
            disabled={busy}
            set={(i) =>
              void configure(
                c.custom ? { compress: !i } : { serverCompress: !i },
              ).catch(report)
            }
          />
        </div>
      </article>
      {on && (
        <article>
          <div>
            压缩方式<small>两种摘要分别保存，切换时保留原记录。</small>
          </div>
          <div role="group" aria-label="压缩方式">
            <Switch
              labels={["旧版总结", "剧情压缩"]}
              disabled={busy}
              value={Number(story)}
              set={(i) =>
                void configure({
                  [mode]: i ? "story" : "legacy",
                }).catch(report)
              }
            />
          </div>
        </article>
      )}
      {on && story && (
        <p>
          按可用上下文计算。预压缩必须低于强制压缩，两个阈值相遇时相邻值会联动。
        </p>
      )}
      {on &&
        (story ? storyParameters : parameters).map(
          ([key, label, min, max, step, suffix]) => (
            <article key={key}>
              <div>
                {label}
                <small>
                  {c[key]}
                  {suffix}
                </small>
              </div>
              <input
                type="range"
                aria-label={label}
                value={c[key]}
                min={min}
                max={max}
                step={step}
                disabled={busy}
                onChange={(e) =>
                  void configure({ [key]: +e.target.value }).catch(report)
                }
              />
            </article>
          ),
        )}
    </>
  );
}

function ModernMemorySettings({
  room,
  selection,
  onRestore,
}: {
  room?: Room;
  selection: ReactNode;
  onRestore: (id: string) => void;
}) {
  const { config: c, busyRooms } = useApp();
  const busy = !!room && busyRooms.has(room.id);
  const customReflection = usesCustomReflection(c);
  const [tab, show] = useState<Tab>();
  const [confirmEnable, setConfirmEnable] = useState(false);
  const [feedback, locate] = useState<"vector" | "backup">();
  const [status, tell] = useState("");
  const [stats, setStats] = useState("");
  const [running, setRunning] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!room) return;
    let current = true;
    async function refresh() {
      if (!room) return;
      const [items, rows] = await Promise.all([
        facts(room.id),
        list<Vector>("vectors", room.id),
      ]);
      const indexed = new Map(
        rows.filter((v) => v.model === space(c)).map((v) => [v.id, v]),
      );
      const available = items.filter(
        (f) =>
          !f.pending &&
          !f.archived &&
          f.kind !== "profile_history" &&
          (f.kind === "documents" || f.importance >= 0.4),
      );
      if (current)
        setStats(
          "已索引 " +
            available.filter((f) => indexed.has(f.id)).length +
            " / " +
            available.length +
            (indexed.size
              ? " · " + [...indexed.values()][0].vector.length + " 维"
              : ""),
        );
    }
    const update = (e?: Event) => {
      if (!e || (e as CustomEvent<string>).detail === room.id)
        void refresh().catch(report);
    };
    update();
    window.addEventListener("memory-change", update);
    return () => {
      current = false;
      window.removeEventListener("memory-change", update);
    };
  }, [room, c]);
  const update = (patch: Partial<Config>) => configure(patch).catch(report);
  async function run(area: "vector" | "backup", fn: () => Promise<string>) {
    locate(area);
    setRunning(true);
    tell("处理中…");
    try {
      tell(await fn());
    } catch (e) {
      tell(failure(e));
    } finally {
      setRunning(false);
    }
  }
  function toggle(
    key:
      | "longMemory"
      | "autoReflect"
      | "decay"
      | "profiles"
      | "graph"
      | "semantic"
      | "traceQuery",
    name: string,
    description: string,
  ) {
    return (
      <article>
        <div>
          {name}
          <small>{description}</small>
        </div>
        <Switch
          value={c[key] ? 0 : 1}
          set={(i) => {
            if (key === "longMemory" && !i && !c.longMemory) {
              setConfirmEnable(true);
              return;
            }
            void update({ [key]: !i });
          }}
        />
      </article>
    );
  }
  function slider(
    key: "reflectRounds" | "recallCount" | "minSimilarity",
    title: string,
    min: number,
    max: number,
    step = 1,
  ) {
    return (
      <article>
        <div>
          {title}
          <small>
            {c[key]}
            {key.endsWith("Threshold") ? "%" : ""}
          </small>
        </div>
        <input
          type="range"
          aria-label={title}
          min={min}
          max={max}
          step={step}
          value={c[key]}
          onChange={(e) => update({ [key]: +e.target.value })}
        />
      </article>
    );
  }
  function field(
    key: "vectorUrl" | "vectorModel" | "reflectionUrl" | "reflectionModel",
    title: string,
    hint: string,
  ) {
    return (
      <article>
        <div>{title}</div>
        <input
          aria-label={title}
          value={c[key]}
          placeholder={hint}
          onChange={(e) => {
            tell("");
            void update({ [key]: e.target.value });
          }}
        />
      </article>
    );
  }
  function credential(key: string, title: string) {
    return (
      <article>
        <div>
          {title}
          <small>仅保存在本机</small>
        </div>
        <input
          aria-label={title}
          autoComplete="off"
          type="password"
          key={key}
          defaultValue={getCredential(key) ?? ""}
          onChange={(e) => {
            tell("");
            saveCredential(key, e.target.value.trim());
          }}
        />
      </article>
    );
  }
  return (
    <>
      {confirmEnable && (
        <ConfirmSheet
          title="开启长期记忆"
          message="新增聊天会交给整理模型。启用语义检索后，查询文本和提取的记忆会发送到所选向量服务。内置服务会转交硅基流动处理。额外调用可能产生费用。"
          confirmLabel="确认开启"
          close={() => setConfirmEnable(false)}
          accept={() => void update({ longMemory: true })}
        />
      )}
      <h3>上下文压缩</h3>
      <CompressionSettings />
      <h3>长期记忆</h3>
      {toggle(
        "longMemory",
        "启用长期记忆",
        "适用于自定义 API 的所有单聊和群聊，各子对话独立记忆。旧摘要自动衔接，回溯原文请使用「整理历史记录」。",
      )}
      {c.longMemory && (
        <>
          {toggle(
            "autoReflect",
            "自动整理",
            c.autoReflect
              ? "每约 " +
                  c.reflectRounds +
                  " 轮提取一次记忆。同轮群聊只计一次，离线不计轮次。"
              : "在聊天的「更多操作」里手动整理本次对话。",
          )}
          {toggle(
            "semantic",
            "语义检索",
            "按意思查找相关经历。向量服务不可用时，仍可在本机按关键词查找。",
          )}
          {c.semantic && (
            <SettingsFold
              title="向量模型"
              description={
                c.serverVectors
                  ? "内置服务 · BAAI/bge-m3"
                  : c.vectorModel || "填写向量服务信息"
              }
            >
              <article>
                <div>
                  向量服务
                  <small>
                    {c.serverVectors
                      ? "由内置服务连接硅基流动，无需填写密钥。仅发送检索文本和待索引的记忆。"
                      : "使用自己的接口和密钥，直接连接向量服务。"}
                  </small>
                </div>
                <div role="group" aria-label="向量服务">
                  <Switch
                    labels={["内置服务", "自定义"]}
                    disabled={running || busy}
                    value={Number(!c.serverVectors)}
                    set={(i) => {
                      tell("");
                      void update({ serverVectors: i === 0 }).then(() =>
                        wake(),
                      );
                    }}
                  />
                </div>
              </article>
              {!c.serverVectors && (
                <>
                  {field(
                    "vectorUrl",
                    "向量 API 地址",
                    "https://api.siliconflow.cn/v1",
                  )}
                  {credential(vectorKey(c), "向量 API Key")}
                  {field("vectorModel", "向量模型", "BAAI/bge-m3")}
                </>
              )}
              <article>
                <div>
                  {stats}
                  {feedback === "vector" && (
                    <small role="status">{status}</small>
                  )}
                </div>
                <button
                  disabled={running}
                  onClick={() =>
                    run("vector", async () => {
                      const size = await new SiliconFlowProvider(
                        c,
                      ).testConnection();
                      wake();
                      return "已连接 · " + size + " 维";
                    })
                  }
                >
                  测试连接
                </button>
                <button
                  disabled={
                    running || busy || !room || !c.longMemory || !c.semantic
                  }
                  onClick={() =>
                    run("vector", async () => {
                      if (!hasVectors(c))
                        throw Error(
                          c.serverVectors
                            ? "请先配置内置服务地址"
                            : "请填写向量 API Key",
                        );
                      await runMemory(c, room!, false, true);
                      return "已重建索引";
                    })
                  }
                >
                  重建索引
                </button>
              </article>
            </SettingsFold>
          )}
        </>
      )}
      {(usesStoryCompression(c) || c.longMemory) && (
        <SettingsFold
          title="记忆整理模型"
          description={
            customReflection
              ? c.reflectionModel.trim() || "单独自定义"
              : "跟随聊天模型"
          }
        >
          <article>
            <div>
              整理方式
              <small>
                {customReflection
                  ? "用于长期记忆和剧情压缩。地址留空时沿用聊天接口和密钥，填写独立地址时请另填密钥。"
                  : "记忆整理和剧情压缩使用当前聊天的接口、模型和密钥。"}
              </small>
            </div>
            <div role="group" aria-label="记忆整理模型模式">
              <Switch
                labels={["跟随聊天模型", "单独自定义"]}
                value={Number(customReflection)}
                set={(i) =>
                  void update({ reflectionMode: i ? "custom" : "follow" })
                }
              />
            </div>
          </article>
          {customReflection && <ModelConnection reflection />}
        </SettingsFold>
      )}
      <h3>管理单个对话</h3>
      {selection}
      {room && <TaskPanel key={room.id} room={room} />}

      {room && (
        <>
          <article className="memoryButtons">
            <button onClick={() => show("记忆")}>查看记忆</button>
            {c.longMemory && (
              <>
                <button disabled={busy} onClick={() => show("回溯")}>
                  整理历史记录
                </button>
                <button onClick={() => show("诊断")}>检索与诊断</button>
              </>
            )}
          </article>
          <article className="memoryButtons">
            <div>
              对话备份<small>包含消息、剧情和记忆。恢复时会新建子对话。</small>
              {feedback === "backup" && <small role="status">{status}</small>}
            </div>
            <button
              disabled={busy || running}
              onClick={() =>
                run("backup", async () => {
                  await saveMemory(room);
                  return "已导出当前对话和记忆";
                })
              }
            >
              备份当前对话
            </button>
            <button
              disabled={busyRooms.size > 0 || running}
              onClick={() => file.current?.click()}
            >
              恢复为新对话
            </button>
            <input
              hidden
              style={{ display: "none" }}
              type="file"
              ref={file}
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f)
                  void run("backup", async () => {
                    const {
                      room: restored,
                      count,
                      stories,
                    } = await restoreMemory(f);
                    await init();
                    await select(restored);
                    onRestore(restored.id);
                    wake(restored.id);
                    const tips = [
                      count && !c.longMemory ? "开启长期记忆后可召回" : "",
                      stories && !usesStoryCompression(c)
                        ? "选择剧情压缩后可使用剧情摘要"
                        : "",
                      !count ? "备份里没有长期记忆，可手动整理历史记录" : "",
                    ].filter(Boolean);
                    return [
                      "已恢复为独立子对话",
                      `${count} 条记忆，${stories} 份剧情摘要`,
                      ...tips,
                    ].join(" · ");
                  });
              }}
            />
          </article>
          {tab && (
            <MemoryDialog
              key={room.id}
              initial={tab}
              room={room}
              close={() => show(undefined)}
            />
          )}
        </>
      )}

      {c.longMemory && (
        <SettingsFold title="高级设置" description="调整自动整理和记忆检索策略">
          {c.longMemory && (
            <>
              {c.autoReflect && slider("reflectRounds", "自动整理轮数", 1, 30)}
              {toggle(
                "profiles",
                "动态画像",
                "记录你亲自确认的称呼、偏好和习惯。",
              )}
              {toggle("graph", "知识图谱", "从人物、物品或地点找到相关事件。")}
              {toggle(
                "decay",
                "自然遗忘",
                "按本对话轮数降低旧记忆优先级。普通约定经过 20 轮后过期，固定记忆不受影响。",
              )}
              {slider("recallCount", "每次最多引用的记忆条数", 1, 10)}
              {c.semantic &&
                slider("minSimilarity", "最低向量相似度", 0.1, 0.95, 0.05)}
              {toggle(
                "traceQuery",
                "记录检索原文",
                "将最近 50 次查询文字保存在本机，供诊断时查看。",
              )}
            </>
          )}
        </SettingsFold>
      )}
    </>
  );
}
