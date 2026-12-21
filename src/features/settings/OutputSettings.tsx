import { Switch } from "./Controls";
import { useSyncExternalStore } from "react";
import { androidReplies, configureReplies, replyStatus, setReplyInterval, watchReplies } from "../../platform/replies";
import { useApp, configure, report } from "../../store";
import type { Config } from "../../domain";
function Option({
  title,
  on,
  help,
  lock,
  change,
}: {
  title: string;
  on: boolean;
  help: string;
  lock?: string;
  change: (v: boolean) => void;
}) {
  return (
    <article className="settingRow" data-locked={!!lock}>
      <div>
        {title}
        <small data-tone="keep">{lock || help}</small>
      </div>
      <div role="group" aria-label={title} title={lock}>
        <Switch disabled={!!lock} value={+!on} set={(i) => change(!i)} />
      </div>
    </article>
  );
}
export function PromptBehavior() {
  const c = useApp((s) => s.config);
  const change = (patch: Partial<Config>) => configure(patch).catch(report);
  return (
    <>
      {c.newPrompt ? (
        <article className="settingRow">
          <div>
            回复格式
            <small>
              {c.newPlainText
                ? "按新版文风直接输出纯文本，支持括号动作或无括号沉浸模式。"
                : "按模型返回的 JSON 显示对白气泡与可选情景"}
            </small>
          </div>
          <div role="group" aria-label="新版输出模式">
            <Switch
              labels={["JSON", "纯文本"]}
              value={+c.newPlainText}
              set={(mode) => change({ newPlainText: !!mode })}
            />
          </div>
        </article>
      ) : (
        <article className="settingRow">
          <div>
            回复格式
            <small data-tone={c.custom ? undefined : "keep"}>
              {c.legacyJson
                ? "收到完整 JSON 并校验后显示，格式有误时自动重试。"
                : !c.custom && c.speechReview
                  ? "使用纯文本，审核结束后显示完整回复。"
                  : "直接显示模型回复，支持边生成边阅读。"}
            </small>
          </div>
          <div role="group" aria-label="旧版输出模式">
            <Switch
              labels={["纯文本", "JSON"]}
              value={+c.legacyJson}
              set={(mode) => change({ legacyJson: !!mode })}
            />
          </div>
        </article>
      )}
      {c.newPrompt && (
        <Option
          title="动作神态描写"
          on={c.newActions}
          help="开启有括号普通文风，关闭使用无括号沉浸文风。"
          change={(newActions) => change({ newActions })}
        />
      )}
      <Option
        title="时间感知"
        on={c.newPrompt ? c.time : c.legacyTime}
        help="向角色提供当前月、日和时间，方便它区分早晚。"
        change={(enabled) =>
          change(c.newPrompt ? { time: enabled } : { legacyTime: enabled })
        }
      />
      {!c.custom && (
        <>
          <Option
            title="发言审核员"
            on={c.speechReview}
            help="发送前检查角色设定、语气和接话是否自然。不合适的回复会重写，等待时间和模型用量会增加。"
            change={(speechReview) => change({ speechReview })}
          />
          {c.speechReview && (
            <article>
              <div>
                最多审核 {c.reviewLimit} 次
                <small>首稿计入次数。达到上限仍未通过时，显示最后一稿。</small>
              </div>
              <input
                aria-label="最多审核次数"
                type="range"
                min="1"
                max="3"
                value={c.reviewLimit}
                onChange={(e) => change({ reviewLimit: +e.target.value })}
              />
            </article>
          )}
        </>
      )}
    </>
  );
}
export function OutputSettings() {
  const c = useApp((s) => s.config);
  const replies = useSyncExternalStore(watchReplies, replyStatus);
  const update = (patch: Partial<Config>) => configure(patch).catch(report);
  function option(
    key:
      | "smartSplit"
      | "ownActions"
      | "largeInput"
      | "openNewConversation"
      | "recommend"
      | "stream"
      | "immersive"
      | "think"
      | "usage",
    title: string,
    help: string,
  ) {
    return (
      <Option
        title={title}
        on={c[key]}
        help={help}
        change={(v) => update({ [key]: v })}
      />
    );
  }
  const json = c.newPrompt ? !c.newPlainText : c.legacyJson;
  return (
    <>
      <h3>对话列表</h3>
      {androidReplies && (
        <Option
          title="角色回复通知"
          on={replies.enabled && replies.allowed}
          help={replies.allowed
            ? "在其他对话或应用后台时，通知栏会显示角色头像和消息预览。关闭后仍会后台接收回复。"
            : "系统通知权限未开启。点击开启，可前往安卓设置允许通知。"}
          change={configureReplies}
        />
      )}
      {androidReplies && replies.enabled && replies.allowed && (
        <article>
          <div>
            通知间隔
            <small>当前 {(replies.interval / 1000).toFixed(1)} 秒，默认 3 秒。仅调整同一对话连续发送通知的间隔，不影响聊天气泡。</small>
          </div>
          <input
            aria-label="通知间隔"
            aria-valuetext={replies.interval / 1000 + " 秒"}
            type="range"
            min="1500"
            max="10000"
            step="500"
            value={replies.interval}
            onChange={(e) => setReplyInterval(+e.target.value)}
          />
        </article>
      )}
      {option(
        "openNewConversation",
        "新建后自动打开对话",
        "关闭后只展开角色列表，手动选择新建的子对话即可进入。",
      )}
      <h3>消息外观</h3>
      <article>
        <div>
          气泡出现间隔
          <small>当前 {(c.bubbleInterval / 1000).toFixed(1)} 秒，默认 1.5 秒。调整同一次回复中各气泡的显示间隔。</small>
        </div>
        <input
          aria-label="气泡出现间隔"
          aria-valuetext={c.bubbleInterval / 1000 + " 秒"}
          type="range"
          min="500"
          max="5000"
          step="100"
          value={c.bubbleInterval}
          onChange={(e) => update({ bubbleInterval: +e.target.value })}
        />
      </article>
      <article>
        <div>
          聊天字号<small>{c.scale} px</small>
        </div>
        <input
          aria-label="聊天字号"
          type="range"
          min="12"
          max="24"
          value={c.scale}
          onChange={(e) => update({ scale: +e.target.value })}
        />
      </article>
      {(!c.newPrompt || (c.newPlainText && c.newActions)) && (
        <>
          {option(
            "smartSplit",
            "智能消息分条",
            "按语句拆开长回复，关闭后只按换行拆分。",
          )}
          {!c.newPrompt && option(
            "immersive",
            "沉浸式对话模式",
            "让角色省略括号里的动作和神态。",
          )}
          {(c.newPrompt || !c.immersive) && (
            <article>
              <div>
                角色动作描写<small>居中时单独成行，彩色随角色属性变化。</small>
              </div>
              <div role="group" aria-label="角色动作描写">
                <Switch
                  labels={["气泡内", "灰色居中", "彩色居中"]}
                  value={["off", "mono", "color"].indexOf(c.actionStyle)}
                  set={(i) =>
                    update({
                      actionStyle: ["off", "mono", "color"][i],
                      preferColor: i === 2,
                      style: false,
                    })
                  }
                />
              </div>
            </article>
          )}
        </>
      )}
      {c.newPrompt && c.newActions && !c.newPlainText && (
        <article>
          <div>
            角色动作描写<small>动作单独居中显示，彩色随角色属性变化。</small>
          </div>
          <div role="group" aria-label="角色动作描写">
            <Switch
              labels={["灰色居中", "彩色居中"]}
              value={Number(c.actionStyle === "color")}
              set={(i) =>
                update({
                  actionStyle: i ? "color" : "mono",
                  preferColor: !!i,
                  style: false,
                })
              }
            />
          </div>
        </article>
      )}
      {option(
        "ownActions",
        "我的动作描写居中",
        "把自己消息中所有成对括号内的动作描写单独居中显示。",
      )}
      <h3>输入与回复</h3>
      {option(
        "largeInput",
        "展开长输入",
        "手机输入超过两行时，可点放大按钮展开编辑。",
      )}
      {option(
        "recommend",
        "推荐回复",
        c.custom
          ? "从更多操作获取回复建议，每次会调用当前模型。"
          : "在更多操作中提供可选的回复建议。",
      )}
      {option(
        "stream",
        "SSE 流式回复",
        !c.custom && c.speechReview
          ? "发言审核员已开启，审核结束后才会显示回复。"
          : json
            ? "逐段接收，完整校验 JSON 后再显示。"
            : "边生成边显示文字，关闭后等整段生成完再显示。",
      )}
      {c.custom &&
        c.stream &&
        option(
          "usage",
          "请求流式用量（usage）",
          "向模型请求实际 Token 用量。接口未返回用量时显示估算值。",
        )}
      {option(
        "think",
        "思考模式",
        "向支持思考的模型请求更充分的推理，回复可能更慢。",
      )}
    </>
  );
}
