import { describe, expect, it } from "vitest";

import {
  isWordCountShortcut,
  readWordCountVisible,
  WORD_COUNT_KEY,
  writeWordCountVisible,
} from "./preference.ts";

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
};

const key = (overrides: Partial<KeyboardEvent>) => ({
  code: "KeyC",
  key: "C",
  metaKey: false,
  ctrlKey: false,
  shiftKey: true,
  altKey: false,
  ...overrides,
});

describe("word count preference", () => {
  it("shows by default and remembers a hide", () => {
    const storage = memoryStorage();
    expect(readWordCountVisible(storage)).toBe(true);
    writeWordCountVisible(storage, false);
    expect(storage.getItem(WORD_COUNT_KEY)).toBe("hidden");
    expect(readWordCountVisible(storage)).toBe(false);
    writeWordCountVisible(storage, true);
    expect(readWordCountVisible(storage)).toBe(true);
  });

  it("shows when storage is missing, junk or refused", () => {
    expect(readWordCountVisible(null)).toBe(true);
    const storage = memoryStorage();
    storage.setItem(WORD_COUNT_KEY, "maybe");
    expect(readWordCountVisible(storage)).toBe(true);
    const refusing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readWordCountVisible(refusing)).toBe(true);
    expect(() => writeWordCountVisible(refusing, false)).not.toThrow();
  });
});

describe("isWordCountShortcut", () => {
  it("matches Cmd+Shift+C and Ctrl+Shift+C", () => {
    expect(isWordCountShortcut(key({ metaKey: true }))).toBe(true);
    expect(isWordCountShortcut(key({ ctrlKey: true }))).toBe(true);
  });

  it("follows the key's position on other layouts", () => {
    expect(isWordCountShortcut(key({ metaKey: true, key: "j" }))).toBe(true);
  });

  it("ignores copy and other chords", () => {
    expect(isWordCountShortcut(key({ metaKey: true, shiftKey: false }))).toBe(false);
    expect(isWordCountShortcut(key({ metaKey: true, altKey: true }))).toBe(false);
    expect(isWordCountShortcut(key({}))).toBe(false);
    expect(isWordCountShortcut(key({ ctrlKey: true, code: "KeyV", key: "V" }))).toBe(false);
  });
});
