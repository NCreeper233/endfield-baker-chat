import { BannerAlert } from "@endfield-ui/react/game";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "@endfield-ui/react/game.css";
import "./alertCard.scss";

export function AlertCard({
  title,
  close,
  children,
  message,
  confirmLabel = "确定",
  hideCancel = false,
  danger = false,
  alternative,
  afterConfirm,
}: {
  title: string;
  close: () => void;
  children?: ReactNode;
  message?: string;
  confirmLabel?: string;
  hideCancel?: boolean;
  danger?: boolean;
  alternative?: {
    label: string;
    action: () => void;
    danger?: boolean;
    keepOpen?: boolean;
  };
  afterConfirm?: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const closing = useRef<(() => void) | null>(null);
  const findActions = useCallback((panel: HTMLDivElement | null) => {
    setActions(
      panel?.querySelector<HTMLElement>(".ef-banner-alert__actions") ?? null,
    );
  }, []);

  function leave(after?: () => void) {
    if (closing.current) return;
    closing.current = () => {
      close();
      after?.();
    };
    setOpen(false);
  }

  useEffect(() => {
    if (open) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // BannerAlert keeps its popup mounted while its 150 ms exit plays.
    const id = window.setTimeout(() => closing.current?.(), reduced ? 0 : 170);
    return () => window.clearTimeout(id);
  }, [open]);

  return (
    <BannerAlert
      ref={alternative ? findActions : undefined}
      title={title}
      description={message}
      className="bakerAlert"
      classNames={{ backdrop: "bakerAlertShade" }}
      data-danger={danger || undefined}
      data-alternative={
        alternative ? (hideCancel ? "double" : "true") : undefined
      }
      open={open}
      onOpenChange={(next) => {
        if (!next) leave();
      }}
      dismissible={false}
      keyboardCloseable
      hideCancel={hideCancel}
      showIcon={false}
      confirmText={confirmLabel}
      onConfirm={() => {
        leave(afterConfirm);
        return false;
      }}
    >
      <div className="bakerAlertHeading" aria-hidden="true">
        {title}
      </div>
      {message && <p>{message}</p>}
      {children}
      {alternative &&
        actions &&
        createPortal(
          <button
            type="button"
            className="ef-rounded-button bakerAlertAlternative"
            data-variant="default"
            data-danger={alternative.danger || undefined}
            disabled={!open}
            onClick={() =>
              alternative.keepOpen
                ? alternative.action()
                : leave(alternative.action)
            }
          >
            {alternative.label}
          </button>,
          actions,
        )}
    </BannerAlert>
  );
}
