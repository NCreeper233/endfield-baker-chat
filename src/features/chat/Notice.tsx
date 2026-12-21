import {
  CircleAlert,
  CirclePause,
  RotateCw,
  X,
} from "lucide-react";
import "./notice.scss";

type Action = { label: string; run: () => void; disabled?: boolean };

export function ChatNotice({
  tone,
  text,
  detail,
  action,
  dismiss,
}: {
  tone: "error" | "stopped";
  text: string;
  detail?: string;
  action?: Action;
  dismiss?: () => void;
}) {
  const Icon = tone === "error" ? CircleAlert : CirclePause;
  return (
    <div className="chatNotice" data-tone={tone}>
      <Icon className="chatNoticeIcon" aria-hidden="true" />
      <div className="chatNoticeText" role="status">
        {text}
        {detail && <small>{detail}</small>}
      </div>
      {action && (
        <button
          className="chatNoticeAction"
          type="button"
          disabled={action.disabled}
          onClick={action.run}
        >
          <RotateCw aria-hidden="true" />
          {action.label}
        </button>
      )}
      {dismiss && (
        <button
          className="chatNoticeClose"
          type="button"
          onClick={dismiss}
          aria-label="关闭提示"
        >
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
