import icons from "./icons.json";
export function SettingsIcon({ tab }: { tab: number }) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      strokeWidth={3.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[tab].map(({ d, fill }) => (
        <path
          key={d}
          d={d}
          stroke={fill ? "none" : "currentColor"}
          fill={fill ? "currentColor" : "none"}
        />
      ))}
    </svg>
  );
}
export function Switch({
  value,
  set,
  labels = ["开启", "关闭"],
  disabled = false,
}: {
  value: number;
  set: (index: number) => void;
  labels?: string[];
  disabled?: boolean;
}) {
  return (
    <div className="segmented">
      <i
        hidden={value < 0}
        style={{
          width: 100 / labels.length + "%",
          transform: `translateX(${value * 100}%)`,
        }}
      />
      {labels.map((label, i) => (
        <button
          key={label}
          disabled={disabled}
          aria-pressed={i === value}
          onClick={() => set(i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
