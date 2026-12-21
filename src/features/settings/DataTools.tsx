import { useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { usage } from "../memory/providers";
import { z } from "zod";
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  ChartNoAxesColumn,
  ChevronRight,
  FileDown,
  KeyRound,
  Laptop,
  RotateCcw,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { origin, service, verifyCloudAccount } from "../../api";
import { packCards, backup, prepare } from "../../archive";
import { failure, type Message } from "../../domain";
import { records } from "../../storage";
import { useApp, anyBusy, init, select, clearRooms, requestCloudLogin, type DeleteKind } from "../../store";
import { push } from "../../sync";
import { CloudHistory, fillHistory } from "./Sources";
import { SettingsFold } from "./SettingsFold";
import { AlertCard } from "../../shared/ui/AlertCard";
import { ConfirmSheet, type Confirmation } from "../announcements/ConfirmSheet";
import "./data.scss";
const actions = {
  conversation: [
    "删除全部对话",
    "删除本机全部对话和群聊，保留内置干员的空白会话。",
  ],
  history: ["清空全部消息", "清空本机可见消息，保留现有上下文和会话。"],
  context: [
    "清空全部上下文",
    "保留本机消息，清除所有本地剧情、画像和长期记忆，并断开当前会话绑定。",
  ],
  both: ["一键清空历史与上下文", "清空本机消息和上下文，保留会话与群成员。"],
};
const cleanupOrder: DeleteKind[] = [
  "history",
  "context",
  "both",
  "conversation",
];
const codeSchema = z
  .string()
  .regex(/^[A-Z0-9]{8}$/, "取件码只能是大写字母和数字（共 8 位）");

function DataAction({
  icon: Icon,
  title,
  description,
  disabled,
  onClick,
  expanded,
  danger = false,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  disabled: boolean;
  onClick: () => void;
  expanded?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className="dataAction"
      disabled={disabled}
      aria-label={title}
      aria-expanded={expanded}
      data-danger={danger || undefined}
      onClick={onClick}
    >
      <Icon aria-hidden="true" />
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      <ChevronRight className="dataActionArrow" aria-hidden="true" />
    </button>
  );
}

export function DataTools({ reset }: { reset: () => Promise<void> }) {
  const busy = useApp(anyBusy);
  const { rooms, config, account } = useApp(),
    file = useRef<HTMLInputElement>(null);
  const [pending, wait] = useState(false),
    [status, say] = useState(""),
    [plan, preview] = useState<Awaited<ReturnType<typeof prepare>>>(),
    [kind, ask] = useState<DeleteKind>();
  const [shown, toggle] = useState(false),
    [code, type] = useState(""),
    [ticket, give] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [importStatus, showImportStatus] = useState("");
  function reportImport(message: string) {
    showImportStatus(message);
    say(message);
  }
  const locked = pending || busy;
  const signed = !!account && account.base === origin(config) && config.cloudSource === account.base;
  function requireAccount(action: () => void) {
    if (!signed) requestCloudLogin();
    else action();
  }
  const [confirmation, setConfirmation] = useState<
    Confirmation & { action: () => Promise<string> }
  >();
  const [totals, showTotals] = useState<{
    count: number;
    tokens: number;
    byType: ReturnType<typeof usage>;
  }>();
  async function run(fn: () => Promise<string>) {
    if (locked) return;
    wait(true);
    say("处理中…");
    try {
      say(await fn());
    } catch (e) {
      say(failure(e));
    } finally {
      showImportStatus("");
      wait(false);
    }
  }
  async function upload() {
    if (!origin(config)) throw Error("请先配置内置服务地址");
    const form = new FormData();
    form.append(
      "file",
      new Blob(
        [
          JSON.stringify({
            version: 1,
            myGender: config.alternateAdmin ? "female" : "male",
            cards: await packCards(rooms),
          }),
        ],
        { type: "application/json" },
      ),
      "baker-data.json",
    );
    const data = await (await service(config, "/uploads", form)).json();
    give(codeSchema.parse(data.code));
    return "上传成功，有效期至 " + data.expires_at;
  }
  async function prepareClaim() {
    if (!codeSchema.safeParse(code).success)
      throw Error("取件码只能是大写字母和数字（共 8 位）");
    const data = await accountTask(async (signal) => (await service(config, "/uploads/" + code, undefined, signal)).json());
    if (data.code !== code) throw Error("取件码校验失败");
    setConfirmation({
      title: "领取存档",
      message: `存档大小 ${data.bytes} 字节，已领取 ${data.claim_count} 次。确认领取到当前账号？`,
      confirmLabel: "确认领取",
      action: () => claim(code),
    });
    return "";
  }
  async function claim(claimCode: string) {
    await accountTask((signal) => service(config, "/uploads/claim", { code: claimCode }, signal));
    type("");
    toggle(false);
    try {
      return "领取成功。" + (await fillHistory());
    } catch (e) {
      return "领取成功，请稍后补齐文本历史。" + failure(e);
    }
  }
  async function accountTask<T>(task: (signal: AbortSignal, username: string) => Promise<T>) {
    if (!signed || !account || useApp.getState().account !== account) {
      requestCloudLogin();
      throw Error("请先登录账号");
    }
    const controller = new AbortController();
    const unsubscribe = useApp.subscribe((state) => {
      if (state.account !== account || state.config.cloudSource !== account?.base) controller.abort();
    });
    try {
      await verifyCloudAccount(config, account.username, controller.signal);
      const result = await task(controller.signal, account.username);
      controller.signal.throwIfAborted();
      return result;
    } finally {
      unsubscribe();
    }
  }
  async function apply(replace: boolean) {
    if (!plan) return "";
    const count = await plan.apply(replace, rooms, reportImport);
    preview(undefined);
    reportImport("存档已写入，正在刷新会话列表…");
    await select();
    await init();
    return `导入完成，${count} 段会话${replace ? "" : "，跳过 " + (plan.count - count) + " 段重复记录"}`;
  }
  function exportBackup(compressed: boolean) {
    setExportOpen(false);
    void run(async () => {
      await backup(rooms, compressed, config);
      return compressed ? "已请求导出 ZIP" : "已请求导出 JSON";
    });
  }
  async function readUsage() {
    const visible = new Set(rooms.map((r) => r.id));
    const rows = (await records<Message>("messages")).filter((m) =>
      visible.has(m.room),
    );
    const byType = usage();
    if (!isTauri()) {
      const [migration] = await records<{usage?: {totals?: unknown}}>("migrations");
      const legacy = z.object({
        input: z.number(), output: z.number(), calls: z.number(),
      }).safeParse(migration?.usage?.totals);
      if (legacy.success) byType["BakerAI 4 累计"] = {
        input: legacy.data.input, output: legacy.data.output,
        requests: legacy.data.calls, cached: 0, estimated: 0,
      };
    }
    showTotals({
      count: rows.length,
      tokens: rows.reduce((total, message) => total + (message.tokens || 0), 0),
      byType,
    });
    return "";
  }
  return (
    <div className="dataTools">
      <div className="dataOverview">
        <div>
          <h2>数据管理</h2>
          <p>
            本机有 <strong>{rooms.length}</strong> 段会话，其中{" "}
            <strong>{rooms.filter((r) => r.members.length).length}</strong>{" "}
            个群聊。
          </p>
        </div>
        <button
          type="button"
          className="dataUsage"
          disabled={locked}
          onClick={() => void run(readUsage)}
        >
          <ChartNoAxesColumn aria-hidden="true" /> 查看用量
        </button>
      </div>

      <div className="dataWorkspace">
        <section className="dataPane" aria-labelledby="local-data-title">
          <h3 id="local-data-title">
            <Archive aria-hidden="true" /> 本机存档
          </h3>
          <DataAction
            icon={FileDown}
            title="导出备份"
            description="保存消息、图片、隐藏上下文、群聊设置和长期记忆。已绑定的内置会话需要联网读取记忆。"
            disabled={locked}
            onClick={() => setExportOpen(true)}
          />
          <DataAction
            icon={ArrowDownToLine}
            title="导入存档"
            description={importStatus || "兼容 BakerAI 4 的 ZIP 和 JSON。内置服务记忆在首次续聊时恢复到新会话。"}
            disabled={locked}
            onClick={() => file.current?.click()}
          />
          <input
            hidden
            type="file"
            ref={file}
            accept=".zip,.json"
            onChange={(e) => {
              const archive = e.target.files?.[0];
              e.target.value = "";
              if (archive)
                void run(async () => {
                  preview(await prepare(archive, reportImport));
                  return "";
                });
            }}
          />
        </section>

        <section className="dataPane" aria-labelledby="transfer-data-title">
          <h3 id="transfer-data-title">
            <Laptop aria-hidden="true" /> 设备迁移
          </h3>
          <DataAction
            icon={ArrowUpFromLine}
            title="生成取件码"
            description="迁移可见对话和图片。含记忆及隐藏上下文的完整迁移请使用本机备份。"
            disabled={locked}
            onClick={() =>
              setConfirmation({
                title: "生成取件码",
                message: `将本机可见对话和图片上传至 ${origin(config) || "内置服务"}。取件码有效期为 7 天，请勿公开分享。`,
                confirmLabel: "确认上传",
                action: upload,
              })
            }
          />
          {ticket && (
            <div className="dataTransferBox">
              <div>
                取件码 <code>{ticket}</code>
              </div>
              <button
                type="button"
                disabled={locked}
                onClick={() =>
                  void run(async () => {
                    await navigator.clipboard.writeText(ticket);
                    return "已复制";
                  })
                }
              >
                复制
              </button>
            </div>
          )}
          <DataAction
            icon={KeyRound}
            title="使用取件码"
            description="登录目标账号后，用另一台设备的取件码领取存档。"
            disabled={locked}
            expanded={shown}
            onClick={() => requireAccount(() => toggle(!shown))}
          />
          {shown && (
            <form
              className="dataTransferBox"
              onSubmit={(e) => {
                e.preventDefault();
                void run(prepareClaim);
              }}
            >
              <input
                aria-label="取件码"
                value={code}
                placeholder="8 位取件码"
                autoCapitalize="characters"
                autoComplete="off"
                onChange={(e) =>
                  type(
                    e.target.value
                      .toUpperCase()
                      .replace(/[\s-]/g, "")
                      .slice(0, 8),
                  )
                }
              />
              <button
                disabled={locked || !codeSchema.safeParse(code).success}
                type="submit"
              >
                验证并领取
              </button>
            </form>
          )}
          <SettingsFold
            title="云端同步"
            description="存储模式、补齐历史、上传文本"
          >
            <CloudHistory />
            <DataAction
              icon={ArrowDownToLine}
              title="补齐云端历史"
              description="从内置服务补齐消息、图片和群聊发言人。"
              disabled={locked}
              onClick={() => requireAccount(() => void run(fillHistory))}
            />
            <DataAction
              icon={ArrowUpFromLine}
              title="上传文本存档"
              description="将本机对话文字上传至内置服务。"
              disabled={locked}
              onClick={() =>
                requireAccount(() => setConfirmation({
                  title: "上传文本存档",
                  message: `将本机对话文字上传至 ${origin(config) || "内置服务"}。`,
                  confirmLabel: "确认上传",
                  action: () => accountTask((signal, username) => push(config, rooms, username, signal)),
                }))
              }
            />
          </SettingsFold>
        </section>
      </div>
      <SettingsFold danger title="清理与重置" description="包含不可撤销的操作">
        <div className="dataCleanup">
          <p className="dataCleanupWarning">
            <TriangleAlert aria-hidden="true" />
            <span>
              <strong>危险操作</strong>
              <small>以下删除与清空操作只影响本机，执行后无法撤销。</small>
            </span>
          </p>
          <div className="dataCleanupList">
            {cleanupOrder.map((k) => (
              <DataAction
                icon={Trash2}
                danger
                key={k}
                title={actions[k][0]}
                description={actions[k][1]}
                disabled={locked}
                onClick={() => ask(k)}
              />
            ))}
          </div>
        </div>
        <div className="dataReset">
          <DataAction
            icon={RotateCcw}
            title="重置设置"
            description="恢复默认设置，清除当前密钥和自定义提示词，保留对话与记忆。"
            disabled={locked}
            onClick={() =>
              setConfirmation({
                title: "重置设置",
                message:
                  "恢复默认设置并清除当前密钥和自定义提示词。聊天记录和记忆会保留。",
                confirmLabel: "确认重置",
                action: async () => {
                  await reset();
                  return "已恢复默认设置";
                },
              })
            }
          />
        </div>
      </SettingsFold>
      <p role="status" className="dataStatus">
        {status}
      </p>
      {exportOpen && (
        <AlertCard
          title="导出备份"
          close={() => setExportOpen(false)}
          message="两种格式均含聊天、图片、隐藏上下文、自定义提示词和记忆，请妥善保管。ZIP 适合日常备份，JSON 便于查看。"
          confirmLabel="导出 ZIP"
          afterConfirm={() => exportBackup(true)}
          alternative={{
            label: "导出 JSON",
            action: () => exportBackup(false),
          }}
        />
      )}
      {totals && (
        <AlertCard
          title="本机用量"
          close={() => showTotals(undefined)}
          hideCancel
          confirmLabel="完成"
        >
          <div className="usageDetails">
            <strong>
              现有 {totals.count} 条消息，已上报{" "}
              {totals.tokens.toLocaleString()} Token
            </strong>
            {Object.entries(totals.byType).map(([name, u]) => (
              <div key={name}>
                <strong>
                  {name} · {u.requests} 次请求
                </strong>
                <div>
                  输入 {u.input.toLocaleString()}　输出{" "}
                  {u.output.toLocaleString()} Token
                </div>
                {!!u.cached && <div>复用缓存 {u.cached} 次</div>}
                {!!u.estimated && (
                  <small>其中 {u.estimated} 次使用估算值</small>
                )}
              </div>
            ))}
          </div>
        </AlertCard>
      )}
      {kind && (
        <ConfirmSheet
          danger
          title={actions[kind][0]}
          message={actions[kind][1] + " 此操作只影响本机，无法撤销。"}
          close={() => ask(undefined)}
          confirmLabel={kind === "conversation" ? "确认删除" : "确认清空"}
          accept={() =>
            void run(async () => {
              await clearRooms(
                rooms.map((r) => r.id),
                kind,
              );
              return "本机数据已清理。";
            })
          }
        />
      )}
      {plan && (
        <AlertCard
          title="导入数据"
          close={() => preview(undefined)}
          message={`已读取 ${plan.count} 段对话。合并保留现有数据并跳过完全相同的对话，覆盖会替换本机全部对话。原存档不受影响。`}
          confirmLabel="合并数据"
          afterConfirm={() => void run(() => apply(false))}
          alternative={{
            label: "覆盖数据",
            danger: true,
            keepOpen: true,
            action: () => setReplaceOpen(true),
          }}
        >
          {replaceOpen && (
            <ConfirmSheet
              title="覆盖本机数据"
              danger
              message="存档将替换本机全部对话、消息、上下文和记忆，并恢复其中的显示及提示词设置。此操作无法撤销。"
              confirmLabel="确认覆盖"
              close={() => setReplaceOpen(false)}
              accept={() => void run(() => apply(true))}
            />
          )}
        </AlertCard>
      )}
      {confirmation && (
        <ConfirmSheet
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.confirmLabel}
          danger={confirmation.danger}
          close={() => setConfirmation(undefined)}
          accept={() => void run(confirmation.action)}
        />
      )}
    </div>
  );
}
