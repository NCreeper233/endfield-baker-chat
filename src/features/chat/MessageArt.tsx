import { useLayoutEffect, useRef, type ReactNode } from "react";
import { avatar, type Message } from "../../domain";
import { report, toggleAdminAvatar } from "../../store";
import crops from "../../avatar-crops.json";
import { originalPortrait, ratios } from "../characters/portrait";
import "./messages.scss";

export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\[sns_emoji_\d{3}\])/).map((token, i) => {
        const stem = token.slice(1, -1),
          n = Number(stem.slice(-3));
        return i % 2 && n >= 1 && n <= 37 ? (
          <img
            key={i}
            className="inlineEmoji"
            alt={token}
            src={"./emojis/" + stem + ".webp"}
          />
        ) : (
          token
        );
      })}
    </>
  );
}
export function Portrait({
  name,
  switchAdmin,
}: {
  name: string;
  switchAdmin?: { room: string; side: Message["side"] };
}) {
  const crop = crops[name as keyof typeof crops]?.chat;
  const a = ((ratios[name] ?? 386 / 303) * 76) / 75.24;
  const k = 1.4 * (crop?.zoom ?? 1);
  const w = k * Math.max(1, 1 / a),
    h = k * Math.max(1, a);
  const art = (
    <>
      <span>
        <img
          alt=""
          draggable={false}
          src={avatar(name)}
          style={originalPortrait(name) ?? {
            width: w * 100 + "%",
            height: h * 100 + "%",
            left: (crop?.x ?? 0) + 50 * (1 - w) + "%",
            top: (crop?.y ?? 0) + 50 * (1 - k) + "%",
          }}
        />
      </span>
      <svg aria-hidden="true">
        <ellipse
          cx="50%"
          cy="50%"
          rx="48.5%"
          ry="48.5%"
          fill="none"
          stroke="white"
          pathLength="360"
          strokeDasharray="104 16"
          strokeDashoffset="-38"
        />
      </svg>
    </>
  );
  return switchAdmin ? (
    <button
      className="portrait portraitSwitch"
      type="button"
      title={switchAdmin.side === "mine" ? "切换我方管理员头像" : "切换对方管理员头像"}
      aria-label={switchAdmin.side === "mine" ? "切换我方管理员头像" : "切换对方管理员头像"}
      aria-pressed={name === "管理员_女"}
      onClick={(event) => {
        event.stopPropagation();
        void toggleAdminAvatar(switchAdmin.room, switchAdmin.side).catch(report);
      }}
    >
      {art}
    </button>
  ) : (
    <span aria-label={name} className="portrait">
      {art}
    </span>
  );
}
export function outline(w: number, h: number, corner: number, tail: number) {
  const r = Math.min(corner, w / 2, h / 2),
    right = w + tail,
    neck = Math.min(corner, h - r);
  const arc = (x: number, y: number) => `a${r} ${r} 0 0 1 ${x} ${y}`;
  return `M0 0H${right - r}${arc(r, r)}V${h - r}${arc(-r, r)}H${tail + r}${arc(-r, -r)}V${neck}C${tail} ${0.44 * neck} ${0.72 * tail} ${0.17 * neck} 0 0Z`;
}
const OPEN_MS = 175;
const TEXT_START_MS = 155;
const END_MS = 200;

export function Bubble({
  children,
  enterAt,
  pending = false,
}: {
  children: ReactNode;
  enterAt?: number;
  pending?: boolean;
}) {
  const box = useRef<HTMLButtonElement>(null);
  const stroke = useRef<SVGPathElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const path = stroke.current!;
    const content = text.current!;
    const start = enterAt;
    const animate =
      start !== undefined &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let width = 0,
      height = 0,
      corner = 0,
      tail = 0,
      lineHeight = 0;

    function draw(now: number) {
      const time = animate ? Math.max(0, now - start) : END_MS;
      const remaining = Math.max(0, 1 - time / OPEN_MS) ** 3;
      const startWidth = Math.min(width, Math.max(2 * corner, tail * 12));
      const startHeight = Math.min(height, Math.max(2 * corner, lineHeight));
      path.setAttribute(
        "d",
        outline(
          width - (width - startWidth) * remaining,
          height - (height - startHeight) * remaining,
          corner,
          tail,
        ),
      );
      content.style.opacity =
        time >= END_MS
          ? ""
          : String(
              Math.max(0, (time - TEXT_START_MS) / (END_MS - TEXT_START_MS)),
            );
      if (time < END_MS) frame = requestAnimationFrame(draw);
    }

    function measure() {
      cancelAnimationFrame(frame);
      const size = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      width = size.width;
      height = size.height;
      corner = parseFloat(css.borderTopLeftRadius) || 0;
      tail =
        parseFloat(css.marginInlineStart) ||
        parseFloat(css.marginInlineEnd) ||
        0;
      lineHeight =
        (parseFloat(css.lineHeight) || 0) +
        (parseFloat(css.paddingTop) || 0) +
        (parseFloat(css.paddingBottom) || 0);
      draw(performance.now());
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el, { box: "border-box" });
    if (animate || el.closest(".exportHost")) measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [enterAt]);
  return (
    <button
      type="button"
      ref={box}
      className="bubble"
      data-pending={pending || undefined}
      tabIndex={pending ? -1 : undefined}
    >
      <svg aria-hidden="true">
        <path
          ref={stroke}
          strokeWidth={4}
          strokeLinejoin="round"
          paintOrder="stroke fill"
        />
      </svg>
      <span ref={text}>{children}</span>
    </button>
  );
}
