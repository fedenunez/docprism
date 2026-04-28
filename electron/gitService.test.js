import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
import { simpleGit } from "simple-git";

const require = createRequire(import.meta.url);
const { listCommitsForFile, getFileAtCommit } = require("./gitService.cjs");

const tempDirs = [];

async function setupGitRepo() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mdv-git-test-"));
  tempDirs.push(root);
  const filePath = path.join(root, "doc.md");
  const git = simpleGit(root);
  await git.init();
  await git.addConfig("user.name", "Test User");
  await git.addConfig("user.email", "test@example.com");

  await fs.writeFile(filePath, "# v1\n");
  await git.add("doc.md");
  await git.commit("v1");

  await fs.writeFile(filePath, "# v2\n");
  await git.add("doc.md");
  await git.commit("v2");
  return { filePath };
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("git service", () => {
  it("lists commits for a file", async () => {
    const { filePath } = await setupGitRepo();
    const commits = await listCommitsForFile(filePath);
    expect(commits.length).toBeGreaterThanOrEqual(2);
    expect(commits[0].message).toBe("v2");
  });

  it("loads file content from a commit", async () => {
    const { filePath } = await setupGitRepo();
    const commits = await listCommitsForFile(filePath);
    const oldest = commits[commits.length - 1];
    const content = await getFileAtCommit(filePath, oldest.hash);
    expect(content).toContain("# v1");
  });
});
