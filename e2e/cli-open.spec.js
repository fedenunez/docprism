import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { _electron as electron } from "playwright";

test("startup argument opens a directory and shows the markdown tree", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "markdownview-cli-e2e-"));
  const docsDir = path.join(tempDir, "docs");
  const markdownPath = path.join(docsDir, "guide.md");
  await fs.mkdir(docsDir);
  await fs.writeFile(markdownPath, "# CLI Directory Open\n", "utf8");

  const app = await electron.launch({
    args: [".", tempDir],
    cwd: process.cwd(),
    env: process.env
  });

  try {
    const page = await app.firstWindow();
    await expect(page.getByText("CLI Directory Open")).toBeVisible();
    await expect(page.getByRole("button", { name: /docs/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "guide.md" })).toBeVisible();
  } finally {
    await app.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
