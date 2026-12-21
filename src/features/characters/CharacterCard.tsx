import { memo } from "react";
import { Pin, Star } from "lucide-react";
import { avatar, type Room } from "../../domain";
import { report, toggleAdminAvatar, useApp } from "../../store";
import pronouns from "../../pronouns.json";
import { RichText } from "../chat/MessageArt";
import { useGesture, type Target } from "./Actions";
import { Branch } from "./Branch";
import { listPortrait } from "./portrait";

type Props = {
  room: Room;
  conversations?: Room[];
  activeId?: string;
  opened: boolean;
  pinned: boolean;
  deleting: boolean;
  marked: string[];
  busy: boolean;
  latestByRoom: ReturnType<typeof useApp.getState>["latestByRoom"];
  menu: (target: Target, activate: boolean) => void;
  toggle: (name: string) => void;
  enter: (room: Room) => void;
  edit: (room: Room) => void;
};

export const CharacterCard = memo(function CharacterCard({
  room: r,
  conversations,
  activeId,
  opened,
  pinned,
  deleting,
  marked,
  busy,
  latestByRoom,
  menu,
  toggle,
  enter,
  edit,
}: Props) {
  const gesture = useGesture(menu);
  const group = !conversations;
  const children = conversations ?? [r];
  const portraitRoom =
    children.find((child) => child.id === activeId) ?? children[0] ?? r;
  const members = group ? r.members.slice(0, 9) : [r.name];
  return (
    <div data-expanded={opened} className="cardUnit">
      <button
        className="card"
        aria-expanded={group ? undefined : opened}
        aria-current={group && activeId === r.id}
        data-marked={group && marked.includes(r.id)}
        {...gesture(r)}
        onClick={() => {
          if (group) {
            enter(r);
            return;
          }
          toggle(r.name);
        }}
      >
        <span className="cardHighlight" aria-hidden="true" />
        <span
          className="crop"
          style={{
            gridTemplateColumns: `repeat(${Math.ceil(Math.sqrt(members.length))},1fr)`,
          }}
        >
          {members.map((name) => {
            const admin = name === "管理员";
            const alt = admin && portraitRoom.alternateOtherAdmin;
            return (
              <span
                key={name}
                className="cell"
                title={admin && !group ? "点击切换形象" : undefined}
                onClick={(e) => {
                  if (!admin || group) return;
                  e.stopPropagation();
                  void toggleAdminAvatar(portraitRoom.id, "other").catch(
                    report,
                  );
                }}
              >
                <img
                  alt=""
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  style={listPortrait(alt ? "管理员_女" : name)}
                  src={avatar(alt ? "管理员_女" : name)}
                />
              </span>
            );
          })}
        </span>
        {!children.some((c) => latestByRoom[c.id]) && (
          <span className="badge" />
        )}
        <strong>
          <span>{r.name}</span>
          {!group && pinned && (
            <Pin className="cardPin" aria-label="已置顶" fill="currentColor" />
          )}
        </strong>
        {!group && (
          <svg viewBox="0 0 260 260" aria-hidden="true" fill="none">
            <circle cx="130" cy="130" r="120" stroke="white" strokeWidth="16" />
            <path
              d="M72.5 99 L130 168 L187.5 99"
              stroke="#f0f0f0"
              strokeWidth="21.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>
      {group && (
        <button
          className="groupMore"
          aria-label="群聊设置"
          title="群聊设置"
          disabled={busy}
          onClick={() => edit(r)}
        >
          <svg viewBox="0 0 18 4" aria-hidden="true">
            {[2, 9, 16].map((cx) => (
              <circle key={cx} cx={cx} cy={2} r={1.9} />
            ))}
          </svg>
        </button>
      )}
      {!group && (
        <Branch open={opened}>
          {opened
            ? children.map((x) => (
                <button
                  className="sub"
                  data-favorite={x.favorite}
                  data-room={x.id}
                  key={x.id}
                  aria-current={!deleting && activeId === x.id}
                  data-marked={marked.includes(x.id)}
                  {...gesture(x, true)}
                  onClick={() => enter(x)}
                >
                  <i />
                  <i />
                  <img
                    className="chevron first"
                    src="./materials/deco_source_arrow.svg"
                    alt=""
                  />
                  <img
                    className="chevron second"
                    src="./materials/deco_source_arrow.svg"
                    alt=""
                  />
                  <i>
                    {x.favorite && (
                      <Star aria-label="已收藏" fill="currentColor" />
                    )}
                  </i>
                  <i />
                  <i />
                  <i />
                  <em aria-hidden="true" />
                  <span title={x.displayTitle}>
                    {x.displayTitle ||
                      (latestByRoom[x.id]?.text ? (
                        <RichText text={latestByRoom[x.id]?.text} />
                      ) : x.remote ? (
                        "点击查看历史"
                      ) : (
                        `和${pronouns[r.name as keyof typeof pronouns] || "TA"}聊聊`
                      ))}
                  </span>
                </button>
              ))
            : []}
        </Branch>
      )}
    </div>
  );
});
