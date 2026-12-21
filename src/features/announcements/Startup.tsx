import { AnimatedDialog } from "@endfield-ui/react/game";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SheetGlyph, type SheetIcon } from "./SheetGlyph";
import { configure, report, useApp } from "../../store";
import { ConfirmSheet } from "./ConfirmSheet";
import { origin, request } from "../../api";
import { AlertCard } from "../../shared/ui/AlertCard";
import legal from "./legal.json";
import { AnnouncementMarkdown } from "./markdown";
import {
  clientVersionNotice,
  shouldShowClientUpdate,
  useClientVersionCheck,
} from "./clientVersion";
import s from "./Startup.module.scss";

export const styles = [
  ["color", "彩色居中文字", "color_on", "描写居中显示，并按角色的属性上色"],
  ["mono", "灰色居中文字", "color_off", "仍居中显示，统一用半透明白"],
  ["off", "默认括号样式", "center_off", "括号留在气泡里（旧版效果）"],
] as const;

export function Sheet({
  title,
  icon,
  compact = false,
  close,
  children,
  buttons,
}: {
  title: string;
  icon: SheetIcon;
  compact?: boolean;
  close: () => void;
  children: ReactNode | ((leave: (done: () => void) => void) => ReactNode);
  buttons: (leave: (done: () => void) => void) => ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [exit, setExit] = useState<(() => void) | null>(null);
  const leave = (done: () => void) => setExit((running) => running ?? done);
  useEffect(() => {
    if (!exit) return;
    let mounted = true;
    const id = window.setTimeout(
      async () => {
        try {
          await exit();
        } finally {
          if (mounted) setExit(null);
        }
      },
      matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320,
    );
    return () => {
      mounted = false;
      window.clearTimeout(id);
    };
  }, [exit]);
  return (
    <AnimatedDialog
      ref={panel}
      title={title}
      icon={<SheetGlyph icon={icon} />}
      open={!exit}
      onOpenChange={(open) => {
        if (!open) leave(close);
      }}
      className={compact ? `${s.sheet} ${s.compact}` : s.sheet}
      classNames={{ backdrop: compact ? s.compactShade : s.shade }}
      modal={!compact}
      dismissible={false}
      keyboardCloseable
      initialFocus={compact ? false : panel}
      keepMounted
    >
      <div className={s.scroll} inert={!!exit}>
        {typeof children === "function" ? children(leave) : children}
      </div>
      <div className={s.buttons} inert={!!exit}>
        {buttons(leave)}
      </div>
    </AnimatedDialog>
  );
}

export function Startup({ blocked = false }: { blocked?: boolean }) {
  const config = useApp((x) => x.config);
  const base = origin(config);
  const clientVersion = useClientVersionCheck(base);
  const [announcement, accept] = useState<RemoteAnnouncement | null>(null);
  const [checked, ready] = useState(false);
  const [closed, shut] = useState(false);
  const [updateClosed, shutUpdate] = useState(false);
  const [terms, read] = useState(false);
  const [later, defer] = useState(false);
  const [pick, choose] = useState(false);
  // Only offer settings for the mode used at launch. Switching modes later
  // must not interrupt the user or carry a decision over to another mode.
  const [launchCustom] = useState(config.custom);
  const story = launchCustom
    ? config.compress && config.compressionMode === "story"
    : config.serverCompress && config.serverCompressionMode === "story";
  const enabled = launchCustom ? config.longMemory : config.serverLongMemory;
  const [storyAsked, skipStory] = useState(story);
  const [memoryAsked, skipMemory] = useState(enabled);
  const clientVersionKey =
    clientVersion.status === "outdated"
      ? `${clientVersion.revision}:${clientVersion.latest}`
      : "";
  useEffect(() => {
    shutUpdate(false);
  }, [base, clientVersionKey]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    accept(null);
    ready(false);
    shut(false);
    if (!base) {
      ready(true);
      return;
    }
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    void readAnnouncement(base, controller.signal)
      .then((value) => {
        if (active) accept(value);
      })
      .catch(() => {
        if (active) accept(null);
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (active) ready(true);
      });
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [base]);
  const finish = () => shut(true);
  const postpone = () => defer(true);
  const decide = (mode: string) =>
    configure({
      style: false,
      immersive: mode === "none",
      newActions: mode !== "none",
      actionStyle: mode === "none" ? "off" : mode,
    });
  if (blocked || clientVersion.status === "checking") return null;
  if (
    shouldShowClientUpdate(
      clientVersion,
      config.clientVersionSnoozedRevision,
    ) &&
    !updateClosed
  )
    return (
      <ClientVersionDialog
        current={clientVersion.current}
        latest={clientVersion.latest}
        onClose={() => shutUpdate(true)}
        onSnooze={() => {
          void configure({
            clientVersionSnoozedRevision: clientVersion.revision,
          });
          shutUpdate(true);
        }}
      />
    );
  if (!checked) return null;
  const notice = Boolean(
    announcement?.enabled &&
    announcement.revision !== config.announcementDismissedRevision &&
    announcement.title.trim() &&
    announcement.body.trim() &&
    !closed,
  );
  if (notice && announcement)
    return (
      <Sheet
        title={announcement.title}
        icon="welcome"
        close={finish}
        buttons={(leave) => (
          <>
            <button
              onClick={() =>
                leave(() => {
                  void configure({
                    announcementDismissedRevision: announcement.revision,
                  });
                  finish();
                })
              }
            >
              不再提醒
            </button>
            <button className={s.dark} onClick={() => leave(finish)}>
              确定
            </button>
          </>
        )}
      >
        <div
          className={s.announcement}
          data-align={announcement.align}
          style={{ textAlign: announcement.align }}
        >
          <AnnouncementMarkdown text={announcement.body} />
        </div>
        <p className={s.hint}>
          点击「确定」或「不再提醒」即代表你已阅读和理解 《
          <button onClick={() => read(true)}>免责声明</button>》
        </p>
        {terms && (
          <Sheet
            title="免责声明"
            icon="legal"
            close={() => read(false)}
            buttons={(leave) => (
              <button
                className={s.dark}
                onClick={() => leave(() => read(false))}
              >
                我已阅读
              </button>
            )}
          >
            {legal.map((t) => (
              <p key={t}>{t}</p>
            ))}
          </Sheet>
        )}
      </Sheet>
    );
  if (later) return null;
  if (config.style)
    return (
      <Preference
        pick={pick}
        choose={() => choose(true)}
        postpone={postpone}
        decide={decide}
      />
    );
  if (config.custom !== launchCustom) return null;
  const mode = launchCustom ? "自定义 API" : "默认模式";
  if (!storyAsked && !story)
    return (
      <ConfirmSheet
        key="story"
        title="切换到剧情压缩？"
        message={`为${mode}的所有对话启用智能总结。上下文接近上限时，整理模型会分别总结各段对话的场景、关系和未完成的约定，保留原始记录。额外调用可能产生费用。`}
        confirmLabel="启用剧情压缩"
        close={() => skipStory(true)}
        accept={() =>
          void configure(
            launchCustom
              ? { compress: true, compressionMode: "story" }
              : { serverCompress: true, serverCompressionMode: "story" },
          ).catch(report)
        }
      />
    );
  if (!memoryAsked && !enabled)
    return (
      <ConfirmSheet
        key="memory"
        title="开启长期记忆？"
        message={`${mode}的所有单聊和群聊将分别记住经历、偏好和约定，各子对话互不共享。${
          launchCustom
            ? "聊天内容会发送给整理模型，语义检索会将查询和记忆发送给所选向量服务，额外调用可能产生费用。"
            : "内置模型会整理对话，搭配剧情压缩时会分批整理旧记录。向量检索由硅基流动提供。"
        }`}
        confirmLabel="开启长期记忆"
        close={() => skipMemory(true)}
        accept={() =>
          void configure(
            launchCustom ? { longMemory: true } : { serverLongMemory: true },
          ).catch(report)
        }
      />
    );
  return null;
}

export function ClientVersionDialog({
  current,
  latest,
  onClose,
  onSnooze,
}: {
  current: string;
  latest: string;
  onClose: () => void;
  onSnooze: () => void;
}) {
  return (
    <AlertCard
      title="版本更新提示"
      close={onClose}
      message={clientVersionNotice(current, latest)}
      confirmLabel="确定"
      hideCancel
      alternative={{ label: "不再显示", action: onSnooze }}
    />
  );
}

type RemoteAnnouncement = {
  enabled: boolean;
  revision: number;
  title: string;
  body: string;
  align: "left" | "center";
  updatedAt: string;
};

async function readAnnouncement(
  base: string,
  signal: AbortSignal,
): Promise<RemoteAnnouncement | null> {
  const url = base.replace(/\/+$/, "") + "/v1/announcement";
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const response = await request(url, undefined, "", signal, "GET");
    const value: unknown = await response.json();
    if (!value || typeof value !== "object") return null;
    const data = value as Record<string, unknown>;
    if (
      typeof data.enabled !== "boolean" ||
      typeof data.revision !== "number" ||
      !Number.isInteger(data.revision) ||
      data.revision < 1 ||
      typeof data.title !== "string" ||
      typeof data.body !== "string"
    )
      return null;
    return {
      enabled: data.enabled,
      revision: data.revision,
      title: data.title,
      body: data.body,
      align: data.align === "center" ? "center" : "left",
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
    };
  } catch {
    // Custom API routes or offline clients simply have no Baker announcement.
    return null;
  }
}

function Preference({
  pick,
  choose,
  postpone,
  decide,
}: {
  pick: boolean;
  choose: () => void;
  postpone: () => void;
  decide: (mode: string) => void;
}) {
  return (
    <Sheet
      compact
      title={pick ? "显示样式" : "动作 / 神态描写"}
      icon={pick ? "layout" : "expression"}
      close={postpone}
      buttons={(leave) => (
        <>
          <button onClick={() => leave(postpone)}>稍后再说</button>
        </>
      )}
    >
      {(leave) => (
        <div key={String(pick)}>
          <div className={s.question}>
            {pick
              ? "选择「动作 / 神态描写」的显示样式"
              : "是否开启「动作 / 神态描写」？"}
          </div>
          {!pick && (
            <p className={s.detail}>
              角色有时会在括号里写动作与神态，例如「（微微一笑）交给我吧」。开启后可以再挑显示样式；不开启则让角色只输出台词。之后随时可以在「设置
              → 显示和内容输出」里更改。
            </p>
          )}
          <div className={s.options}>
            {pick ? (
              styles.map(([key, label, image, desc]) => (
                <button key={key} onClick={() => leave(() => decide(key))}>
                  <img
                    src={"/materials/pref_bracket_" + image + ".webp"}
                    alt=""
                  />
                  <strong>{label}</strong>
                  <small>{desc}</small>
                </button>
              ))
            ) : (
              <>
                <button className={s.dark} onClick={choose}>
                  开启
                </button>
                <button onClick={() => leave(() => decide("none"))}>
                  不开启
                </button>
              </>
            )}
          </div>
          <div className={s.note}>点击任意一项即生效，此后不再询问</div>
        </div>
      )}
    </Sheet>
  );
}
