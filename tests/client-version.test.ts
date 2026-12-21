import { describe, expect, it } from "vitest";
import {
  clientVersionNotice,
  isClientVersionDifferent,
  normalizeClientVersion,
  shouldShowClientUpdate,
} from "../src/features/announcements/clientVersion";

describe("native client version check", () => {
  it("normalizes whitespace and an optional leading v", () => {
    expect(normalizeClientVersion(" v5.0.1 ")).toBe("5.0.1");
    expect(normalizeClientVersion("5.0.1.2")).toBe("5.0.1.2");
  });
  it("prompts only when the version string differs", () => {
    expect(isClientVersionDifferent("5.0.1", "5.0.1")).toBe(false);
    expect(isClientVersionDifferent("v5.0.1", "5.0.1")).toBe(false);
    expect(isClientVersionDifferent("5.0.1", "5.0.2")).toBe(true);
    expect(isClientVersionDifferent("5.0.1", "5.0.1.1")).toBe(true);
  });
  it("uses the exact required notice wording", () => {
    expect(clientVersionNotice("5.0.1", "5.0.2.1")).toBe(
      "当前版本为5.0.1，最新版本为5.0.2.1，请及时更新",
    );
  });
  it("hides only for the snoozed version-update revision", () => {
    const state = { status: "outdated" as const, current: "5.0.1", latest: "5.0.2", revision: 2 };
    expect(shouldShowClientUpdate(state, 0)).toBe(true);
    expect(shouldShowClientUpdate(state, 2)).toBe(false);
    expect(shouldShowClientUpdate({ ...state, revision: 3 }, 2)).toBe(true);
    expect(shouldShowClientUpdate({ status: "ok" }, 0)).toBe(false);
    expect(shouldShowClientUpdate({ status: "skip" }, 0)).toBe(false);
  });
});
