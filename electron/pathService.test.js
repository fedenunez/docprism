import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { buildTree, findFirstDocumentFile, statPath } = require("./pathService.cjs");

const tempDirs = [];

async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mdv-tree-test-"));
  tempDirs.push(root);
  await fs.mkdir(path.join(root, "docs"));
  await fs.writeFile(path.join(root, "README.md"), "# Root\n", "utf8");
  await fs.writeFile(path.join(root, "docs", "guide.md"), "# Guide\n", "utf8");
  await fs.writeFile(path.join(root, "notes.txt"), "skip\n", "utf8");
  return root;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("path service", () => {
  it("builds a supported documentation directory tree", async () => {
    const root = await createFixture();
    const tree = await buildTree(root);
    expect(tree.type).toBe("directory");
    expect(tree.children.map((child) => child.name)).toEqual(["docs", "README.md"]);
  });

  it("finds the first supported document file in a tree", async () => {
    const root = await createFixture();
    const tree = await buildTree(root);
    expect(findFirstDocumentFile(tree)).toContain(".md");
  });

  it("reports file and directory path types", async () => {
    const root = await createFixture();
    const fileInfo = await statPath(path.join(root, "README.md"));
    const dirInfo = await statPath(root);
    expect(fileInfo.type).toBe("file");
    expect(dirInfo.type).toBe("directory");
  });
});
