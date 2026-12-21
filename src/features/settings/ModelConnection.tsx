import { useRef, useState } from "react";
import { getCredential, saveCredential } from "../../credentials";
import { failure } from "../../domain";
import { configure, report, useApp } from "../../store";
import {
  listCustomModels,
  reflectionConnection,
  secret,
  testCustomModel,
} from "../../api";

export function ModelConnection({
  reflection = false,
  onLimits,
}: {
  reflection?: boolean;
  onLimits?: (limits: Record<string, number>) => void;
}) {
  const c = useApp((s) => s.config);
  const { config, key } = reflection
    ? reflectionConnection(c)
    : { config: c, key: secret(c) };
  const [options, setOptions] = useState<
    Awaited<ReturnType<typeof listCustomModels>>
  >([]);
  const [status, setStatus] = useState("");
  const revision = useRef(0);
  const running = status === "处理中…";
  function reset(clear = false) {
    revision.current++;
    setStatus("");
    if (clear) {
      setOptions([]);
      onLimits?.({});
    }
  }
  function select(model: string) {
    reset();
    const limit = options.find((m) => m.id === model)?.limit;
    void configure(
      reflection
        ? { reflectionModel: model, reflectionWindow: limit ?? 0 }
        : { model, windowSize: limit ?? c.windowSize },
    ).catch(report);
  }
  async function run(list: boolean) {
    const ticket = ++revision.current;
    setStatus("处理中…");
    try {
      if (!list) {
        await testCustomModel(config, key);
        if (ticket === revision.current) setStatus("模型连接成功");
        return;
      }
      const result = await listCustomModels(config, key);
      if (ticket !== revision.current) return;
      const unique = [...new Map(result.map((m) => [m.id, m])).values()];
      setOptions(unique);
      const limit = unique.find((m) => m.id === config.model)?.limit;
      if (reflection && limit)
        void configure({ reflectionWindow: limit }).catch(report);
      onLimits?.(
        Object.fromEntries(
          unique.flatMap((m) => (m.limit ? [[m.id, m.limit]] : [])),
        ),
      );
      setStatus(
        unique.length
          ? "已获取 " + unique.length + " 个模型"
          : "未找到模型，可手动填写模型名。",
      );
    } catch (error) {
      if (ticket === revision.current) setStatus(failure(error));
    }
  }
  return (
    <>
      <article className="connectionFields">
        <label>
          {reflection ? "整理 API 地址" : "接口地址（Base URL）"}
          <input
            placeholder={reflection ? "留空使用聊天接口" : "https://…/v1"}
            autoCapitalize="none"
            spellCheck={false}
            value={reflection ? c.reflectionUrl : c.url}
            onChange={(e) => {
              reset(true);
              void configure(
                reflection
                  ? { reflectionUrl: e.target.value, reflectionWindow: 0 }
                  : { url: e.target.value },
              ).catch(report);
            }}
          />
        </label>
        <label>
          {reflection ? "整理 API Key" : "API Key"}
          <input
            key={key}
            type="password"
            autoComplete="off"
            placeholder={
              reflection && !c.reflectionUrl.trim()
                ? "留空使用聊天密钥"
                : "仅保存在本机"
            }
            defaultValue={getCredential(key) || ""}
            onChange={(e) => {
              reset(true);
              saveCredential(key, e.target.value);
            }}
          />
        </label>
        <div className="modelFields">
          <label>
            {reflection ? "整理模型名" : "模型名（Model ID）"}
            <input
              placeholder={
                reflection ? "留空使用聊天模型名" : "填写服务商提供的模型 ID"
              }
              value={reflection ? c.reflectionModel : c.model}
              onChange={(e) => select(e.target.value)}
            />
          </label>
          {options.length > 0 && (
            <label>
              已获取的模型
              <select
                value={
                  options.some((m) => m.id === config.model) ? config.model : ""
                }
                onChange={(e) => select(e.target.value)}
              >
                <option value="" disabled>
                  选择模型
                </option>
                {options.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </article>
      <article className="connectionTest">
        <div role="status">
          {status ||
            (!config.url.trim()
              ? "先填写接口地址，再选择模型。"
              : config.model.trim()
                ? "测试会向所选模型发送一条短消息。"
                : "找不到模型名时，可以从服务商获取列表。")}
        </div>
        <button
          disabled={running || !config.url.trim()}
          onClick={() => void run(true)}
        >
          获取模型列表
        </button>
        <button
          disabled={running || !config.url.trim() || !config.model.trim()}
          onClick={() => void run(false)}
        >
          测试连接
        </button>
      </article>
    </>
  );
}
