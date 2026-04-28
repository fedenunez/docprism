import { describe, expect, it } from "vitest";
import { shouldRefreshFromFileEvent } from "./liveUpdate.js";

describe("shouldRefreshFromFileEvent", () => {
  it("returns true for the same file path", () => {
    expect(shouldRefreshFromFileEvent("/tmp/file.md", "/tmp/file.md")).toBe(true);
  });

  it("returns false for other files", () => {
    expect(shouldRefreshFromFileEvent("/tmp/a.md", "/tmp/b.md")).toBe(false);
  });

  it("returns false for missing paths", () => {
    expect(shouldRefreshFromFileEvent("", "/tmp/a.md")).toBe(false);
    expect(shouldRefreshFromFileEvent("/tmp/a.md", "")).toBe(false);
  });
});
