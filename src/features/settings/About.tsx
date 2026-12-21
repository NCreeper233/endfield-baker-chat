import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openQqGroup } from "../../platform/qq";
import { AlertCard } from "../../shared/ui/AlertCard";
import legal from "../announcements/legal.json";
import contacts from "./contacts.json";
import about from "./about.json";

type Toast = { id: number; text: string; tone: "ok" | "error" };

async function writeClipboard(value: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Some Android WebViews expose the API but only allow the fallback path.
    }
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.readOnly = true;
  area.style.position = "fixed";
  area.style.top = "-1000px";
  area.style.opacity = "0";
  document.body.appendChild(area);
  const selection = document.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, index) =>
        selection.getRangeAt(index),
      )
    : [];
  try {
    area.select();
    area.setSelectionRange(0, value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    selection?.removeAllRanges();
    ranges.forEach((range) => selection?.addRange(range));
  }
}

export function About() {
  const [view, show] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const nextToast = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const notify = (text: string, tone: Toast["tone"] = "ok") => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: ++nextToast.current, text, tone });
    timer.current = setTimeout(() => setToast(null), 2600);
  };
  const copy = async (value: string, success: string) => {
    const copied = await writeClipboard(value);
    notify(copied ? success : "复制失败，请手动复制", copied ? "ok" : "error");
  };
  const joinGroup = async (code: string, url: string) => {
    const result = await openQqGroup(code, url);
    if (result === "browser") notify("未检测到 QQ，已打开网页邀请链接");
    else if (result === "failed")
      notify("无法打开 QQ，请复制群号加入", "error");
  };
  return (
    <div className="aboutPane">
      <div className="aboutHero">
        <img src="./materials/about_hero.webp" alt="Baker AI" />
        <h2>Baker AI</h2>
        <p>与干员自由对话的《明日方舟：终末地》AI 聊天</p>
        <code>{about.version}</code>
        <p>非官方同人作品 · 与鹰角网络无任何关联</p>
      </div>
      <h4>加入QQ群</h4>
      <div className="contactGrid">
        {contacts.map((g) => (
          <div key={g.code}>
            <button onClick={() => show(g.qr)}>
              <img loading="lazy" src={g.qr} alt={g.label + "二维码"} />
            </button>
            <div>
              <button onClick={() => void copy(g.code, "群号已复制")}>
                复制群号
              </button>
              <a
                rel="noopener noreferrer"
                target="_blank"
                href={g.url}
                onClick={(event) => {
                  if (!window.BakerQQ) return;
                  event.preventDefault();
                  void joinGroup(g.code, g.url);
                }}
              >
                加入群聊 ↗
              </a>
            </div>
          </div>
        ))}
      </div>
      <h4>开源仓库</h4>
      <a
        className="aboutLink"
        target="_blank"
        rel="noopener noreferrer"
        href="https://github.com/NCreeper233/endfield-baker-chat"
      >
        GitHub · endfield-baker-chat<span>打开 ↗</span>
      </a>
      <h4>更新日志</h4>
      <section className="releaseNotes" aria-label="更新日志">
        {about.releases.map((release) => (
          <div className="releaseCard" key={release.version}>
            <div className="releaseHeader">
              <div className="releaseIdentity">
                <span className="releaseKicker">RELEASE NOTES</span>
                <strong className="releaseVersion">
                  <span>v</span>
                  {release.version.replace(/^v/i, "")}
                </strong>
              </div>
              <div className="releaseDate">
                <span>发布日期</span>
                <time dateTime={release.date.replaceAll(".", "-")}>
                  {release.date}
                </time>
              </div>
            </div>
            <ol className="releaseItems">
              {release.items.map((item, index) => (
                <li
                  className={"releaseItem" + (item.title ? "" : " isPlain")}
                  key={index}
                >
                  <span className="releaseIndex" aria-hidden="true">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="releaseBody">
                    {item.title && (
                      <h5 className="releaseTitle">{item.title}</h5>
                    )}
                    <p className="releaseText">{item.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </section>
      <h4>版权与免责</h4>
      <button className="aboutLink" onClick={() => show("免责声明")}>
        《免责声明》完整条款<span>查看 ›</span>
      </button>
      <button
        className="aboutLink"
        onClick={() =>
          void copy(
            "Baker AI Chat " + about.version + " " + navigator.userAgent,
            "诊断信息已复制",
          )
        }
      >
        复制诊断信息<span>复制</span>
      </button>
      {toast && (
        <div
          className="aboutToast"
          role="status"
          key={toast.id}
          data-tone={toast.tone}
        >
          {toast.tone === "ok" ? (
            <Check size={16} strokeWidth={3} aria-hidden="true" />
          ) : (
            <span className="aboutToastAlert" aria-hidden="true">
              !
            </span>
          )}
          {toast.text}
        </div>
      )}
      {view && (
        <AlertCard
          title={view === "免责声明" ? view : "群二维码"}
          close={() => show("")}
          hideCancel
          confirmLabel="关闭"
        >
          {view === "免责声明" ? (
            legal.map((p, i) => <p key={i}>{p}</p>)
          ) : (
            <img
              style={{
                display: "block",
                maxWidth: "100%",
                margin: "auto",
                maxHeight: "52dvh",
              }}
              src={view}
              alt="群二维码"
            />
          )}
        </AlertCard>
      )}
    </div>
  );
}
