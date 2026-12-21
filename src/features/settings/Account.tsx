import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Avatar, Button, Field, Input, List, ListRow, Spinner, Tab, TabList, TabPanel, Tabs } from "@endfield-ui/react";
import { AnimatedDialog } from "@endfield-ui/react/game";
import { Cloud, Globe, Monitor, Smartphone, UserRound, RefreshCw, LogOut } from "lucide-react";
import { z } from "zod";
import { useApp, setAccount, accountSession, report } from "../../store";
import { syncInBackground } from "./Sources";
import { origin, service } from "../../api";
import { failure } from "../../domain";
import "@endfield-ui/react/styles.css";
import "@endfield-ui/react/game.css";
import "./account.scss";
const user = z.object({
  username: z.string().trim().min(1),
  display_name: z.string().optional(),
});
export const info = z.object({
  user: user.nullish(),
  devices: z
    .array(
      z.object({
        id: z.string(),
        current: z.boolean().optional(),
        platform: z.string(),
        app_ver: z.string(),
        last_seen_at: z.string().nullish(),
      }),
    )
    .optional(),
  adopted_conversations: z.number().optional(),
});
const actions = {
  login: "登录",
  register: "注册",
  me: "账号与设备",
  password: "修改密码",
  claim: "认领数据",
  logout: "退出登录",
};
type Mode = keyof typeof actions;
type Notice = { text: string; tone: "info" | "success" | "danger" };

function deviceName(platform: string) {
  if (/android|capacitor/i.test(platform)) return "Android 客户端";
  if (/windows|electron/i.test(platform)) return "Windows 客户端";
  if (platform === "web") return "网页浏览器";
  return platform || "其他设备";
}

function deviceTime(value?: string | null) {
  if (!value) return "未知";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" });
}

export function Account({ close, required = false, guestIntro = false }: { close: () => void; required?: boolean; guestIntro?: boolean }) {
  const config = useApp((s) => s.config);
  const base = origin(config);
  const currentAccount = useApp((s) => s.account);
  const panel = useRef<HTMLDivElement>(null);
  const [mode, select] = useState<Mode>("login"),
    [status, setStatus] = useState<Notice>(),
    [waiting, wait] = useState(false),
    [restoring, setRestoring] = useState(!!base && !required),
    [account, show] = useState<z.infer<typeof info>>(),
    [exit, leave] = useState<(() => void) | null>(null);
  const signed = currentAccount?.base === base && !!currentAccount?.username,
    register = mode === "register",
    auth = register || mode === "login";
  const tabs: Mode[] = signed
    ? ["me", "password", "claim", "logout"]
    : ["login", "register"];
  const devices = signed && account?.user?.username === currentAccount?.username
    ? [...(account?.devices ?? [])].sort((a, b) => Number(!!b.current) - Number(!!a.current))
    : [];
  const title = restoring ? "账号" : signed ? "账号管理" : register ? "注册账号" : "登录账号";
  const notice = (text: string, tone: Notice["tone"] = "info") => setStatus(text ? { text, tone } : undefined);
  const requestClose = () => leave((pending) => pending ?? close);
  useEffect(() => {
    if (!exit) return;
    const timer = window.setTimeout(exit, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320);
    return () => window.clearTimeout(timer);
  }, [exit]);
  useEffect(() => {
    if (signed && (mode === "login" || mode === "register")) select("me");
    else if (!signed && mode !== "login" && mode !== "register") select("login");
  }, [signed, mode]);
  const applyAccount = useCallback(
    async (result: z.infer<typeof info>, signedIn = false) => {
      show(result);
      select(result.user ? "me" : "login");
      await setAccount(base, result.user, signedIn);
    },
    [base],
  );
  useEffect(() => {
    if (!base || required) {
      setRestoring(false);
      return;
    }
    setRestoring(true);
    const controller = new AbortController();
    const version = accountSession();
    const timer = setTimeout(() => controller.abort(), 12000);
    void (async () => {
      try {
        const response = await service(
          useApp.getState().config,
          "/auth/me",
          undefined,
          controller.signal,
        );
        const result = info.parse(await response.json());
        if (!controller.signal.aborted) {
          if (version === accountSession()) {
            await applyAccount(result);
          } else if (result.user?.username === useApp.getState().account?.username) {
            show(result);
            select(result.user ? "me" : "login");
          }
        }
      } catch (e) {
        if (version === accountSession()) {
          if (!controller.signal.aborted) notice("无法读取登录状态：" + failure(e), "danger");
        }
      } finally {
        clearTimeout(timer);
        setRestoring(false);
      }
    })();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [applyAccount, base, required]);
  async function submit(form: HTMLFormElement) {
    if (waiting || restoring || exit) return;
    wait(true);
    notice("");
    try {
      const data = Object.fromEntries(new FormData(form)) as Record<
        string,
        string
      >;
      if (data.username) data.username = data.username.trim();
      if (register || mode === "password") {
        if (data.confirm !== (register ? data.password : data.new_password))
          throw Error("两次输入的密码不一致");
        delete data.confirm;
      }
      if (register || mode === "claim") {
        const code = data.claim_code.replace(/[\s-]/g, "").toUpperCase();
        delete data.claim_code;
        if ((code || mode === "claim") && !/^[A-Z0-9]{8}$/.test(code))
          throw Error("取件码是 8 位字母或数字");
        if (code) data[register ? "claim_code" : "code"] = code;
      }
      const res = await service(
        config,
        mode === "claim" ? "/uploads/claim" : "/auth/" + mode,
        mode === "me" ? undefined : data,
      );
      if (auth || mode === "me") {
        const result = info.parse(await res.json());
        if (auth && !result.user) throw Error("服务未确认登录成功，请重试");
        if (auth && result.user && required) {
          leave((pending) => pending ?? (() => {
            void applyAccount(result, true).then(() => {
              void syncInBackground();
              close();
            }).catch(report);
          }));
          return;
        }
        await applyAccount(result, auth);
        if (auth && result.user) void syncInBackground();
        notice(
          mode === "me" && result.user ? "设备列表已更新" : result.user
            ? `已登录 ${result.user.username}${result.adopted_conversations ? "，已认领 " + result.adopted_conversations + " 段对话" : ""}`
            : "当前是访客", "success",
        );
      } else {
        if (mode === "logout") {
          await applyAccount({ user: null }, true);
        }
        notice(
          mode === "claim"
            ? "已认领，请在数据管理中拉取历史"
            : actions[mode] + "成功", "success",
        );
      }
      form.reset();
    } catch (e) {
      notice(failure(e), "danger");
    } finally {
      wait(false);
    }
  }
  return (
    <AnimatedDialog
      ref={panel}
      className="accountBox"
      classNames={{ backdrop: "accountShade" }}
      data-required={required}
      width={560}
      open={!exit}
      title={title}
      icon={<UserRound strokeWidth={2.1} />}
      closeLabel="关闭账号"
      dismissible={!required && !waiting}
      keyboardCloseable={!required && !waiting}
      onClose={() => !required && !waiting}
      onOpenChange={(open) => { if (!open) requestClose(); }}
      initialFocus={panel}
      keepMounted
    >
      <section className="accountBody" inert={!!exit}>
        {restoring ? (
          <div className="accountLoading" role="status"><Spinner label={null} /> 正在读取账号与设备…</div>
        ) : (
          <>
            {signed && currentAccount && (
              <div className="accountIdentity">
                <Avatar name={currentAccount.nickname} alt="" size="lg" className="accountAvatar"><UserRound /></Avatar>
                <div className="accountIdentityName">
                  <strong>{currentAccount.nickname}</strong>
                  {currentAccount.nickname !== currentAccount.username && <small>@{currentAccount.username}</small>}
                  <small>{base}</small>
                </div>
                <span className="accountCloud"><Cloud /> 本机+云端</span>
              </div>
            )}
            <Tabs
              variant="capsule"
              size="sm"
              value={mode}
              onValueChange={(value) => { select(value as Mode); notice(""); }}
              className="accountTabs"
              data-signed={signed}
            >
              <TabList aria-label={signed ? "账号管理" : "选择登录或注册"} className="accountTabList">
                {tabs.map((item) => (
                  <Tab value={item} key={item} disabled={waiting} className="accountTab">{actions[item]}</Tab>
                ))}
              </TabList>
              {tabs.map((item) => (
                <TabPanel key={item} value={item}>
                  {item === mode && (
                    <form className="accountForm" data-mode={mode} onSubmit={(e) => {
                      e.preventDefault();
                      void submit(e.currentTarget);
                    }}>
                      {auth && (
                        <>
                          <p className="accountDescription">
                            {guestIntro ? "可直接进入游客模式，聊天记录保存在本机。登录后即可跨设备同步。" : required ? "登录账号后即可开启本机与云端同步。" : "登录后自动同步聊天记录与图片，换设备也能继续对话。"}
                          </p>
                          <Field label="用户名" required disabled={waiting} className="accountField">
                            <Input name="username" autoComplete="username" placeholder="请输入用户名" className="accountInput" />
                          </Field>
                          {register && (
                            <Field label="昵称（可选）" disabled={waiting} className="accountField">
                              <Input name="display_name" autoComplete="nickname" placeholder="默认使用用户名" className="accountInput" />
                            </Field>
                          )}
                          <Field label="密码" required disabled={waiting} className="accountField">
                            <Input type="password" name="password" autoComplete={register ? "new-password" : "current-password"} placeholder="请输入密码" className="accountInput" />
                          </Field>
                        </>
                      )}
                      {mode === "password" && (
                        <>
                          <p className="accountDescription">验证原密码后设置新密码。</p>
                          <Field label="原密码" required disabled={waiting} className="accountField">
                            <Input name="old_password" type="password" autoComplete="current-password" className="accountInput" />
                          </Field>
                          <Field label="新密码" required disabled={waiting} className="accountField">
                            <Input name="new_password" type="password" minLength={8} autoComplete="new-password" placeholder="至少 8 位" className="accountInput" />
                          </Field>
                        </>
                      )}
                      {(register || mode === "password") && (
                        <Field label="确认密码" required disabled={waiting} className="accountField">
                          <Input name="confirm" type="password" autoComplete="new-password" placeholder="再次输入密码" className="accountInput" />
                        </Field>
                      )}
                      {mode === "claim" && <p className="accountDescription">输入其他设备生成的取件码，将存档认领到当前账号。</p>}
                      {(register || mode === "claim") && (
                        <Field label={register ? "取件码（可选）" : "取件码"} required={!register} disabled={waiting} className="accountField accountClaimField">
                          <Input name="claim_code" maxLength={12} autoComplete="off" autoCapitalize="characters" placeholder="输入 8 位取件码" className="accountInput" />
                        </Field>
                      )}
                      {mode === "me" && (
                        <section className="accountDeviceSection">
                          <div className="accountDeviceHeading">
                            <h3>已登录设备</h3><span>{devices.length} 台</span>
                          </div>
                          {devices.length ? (
                            <List className="accountDeviceList">
                              {devices.map((device) => {
                                const Icon = /android|capacitor/i.test(device.platform) ? Smartphone : device.platform === "web" ? Globe : Monitor;
                                return (
                                  <ListRow
                                    key={device.id}
                                    className="accountDeviceRow"
                                    selected={device.current}
                                    start={<span className="accountDeviceIcon"><Icon /></span>}
                                    description={<><span>版本 {device.app_ver} · ID {device.id.slice(0, 8)}</span><span>最近活跃 {deviceTime(device.last_seen_at)}</span></>}
                                    end={device.current ? <span className="accountCurrentDevice">当前设备</span> : undefined}
                                  >{deviceName(device.platform)}</ListRow>
                                );
                              })}
                            </List>
                          ) : <p className="accountDeviceEmpty">暂无设备记录，可刷新列表重新读取。</p>}
                        </section>
                      )}
                      {mode === "logout" && <p className="accountDescription">退出后将暂停云端同步，本机数据会保留。再次登录即可继续同步。</p>}
                      {!base && <Alert tone="warning" className="accountNotice">请先在设置中配置内置服务地址。</Alert>}
                      {status && <Alert tone={status.tone} className="accountNotice" role="status">{status.text}</Alert>}
                      <div className="accountActions">
                        {required && (
                          <Button type="button" variant="light" className="accountAction accountSecondary" disabled={waiting} onClick={requestClose} iconStart={<UserRound />}>
                            {guestIntro ? "游客模式" : "仅使用本机"}
                          </Button>
                        )}
                        <Button
                          type="submit"
                          variant={mode === "me" || mode === "logout" ? "control" : "action"}
                          className="accountAction accountPrimary"
                          disabled={waiting || !base}
                          loading={waiting}
                          loadingText="处理中…"
                          iconStart={mode === "me" ? <RefreshCw /> : mode === "logout" ? <LogOut /> : undefined}
                        >{mode === "me" ? "刷新设备列表" : actions[mode]}</Button>
                      </div>
                    </form>
                  )}
                </TabPanel>
              ))}
            </Tabs>
          </>
        )}
      </section>
    </AnimatedDialog>
  );
}
