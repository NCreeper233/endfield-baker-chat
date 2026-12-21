import { useLayoutEffect, useState, useRef, type CSSProperties } from "react";
import { configure, useApp, report } from "../../store";
function useBounds<T extends Element>(mobileWidthOnly = false) {
  const ref = useRef<T>(null);
  const [box, size] = useState({ w: 0, h: 0, mobile: false });
  useLayoutEffect(() => {
    const media = matchMedia(
      "(max-width:768px), (pointer:coarse) and (max-height:768px)",
    );
    const measure = () => {
      const { width, height } = ref.current!.getBoundingClientRect();
      const mobile = media.matches && !ref.current!.closest(".exportHost");
      const h = mobile && mobileWidthOnly ? 0 : height;
      size((prev) =>
        prev.w === width && prev.h === h && prev.mobile === mobile
          ? prev
          : { w: width, h, mobile },
      );
    };
    const monitor = new ResizeObserver(measure);
    monitor.observe(ref.current!);
    media.addEventListener("change", measure);
    measure();
    return () => {
      monitor.disconnect();
      media.removeEventListener("change", measure);
    };
  }, [mobileWidthOnly]);
  return { ref, ...box };
}
export function Strip({ name }: { name: string }) {
  const index = useApp((s) => s.config.strip);
  const { ref, w, h, mobile } = useBounds<HTMLButtonElement>();
  const scale = h / 66;
  function artwork(part: "ink" | "ground") {
    const url = `./materials/head_0${index + 1}-${part}.svg`;
    if (!mobile) return <img className="stripLayer" src={url} alt="" />;
    return (
      <span className="stripLayer" aria-hidden="true">
        {[
          [0, 26],
          [32, 1],
          [860, 463],
        ].map(([x, width]) => (
          <svg
            key={x}
            viewBox={`${x} 0 ${width} 66`}
            preserveAspectRatio="none"
            style={{
              width: scale * width,
              flex: width === 1 ? "1 1 0" : "none",
            }}
          >
            <image href={url} width={1323} height={66} />
            {part === "ink" && x === 860 && index < 2 && (
              <rect
                x={1269}
                y={17}
                width={25}
                height={39}
                fill={index === 0 ? "#c5c9c9" : "#e0ddd3"}
              />
            )}
          </svg>
        ))}
      </span>
    );
  }
  return (
    <button
      ref={ref}
      className="strip"
      title="切换聊天头图"
      aria-label="切换聊天头图"
      onClick={() => configure({ strip: (index + 1) % 3 }).catch(report)}
      style={
        { "--travel": -w + "px", "--ratio": scale + "px" } as CSSProperties
      }
    >
      {artwork("ground")}
      <span className="sweep">
        <img src="./materials/baker-outline-white.svg" alt="" />
      </span>
      {artwork("ink")}
      <strong>{name}</strong>
    </button>
  );
}
export function Frame({ exportMode = false }: { exportMode?: boolean }) {
  const { ref, w, h, mobile } = useBounds<SVGSVGElement>(!exportMode);
  const fitted = mobile && !!window.BakerCorners;
  const width = mobile ? w : 1323,
    height = w ? (h * width) / w : 831;
  const scale = Math.min(
    mobile ? 0.78 : 1,
    (Math.max(0, width - 1.5) * 0.85) / 264,
  );
  const x = width - 0.75,
    y = height - 0.75,
    r = mobile ? 0 : 15.25;
  const left = x - 264 * scale,
    right = x - 32 * scale;
  const rim = `H${left}c${5.4 * scale} 0 ${6.6 * scale} 6 ${12 * scale} 6H${right - 12 * scale}c${5.4 * scale} 0 ${6.6 * scale} -6 ${12 * scale} -6H${x}`;
  // Mobile keeps the notch in CSS pixels. The sides follow the viewport
  // directly, without a second React render after each keyboard resize.
  const edge = mobile
    ? `M.75 8V.75${rim}V8`
    : `M.75 .75${rim}V${y - r}a${r} ${r} 0 0 1 ${-r} ${r}H${0.75 + r}a${r} ${r} 0 0 1 ${-r} ${-r}Z`;
  return (
    <>
      {exportMode && (
        <div
          className="exportFrameBackground"
          style={{ clipPath: `path("${edge}")` }}
          aria-hidden="true"
        >
          <div
            className="exportFrameScene"
            style={{ height: Math.max(1080, 188.84 + height) }}
          >
            <img
              className="exportFramePicture"
              src="./materials/bg_app.webp"
              alt=""
            />
            <div className="exportFrameShade" />
          </div>
          <img
            className="exportFrameCorner"
            src="./materials/deco_sns_tweet_decorate_45.webp"
            alt=""
          />
        </div>
      )}
      {fitted && <div className="chatFrameBody" aria-hidden="true" />}
      <svg
        className="chatFrame"
        ref={ref}
        aria-hidden="true"
        viewBox={mobile ? undefined : `0 0 ${width || 1} ${height || 1}`}
        preserveAspectRatio="none"
      >
        {mobile && !fitted && (
          <svg y={8} width="100%" height="100%" overflow="hidden">
            <rect
              x={0.75}
              y={-8.75}
              width={Math.max(0, width - 1.5)}
              height="100%"
              fill="white"
              fillOpacity={0.0975}
              stroke="#cac9c9"
              strokeWidth={1.5}
            />
          </svg>
        )}
        <path
          d={edge}
          fill="white"
          fillOpacity={0.0975}
          stroke="#cac9c9"
          strokeWidth={1.5}
        />
        {["#e202e2", "#f3f100", "#01f1f1"].map((fill, i) => (
          <rect
            key={fill}
            x={x - (252 - i * 72) * scale}
            y={1.575}
            width={64 * scale}
            height={2}
            rx={0.5}
            fill={fill}
          />
        ))}
      </svg>
    </>
  );
}
