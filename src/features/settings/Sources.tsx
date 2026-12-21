import { origin } from "../../api";
import {
  useApp,
  anyBusy,
  configure,
  report,
  init,
  select,
  recoverInputs,
  refreshList,
  requestCloudLogin,
} from "../../store";
import { pullCustom } from "../../customCloud";
import { records } from "../../storage";
import type { Room } from "../../domain";
import { pull } from "../../sync";
import { Switch } from "./Controls";
class SyncCancelled extends Error {
  constructor() {
    super("同步已取消，本机记录已保留");
  }
}

// A session change permanently invalidates the old task, even if the same
// username logs in again. Ordinary chat activity only invalidates its snapshot.
let pending: { session: AbortController; work: Promise<string> } | undefined;
export function fillHistory() {
  const { config, account } = useApp.getState();
  if (!account || account.base !== origin(config) || config.cloudSource !== account.base) {
    requestCloudLogin();
    return Promise.reject(Error("请先登录账号，再同步云端数据"));
  }
  if (pending && !pending.session.signal.aborted) return pending.work;
  const session = new AbortController();
  const onAccountChange = (event: StorageEvent) => {
    if (event.key === "account-change:" + origin(config)) session.abort();
  };
  window.addEventListener("storage", onAccountChange);
  const unsubscribe = useApp.subscribe((s) => {
    if (
      s.account !== account ||
      origin(s.config) !== origin(config) ||
      s.config.cloudSource !== config.cloudSource
    )
      session.abort();
  });
  const run = () => loadHistory(session.signal);
  async function sync(): Promise<string> {
    try {
      if (!navigator.locks) return await run();
      return await navigator.locks.request(
        "baker-history",
        { signal: session.signal },
        run,
      );
    } catch (error) {
      if (session.signal.aborted) throw new SyncCancelled();
      throw error;
    }
  }
  const work = sync().finally(() => {
    unsubscribe();
    window.removeEventListener("storage", onAccountChange);
    if (pending?.session === session) pending = undefined;
  });
  pending = { session, work };
  return work;
}

export async function syncInBackground() {
  const { account, config } = useApp.getState();
  if (!account || account.base !== origin(config) || config.cloudSource !== account.base) return;
  try {
    await fillHistory();
  } catch (error) {
    if (!(error instanceof SyncCancelled)) report(error);
  }
}

function waitForIdle(session: AbortSignal, delay: number) {
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function done() {
      clearTimeout(timer);
      unsubscribe();
      session.removeEventListener("abort", done);
      resolve();
    }
    function schedule() {
      clearTimeout(timer);
      if (!anyBusy(useApp.getState())) timer = setTimeout(done, delay);
    }
    const unsubscribe = useApp.subscribe((s, old) => {
      if (anyBusy(s) !== anyBusy(old) || s.rooms !== old.rooms) schedule();
    });
    session.addEventListener("abort", done, { once: true });
    schedule();
  });
}

async function loadHistory(session: AbortSignal) {
  let message: string | undefined;
  let custom: number | undefined;
  let delay = 0;
  while (!session.aborted) {
    if (delay || anyBusy(useApp.getState()))
      await waitForIdle(session, delay || 800);
    if (session.aborted) break;
    await recoverInputs();
    if (session.aborted) break;
    const { config, rooms, account, active } = useApp.getState();
    if (!account || config.cloudSource !== account.base || origin(config) !== account.base) break;
    if (anyBusy(useApp.getState())) continue;
    const attempt = new AbortController();
    const cancel = () => attempt.abort();
    session.addEventListener("abort", cancel);
    const unsubscribe = useApp.subscribe((s) => {
      if (anyBusy(s) || s.rooms !== rooms) cancel();
    });
    const { signal } = attempt;
    try {
      // A completed stage is already durable. Never replay it against a stale
      // in-memory room list if the next stage is interrupted.
      if (message === undefined) {
        // Another tab may have committed bindings since this tab loaded.
        const stored = await records<Room>("rooms");
        const available = stored.filter(
          (room) => !room.owner ||
            (room.owner.host === account?.base && room.owner.username === account.username),
        );
        message = await pull(config, available, signal, account.username);
      }
      signal.throwIfAborted();
      if (account && custom === undefined)
        custom = await pullCustom(
          config,
          account,
          await records<Room>("rooms"),
          signal,
        );
      signal.throwIfAborted();
      await init(signal);
    } catch (error) {
      if (session.aborted) break;
      if (!signal.aborted) {
        if (message && custom === undefined && account) await init(signal);
        throw error;
      }
      delay = Math.min(8000, delay ? delay * 2 : 800);
      continue;
    } finally {
      unsubscribe();
      session.removeEventListener("abort", cancel);
    }
    if (session.aborted) break;
    const state = useApp.getState();
    if (state.active && state.active.id === active?.id && !state.busy)
      await select(state.rooms.find((r) => r.id === state.active?.id));
    if (session.aborted) break;
    if (account) await refreshList();
    return message + (custom ? "，自定义 API 补齐 " + custom + " 条" : "");
  }
  throw new SyncCancelled();
}
export function SourceOptions({ onChange }: { onChange: () => void }) {
  const c = useApp((s) => s.config);
  const busy = useApp(anyBusy);
  const host = origin(c);
  return (
    <article>
      <div>
        后端路线
        <small data-tone={host ? "keep" : "warn"}>
          {host || "尚未配置"} · 连接失败时可切换线路。
        </small>
      </div>
      <Switch
        labels={["默认", "备用"]}
        disabled={busy}
        value={+c.alternateRoute}
        set={(i) => {
          onChange();
          void configure({ alternateRoute: !!i }).catch(report);
        }}
      />
    </article>
  );
}
export function CloudHistory() {
  const busy = useApp(anyBusy);
  const { config: c, account, checkingAccount } = useApp();
  const host = origin(c),
    cloud = !!host && host === account?.base && host === c.cloudSource;
  return (
    <>
      <article>
        <div>
          存储模式
          <small data-tone={cloud ? "ok" : "keep"}>
            {cloud
              ? "已登录。默认和自定义 API 的新消息、图片自动保存至本机与账号云端。退出账号后切回仅本机。"
              : "当前仅保存在本机。登录账号后自动启用云端同步并补齐历史。"}
          </small>
        </div>
        <Switch
          labels={["仅本机", "本机+云端"]}
          disabled={cloud || busy || checkingAccount}
          value={+cloud}
          set={(i) => { if (i) requestCloudLogin(); }}
        />
      </article>
    </>
  );
}
