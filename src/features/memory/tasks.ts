import { z } from "zod";
import type { Config } from "../../domain";
import { cursor, write } from "./model";

export const labels = {
  reflection: "记忆整理",
  legacy: "对话总结",
  story: "剧情压缩",
  vector: "向量索引",
};
export type Kind = keyof typeof labels;
export type Task = {
  kind: Kind;
  attempts: number;
  reason: string;
  due: number;
  success: number;
  changed: number;
  pending: number;
  end?: number;
};
export function active(c: Config, kind: Kind) {
  if (kind === "reflection") return c.longMemory;
  if (kind === "vector") return c.longMemory && c.semantic;
  return c.compress && c.compressionMode === kind;
}

function classify(e: unknown): [string, number] {
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : "";
  if (status === 402 || /insufficient.quota|余额不足|额度不足/i.test(msg))
    return ["模型额度不足，请检查账户余额", 0];
  if (status === 401 || status === 403 || /凭证|API Key/.test(msg))
    return ["凭证无效或权限不足，请检查 API Key", 0];
  if (status === 429 || msg.includes("限流"))
    return ["接口限流，请稍后重试", 60000];
  if (
    status === 400 ||
    status === 404 ||
    status === 422 ||
    /请填写|请先配置|预算|维度/.test(msg)
  )
    return ["请检查模型名称、接口地址和输入限制", 0];
  if (e instanceof SyntaxError || e instanceof z.ZodError)
    return ["模型返回为空或格式不符合要求", 450];
  return ["请求超时、连接中断或服务暂时不可用", 3000];
}

export async function mark(
  room: string,
  kind: Kind,
  signal: AbortSignal,
  error?: unknown,
  pending = 0,
  end?: number,
) {
  if (signal.aborted) return;
  const state = await cursor(room);
  const previous = state.tasks?.[kind];
  const now = Date.now();
  const attempts = error ? (previous?.attempts ?? 0) + 1 : 0;
  const [reason, delay] = error ? classify(error) : (["", 0] as const);
  const due = delay && attempts <= 3 ? now + delay * 2 ** (attempts - 1) : 0;
  const task: Task = {
    kind,
    attempts,
    reason,
    due,
    pending,
    end,
    changed: now,
    success: error ? (previous?.success ?? 0) : now,
  };
  signal.throwIfAborted();
  await write({ ...state, tasks: { ...state.tasks, [kind]: task } });
  scheduleRetry(room, task);
}
const timers = new Map<string, ReturnType<typeof setTimeout>>();
export function scheduleRetry(room: string, task: Task) {
  const id = JSON.stringify([room, task.kind]);
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (!task.due || task.due <= Date.now()) return;
  timers.set(
    id,
    setTimeout(
      () => {
        timers.delete(id);
        window.dispatchEvent(new CustomEvent("memory-wake", { detail: room }));
      },
      task.due - Date.now() + 25,
    ),
  );
}
export function blocked(task?: Task) {
  return !!task?.reason && (!task.due || task.due > Date.now());
}
export async function retryLocal(room: string, kind: Kind) {
  const state = await cursor(room);
  const old = state.tasks?.[kind];
  if (!old?.reason || old.due) return;
  await write({
    ...state,
    retryAt: 0,
    tasks: { ...state.tasks, [kind]: { ...old, due: Date.now(), attempts: 0 } },
  });
  window.dispatchEvent(new CustomEvent("memory-wake", { detail: room }));
}
