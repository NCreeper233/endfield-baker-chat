import "./platform/compat";
import { UserRound } from "lucide-react";
import { connectReplies, viewReplies } from "./platform/replies";
import { migrateBrowser } from "./migrateBrowser";
import { useShallow } from "zustand/react/shallow";
import {
  CardMenu,
  DeleteBar,
  type Target,
} from "./features/characters/Actions";
import { CharacterCard } from "./features/characters/CharacterCard";
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import {
  init,
  useApp,
  report,
  select,
  saveRoom,
  refreshList,
  dismissCloudLogin,
  accountSession,
  configure,
} from "./store";
import { makeRoom, type Room } from "./domain";
import { Chat } from "./Chat";
import { Create } from "./features/group-chat/Create";
import { SettingsIcon } from "./features/settings/Controls";
import { Account, Preferences } from "./Panels";
import "./style.scss";
import navPaths from "./features/characters/nav.json";
import { CardStack } from "./features/characters/CardStack";
import { Startup } from "./features/announcements/Startup";
const mobileLayout =
  "(max-width: 768px), (pointer: coarse) and (max-height: 768px)";
const accountIntroKey = "baker:account-intro-seen";

function App() {
  const { rooms, active, busyRooms, loaded, error, latestByRoom, config } = useApp(
    useShallow((s) => ({
      rooms: s.rooms,
      active: s.active,
      busyRooms: s.busyRooms,
      loaded: s.loaded,
      error: s.loaded ? "" : s.error,
      latestByRoom: s.latestByRoom,
      config: s.config,
    })),
  );
  const account = useApp((s) => s.account);
  const cloudLoginRequired = useApp((s) => s.cloudLoginRequired);
  const checkingAccount = useApp((s) => s.checkingAccount);
  const [accountReady, setAccountReady] = useState(false);
  const [introSeen, setIntroSeen] = useState(() => isTauri() || localStorage.getItem(accountIntroKey) === "1");
  const introPending = loaded && !introSeen && !account;
  const finishIntro = useCallback(() => {
    localStorage.setItem(accountIntroKey, "1");
    setIntroSeen(true);
  }, []);
  useEffect(() => {
    if (account && !introSeen) finishIntro();
  }, [account, introSeen, finishIntro]);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === accountIntroKey && event.newValue === "1") setIntroSeen(true);
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  const host = origin(config);
  const nickname =
    account && account.base === host ? account.nickname : undefined;
  useEffect(() => {
    if (!loaded) return;
    if (!host) {
      useApp.setState({ checkingAccount: false });
      setAccountReady(true);
      if (useApp.getState().cloudLoginRequired) void configure({ cloudSource: "" }).catch(report);
      return;
    }
    let controller: AbortController | undefined;
    let disposed = false;
    function check(full: boolean) {
      if (disposed || origin(useApp.getState().config) !== host) return;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      const { account, cloudLoginRequired } = useApp.getState();
      if (!localStorage.getItem("device:" + host)) {
        if (account || cloudLoginRequired) void setAccount(host, null).catch(report);
        setAccountReady(true);
        return;
      }
      if (!account && cloudLoginRequired) useApp.setState({ checkingAccount: true });
      const timer = setTimeout(() => current.abort(), 12000);
      const version = accountSession();
      void restoreAccount(host, current.signal, full)
        .catch((error) => {
          if (controller !== current || accountSession() !== version) return;
          if (!useApp.getState().account && useApp.getState().cloudLoginRequired)
            void setAccount(host, null).catch(report);
          else if (!current.signal.aborted && useApp.getState().account) report(error);
        })
        .finally(() => {
          clearTimeout(timer);
          if (!disposed && controller === current && origin(useApp.getState().config) === host) {
            useApp.setState({ checkingAccount: false });
            setAccountReady(true);
          }
        });
    }
    check(true);
    const changed = (event: StorageEvent) => {
      if (event.key !== "account-change:" + host && event.key !== "device:" + host && event.key !== null) return;
      controller?.abort();
      const state = useApp.getState();
      if (state.account || state.cloudLoginRequired) {
        const suspended = setAccount(host, null);
        useApp.setState({ checkingAccount: true });
        void suspended.then(() => check(true)).catch(report);
      } else check(true);
    };
    window.addEventListener("storage", changed);
    const invalid = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== host) return;
      controller?.abort();
      void setAccount(host, null).catch(report);
    };
    window.addEventListener("baker:account-invalid", invalid);
    const reconnect = () => {
      if (useApp.getState().account || !document.querySelector(".accountBox")) check(true);
    };
    window.addEventListener("online", reconnect);
    const resume = () => {
      if (!document.hidden && (useApp.getState().account || !document.querySelector(".accountBox"))) check(false);
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", resume);
      controller?.abort();
      window.removeEventListener("storage", changed);
      window.removeEventListener("baker:account-invalid", invalid);
      window.removeEventListener("online", reconnect);
    };
  }, [loaded, host]);
  const [bootDone, setBootDone] = useState(
    () => !document.getElementById("boot-layer"),
  );
  useEffect(() => {
    const done = () => setBootDone(true);
    window.addEventListener("baker:boot-done", done, { once: true });
    if (!document.getElementById("boot-layer")) done();
    return () => window.removeEventListener("baker:boot-done", done);
  }, []);
  useEffect(() => {
    if ((!loaded && !error) || (cloudLoginRequired && checkingAccount) || (introPending && !accountReady)) return;
    window.dispatchEvent(new Event("baker:app-ready"));
  }, [loaded, error, cloudLoginRequired, checkingAccount, introPending, accountReady]);
  const [modal, show] = useState("");
  const [expand, set] = useState<string[]>([]);
  const [parent, pick] = useState("");
  const [hint, hintAt] = useState<{ top: number; left: number }>();
  const [editing, edit] = useState<Room>();
  const [marked, mark] = useState<string[]>([]);
  function toggle(id: string) {
    mark((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  }
  function exitDelete() {
    del(false);
    mark([]);
  }
  useEffect(() => {
    if (!hint) return;
    const id = setTimeout(() => hintAt(undefined), 5090);
    const hide = () => hintAt(undefined);
    window.addEventListener("resize", hide);
    return () => {
      clearTimeout(id);
      window.removeEventListener("resize", hide);
    };
  }, [hint]);
  const [query, search] = useState("");
  const [group, mode] = useState(false);
  const [deleting, del] = useState(false);
  const [menu, actions] = useState<Target>();
  const openMenu = useCallback((target: Target, activate: boolean) => {
    hintAt(undefined);
    actions(target);
    if (target.child && activate && !matchMedia(mobileLayout).matches)
      void select(target.room);
  }, []);
  const [leaving, leave] = useState<string>();
  const [notification, openNotification] = useState("");
  useEffect(() => connectReplies(openNotification), []);
  useEffect(() => viewReplies(active?.id), [active?.id]);
  useEffect(() => {
    if (!notification || !loaded) return;
    const room = rooms.find((r) => r.id === notification);
    if (!room) return;
    openNotification("");
    show("");
    actions(undefined);
    hintAt(undefined);
    del(false);
    mark([]);
    search("");
    leave(undefined);
    mode(!!room.members.length);
    pick(room.name);
    if (!room.members.length) set((xs) => xs.includes(room.name) ? xs : [...xs, room.name]);
    if (!useApp.getState().active) history.pushState({}, "");
    void select(room).catch(report);
  }, [notification, loaded, rooms]);
  const opened = !!active && leaving !== active.id;
  function backToList() {
    if (!active) return;
    if (
      !matchMedia(mobileLayout).matches ||
      matchMedia("(prefers-reduced-motion:reduce)").matches
    )
      void select();
    else leave(active.id);
  }
  const transition = useRef<Animation[]>([]);
  useLayoutEffect(() => {
    const main = document.querySelector("main");
    const finish = () => {
      if (leaving) {
        if (useApp.getState().active?.id === leaving) void select();
        leave(undefined);
      }
    };
    const layers = main?.querySelectorAll<HTMLElement>(":scope > .top, :scope > aside, :scope > .chat");
    const interrupted = transition.current.length > 0;
    const positions = interrupted && layers
      ? Array.from(layers, (el) => {
          const style = getComputedStyle(el);
          return { transform: style.transform, opacity: style.opacity };
        })
      : [];
    function stop() {
      main?.removeAttribute("data-sliding");
      for (const animation of transition.current) {
        animation.onfinish = null;
        animation.cancel();
      }
      transition.current = [];
    }
    stop();
    if (!main || !layers?.length || (!opened && !leaving)) return;
    if (!matchMedia(mobileLayout).matches || matchMedia("(prefers-reduced-motion:reduce)").matches) {
      finish();
      return;
    }
    main.setAttribute("data-sliding", "");
    const origin = "translate3d(0,0,0)";
    layers.forEach((el, index) => {
      const chat = el.classList.contains("chat");
      const entering = chat === opened;
      const offset = chat ? "translate3d(100vw,0,0)" : "translate3d(-100vw,0,0)";
      const start = positions[index];
      const slide = el.animate(
        { transform: [start?.transform ?? (entering ? offset : origin), entering ? origin : offset] },
        { duration: opened ? 220 : 190, easing: "cubic-bezier(.22,.72,.24,1)", fill: "both" },
      );
      const fade = el.animate(
        { opacity: [start?.opacity ?? (entering ? "0" : "1"), entering ? "1" : "0"] },
        { duration: opened ? 180 : 170, easing: "ease-in-out", fill: "both" },
      );
      transition.current.push(slide, fade);
      if (chat) slide.onfinish = () => {
        stop();
        finish();
      };
    });
  }, [opened, leaving]);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    // Android owns insets. The chat composer handles the IME locally, without
    // polling visualViewport or invalidating root styles on focus changes.
    const nativeAndroid = isTauri() && /Android/i.test(navigator.userAgent);
    const corners = window.BakerCorners;
    if (corners) {
      corners.onmessage = ({ data }) => {
        const [left, right] = data.split(",").map(Number);
        if (!Number.isFinite(left) || !Number.isFinite(right)) return;
        const density = window.devicePixelRatio || 1;
        root.style.setProperty("--chat-radius-left", left / density + "px");
        root.style.setProperty("--chat-radius-right", right / density + "px");
      };
      corners.postMessage("subscribe");
    }
    if (nativeAndroid) {
      // System-fitted fields and older WebViews still resize once. Keep the
      // blurred backdrop at its original crop instead of scaling it on focus.
      let width = 0;
      let height = 0;
      const keepBackdrop = () => {
        if (width === innerWidth && height >= innerHeight) return;
        width = innerWidth;
        height = innerHeight;
        root.style.setProperty("--backdrop-height", height + "px");
      };
      keepBackdrop();
      window.addEventListener("resize", keepBackdrop);
      return () => {
        if (corners) corners.onmessage = null;
        window.removeEventListener("resize", keepBackdrop);
        root.style.removeProperty("--backdrop-height");
      };
    }
    let frame = 0;
    let trackUntil = 0;
    const mobile = matchMedia(mobileLayout);
    type Bounds = {
      width: number;
      height: number;
      top: number;
      layout: number;
    };
    let applied: Bounds | undefined;
    let backdropHeight = 0;
    let pendingHeight = false;
    const size = () => {
      frame = 0;
      if (!mobile.matches) {
        applied = undefined;
        pendingHeight = false;
        for (const key of [
          "--view",
          "--visibleTop",
          "--occluded",
          "--chat-height",
          "--backdrop-height",
          "--keyboard-duration",
        ])
          root.style.removeProperty(key);
        return;
      }
      // Some mobile browsers pan the focused field after the resize event,
      // without dispatching scroll until the pan has finished.
      if (performance.now() < trackUntil) frame = requestAnimationFrame(size);
      if (viewport && Math.abs(viewport.scale - 1) > 0.02) return;
      const layout = window.innerHeight;
      const width = window.innerWidth;
      const height = Math.round(Math.min(layout, viewport?.height ?? layout));
      if (height < 100 || width < 100) return;
      const top = Math.round(
        Math.min(layout - height, Math.max(0, viewport?.offsetTop ?? 0)),
      );
      if (
        width === applied?.width &&
        height === applied.height &&
        top === applied.top &&
        layout === applied.layout
      ) {
        pendingHeight = false;
        return;
      }
      // Ignore a transient height, but compensate viewport panning immediately.
      if (
        applied &&
        layout === applied.layout &&
        !pendingHeight &&
        top === applied.top &&
        height !== layout
      ) {
        pendingHeight = true;
        if (!frame) frame = requestAnimationFrame(size);
        return;
      }
      if (pendingHeight && !frame) frame = requestAnimationFrame(size);
      const sameWidth = applied?.width === width;
      const layoutChanged = layout !== applied?.layout;
      if (!sameWidth || applied?.height !== height || layoutChanged) {
        // A layout resize already moves the native viewport. Animating its
        // height again leaves the focused composer briefly outside the screen.
        // Only interpolate height when the browser changes its visual viewport.
        const delta = applied ? height - applied.height : 0;
        let duration = 0;
        if (!layoutChanged && sameWidth && Math.abs(delta) > 1)
          duration = Math.abs(delta) < 80 ? 60 : delta < 0 ? 210 : 240;
        root.style.setProperty("--keyboard-duration", duration + "ms");
        root.style.setProperty("--chat-height", height + "px");
      }
      pendingHeight = false;
      // Keep the same background crop while Android shrinks the layout.
      backdropHeight = sameWidth ? Math.max(backdropHeight, layout) : layout;
      root.style.setProperty("--backdrop-height", backdropHeight + "px");
      applied = { width, height, top, layout };
      // With resizes-content, the fixed root already has the keyboard-adjusted
      // height. Only override it for a separately shrinking visual viewport.
      if (height === layout) root.style.removeProperty("--view");
      else root.style.setProperty("--view", height + "px");
      root.style.setProperty("--visibleTop", top + "px");
      root.style.setProperty("--occluded", backdropHeight - height + "px");
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(size);
    };
    const refresh = (event: Event) => {
      if (
        event.type === "focusin" ||
        event.type === "focusout" ||
        event.type === "resize"
      ) {
        trackUntil = performance.now() + 600;
      }
      if (applied && window.innerHeight !== applied.layout) {
        // Do not leave a stale chat height in place for a frame while the
        // WebView resizes around its focused input.
        cancelAnimationFrame(frame);
        size();
      } else schedule();
    };
    const events = [
      "resize",
      "orientationchange",
      "focusin",
      "focusout",
      "pageshow",
    ];
    size();
    events.forEach((event) => window.addEventListener(event, refresh));
    viewport?.addEventListener("resize", refresh);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      if (corners) corners.onmessage = null;
      events.forEach((event) => window.removeEventListener(event, refresh));
      viewport?.removeEventListener("resize", refresh);
      viewport?.removeEventListener("scroll", schedule);
    };
  }, []);
  const close = () => show("");
  useEffect(() => {
    const back = () => {
      if (useApp.getState().cloudLoginRequired || introPending) return;
      if (menu) actions(undefined);
      else if (modal === "settings")
        document
          .querySelector<HTMLButtonElement>(".prefs header>button")
          ?.click();
      else if (modal) close();
      else if (deleting) exitDelete();
      else if (active) backToList();
      else del(false);
    };
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !document.querySelector(
          ".bakerAlert:not([hidden]), .ef-animated-dialog:not([hidden])",
        )
      )
        back();
    };
    const androidBack = (e: Event) => {
      const overlay = [...document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"], .actionMenu, .composePop, .wideMask',
      )].some((element) => !element.hidden && element.getClientRects().length > 0);
      if (!overlay && !menu && !modal && !deleting && !active) return;
      e.preventDefault();
      // Deliver Escape through the same handlers as the keyboard. Nested
      // dialogs, confirmation cards and composer menus close before settings.
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    window.addEventListener("keydown", key);
    window.addEventListener("popstate", back);
    window.addEventListener("baker:android-back", androidBack);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("popstate", back);
      window.removeEventListener("baker:android-back", androidBack);
    };
  }, [menu, modal, active, deleting, introPending]);
  const singles = useMemo(() => {
    const byName = new Map<string, Room[]>();
    for (const room of rooms) {
      if (room.members.length) continue;
      const existing = byName.get(room.name);
      if (existing) existing.push(room);
      else byName.set(room.name, [room]);
    }
    for (const children of byName.values()) {
      children.sort(
        (a, b) =>
          Number(!!b.favorite) - Number(!!a.favorite) ||
          (latestByRoom[b.id]?.stamp ?? 0) - (latestByRoom[a.id]?.stamp ?? 0),
      );
    }
    return byName;
  }, [rooms, latestByRoom]);
  const cards = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const recent = (r: Room) => latestByRoom[r.id]?.stamp ?? 0;
    const matches = (text: string) => text.toLowerCase().includes(needle);
    if (group)
      return rooms
        .filter((r) => r.members.length && [r.name, ...r.members].some(matches))
        .sort((a, b) => recent(b) - recent(a));
    const pinned = new Set(config.pinnedCharacters);
    // A favorite can head its branch without determining the card's activity.
    return Array.from(singles.values())
      .filter((children) =>
        matches(children[0].name) ||
        children.some((r) => r.displayTitle && matches(r.displayTitle)),
      )
      .map((children) =>
        children.reduce((a, b) => recent(b) > recent(a) ? b : a),
      )
      .sort((a, b) =>
        Number(pinned.has(b.name)) - Number(pinned.has(a.name)) ||
        recent(b) - recent(a),
      );
  }, [group, query, rooms, singles, latestByRoom, config.pinnedCharacters]);
  const toggleBranch = useCallback((name: string) => {
    hintAt(undefined);
    pick(name);
    set((xs) => xs.includes(name) ? xs.filter((n) => n !== name) : [...xs, name]);
  }, []);
  const editGroup = useCallback((room: Room) => {
    edit(room);
    show("edit");
  }, []);
  const enter = useCallback((r: Room) => {
    hintAt(undefined);
    if (deleting) {
      toggle(r.id);
      return;
    }
    const state = useApp.getState();
    leave(undefined);
    if (!state.active) history.pushState({}, "");
    pick(r.name);
    void select(r);
  }, [deleting]);
  if (!loaded) return error ? (
    <div role="alert">
      <p>{error}</p>
      <button onClick={() => location.reload()}>重新载入</button>
    </div>
  ) : <p>正在载入会话…</p>;
  const expanded = new Set(expand);
  // Branch owns height transitions. Only animate whole cards when their order changes.
  const cardLayout = JSON.stringify(
    cards.map((room) => (group ? room.id : room.name)),
  );
  async function createChild(name: string) {
    const r = makeRoom(name);
    // An explicit second conversation makes the initial blank one intentional.
    const initial = rooms.find((room) => room.placeholder && room.name === name);
    if (initial && !useApp.getState().busyRooms.has(initial.id))
      await saveRoom({ ...initial, placeholder: false });
    await saveRoom(r);
    actions(undefined);
    hintAt(undefined);
    set((xs) => (xs.includes(name) ? xs : [...xs, name]));
    pick(name);
    if (!config.openNewConversation) return;
    if (!active) history.pushState({}, "");
    await select(r);
  }
  return (
    <main className={opened ? "opened" : leaving ? "leaving" : ""} inert={(cloudLoginRequired && (checkingAccount || !bootDone)) || (introPending && (!accountReady || !bootDone))}>
      <header className="top">
        <b>
          //BAKER/<span>会话消息</span>
        </b>
        <nav>
          {[0, 1, 2].map((i) => (
            <button
              key={i}
              aria-label={["单聊", "群聊", "设置"][i]}
              aria-pressed={i === 2 ? undefined : +group === i}
              className={+group === i ? "on" : ""}
              onClick={() => {
                if (i === 2) show("settings");
                else if (+group !== i) {
                  mode(!!i);
                  hintAt(undefined);
                  actions(undefined);
                  exitDelete();
                  pick("");
                  search("");
                  void select();
                }
              }}
            >
              <i aria-hidden="true" />
              {i === 2 ? (
                <SettingsIcon tab={0} />
              ) : (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 48 48"
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {navPaths[i].map((d) => (
                    <path key={d} d={d} />
                  ))}
                </svg>
              )}
            </button>
          ))}
        </nav>
      </header>
      <aside>
        <div className="tools">
          <button
            title="新增"
            aria-label={group ? "创建群聊" : "新建对话"}
            onClick={(e) => {
              if (group) {
                show("new");
                return;
              }
              if (
                parent &&
                rooms.some((r) => !r.members.length && r.name === parent)
              ) {
                void createChild(parent).catch(report);
                return;
              }
              const box = e.currentTarget.getBoundingClientRect();
              hintAt({
                left: Math.max(8, Math.min(innerWidth - 328, box.left)),
                top: box.bottom + 7,
              });
            }}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M12 5.5v13M5.5 12h13" />
            </svg>
          </button>
          <button
            title="删除"
            className={deleting ? "on" : ""}
            onClick={() => (deleting ? exitDelete() : del(true))}
          >
            <img
              src="./materials/icon_tips_delete_indeed.svg"
              alt=""
              draggable={false}
            />
          </button>
          <div className="cardSearch">
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="M10 2a8 8 0 1 0 4.45 14.65L20 22.2l2.2-2.2-5.55-5.55A8 8 0 0 0 10 2Zm0 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z"
              />
            </svg>
            <input
              aria-label="搜索"
              placeholder={group ? "搜索群聊 / 成员" : "搜索干员 / 对话名"}
              spellCheck={false}
              autoComplete="off"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => search("")}
              >
                ×
              </button>
            )}
          </div>
          <button
            type="button"
            className="accountEntry"
            title={nickname || "账号"}
            aria-haspopup="dialog"
            onClick={() => show("account")}
          >
            <UserRound strokeWidth={2.1} aria-hidden="true" />
            <span>{nickname || "登录"}</span>
          </button>
        </div>
        <CardStack layoutKey={cardLayout}>
          {cards.map((r) => (
            <CharacterCard
              key={group ? r.id : r.name}
              room={r}
              conversations={group ? undefined : singles.get(r.name)}
              opened={!group && expanded.has(r.name)}
              activeId={active?.name === r.name ? active.id : undefined}
              pinned={config.pinnedCharacters.includes(r.name)}
              busy={group && busyRooms.has(r.id)}
              deleting={deleting}
              marked={marked}
              latestByRoom={latestByRoom}
              menu={openMenu}
              toggle={toggleBranch}
              enter={enter}
              edit={editGroup}
            />
          ))}
          {!cards.length && (
            <p className="cardListEmpty">
              {query ? `没有匹配的${group ? "群聊" : "干员"}` : "还没有群聊"}
              <small>{query ? "换个关键词试试" : "点左上角「＋」创建"}</small>
            </p>
          )}
        </CardStack>
      </aside>
      <section className="chat" inert={!!leaving}>
        {active ? (
          <Chat
            back={backToList}
            settings={() => show("settings")}
            key={active.id}
            room={active}
            edit={() => {
              edit(active);
              show("edit");
            }}
          />
        ) : (
          <div className="empty">
            <b>
              -<span>请选择会话</span>-
            </b>
          </div>
        )}
      </section>
      {modal === "settings" && <Preferences close={close} />}
      {(modal === "account" || (bootDone && !checkingAccount && (cloudLoginRequired || (introPending && accountReady)))) && (
        <Account
          required={cloudLoginRequired || introPending}
          guestIntro={introPending}
          close={() => {
            if (introPending) finishIntro();
            if (useApp.getState().cloudLoginRequired) void dismissCloudLogin().catch(report);
            if (modal === "account") close();
          }}
        />
      )}
      {(modal === "new" || modal === "edit") && (
        <Create
          existing={modal === "edit" ? editing : undefined}
          close={close}
        />
      )}
      {hint && (
        <div className="addHint" style={hint}>
          请先选中干员再点击按钮或长按/右键该干员以新建对话！
        </div>
      )}
      {deleting && <DeleteBar ids={marked} close={exitDelete} />}
      {menu && (
        <CardMenu
          key={menu.room.id + menu.x + "," + menu.y}
          target={menu}
          close={() => actions(undefined)}
          create={(name) => void createChild(name).catch(report)}
        />
      )}
      {bootDone && <Startup blocked={cloudLoginRequired || introPending || modal === "account"} />}
    </main>
  );
}
const root = document.documentElement;
document.addEventListener(
  "pointerdown",
  () => {
    if (root.dataset.input !== "pointer") root.dataset.input = "pointer";
  },
  true,
);
document.addEventListener(
  "keydown",
  (event) => {
    if (
      event.key === "Tab" ||
      event.key === "ContextMenu" ||
      (event.shiftKey && event.key === "F10")
    )
      root.dataset.input = "keyboard";
  },
  true,
);
createRoot(document.getElementById("root")!).render(<App />);
migrateBrowser().then(() => init()).catch(report);
async function restoreAccount(host: string, signal: AbortSignal, full: boolean) {
  const { config, account } = useApp.getState();
  const version = accountSession();
  const response = await service(config, "/auth/me", undefined, signal);
  const { user } = info.parse(await response.json());
  signal.throwIfAborted();
  if (version !== accountSession() || host !== origin(useApp.getState().config) || account !== useApp.getState().account) return;
  await setAccount(host, user);
  const current = useApp.getState().config;
  if (
    !signal.aborted &&
    user &&
    current.cloudSource === host
  ) {
    if (full || account?.username !== user.username) await syncInBackground();
    else await refreshList();
  }
}
import { origin, service } from "./api";
import { info } from "./features/settings/Account";
import { setAccount } from "./store";
import { syncInBackground } from "./features/settings/Sources";
import "./features/chat/strip.scss";
import "./features/settings/settings.scss";
import "./features/settings/navigation.scss";
