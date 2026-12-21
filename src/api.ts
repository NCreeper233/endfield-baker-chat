import { prepare, factorKey, inputBudget } from "./features/memory/recall";
import { meter } from "./features/memory/providers";
import { messageCost, tokens as estimate } from "./features/memory/model";
import { randomId } from "./id";
import {
  newPromptMessages,
  outputRules,
  type ModelMessage,
} from "./features/prompts/v2";
import {
  parseReply,
  replyText,
  structuredReply,
  type StructuredReply,
} from "./features/prompts/v2/reply";
import { chatSystem, styledPrompt, summarySystem } from "./features/prompts";
import { groupRun } from "./group";
import { isTauri } from "@tauri-apps/api/core";
import {
  slug,
  names,
  usesStoryCompression,
  type Room,
  type Message,
  type Config,
} from "./domain";
import { readStream, replyWarning } from "./stream";
import { contextFor } from "./storage";
import { contentText, customEndpoint } from "./customProtocol";
import { z } from "zod";
import { getCredential } from "./credentials";
export const origin = (c: Config) =>
  (c.alternateRoute
    ? c.backupBase || import.meta.env.VITE_BAKER_BACKUP_ORIGIN || ""
    : c.base || import.meta.env.VITE_BAKER_DEFAULT_ORIGIN || ""
  )
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "") ||
  (isTauri() || c.alternateRoute ? "" : location.origin);
export const secret = (c: Config) => "key:" + c.url.trim().replace(/\/+$/, "");
export function reflectionConnection(c: Config) {
  const config = {
    ...c,
    url: c.reflectionUrl.trim() || c.url,
    model: c.reflectionModel.trim() || c.model,
  };
  return { config, key: "reflection:" + secret(config) };
}
export function legacySummaryFor(c: Config, room: Room) {
  return room.summary?.source === "imported" ||
    room.summary?.source === secret(c) + "#" + c.model
    ? room.summary
    : undefined;
}
const registering = new Map<string, Promise<string>>();
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
export async function request(
  url: string,
  body: unknown,
  token: string,
  signal?: AbortSignal,
  method = body ? "POST" : "GET",
  replayable = false,
) {
  if (!/^https?:\/\//i.test(url))
    throw Error("请先填写有效的 HTTP 或 HTTPS 服务地址");
  const headers = new Headers();
  if (token) headers.set("Authorization", "Bearer " + token);
  const form = body instanceof FormData;
  if (body && !form) headers.set("Content-Type", "application/json");
  const response = isTauri()
    ? await (
        await import("./native")
      ).nativeHttp(
        url,
        headers,
        body instanceof FormData ? body : JSON.stringify(body),
        signal,
        method,
        replayable,
      )
    : await fetch(url, {
        method,
        cache: method === "GET" ? "no-store" : undefined,
        headers,
        body: form ? body : JSON.stringify(body),
        signal,
      });
  if (!response.ok) {
    const raw = await response.text();
    let message = "";
    let code: string | undefined;
    try {
      const data = JSON.parse(raw);
      const detail = data?.detail;
      if (typeof detail?.code === "string") code = detail.code;
      message =
        data?.error?.message ||
        data?.message ||
        detail?.message ||
        (typeof detail === "string"
          ? detail
          : Array.isArray(detail)
            ? detail
                .map(
                  (item) =>
                    `${item?.loc?.join?.(".") || ""} ${item?.msg || ""}`,
                )
                .join("；")
            : "");
    } catch {
      if (!raw.trimStart().startsWith("<")) message = raw.trim().slice(0, 250);
    }
    throw new HttpError(
      response.status === 429 && /insufficient_(quota|balance)/i.test(raw)
        ? 402
        : response.status,
      message || "请求失败 HTTP " + response.status,
      code,
    );
  }
  return response;
}
async function identity(base: string) {
  if (!base) throw Error("当前线路未配置内置服务");
  const key = "device:" + base;
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const pending = registering.get(base);
  if (pending) return pending;
  const version = isTauri()
    ? import("@tauri-apps/api/app").then((app) => app.getVersion())
    : Promise.resolve("1.0.0");
  const work = version
    .then((app_ver) =>
      request(
        base + "/v1/auth/device",
        {
          platform: isTauri()
            ? /Android/.test(navigator.userAgent)
              ? "capacitor"
              : "electron"
            : "web",
          app_ver,
          app_build: 0,
          model: "",
          os_ver: navigator.platform,
          locale: navigator.language,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        "",
      ),
    )
    .then((r) => r.json())
    .then((data) => {
      const token = z.string().min(1).parse(data.token);
      localStorage.setItem(key, token);
      return token;
    })
    .finally(() => registering.delete(base));
  registering.set(base, work);
  return work;
}
function accountFailure(base: string, token: string, error: unknown, signal?: AbortSignal) {
  if (signal?.aborted || localStorage.getItem("device:" + base) !== token || !(error instanceof HttpError)) return;
  if (error.code === "invalid_device" || error.code === "login_required" || error.code === "account_changed") {
    if (error.code === "invalid_device") localStorage.removeItem("device:" + base);
    window.dispatchEvent(new CustomEvent("baker:account-invalid", { detail: base }));
  }
}
export async function service(
  c: Config,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  method?: "PUT" | "DELETE" | "POST",
) {
  const base = origin(c);
  const token = await identity(base);
  signal?.throwIfAborted();
  return request(base + "/v1" + path, body, token, signal, method).catch(
    async (error) => {
      if (
        path !== "/auth/me" ||
        !(error instanceof HttpError) ||
        error.status !== 401
      ) {
        accountFailure(base, token, error, signal);
        throw error;
      }
      signal?.throwIfAborted();
      accountFailure(base, token, error, signal);
      signal?.throwIfAborted();
      const key = "device:" + base;
      if (localStorage.getItem(key) === token) localStorage.removeItem(key);
      return request(
        base + "/v1/auth/me",
        undefined,
        await identity(base),
        signal,
      );
    },
  );
}
export async function verifyCloudAccount(c: Config, username: string, signal: AbortSignal) {
  const base = origin(c);
  const token = localStorage.getItem("device:" + base);
  if (token) {
    const result = await (await service(c, "/auth/me", undefined, signal)).json();
    signal.throwIfAborted();
    if (result?.user?.username === username && token === localStorage.getItem("device:" + base)) return;
  }
  signal.throwIfAborted();
  window.dispatchEvent(new CustomEvent("baker:account-invalid", { detail: base }));
  throw Error("登录状态已失效，请重新登录");
}
export async function custom(
  c: Config,
  path: string,
  body?: Record<string, unknown>,
  signal?: AbortSignal,
  credential = secret(c),
) {
  const url = customEndpoint(c.url, path);
  const fallback =
    credential === "reflection:" + secret(c) && !c.reflectionUrl.trim();
  const token = (
    getCredential(credential) ||
    (fallback ? getCredential(secret(c)) : "") ||
    ""
  )
    .trim()
    .replace(/^Bearer\s+/i, "");
  let payload = body;
  try {
    for (;;) {
      try {
        return await request(url, payload, token, signal);
      } catch (error) {
        if (
          !payload ||
          !(error instanceof HttpError) ||
          ![400, 422].includes(error.status) ||
          !/unknown|unrecogniz|unsupported|not supported|unexpected|extra|unallowed|not allowed|not permitted|未知|不支持|不允许/i.test(
            error.message,
          )
        )
          throw error;
        const fields = ["chat_template_kwargs", "stream_options"].filter(
          (field) => field in payload! && error.message.includes(field),
        );
        if (!fields.length) throw error;
        payload = { ...payload };
        for (const field of fields) delete payload[field];
      }
    }
  } catch (error) {
    if (
      !isTauri() &&
      error instanceof TypeError &&
      new URL(url).origin !== location.origin &&
      !signal?.aborted
    ) {
      throw Error(
        "浏览器无法连接中转站，请确认地址可访问、支持跨域（CORS），且 HTTPS 页面使用 HTTPS 接口。",
        { cause: error },
      );
    }
    throw error;
  }
}
export async function listCustomModels(c: Config, key = secret(c)) {
  const data = await (
    await custom(c, "/models", undefined, undefined, key)
  ).json();
  const models = Array.isArray(data) ? data : (data?.data ?? data?.models);
  if (!Array.isArray(models))
    throw Error("接口未返回模型列表，可手动填写模型名后测试连接。");
  return models.flatMap((model) => {
    const id = typeof model === "string" ? model : (model?.id ?? model?.name);
    if (typeof id !== "string" || !id.trim()) return [];
    const limit = Number(
      model?.context_length ??
        model?.max_context_length ??
        model?.max_model_len ??
        model?.top_provider?.context_length,
    );
    return [
      {
        id: id.trim(),
        limit: Number.isSafeInteger(limit) && limit >= 1024 ? limit : undefined,
      },
    ];
  });
}

export async function testCustomModel(c: Config, key = secret(c)) {
  const result = await (
    await custom(
      c,
      "/chat/completions",
      {
        model: c.model.trim(),
        messages: [{ role: "user", content: "请回复 OK。" }],
        stream: false,
      },
      undefined,
      key,
    )
  ).json();
  if (result.error) throw Error(result.error.message || "模型请求失败");
  if (!result.choices?.[0]?.message && typeof result.reply !== "string") {
    throw Error("接口未返回兼容的聊天响应，请检查地址和模型名。");
  }
}
function promptSize(messages: ModelMessage[]) {
  return messages.reduce(
    (n, m) =>
      n +
      6 +
      (typeof m.content === "string"
        ? estimate(m.content)
        : m.content.reduce(
            (cost, part) =>
              cost + (part.type === "text" ? estimate(part.text) : 1024),
            0,
          )),
    0,
  );
}
import { cursor } from "./features/memory/model";
import { mark, blocked } from "./features/memory/tasks";
export async function prepareLegacy(
  c: Config,
  room: Room,
  signal: AbortSignal,
  bind: (room: Room) => Promise<void>,
  replaceId?: string,
  retry = false,
  fixed = 0,
  existing?: Message[],
) {
  const task = (await cursor(room.id)).tasks?.legacy;
  if (retry && (!task?.reason || blocked(task))) return;
  const source = secret(c) + "#" + c.model;
  let summary = legacySummaryFor(c, room);
  let history = (
    existing ?? (await contextFor(room, summary?.through ?? -1))
  ).filter(
    (m) =>
      m.id !== replaceId &&
      m.stamp > (summary?.through ?? -1) &&
      (!retry || m.stamp <= (task?.end ?? Infinity)),
  );
  const estimated = history.reduce(
    (n, m) => n + estimate(m.text) + 5 + (m.image ? 1024 : 0),
    summary?.text.length ?? 0,
  );
  let completed = false;
  if (
    !replaceId &&
    (retry || !task?.reason) &&
    history.length > 4 &&
    (retry ||
      estimated >= (inputBudget(c, fixed) * c.threshold) / 100 ||
      history.length >= 78)
  ) {
    // Advance only across a contiguous prefix. Never skip an unprocessed import or retry gap.
    let budget = inputBudget(
      c,
      estimate(summarySystem(c.summarySize)) + estimate(summary?.text ?? ""),
    );
    const early: Message[] = [];
    for (const m of history.slice(0, Math.min(120, history.length - 4))) {
      budget -= estimate(m.text) + estimate(m.speakerName || room.name) + 12;
      if (budget < 0 && early.length) break;
      early.push(m);
    }
    const ctrl = new AbortController();
    const cancel = () => ctrl.abort();
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel);
    const timer = setTimeout(cancel, retry ? 45000 : 8000);
    try {
      const note = await custom(
        c,
        "/chat/completions",
        {
          model: c.model,
          stream: false,
          messages: [
            { role: "system", content: summarySystem(c.summarySize) },
            {
              role: "user",
              content: [
                summary?.text,
                ...early.map(
                  (m) =>
                    (m.speakerName || (m.side === "mine" ? "我" : room.name)) +
                    "：" +
                    m.text +
                    (m.image ? "[图片]" : ""),
                ),
              ]
                .filter(Boolean)
                .join("\n"),
            },
          ],
        },
        ctrl.signal,
      );
      const text = z
        .string()
        .trim()
        .min(1)
        .parse((await note.json()).choices?.[0]?.message?.content);
      summary = { text, through: early.at(-1)!.stamp, source };
      history = history.slice(early.length);
      completed = true;
    } catch (e) {
      signal.throwIfAborted();
      await mark(
        room.id,
        "legacy",
        signal,
        e,
        early.length,
        history.at(-1)?.stamp,
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  } else if (retry) {
    await mark(room.id, "legacy", signal);
  }
  signal.throwIfAborted();
  if ((!retry && room.pending?.length) || (summary !== room.summary && summary))
    await bind({
      ...room,
      pending: retry ? room.pending : undefined,
      summary: summary ?? room.summary,
    });
  if (completed) await mark(room.id, "legacy", signal);
  return {
    history,
    trace: undefined,
    pre: false,
    note: summary ? "此前对话摘要：" + summary.text : "",
  };
}
type Generation = {
  memory?: Pick<Awaited<ReturnType<typeof prepare>>, "pre" | "trace">;
  text: string;
  speaker: string;
  tokens: number;
  done: boolean;
  structuredReply?: StructuredReply;
  warning?: string;
};

async function readSiteTime(c: Config, signal: AbortSignal) {
  if (!(c.newPrompt ? c.time : c.legacyTime)) return "";
  const base = origin(c) || (isTauri() ? "" : location.origin);
  const endpoint =
    import.meta.env.VITE_BAKER_TIME_URL || (base && base + "/v1/meta");
  if (!endpoint) return "";
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => controller.abort(), 2800);
  try {
    const response = await request(
      endpoint,
      undefined,
      "",
      controller.signal,
      "GET",
    );
    const value = z
      .object({ server_time: z.iso.datetime({ offset: true }) })
      .parse(await response.json());
    const fields = Object.fromEntries(
      new Intl.DateTimeFormat("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(new Date(value.server_time))
        .map(({ type, value }) => [type, value]),
    );
    return `${fields.month}月${fields.day}日 ${fields.hour}:${fields.minute}`;
  } catch {
    signal.throwIfAborted();
    return "";
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

type ReplyFormat = {
  instruction: string;
  decode: (
    raw: string,
  ) => Pick<Generation, "text" | "structuredReply"> | undefined;
  failure: string;
};

const legacyReply = z.strictObject({
  text: z.string().refine((text) => text.trim().length > 0),
});
const legacyJsonFormat: ReplyFormat = {
  instruction: [
    "【旧版 JSON 输出格式】最终只输出一个有效的 JSON 对象，对象仅有 text 一个键，值为非空字符串。",
    '把按以上提示词原样写出的整条旧版回复放进 text，例如 {"text":"原回复内容"}。原有的纯文本约束适用于 text 字段。',
    "按 JSON 规范转义字符串中的引号、反斜杠和换行。不要添加 Markdown 围栏或对象之外的文字。",
  ].join("\n"),
  decode(raw) {
    try {
      const reply = legacyReply.safeParse(JSON.parse(raw));
      return reply.success ? reply.data : undefined;
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
  },
  failure: "模型连续三次未返回符合旧版 JSON 格式的回复，可重试本轮。",
};

async function generateCustomReply(
  c: Config,
  messages: ModelMessage[],
  speaker: string,
  signal: AbortSignal,
  onText: (s: string) => void,
  format?: ReplyFormat,
  onActivity?: () => void,
): Promise<Generation> {
  let tokens = 0;
  let unfinished = "";
  const attempts = format ? 3 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal.throwIfAborted();
    onActivity?.();
    const response = await custom(
      c,
      "/chat/completions",
      {
        model: c.model,
        messages:
          attempt && format
            ? [
                ...messages.slice(0, -1),
                {
                  role: "system",
                  content:
                    "上次回复未通过格式校验。重新回答当前聊天，严格生成下列结构。\n" +
                    format.instruction,
                },
                messages.at(-1)!,
              ]
            : messages,
        temperature: c.temperature,
        max_tokens: c.maxTokens,
        ...(c.stream && c.usage
          ? { stream_options: { include_usage: true } }
          : {}),
        stream: c.stream,
        chat_template_kwargs: { enable_thinking: c.think },
      },
      signal,
    );
    let raw: string;
    let finishReason: unknown;
    let usageInfo:
      { prompt_tokens?: number; completion_tokens?: number } | undefined;
    if (c.stream) {
      raw = await readStream(
        response,
        format ? () => {} : onText,
        (usage, info) => {
          usageInfo = info;
          tokens += usage;
        },
        "openai",
        (meta) => {
          finishReason = meta.finish_reason;
        },
        onActivity,
      );
    } else {
      const result = await response.json();
      usageInfo = result.usage;
      if (result.error) throw Error(result.error.message || "模型请求失败");
      const choice = result.choices?.find(
        (entry: { index?: number }, index: number) =>
          (entry.index ?? index) === 0,
      );
      raw = contentText(choice?.message?.content ?? result.reply);
      finishReason = choice?.finish_reason ?? result.finish_reason;
      if (Number.isSafeInteger(result.usage?.total_tokens))
        tokens += result.usage.total_tokens;
    }
    signal.throwIfAborted();
    const size = promptSize(messages);
    const actual = usageInfo?.prompt_tokens;
    if (actual && size > 0)
      localStorage.setItem(
        factorKey(c),
        String(Math.min(2, Math.max(1, actual / size))),
      );
    meter(
      "聊天",
      actual ?? size,
      usageInfo?.completion_tokens ?? estimate(raw),
      !actual,
    );
    const warning = replyWarning(finishReason, true);
    if (!format) {
      const text = raw.trim();
      if (!text) throw Error(warning || "本轮没有回复");
      return { text, speaker, tokens, done: false, warning };
    }
    const reply = format.decode(raw);
    if (reply) return { ...reply, speaker, tokens, done: false, warning };
    unfinished = warning || unfinished;
  }
  throw Error(
    [format?.failure || "本轮没有回复", unfinished].filter(Boolean).join(" "),
  );
}
// The built-in service accepts both sides of a transcript through /imports.
// Only bind a newly created conversation, never another room for the same actor.
async function restoreTranscript(
  c: Config,
  room: Room,
  input: Message | undefined,
  replaceId: string | undefined,
  signal: AbortSignal,
  bind: (room: Room) => Promise<void>,
): Promise<{ remote?: string; trailing: Message[] }> {
  const restore = room.restoreHistory;
  if (!restore) return { trailing: [] };
  const pending = new Set(
    [...(room.pending ?? []), ...(room.delivery?.inputs ?? [])].map(
      (m) => m.id,
    ),
  );
  const history = (await contextFor(room)).filter(
    (m) =>
      !m.customOnly &&
      !pending.has(m.id) &&
      m.id !== input?.id &&
      m.id !== replaceId &&
      (!input || m.stamp < input.stamp),
  );
  // Restore unanswered inputs through the normal message endpoint so they
  // enter the live conversation even when an import groups completed turns.
  const trailing: Message[] = [];
  if (!room.members.length && !room.serverBackup) {
    while (history.at(-1)?.side === "mine") trailing.push(history.pop()!);
    trailing.reverse();
  }
  const messages = history
    .map((m) => ({
      side: m.side,
      roundId: m.roundId,
      structuredReply: m.structuredReply,
      singleBubble: m.singleBubble,
      stamp: m.stamp,
      tokens: m.tokens,
      text: m.text || (m.image ? "[图片]" : ""),
      topic: m.topic,
      speakerName:
        m.side === "mine"
          ? m.speakerName || (room.role === "admin" ? "管理员" : room.role)
          : m.speakerName,
    }))
    .filter((m) => m.text.trim());
  if (!messages.length && !room.serverBackup) return { trailing };
  const list = async () => {
    const data = await (
      await service(c, "/conversations", undefined, signal)
    ).json();
    return z
      .array(
        z.object({
          id: z.string().min(1),
          mode: z.string(),
          character_id: z.string().nullish(),
          members: z.array(z.string()).nullish(),
          next_seq: z.number().optional(),
        }),
      )
      .parse(data.items);
  };
  const members = new Set(room.members.map(slug));
  const matching = async () =>
    (await list()).filter((item) =>
      members.size
        ? item.mode === "group" &&
          item.members?.length === members.size &&
          item.members.every((name) => members.has(slug(name)))
        : item.mode === "single" && item.character_id === slug(room.name),
    );
  // A retry after a lost response must recognize the already imported room.
  const before = new Set(
    restore.before ?? (await matching()).map((item) => item.id),
  );
  if (!restore.before)
    await bind({
      ...room,
      origin: origin(c),
      restoreHistory: { ...restore, before: [...before] },
    });
  const card = {
    members: room.members,
    myRole: room.role,
    speakMode: room.mode,
    groupTopic: room.topic,
    assignTarget: room.target,
    speakerWeights: room.weights,
    conversations: [
      {
        name: room.name,
        messages: room.serverBackup ? [] : messages,
        serverBackup: room.serverBackup,
      },
    ],
  };
  const form = new FormData();
  const data = {
    version: 1,
    myGender: (room.alternateAdmin ?? c.alternateAdmin) ? "female" : "male",
    localRevision: restore.revision,
    clientSpace: room.retired?.length ? undefined : room.mirror?.space,
    cards: [card],
  };
  form.append(
    "file",
    new Blob([JSON.stringify(data)], { type: "application/json" }),
    "history.json",
  );
  form.append("mode", "merge");
  const result = await (await service(c, "/imports", form, signal)).json();
  if (room.serverBackup && result.memory_version !== 1)
    throw Error("服务未确认恢复记忆，已暂停绑定。请升级内置服务。");
  if (result.revision === restore.revision && Array.isArray(result.restored)) {
    const ids = z.array(z.string().min(1)).length(1).parse(result.restored);
    if (before.has(ids[0]) || room.retired?.some((r) => r.remote === ids[0]))
      throw Error("恢复目标不是新会话，已停止绑定。");
    return { remote: ids[0], trailing };
  }
  if (result.conversations !== 1 || result.skipped > 0 || result.revoked_at)
    throw Error("历史上下文恢复不完整，已暂停发送。请检查存档和服务设置。");
  const candidates = (await matching()).filter((item) => {
    if (before.has(item.id) || room.retired?.some((b) => b.remote === item.id))
      return false;
    if (item.next_seq !== undefined && item.next_seq !== messages.length + 1)
      return false;
    return true;
  });
  if (candidates.length !== 1)
    throw Error("无法确认恢复后的会话，已暂停发送，请重试。");
  return { remote: candidates[0].id, trailing };
}

export async function syncInputs(
  c: Config,
  room: Room,
  signal: AbortSignal,
  bind: (r: Room) => Promise<void>,
  input?: Message,
  replaceId?: string,
) {
  if (c.custom || (room.delivery && room.delivery.host !== origin(c)) || (room.owner && room.owner.host !== origin(c)))
    throw Error("待同步消息与当前服务不匹配");
  const group = room.members.length > 0;
  let remote = room.origin === origin(c) ? room.remote : undefined;
  const newlyBound = !remote;
  const queued = room.delivery?.inputs ?? [];
  if (room.owner && (!remote || (queued.length && !input)))
    await verifyCloudAccount(c, room.owner.username, signal);
  let pending = room.pending?.filter(
    (m) => !m.customOnly && !queued.some((q) => q.id === m.id),
  );
  if (
    !remote &&
    room.restoreHistory &&
    (!room.origin || room.origin === origin(c))
  ) {
    const restored = await restoreTranscript(
      c,
      room,
      input,
      replaceId,
      signal,
      bind,
    );
    remote = restored.remote;
    if (restored.trailing.length)
      pending = [...(pending ?? []), ...restored.trailing].sort(
        (a, b) => a.stamp - b.stamp,
      );
  }
  if (!remote) {
    const data = await (
      await service(
        c,
        "/conversations",
        {
          title: room.name,
          client_space: room.retired?.length ? undefined : room.mirror?.space,
          mode: group ? "group" : "single",
          character_id: group ? "" : slug(room.name),
          ...(group
            ? {
                members: room.members.map(slug),
                player_role: room.role,
                speak_mode: room.mode,
                assign_target: slug(room.target),
                group_topic: room.topic,
                speaker_weights: Object.fromEntries(
                  Object.entries(room.weights ?? {}).map(([name, v]) => [
                    slug(name),
                    v,
                  ]),
                ),
              }
            : {}),
        },
        signal,
      )
    ).json();
    remote = z.string().min(1).parse(data.id);
  }
  if (newlyBound) {
    room = {
      ...room,
      remote,
      origin: origin(c),
      restoreHistory: undefined,
      serverBackup: undefined,
      pending,
    };
    await bind(room);
  }
  async function upload(image: string) {
    const form = new FormData();
    form.append("file", await (await fetch(image)).blob(), "image.png");
    return (await (await service(c, "/attachments", form, signal)).json()).id;
  }
  const waiting = [
    ...(pending ?? []),
    ...queued.filter((m) => m.id !== input?.id),
  ].sort((a, b) => a.stamp - b.stamp);
  if (waiting.length || room.pending?.length) {
    for (const m of waiting) {
      await service(
        c,
        "/conversations/" + encodeURIComponent(remote) + "/messages",
        {
          client_msg_id: m.id,
          round_id: m.roundId ?? m.id,
          attachment_id: m.image ? await upload(m.image) : undefined,
          text: m.topic ? "【新话题】" + m.text : m.text,
          speaker:
            m.topic || !group
              ? ""
              : m.speakerName || (room.role === "admin" ? "管理员" : room.role),
          generate: false,
          prompt_version: c.newPrompt ? "v2" : "v1",
          long_memory: c.serverLongMemory,
          immersive: true,
          think: false,
        },
        signal,
      );
    }
    room = {
      ...room,
      remote,
      origin: origin(c),
      pending: undefined,
      delivery:
        room.delivery && queued.some((m) => m.id === input?.id)
          ? {
              ...room.delivery,
              inputs: queued.filter((m) => m.id === input?.id),
            }
          : undefined,
    };
    await bind(room);
  }
  return { remote, newlyBound, upload };
}
export async function generate(
  c: Config,
  room: Room,
  input: Message | undefined,
  signal: AbortSignal,
  onText: (s: string) => void,
  bind: (r: Room) => Promise<void>,
  replaceId?: string,
  run?: ReturnType<typeof groupRun>,
  turn?: { round_id: string; continuous: boolean; advance_all: boolean },
  onActivity?: () => void,
): Promise<Generation> {
  const group = room.members.length > 0;
  const id = input?.id ?? randomId();
  const streaming = c.stream && (c.custom || !!input || group);
  let speaker = room.name;
  if (c.custom) {
    if (!c.model) throw Error("请先选择或填写模型");
    const legacyMode = c.compress && !usesStoryCompression(c);
    const maxRows = c.compress ? undefined : Math.ceil(c.windowSize / 12) + 1;
    const after = legacyMode ? legacySummaryFor(c, room)?.through : undefined;
    let history = (await contextFor(room, after, maxRows)).filter(
      (m) => m.id !== replaceId,
    );
    if (!legacyMode && room.pending?.length) {
      room = { ...room, pending: undefined };
      await bind(room);
    }
    if (group) {
      speaker = (run ?? groupRun(room, input?.text ?? "")).next(history);
    }
    const buildContext = async (fixed: number) => {
      const legacy = legacyMode
        ? await prepareLegacy(
            c,
            room,
            signal,
            bind,
            replaceId,
            false,
            fixed,
            history,
          )
        : undefined;
      if (legacy) history = legacy.history;
      let note = legacy?.note ?? "";
      if (note) {
        const last = history.at(-1);
        const budget = inputBudget(c, fixed);
        const allowance = Math.min(
          Math.floor(budget * 0.4),
          budget - (last ? messageCost(last) : 0) - 16,
        );
        if (allowance < 32) note = "";
        while (note && estimate(note) > allowance)
          note = note.slice(0, Math.floor(note.length * 0.85));
      }
      const result = await prepare(
        legacy ? { ...c, compress: false } : c,
        room,
        history,
        fixed + (note ? estimate(note) + 8 : 0),
        speaker,
        signal,
        replaceId,
        note,
      );
      if (note) result.note = [note, result.note].filter(Boolean).join("\n\n");
      return result;
    };
    if (c.newPrompt) {
      const time = await readSiteTime(c, signal);
      const context = await buildContext(
        promptSize(
          await newPromptMessages(c, room, speaker, [], undefined, time),
        ),
      );
      const messages = await newPromptMessages(
        c,
        room,
        speaker,
        context.history,
        input,
        time,
        context.note,
      );
      const format: ReplyFormat | undefined = c.newPlainText
        ? undefined
        : {
            instruction: outputRules(c.newActions),
            decode(raw) {
              const reply = parseReply(raw, c.newActions);
              return reply
                ? { text: replyText(reply), structuredReply: reply }
                : undefined;
            },
            failure: "模型连续三次未返回符合新版格式的回复，可重试本轮。",
          };
      return {
        ...(await generateCustomReply(
          c,
          messages,
          speaker,
          signal,
          onText,
          format,
          onActivity,
        )),
        memory: context,
      };
    }
    const messages: ModelMessage[] = [
      { role: "system", content: chatSystem(c, room) },
      { role: "system", content: await styledPrompt(c, speaker, group) },
    ];
    if (c.legacyJson)
      messages.push({ role: "system", content: legacyJsonFormat.instruction });
    const time = await readSiteTime(c, signal);
    if (time) messages.push({ role: "system", content: `【当前时间】${time}` });
    const context = await buildContext(
      promptSize(messages) + estimate(room.topic ?? ""),
    );
    history = context.history;
    if (context.note) messages.push({ role: "user", content: context.note });
    for (const m of history) {
      const text =
        (group
          ? (m.speakerName ||
              (m.side === "mine"
                ? room.role === "admin"
                  ? "管理员"
                  : room.role
                : "成员")) + "："
          : "") + m.text;
      messages.push({
        role: (
          group
            ? m.side === "other" && m.speakerName === speaker
            : m.side === "other"
        )
          ? "assistant"
          : "user",
        content: m.image
          ? [
              { type: "text", text },
              { type: "image_url", image_url: { url: m.image } },
            ]
          : text,
      });
    }
    if (group || !input) {
      const briefing = [
        group && room.topic ? "当前话题：" + room.topic : "",
        group
          ? `现在轮到「${speaker}」发言。只输出发言内容，不加姓名前缀。`
          : "",
        !group && !input ? "请继续。" : "",
      ]
        .filter(Boolean)
        .join("\n");
      messages.push({ role: "user", content: briefing });
    }
    return {
      ...(await generateCustomReply(
        c,
        messages,
        speaker,
        signal,
        onText,
        c.legacyJson ? legacyJsonFormat : undefined,
        onActivity,
      )),
      memory: context,
    };
  } else {
    const { remote, newlyBound, upload } = await syncInputs(
      c,
      room,
      signal,
      bind,
      input,
      replaceId,
    );
    const attachment_id = input?.image ? await upload(input.image) : undefined;
    const path = input
      ? streaming
        ? "messages:stream"
        : "messages"
      : group
        ? streaming
          ? "next:stream"
          : "next"
        : "continue";
    const requested = run?.requested();
    const payload = {
      client_msg_id: id,
      think: c.think,
      ...turn,
      mentions: run?.mentions.map(slug) ?? [],
      time_enabled: c.newPrompt ? c.time : c.legacyTime,
      prompt_version: c.newPrompt ? "v2" : "v1",
      json_output: c.newPrompt ? !c.newPlainText : c.legacyJson,
      ...(c.speechReview ? { review_limit: c.reviewLimit } : {}),
      actions: c.newPrompt && c.newActions,
      ...(c.newPrompt && !c.newPlainText && c.newActions ? { optional_scenario: true } : {}),
      long_memory: c.serverLongMemory,
      ...(c.serverCompress
        ? {
            compress: true,
            ...(c.serverCompressionMode === "story"
              ? {
                  compression_mode: "story",
                  pre_threshold: c.preThreshold,
                  hard_threshold: c.hardThreshold,
                  reserve_rounds: c.reserveRounds,
                }
              : {}),
            threshold: c.threshold,
            summary_size: c.summarySize,
          }
        : {}),
      immersive: c.newPrompt ? !c.newActions : c.immersive,
      ...(input
        ? {
            text: input.text,
            attachment_id,
            generate: true,
            ...(replaceId && !newlyBound ? { regenerate: true } : {}),
            speaker: group
              ? room.role === "admin"
                ? "管理员"
                : room.role
              : "",
            assign_speaker: slug(room.target),
          }
        : { speaker: slug(requested ?? room.target) }),
    };
    const endpoint = "/conversations/" + encodeURIComponent(remote) + "/" + path;
    const android = typeof window !== "undefined" &&
      (!!window.BakerReplies || (isTauri() && /Android/i.test(navigator.userAgent)));
    const base = origin(c);
    const token = await identity(base);
    const delays = [800, 2000, 5000, 10000, 20000, 30000, 30000, 30000];
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      if (token !== localStorage.getItem("device:" + base)) throw Error("登录状态已变化");
      onActivity?.();
      try {
        const response = await request(base + "/v1" + endpoint, payload, token, signal, "POST", android);
        return await decodeGeneration(response, c, room, streaming, onText, onActivity);
      } catch (error) {
        signal.throwIfAborted();
        accountFailure(base, token, error, signal);
        const interrupted = error instanceof TypeError || error instanceof SyntaxError ||
          (error instanceof Error && /回复数据流中断|error (sending request|decoding response)/i.test(error.message));
        const transient = error instanceof HttpError &&
          ((!error.code && [408, 499, 502, 503, 504, 520, 522, 524].includes(error.status)) ||
            error.code === "conversation_busy" ||
            (error.status === 409 && error.message.includes("上一轮仍在处理")));
        if (!android || (!interrupted && !transient)) throw error;
        const offline = navigator.onLine === false;
        if ((!offline && attempt >= delays.length) || (transient && attempt >= 3 && error.status !== 409))
          throw Error("网络连接中断，暂时无法取回回复，请检查网络后重试");
        onActivity?.();
        onText("");
        await reconnectDelay(offline ? 30000 : delays[attempt], signal);
        if (offline) attempt = -1;
      }
    }
  }
}

function reconnectDelay(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("online", finish);
      document.removeEventListener("visibilitychange", resume);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const resume = () => {
      if (!document.hidden) finish();
    };
    const timer = setTimeout(finish, delay);
    window.addEventListener("online", finish, { once: true });
    document.addEventListener("visibilitychange", resume);
    signal.addEventListener("abort", finish, { once: true });
  });
}

async function decodeGeneration(
  response: Response, c: Config, room: Room, streaming: boolean,
  onText: (text: string) => void, onActivity?: () => void,
): Promise<Generation> {
  const group = room.members.length > 0;
  let speaker = room.name;
  function parseStructured(value: unknown, text: string) {
    if ((!text && value == null) || !c.newPrompt || c.newPlainText)
      return undefined;
    const reply = structuredReply.parse(value);
    // The complete structured response in the final frame is authoritative
    // when the streamed text is just a prefix of it.
    if (
      !replyText(reply).startsWith(text) ||
      "scenario" in reply !== c.newActions
    )
      throw Error("服务返回的气泡与正文不匹配");
    return reply;
  }
  let tokens = 0;
  if (
    streaming &&
    !response.headers.get("content-type")?.includes("application/json")
  ) {
    let done = false;
    let parts: unknown;
    let finishReason: unknown;
    const text = await readStream(
      response,
      onText,
      (n) => {
        tokens = n;
      },
      undefined,
      (meta) => {
        parts = meta.structured_reply;
        finishReason = meta.finish_reason;
        if (meta.speaker)
          speaker = names.find((n) => slug(n) === meta.speaker) || meta.speaker;
        done = meta.done === true || meta.silent === true;
      },
      onActivity,
    );
    const structured = parseStructured(parts, text);
    if (group && (text || structured) && !room.members.includes(speaker))
      throw Error("群聊回复缺少有效发言人，请重试");
    return {
      text: structured ? replyText(structured) : text,
      speaker,
      tokens,
      done,
      structuredReply: structured,
      warning: replyWarning(finishReason, false),
    };
  }
  const data = await response.json();
  if (data.error) throw Error(data.error.message || "模型请求失败");
  if (data.speaker)
    speaker = names.find((n) => slug(n) === data.speaker) || data.speaker;
  const choice = data.choices?.find(
    (entry: { index?: number }, index: number) => (entry.index ?? index) === 0,
  );
  const text = contentText(choice?.message?.content ?? data.reply);
  const structured = parseStructured(data.structured_reply, text);
  return {
    structuredReply: structured,
    done: data.done === true || data.silent === true,
    text: structured ? replyText(structured) : text,
    speaker,
    tokens: data.usage?.total_tokens || 0,
    warning: replyWarning(choice?.finish_reason ?? data.finish_reason, false),
  };
}
