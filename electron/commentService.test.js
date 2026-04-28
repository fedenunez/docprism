import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, expect, it, beforeEach, afterEach } from "vitest";

const require = createRequire(import.meta.url);
const {
  addComment,
  clearComments,
  deleteComment,
  exportComments,
  getCommentStorePath,
  listComments,
  updateComment
} = require("./commentService.cjs");

describe("commentService", () => {
  let tmpDir;
  let sourcePath;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "docviewer-comments-test-"));
    sourcePath = path.join(tmpDir, "guide.md");
    await fs.writeFile(sourcePath, "# Guide\nImportant line\n", "utf8");
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("persists text comments in a versioned sidecar file", async () => {
    const saved = await addComment({
      sourcePath,
      sourceType: "markdown",
      anchorType: "text",
      anchor: { selectedText: "Important line", lineStart: 2, lineEnd: 2 },
      comment: "This should mention the new behavior."
    });

    const comments = await listComments(sourcePath);
    const store = JSON.parse(await fs.readFile(getCommentStorePath(sourcePath), "utf8"));

    expect(saved.id).toMatch(/^comment-/);
    expect(store.schemaVersion).toBe(1);
    expect(comments).toHaveLength(1);
    expect(comments[0].anchor.selectedText).toBe("Important line");
  });

  it("exports comments as AI-oriented markdown with quotes and visual assets", async () => {
    await addComment({
      sourcePath,
      sourceType: "markdown",
      anchorType: "text",
      anchor: { selectedText: "Important line", lineStart: 2, lineEnd: 2 },
      comment: "Rewrite this."
    });
    await addComment({
      sourcePath,
      sourceType: "image",
      anchorType: "visual",
      anchor: {
        screenshotDataUrl: "data:image/png;base64,ZmFrZQ==",
        selection: { x: 1, y: 2, width: 30, height: 40 }
      },
      comment: "This visual is wrong."
    });

    const exported = await exportComments({ sourcePath, exportRoot: tmpDir });
    const markdown = await fs.readFile(exported.markdownPath, "utf8");

    expect(markdown).toContain(`# Documentation Review Comments`);
    expect(markdown).toContain(`## ${sourcePath}:2`);
    expect(markdown).toContain(`> Important line`);
    expect(markdown).toContain("Rewrite this.");
    expect(markdown).toContain("[screenshot]");
    expect(markdown).toContain("comment-assets/");
    expect(exported.assetPaths).toHaveLength(1);
  });

  it("clears stored comments for a file", async () => {
    await addComment({
      sourcePath,
      sourceType: "markdown",
      anchorType: "text",
      anchor: { selectedText: "Important line" },
      comment: "Remove later."
    });

    await clearComments(sourcePath);

    expect(await listComments(sourcePath)).toEqual([]);
  });

  it("updates and deletes a single stored comment", async () => {
    const saved = await addComment({
      sourcePath,
      sourceType: "markdown",
      anchorType: "text",
      anchor: { selectedText: "Important line" },
      comment: "Old text."
    });

    const updated = await updateComment(sourcePath, saved.id, { comment: "New text." });

    expect(updated.comment).toBe("New text.");
    expect(updated.updatedAt).toEqual(expect.any(String));

    await deleteComment(sourcePath, saved.id);

    expect(await listComments(sourcePath)).toEqual([]);
  });

  it("sanitizes visual asset names from stored comment metadata", async () => {
    const exported = await exportComments({
      sourcePath,
      exportRoot: tmpDir,
      comments: [
        {
          id: "../evil",
          createdAt: "2026/01/01:12:00",
          sourcePath,
          sourceVersion: "working-tree",
          anchorType: "visual",
          anchor: {
            screenshotDataUrl: "data:image/png;base64,ZmFrZQ==",
            selection: {}
          },
          comment: "visual"
        }
      ]
    });

    expect(exported.assetPaths).toHaveLength(1);
    expect(exported.assetPaths[0]).toContain(`${path.sep}comment-assets${path.sep}`);
    expect(path.basename(exported.assetPaths[0])).not.toContain("..");
  });
});
