import attributes from "../../attributes.json";
import type { Config, Message, Room } from "../../domain";
import { useApp } from "../../store";
import { Bubble, Portrait, RichText } from "./MessageArt";
import { bubblePlacement, previousLine, speakerFor } from "./messageLayout";
import { messageParts, type ReplyReveal } from "./reveal";

export function portraitName(speaker: string, side: Message["side"], room: Room, config: Config) {
  const alternate = side === "mine"
    ? room.alternateAdmin ?? config.alternateAdmin
    : room.alternateOtherAdmin;
  return speaker === "管理员" && alternate ? "管理员_女" : speaker;
}

export function MessageRow({
  m,
  room,
  previous,
  arrival,
  reveal,
  exportConfig,
}: {
  m: Message;
  room: Room;
  previous: ReturnType<typeof previousLine>;
  arrival?: { at: number; streamed: boolean };
  reveal?: ReplyReveal;
  exportConfig?: Config;
}) {
  const config = useApp((x) => exportConfig ?? x.config);
  if (m.summary) return <div className="narration">{m.text}</div>;
  if (m.topic) return <div className="narration">【当前话题】{m.text}</div>;
  const speaker = speakerFor(m, room);
  const face = portraitName(speaker.name, speaker.side, room, config);
  const parts = messageParts(m, config).slice(0, reveal?.shown);
  let last = previous;
  return (
    <>
      {parts.map(({ text, centered }, i) => {
        const at =
          i === 0
            ? arrival && (!arrival.streamed || centered)
              ? arrival.at
              : undefined
            : i === (reveal?.shown ?? 0) - 1
              ? reveal?.at
              : undefined;
        if (centered) {
          last = { spacing: "cross" };
          const color = config.actionStyle === "color" || m.side === "mine"
            ? attributes[face as keyof typeof attributes] || "#888888"
            : "white";
          return (
            <div
              key={i}
              className="narration"
              data-message-part={i}
              data-entering={at !== undefined && performance.now() - at < 300}
              style={{
                color,
                opacity: color === attributes.阿莱克琉斯 ? 0.85 : undefined,
              }}
            >
              {text.trim()}
            </div>
          );
        }
        if (!text.trim() && !m.image && parts.length > 1) return null;
        const placement = bubblePlacement(last, speaker);
        last = { speaker, spacing: "normal" };
        return (
          <div
            key={i}
            className={"row " + m.side}
            data-separation={placement.separation}
            data-message-part={i}
          >
            {placement.avatar && (
              <Portrait
                name={face}
                switchAdmin={
                  !exportConfig && speaker.name === "管理员"
                    ? { room: room.id, side: speaker.side }
                    : undefined
                }
              />
            )}
            {exportConfig && m.image ? (
              <div className="exportAttachment">
                <img src={m.image} alt="" />
                {text.trim() && (
                  <Bubble>
                    <RichText text={text} />
                  </Bubble>
                )}
              </div>
            ) : (
              <Bubble enterAt={at}>
                {m.image && <img loading="lazy" src={m.image} />}
                {m.structuredReply ? text : <RichText text={text} />}
              </Bubble>
            )}
          </div>
        );
      })}
    </>
  );
}
