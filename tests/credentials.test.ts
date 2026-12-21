import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearCredential,
  getCredential,
  saveCredential,
} from "../src/credentials";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("custom API credential persistence", () => {
  it("migrates a key from this session into persistent local storage", () => {
    const local = storage();
    const session = storage();
    session.setItem("key:https://example.test/v1", "sk-saved");
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    expect(getCredential("key:https://example.test/v1")).toBe("sk-saved");
    expect(local.getItem("key:https://example.test/v1")).toBe("sk-saved");
    expect(session.getItem("key:https://example.test/v1")).toBeNull();
  });
  it("reads the saved key for a later session and clears it only on request", () => {
    const local = storage();
    const session = storage();
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    saveCredential("embedding:https://example.test/v1", "vector-key");
    expect(session.getItem("embedding:https://example.test/v1")).toBeNull();
    expect(getCredential("embedding:https://example.test/v1")).toBe(
      "vector-key",
    );
    clearCredential("embedding:https://example.test/v1");
    expect(getCredential("embedding:https://example.test/v1")).toBeNull();
  });
});
