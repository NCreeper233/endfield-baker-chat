import { useEffect, useState } from "react";
import { failure, names } from "../../domain";
import { configure, report, useApp } from "../../store";
import { builtInPrompt } from "../prompts";
import { newRolePrompt, modernRules, modernSegments } from "../prompts/v2";
import { PromptBehavior } from "./OutputSettings";
import { SettingsFold } from "./SettingsFold";
import { Switch } from "./Controls";

function PromptBlock({
  title,
  description,
  value,
  defaultValue,
  readOnly,
  save,
}: {
  title: string;
  description: string;
  value: string;
  defaultValue: string;
  readOnly: boolean;
  save: (value: string | undefined) => Promise<void>;
}) {
  const [draft, write] = useState(value);
  const [saving, wait] = useState(false);
  const [status, say] = useState("");
  async function apply(reset = false) {
    wait(true);
    try {
      await save(
        reset || draft.trim() === defaultValue.trim()
          ? undefined
          : draft.trim(),
      );
      write(reset ? defaultValue : draft.trim());
      say(reset ? "已恢复默认" : "已保存");
    } catch (e) {
      say(failure(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {title !== "角色提示词" && <h3>{title}</h3>}
      <article className="stack">
        <small>{description}</small>
        <textarea
          aria-label={title}
          value={readOnly ? value : draft}
          readOnly={readOnly || saving}
          rows={title === "角色提示词" ? 14 : 6}
          onChange={(e) => {
            write(e.target.value);
            say("");
          }}
        />
        {!readOnly && (
          <nav>
            <button
              disabled={saving || draft === value}
              onClick={() => void apply()}
            >
              保存
            </button>
            <button
              disabled={saving || (value === defaultValue && draft === value)}
              onClick={() => void apply(true)}
            >
              恢复默认
            </button>
            {status && <span role="status">{status}</span>}
          </nav>
        )}
      </article>
    </>
  );
}

export function PromptSettings() {
  const { config: c, active, busy } = useApp();
  const [person, pick] = useState(
    active && !active.members.length && names.includes(active.name)
      ? active.name
      : names[0],
  );
  const [base, setBase] = useState<{ key: string; text: string }>();
  const [error, setError] = useState("");
  const version = c.newPrompt ? "v2" : "v1";
  const roleKey = version + "/" + person;
  const segments = modernSegments(base?.text ?? "", c);
  const mode = c.newActions ? "有括号普通模式" : "无括号沉浸模式";
  const editable = c.custom && !c.newPrompt;
  const roleField = "prompts";
  const roleOverride = c.prompts[person];
  const worldField = "world";
  const rulesField = "prompt";
  const worldDefault = "";
  const rulesDefault = "";
  const impressionDefault = "";
  const saveShared =
    (key: "world" | "prompt" | "adminImpression") =>
    (value: string | undefined) =>
      configure({
        [key]: key === "world" || key === "prompt" ? (value ?? "") : value,
      });

  useEffect(() => {
    let current = true;
    const load = version === "v2" ? newRolePrompt : builtInPrompt;
    load(person)
      .then((text) => {
        if (current) setBase({ key: roleKey, text });
      })
      .catch((e) => {
        if (current) setError(failure(e));
      });
    return () => {
      current = false;
    };
  }, [person, roleKey, version]);

  async function saveRole(text: string | undefined) {
    const updated = { ...useApp.getState().config[roleField] };
    if (text) updated[person] = text;
    else delete updated[person];
    await configure({ [roleField]: updated });
  }

  return (
    <>
      <h3>回复规则</h3>
      <article className="settingRow">
        <div>
          提示词版本
          <small data-tone={c.custom ? undefined : "keep"}>
            切换角色设定和回复规则。长期记忆与上下文压缩在「干员记忆」中单独设置。
          </small>
        </div>
        <div role="group" aria-label="提示词版本">
          <Switch
            value={Number(c.newPrompt)}
            labels={["旧版", "新版"]}
            disabled={busy}
            set={(i) => {
              setError("");
              void configure({ newPrompt: i === 1 }).catch(report);
            }}
          />
        </div>
      </article>
      <PromptBehavior />
      <h3>角色设定</h3>
      <article>
        <div>
          选择角色
          <small>
            {c.newPrompt
              ? "新版按边界协议、世界观、角色档案与文风、贴尾规则的顺序发送。"
              : c.custom
              ? "保存后只影响该角色。切换前请先保存修改。"
              : "这里可以查阅角色档案。使用自定义 API 后可编辑。"}
          </small>
        </div>
        <select
          aria-label="选择要修改提示词的角色"
          value={person}
          onChange={(e) => {
            setError("");
            pick(e.target.value);
          }}
        >
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
              {editable && c[roleField][name] ? "（已修改）" : ""}
            </option>
          ))}
        </select>
      </article>
      {base?.key === roleKey ? (
        <PromptBlock
          key={roleKey}
          title="角色提示词"
          description={c.newPrompt
            ? person + " · " + mode + " · 角色档案后紧接本模式的完整文风限制"
            : person + "的身份、性格和说话方式"}
          value={c.newPrompt ? segments.role : editable ? roleOverride ?? base.text : base.text}
          defaultValue={base.text}
          readOnly={!editable}
          save={saveRole}
        />
      ) : (
        <p role="status">{error || "正在读取角色提示词…"}</p>
      )}
      {c.newPrompt && (
        <SettingsFold title="新版共用规则" description="边界协议、世界观和当前模式的贴尾规则">
          {([
            ["边界协议", modernRules.boundary],
            ["世界观", modernRules.world],
            ["贴尾文风", segments.tail],
          ] as const).map(([title, value]) => (
            <PromptBlock
              key={title + ":" + c.newActions}
              title={title}
              description="新版统一规则"
              value={value}
              defaultValue={value}
              readOnly
              save={async () => {}}
            />
          ))}
        </SettingsFold>
      )}
      {editable && (
        <SettingsFold
          title="所有角色共用的设定"
          description="世界观、管理员印象、通用规则"
        >
          <PromptBlock
            key={version + ":world"}
            title="世界观"
            description="描述故事背景、地点和世界规则。"
            value={c[worldField] ?? worldDefault}
            defaultValue={worldDefault}
            readOnly={!c.custom}
            save={saveShared(worldField)}
          />
          <PromptBlock
            key={version + ":impression"}
            title="管理员印象"
            description="描述你希望角色了解的身份、称呼和背景。"
            value={c.adminImpression ?? impressionDefault}
            defaultValue={impressionDefault}
            readOnly={!c.custom}
            save={saveShared("adminImpression")}
          />
          <PromptBlock
            key={version + ":rules"}
            title="通用规则"
            description="补充所有角色都要遵守的表达习惯或限制。"
            value={c[rulesField] ?? rulesDefault}
            defaultValue={rulesDefault}
            readOnly={!c.custom}
            save={saveShared(rulesField)}
          />
        </SettingsFold>
      )}
    </>
  );
}
