import { About } from "./features/settings/About";
import { ServerMemory } from "./features/memory/ServerMemory";
import { MemorySettings } from "./features/memory/MemorySettings";
import { vectorKey } from "./features/memory/providers";
import { OutputSettings } from "./features/settings/OutputSettings";
import { DataTools } from "./features/settings/DataTools";
import { SourceOptions } from "./features/settings/Sources";
import { PromptSettings } from "./features/settings/PromptSettings";

import { useRef, useState } from "react";

import { X } from "lucide-react";
import { SettingsIcon, Switch } from "./features/settings/Controls";
import { useApp, configure, report } from "./store";
import { service, secret, origin, reflectionConnection } from "./api";
import { clearCredential } from "./credentials";
import { ModelConnection } from "./features/settings/ModelConnection";
import { defaults, failure } from "./domain";

export { Account } from "./features/settings/Account";
type Close = { close: () => void };
const tabs = [
  "API配置",
  "提示词",
  "显示和内容输出",
  "干员记忆",
  "数据管理",
  "关于",
] as const;
export function Preferences({ close }: Close) {
  const config = useApp((s) => s.config);
  const busy = useApp((s) => s.busy);
  const [leaving, leave] = useState(false);
  const [tab, setTab] = useState(0);
  const revision = useRef(0);
  const [status, set] = useState("");
  const [limits, setLimits] = useState<Record<string, number>>({});
  const task = async (fn: () => Promise<string>) => {
    const ticket = ++revision.current;
    set("处理中…");
    try {
      const result = await fn();
      if (revision.current === ticket) set(result);
    } catch (err) {
      if (revision.current === ticket) set(failure(err));
    }
  };
  const update = (change: Partial<typeof config>) =>
    configure(change).catch(report);
  function clearStatus(clearModels = false) {
    revision.current++;
    set("");
    if (clearModels) {
      setLimits({});
    }
  }
  const running = status === "处理中…";
  return (
    <div
      className="prefs"
      role="dialog"
      aria-modal="true"
      aria-label={"设置 · " + tabs[tab]}
      data-leaving={leaving}
    >
      <div className="prefsScrim" aria-hidden="true" />
      <div
        className="prefsWindow"
        onAnimationEnd={(e) => {
          if (
            leaving &&
            e.target === e.currentTarget &&
            e.animationName === "settingsShrink"
          )
            close();
        }}
      >
        <header>
          <b>//设置</b>
          <nav>
            {tabs.map((name, i) => (
              <button
                key={i}
                title={name}
                aria-label={name}
                aria-pressed={tab === i}
                onClick={() => {
                  setTab(i);
                  clearStatus();
                }}
              >
                <i />
                <SettingsIcon tab={i < 4 ? i : i + 1} />
              </button>
            ))}
          </nav>
          <button aria-label="关闭" onClick={() => leave(true)}>
            <X />
          </button>
        </header>
        <div className="prefsBody" key={tab}>
          {tab === 0 && (
            <>
              <h3>聊天服务</h3>
              <article>
                <div>
                  API 模式
                  <small>
                    {config.custom
                      ? "使用你提供的模型和密钥，费用由服务商计算。"
                      : "使用内置服务，由服务端提供角色设定。"}
                  </small>
                </div>
                <Switch
                  labels={["默认模式", "自定义API"]}
                  value={Number(config.custom)}
                  disabled={busy}
                  set={(i) => {
                    clearStatus();
                    void update({ custom: !!i });
                  }}
                />
              </article>
              {config.custom ? (
                <ModelConnection onLimits={setLimits} />
              ) : (
                <>
                  <SourceOptions onChange={() => clearStatus()} />
                  <article className="connectionTest">
                    <div role="status">
                      {status ||
                        (origin(config)
                          ? "检查当前线路能否访问。"
                          : "这条线路还没有配置地址。")}
                    </div>
                    <button
                      disabled={running || !origin(config)}
                      onClick={() =>
                        task(async () => {
                          await service(config, "/meta");
                          return "连接成功";
                        })
                      }
                    >
                      测试连接
                    </button>
                  </article>
                </>
              )}
              {config.custom && (
                <>
                  <h3>生成参数</h3>
                  <article>
                    <div>
                      温度
                      <small>
                        当前 {config.temperature.toFixed(1)}
                        ，调低更稳定，调高更多变
                      </small>
                    </div>
                    <input
                      type="range"
                      aria-label="温度"
                      min="0"
                      max="2"
                      step="0.1"
                      value={config.temperature}
                      onChange={(e) => update({ temperature: +e.target.value })}
                    />
                  </article>
                  <article>
                    <div>
                      最大 Token 数（单次回复）
                      <small>
                        为每次回复预留的 Token 数。回复经常中途截断时可调高。
                      </small>
                    </div>
                    <input
                      type="number"
                      min={1}
                      aria-label="最大 Token 数"
                      key={config.maxTokens}
                      defaultValue={config.maxTokens}
                      onBlur={(e) => {
                        const maxTokens = Math.max(
                          1,
                          Math.floor(+e.target.value) || 2048,
                        );
                        e.target.value = String(maxTokens);
                        update({ maxTokens });
                      }}
                    />
                  </article>
                  <article>
                    <div>
                      上下文窗口 (Token)
                      <small data-tone={limits[config.model] ? "ok" : "keep"}>
                        {limits[config.model]
                          ? "已自动识别：" + limits[config.model]
                          : "填写模型能容纳的总 Token 数，包括设定、历史和回复。"}
                      </small>
                    </div>
                    {limits[config.model] &&
                      limits[config.model] !== config.windowSize && (
                        <button
                          onClick={() =>
                            update({ windowSize: limits[config.model] })
                          }
                        >
                          应用 {limits[config.model]}
                        </button>
                      )}
                    <input
                      key={config.windowSize}
                      type="number"
                      min={1024}
                      aria-label="上下文窗口"
                      defaultValue={config.windowSize}
                      onBlur={(e) => {
                        const windowSize = Math.max(
                          1024,
                          Math.floor(+e.target.value) || 32768,
                        );
                        update({ windowSize });
                        e.target.value = String(windowSize);
                      }}
                    />
                  </article>
                  {config.maxTokens >= config.windowSize * 0.95 && (
                    <p role="alert">
                      回复上限过高，请为角色设定和聊天记录留出空间。
                    </p>
                  )}
                </>
              )}
            </>
          )}
          {tab === 1 && <PromptSettings />}
          {tab === 2 && <OutputSettings />}
          {tab === 3 && (config.custom ? <MemorySettings /> : <ServerMemory />)}
          {tab === 4 && (
            <DataTools
              reset={() => {
                clearCredential(secret(config));
                clearCredential(vectorKey(config));
                clearCredential(reflectionConnection(config).key);
                if (config.reflectionUrl)
                  clearCredential(
                    secret({ ...config, url: config.reflectionUrl }),
                  );
                clearStatus(true);
                return configure({
                  ...defaults,
                  announcementDismissedRevision:
                    config.announcementDismissedRevision,
                  clientVersionSnoozedRevision:
                    config.clientVersionSnoozedRevision,
                  style: config.style,
                });
              }}
            />
          )}
          {tab === 5 && <About />}
        </div>
      </div>
    </div>
  );
}
