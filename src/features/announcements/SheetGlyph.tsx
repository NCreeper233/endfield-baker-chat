const drawings = {
  welcome: (
    <>
      <path d="M14 7a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4h-6a4 4 0 0 1-4-4" />
      <path d="M4 16h15m-5-5 5 5-5 5" />
    </>
  ),
  legal: (
    <>
      <rect x="6" y="3.5" width="20" height="25" rx="5" />
      <path d="M11 10h6m-6 6h10m-10 6h10" />
    </>
  ),
  expression: (
    <>
      <path d="M19 6H10a6 6 0 0 0-6 6v5a6 6 0 0 0 4 5.7V27l5-4h6a6 6 0 0 0 6-6v-4" />
      <path d="M26 3v6m-3-3h6M10 13h.1m8 0h.1M11 17a4 4 0 0 0 6 0" />
    </>
  ),
  layout: (
    <>
      <rect x="4" y="5" width="24" height="22" rx="5" />
      <path d="M10 11h12m-10 5h8m-6 5h4" />
    </>
  ),
  group: (
    <>
      <circle cx="16" cy="9.5" r="4" />
      <path d="M9 26v-2a7 7 0 0 1 14 0v2M8 7a3.5 3.5 0 0 0 0 7M24 7a3.5 3.5 0 0 1 0 7M6.5 18.5A5 5 0 0 0 3 23.3V25m22.5-6.5a5 5 0 0 1 3.5 4.8V25" />
    </>
  ),
  groupSettings: (
    <>
      <circle cx="9" cy="9.5" r="3.5" />
      <path d="M3 25v-2a6 6 0 0 1 12 0v2M15 6a3.5 3.5 0 0 1 0 7m6-4h2m5 0h2m-9 12h4" />
      <circle cx="25.5" cy="9" r="2.5" />
      <circle cx="27.5" cy="21" r="2.5" />
    </>
  ),
  weights: (
    <>
      <path d="M4 7h5m6 0h13M4 16h13m6 0h5M4 25h8m6 0h10" />
      <circle cx="12" cy="7" r="3" />
      <circle cx="20" cy="16" r="3" />
      <circle cx="15" cy="25" r="3" />
    </>
  ),
  memory: (
    <>
      <path d="M9 5h14a5 5 0 0 1 5 5v12" />
      <rect x="4" y="10" width="19" height="17" rx="4" />
      <path d="M9 16h9m-9 5h6" />
    </>
  ),
  capture: (
    <>
      <rect x="4" y="6" width="24" height="20" rx="5" />
      <circle cx="11" cy="12.5" r="2" />
      <path d="m5 23 6-4.5a2 2 0 0 1 2.5 0l2 1.5 4.5-4a2 2 0 0 1 2.7 0l5.2 4.5" />
    </>
  ),
};

export type SheetIcon = keyof typeof drawings;

export function SheetGlyph({ icon }: { icon: SheetIcon }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {drawings[icon]}
    </svg>
  );
}
