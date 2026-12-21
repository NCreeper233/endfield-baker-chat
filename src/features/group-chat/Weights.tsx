import { useState, useEffect } from "react";
import { z } from "zod";
import { avatar, slug, failure } from "../../domain";
import { origin, service } from "../../api";
import { useApp } from "../../store";
import { Sheet } from "../announcements/Startup";
import ui from "../announcements/Startup.module.scss";
type Scores = Record<string, number>;
export function Weights({
  members,
  initial,
  save,
  close,
}: {
  members: string[];
  initial: Scores;
  save: (scores: Scores) => Promise<void>;
  close: () => void;
}) {
  const c = useApp((s) => s.config),
    remote = !c.custom && !!origin(c);
  const key =
    "weights:" +
    origin(c) +
    ":" +
    (c.custom
      ? "custom"
      : localStorage.getItem("weight-owner:" + origin(c)) || "guest");
  const [values, adjust] = useState(initial),
    [loading, wait] = useState(remote),
    [saving, lock] = useState(false),
    [note, say] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const defaults: Scores = {};
      if (remote)
        try {
          const data = await (
            await service(c, "/characters", undefined, controller.signal)
          ).json();
          for (const row of z
            .array(
              z.object({
                name: z.string(),
                active_weight: z.number().min(1).max(100).optional(),
              }),
            )
            .parse(data.items))
            defaults[row.name] = row.active_weight ?? 50;
        } catch {
          if (!controller.signal.aborted)
            say("未能读取默认权重，已使用本机设置。");
        }
      if (controller.signal.aborted) return;
      const saved =
        z
          .record(z.string(), z.number().min(1).max(100))
          .safeParse(JSON.parse(localStorage.getItem(key) || "{}")).data ?? {};
      adjust(
        Object.fromEntries(
          members.map((n) => [
            n,
            (remote ? saved[n] : initial[n]) ?? initial[n] ?? defaults[n] ?? 50,
          ]),
        ),
      );
      wait(false);
    }
    void load().catch((e) => {
      wait(false);
      say(failure(e));
    });
    return () => controller.abort();
  }, [members, c, remote, initial, key]);
  async function submit(leave: (done: () => void) => void) {
    lock(true);
    say("");
    try {
      if (remote) {
        const saved: Scores = JSON.parse(localStorage.getItem(key) || "{}");
        let count = 0;
        for (const n of members) {
          try {
            await service(
              c,
              "/characters/" + encodeURIComponent(slug(n)) + "/weight",
              { active: values[n] },
              undefined,
              "PUT",
            );
            saved[n] = values[n];
            count++;
          } catch {
            continue;
          }
        }
        localStorage.setItem(key, JSON.stringify(saved));
        if (count !== members.length)
          throw Error(
            "只保存了 " + count + "/" + members.length + " 位成员，请稍后重试",
          );
      }
      await save(values);
      leave(close);
    } catch (e) {
      say(failure(e));
      lock(false);
    }
  }
  return (
    <Sheet
      title="发言权重"
      icon="weights"
      close={() => {
        if (!saving) close();
      }}
      buttons={(leave) => (
        <>
          <button
            className={ui.dark}
            disabled={loading || saving}
            onClick={() => void submit(leave)}
          >
            {saving ? "保存中…" : "保存权重"}
          </button>
          <button disabled={saving} onClick={() => leave(close)}>
            跳过
          </button>
        </>
      )}
    >
      <div className="weightPicker">
        <p>共 {members.length} 位成员 · 只影响「加权模式」</p>
        <p>
          数值越高，她在「加权模式」里越容易开口；1 = 几乎不主动，100 =
          非常爱说话。
        </p>
        {loading ? (
          "正在读取角色权重…"
        ) : (
          <section>
            {members.map((n) => (
              <label key={n}>
                <img src={avatar(n)} alt="" />
                <span>{n}</span>
                <input
                  type="range"
                  min={1}
                  max={100}
                  disabled={saving}
                  aria-label={n + "的发言权重"}
                  value={values[n] ?? 50}
                  onChange={(e) => adjust({ ...values, [n]: +e.target.value })}
                />
                <b>{values[n] ?? 50}</b>
              </label>
            ))}
          </section>
        )}
        {note && <p role="alert">{note}</p>}
        {!remote && !c.custom && <p>未配置内置服务，权重仅保存在本机。</p>}
      </div>
    </Sheet>
  );
}
