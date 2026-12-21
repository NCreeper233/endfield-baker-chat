import { useId, useState, type ReactNode } from "react";

export function SettingsFold({
  title,
  description,
  danger = false,
  children,
}: {
  title: string;
  description?: string;
  danger?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <div className={danger ? "settingsFold dangerFold" : "settingsFold"}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={title}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span>{title}</span>
        {description && <small>{description}</small>}
      </button>
      <div className="foldPanel" id={id} inert={!open}>
        <div className="foldContent">{children}</div>
      </div>
    </div>
  );
}
