import { AlertCard } from "../../shared/ui/AlertCard";

export type Confirmation = {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
};

export function ConfirmSheet({
  title,
  message,
  confirmLabel,
  close,
  accept,
  danger,
}: Confirmation & {
  close: () => void;
  accept: () => void;
}) {
  return (
    <AlertCard
      title={title}
      message={message}
      close={close}
      confirmLabel={confirmLabel}
      danger={danger}
      afterConfirm={accept}
    />
  );
}
