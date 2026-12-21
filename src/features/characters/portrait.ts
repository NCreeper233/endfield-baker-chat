import crops from "../../avatar-crops.json";
export const ratios: Record<string, number> = {
  明河: 375 / 303,
  祀: 375 / 303,
  卡契尔: 386 / 281,
  聂菲斯: 1,
  阿达希尔: 1,
};
export function originalPortrait(name: string) {
  if (name === "阿莱克琉斯")
    return { width: "100%", height: "100%", left: 0, top: 0, transform: "none", objectPosition: "center" };
}

export function listPortrait(name: string) {
  const preset = crops[name as keyof typeof crops]?.list;
  if (!preset) return originalPortrait(name);
  const ratio = ratios[name] ?? 386 / 303;
  const size = (ratio === 1 ? 1.1 : 1.3) * preset.zoom;
  return {
    position: "absolute" as const,
    transform: "none",
    width: size * 100 + "%",
    height: ratio * size * 100 + "%",
    left: 40 * (1 - size) + preset.x + "%",
    top: 45 * (1 - size) + 15 * size * (1 - ratio) + preset.y + "%",
  };
}
