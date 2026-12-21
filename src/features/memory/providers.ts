import { z } from "zod";
import { getCredential } from "../../credentials";
import {
  custom,
  reflectionConnection,
  request,
  HttpError,
  origin,
  service,
} from "../../api";
import {
  usesCustomReflection,
  type Config,
  type Room,
  type Message,
} from "../../domain";
import { customEndpoint, contentText } from "../../customProtocol";
import { reflection, scene, speaker, tokens, type Summary } from "./model";
import single from "./prompts/reflection-single.md?raw";
import group from "./prompts/reflection-group.md?raw";
import consolidate from "./prompts/memory-consolidation.md?raw";
import conflict from "./prompts/conflict-resolution.md?raw";
import profiles from "./prompts/profile-extraction.md?raw";
import summary from "./prompts/context-summary.md?raw";

export const vectorKey = (c: Config) => "embedding:" + c.vectorUrl.trim();
export const hasVectors = (c: Config) =>
  c.serverVectors ? !!origin(c) : !!getCredential(vectorKey(c))?.trim();
export const space = (c: Config) =>
  c.serverVectors
    ? JSON.stringify(["builtin", origin(c), "BAAI/bge-m3"])
    : JSON.stringify([c.vectorUrl.trim(), c.vectorModel.trim()]);
const dimensions = new Map<string, number>();
const blocked = new Map<string, { until: number; key: string }>();
const counter = z.object({
  requests: z.number(),
  input: z.number(),
  output: z.number(),
  estimated: z.number(),
  cached: z.number(),
});
export const usageSchema = z.record(z.string(), counter);
export function usage() {
  try {
    return usageSchema.parse(
      JSON.parse(localStorage.getItem("memory.usage") || "{}"),
    );
  } catch {
    return {} as z.infer<typeof usageSchema>;
  }
}
export function meter(
  name: string,
  input: number,
  output = 0,
  estimated = false,
  cached = false,
) {
  try {
    const all = usage();
    const value = (all[name] ??= {
      requests: 0,
      input: 0,
      output: 0,
      estimated: 0,
      cached: 0,
    });
    value.requests += Number(!cached);
    value.input += input;
    value.output += output;
    value.estimated += Number(estimated);
    value.cached += Number(cached);
    localStorage.setItem("memory.usage", JSON.stringify(all));
  } catch {
    /* usage is optional */
  }
}
export interface EmbeddingProvider {
  embed(texts: string[], signal: AbortSignal): Promise<Float32Array[]>;
  testConnection(): Promise<number>;
}
export class SiliconFlowProvider implements EmbeddingProvider {
  constructor(
    private c: Config,
    private purpose = "向量索引",
  ) {}
  async testConnection() {
    dimensions.delete(space(this.c));
    blocked.delete(space(this.c));
    return (await this.embed(["记忆连接测试"], new AbortController().signal))[0]
      .length;
  }
  async embed(texts: string[], signal: AbortSignal) {
    const c = this.c;
    const key = c.serverVectors
      ? ""
      : (getCredential(vectorKey(c))
          ?.trim()
          .replace(/^Bearer\s+/i, "") ?? "");
    if (!c.serverVectors && !key) throw Error("请填写向量 API Key");
    if (c.serverVectors && !origin(c)) throw Error("请先配置内置服务地址");
    const model = space(c);
    const limit = blocked.get(model);
    if (limit && limit.key === key && limit.until > Date.now())
      throw Error(
        limit.until === Infinity
          ? "向量凭证无效，请重新配置"
          : "向量接口限流，稍后重试",
      );
    const control = new AbortController();
    const cancel = () => control.abort();
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel);
    const timer = setTimeout(
      cancel,
      this.purpose === "查询向量" ? 2500 : 30000,
    );
    try {
      const response = c.serverVectors
        ? await service(c, "/embeddings", { input: texts }, control.signal)
        : await request(
            customEndpoint(
              c.vectorUrl.replace(/\/embeddings\/?$/, ""),
              "/embeddings",
            ),
            { model: c.vectorModel.trim(), input: texts },
            key,
            control.signal,
          );
      const data = await response.json();
      if (c.serverVectors && data.model !== "BAAI/bge-m3")
        throw Error("内置向量模型与当前索引不匹配");
      const rows = z
        .array(
          z.object({
            index: z.number().int().optional(),
            embedding: z.array(z.number()).min(1),
          }),
        )
        .length(texts.length)
        .parse(data.data);
      rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      meter(
        this.purpose,
        data.usage?.prompt_tokens ?? tokens(texts.join("")),
        0,
        !data.usage?.prompt_tokens,
      );
      const size = dimensions.get(model) ?? rows[0].embedding.length;
      const result = rows.map(({ embedding, index }, i) => {
        if ((index !== undefined && index !== i) || embedding.length !== size)
          throw Error("向量维度或顺序异常，请重新测试并重建索引");
        const norm = Math.sqrt(embedding.reduce((n, x) => n + x * x, 0));
        if (!norm || !Number.isFinite(norm)) throw Error("无效向量");
        return Float32Array.from(embedding, (x) => x / norm);
      });
      dimensions.set(model, size);
      return result;
    } catch (e) {
      if (
        e instanceof HttpError &&
        [400, 401, 402, 403, 404, 422].includes(e.status)
      )
        throw new HttpError(e.status, "向量服务配置或凭证异常");
      if (c.serverVectors) {
        if (e instanceof HttpError && [429, 502, 503].includes(e.status))
          blocked.set(model, {
            key: "",
            until: Date.now() + (e.status === 429 ? 60000 : 10000),
          });
        if (
          e instanceof HttpError ||
          (e instanceof Error && e.message.startsWith("内置向量"))
        )
          throw e;
        throw Error("内置向量服务连接失败，已回退本地检索");
      }
      if (e instanceof HttpError && [401, 403, 429].includes(e.status)) {
        blocked.set(model, {
          key,
          until: e.status === 429 ? Date.now() + 60000 : Infinity,
        });
        throw Error(
          e.status === 429
            ? "向量服务限流，稍后重试"
            : "向量凭证无效，请重新配置",
        );
      }
      if (e instanceof Error && e.message.startsWith("向量维度")) throw e;
      throw Error(
        e instanceof TypeError
          ? "向量服务连接失败，请检查跨域和网络"
          : "向量请求异常，请检查模型、维度和网络",
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
}
export async function extract(
  c: Config,
  room: Room,
  rows: Message[],
  previous: Summary["story"] | undefined,
  compress: boolean,
  reflect: boolean,
  signal: AbortSignal,
) {
  const customReflection = usesCustomReflection(c);
  const { config, key } = customReflection
    ? reflectionConnection(c)
    : { config: c, key: undefined };
  if (!config.url.trim() || !config.model.trim())
    throw Error("请配置整理接口和模型名");
  const system = [
    reflect && (room.members.length ? group : single),
    reflect && consolidate,
    reflect && conflict,
    reflect && c.profiles && profiles,
    compress && summary,
    compress &&
      reflect &&
      "合并输出为同一个 JSON 对象。story 用前情和本段续写，其余字段仅提取本段的证据。",
    !reflect && "只返回含 story 字段的 JSON 对象。",
  ]
    .filter(Boolean)
    .join("\n");
  const content = JSON.stringify({
    previous,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    members: room.members.length ? room.members : [room.name],
    messages: rows.map((m) => ({
      id: m.id,
      from: speaker(room, m),
      user: m.side === "mine",
      time: new Date(m.stamp).toISOString(),
      text: m.text + (m.image ? "[图片]" : ""),
    })),
  });
  {
    signal.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, 45000);
    signal.addEventListener("abort", cancel);
    try {
      const response = await custom(
        config,
        "/chat/completions",
        {
          model: config.model,
          temperature: 0.15,
          stream: false,
          messages: [
            {
              role: "system",
              content: system,
            },
            { role: "user", content },
          ],
        },
        controller.signal,
        key,
      );
      const data = await response.json();
      const raw = contentText(
        data.choices?.[0]?.message?.content ?? data.reply,
      );
      meter(
        reflect ? (compress ? "整理及压缩" : "记忆整理") : "上下文压缩",
        data.usage?.prompt_tokens ?? tokens(system + content),
        data.usage?.completion_tokens ?? tokens(raw),
        !data.usage?.prompt_tokens,
      );
      const parsed = JSON.parse(
        raw
          .trim()
          .replace(/^\x60{3}(json)?\s*/i, "")
          .replace(/\s*\x60{3}$/, ""),
      );
      const story = compress ? scene.parse(parsed.story) : undefined;
      if (
        story &&
        ![
          ...story.plot,
          ...story.pending,
          ...story.relationship,
          ...Object.values(story.scene),
          ...story.characters.flatMap((x) => Object.values(x)),
        ].some((s) => s.trim())
      )
        throw Error("整理模型返回了空剧情");
      return { story, result: reflect ? reflection.parse(parsed) : undefined };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
}
