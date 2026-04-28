import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { _electron as electron } from "playwright";

test("menu Open loads the selected markdown file end to end", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "markdownview-e2e-"));
  const markdownPath = path.join(tempDir, "sample.md");
  const logPath = path.join(tempDir, "e2e.log");
  await fs.writeFile(
    markdownPath,
    ["# Menu Open Works", "", "```mermaid", "graph TD; A-->B;", "```", ""].join("\n"),
    "utf8"
  );

  const app = await electron.launch({
    args: ["."],
    cwd: process.cwd(),
    env: {
      ...process.env,
      MARKDOWNVIEW_E2E_OPEN_FILE: markdownPath,
      MARKDOWNVIEW_E2E_LOG_PATH: logPath
    }
  });

  try {
    const page = await app.firstWindow();

    await app.evaluate(async ({ Menu }) => {
      const menu = Menu.getApplicationMenu();
      const fileMenu = menu.items.find((item) => item.label === "File");
      const openItem = fileMenu.submenu.items.find((item) => item.label === "Open File or Folder");
      await openItem.click();
    });

    await expect(page.getByText("Menu Open Works")).toBeVisible();
    await expect(page.locator(".diagram-frame svg")).toHaveCount(1);
  } finally {
    try {
      const logOutput = await fs.readFile(logPath, "utf8");
      console.log(logOutput);
    } catch {}
    await app.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
