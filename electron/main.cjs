const path = require("node:path");
const fs = require("node:fs/promises");
const chokidar = require("chokidar");
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, shell } = require("electron");
const { listCommitsForFile, getFileAtCommit } = require("../shared/services/gitService.cjs");
const { buildTree, statPath } = require("../shared/services/pathService.cjs");
const {
  addComment,
  clearComments,
  clearExportBundles,
  deleteComment,
  exportComments,
  listComments,
  updateComment
} = require("../shared/services/commentService.cjs");

const watchers = new Map();
const rendererReady = new Set();
const pendingOpenSelections = new Map();
const allowedRoots = new Set();
let watcherIdCounter = 1;

function e2eLog(message) {
  const logPath = process.env.MARKDOWNVIEW_E2E_LOG_PATH;
  if (!logPath) {
    return;
  }
  fs.appendFile(logPath, `${message}\n`).catch(() => {});
}

if (process.platform === "linux") {
  app.commandLine.appendSwitch("no-sandbox");
  app.commandLine.appendSwitch("disable-setuid-sandbox");
}

function isAppUrl(url) {
  try {
    const parsed = new URL(url);
    if (process.env.VITE_DEV_SERVER_URL) {
      return parsed.origin === new URL(process.env.VITE_DEV_SERVER_URL).origin;
    }
    return parsed.protocol === "file:" && parsed.pathname.endsWith("/dist/index.html");
  } catch {
    return false;
  }
}

function assertTrustedSender(event) {
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  if (!isAppUrl(senderUrl)) {
    throw new Error("Blocked IPC from untrusted origin");
  }
}

function normalizePath(targetPath) {
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    throw new Error("path is required");
  }
  return path.resolve(targetPath);
}

function registerAllowedPath(payload) {
  if (!payload?.path) return payload;
  allowedRoots.add(normalizePath(payload.path));
  return payload;
}

function isPathAllowed(targetPath) {
  const resolved = normalizePath(targetPath);
  for (const root of allowedRoots) {
    const relative = path.relative(root, resolved);
    if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
      return true;
    }
  }
  return false;
}

function assertAllowedPath(targetPath) {
  const resolved = normalizePath(targetPath);
  if (!isPathAllowed(resolved)) {
    throw new Error("path is outside the selected file or folder");
  }
  return resolved;
}

function secureHandle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    assertTrustedSender(event);
    return handler(event, ...args);
  });
}

function canOpenExternally(url) {
  try {
    const parsed = new URL(url);
    return ["https:", "http:", "mailto:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function showAbout(win) {
  return dialog.showMessageBox(win, {
    type: "info",
    title: "About MarkdownView",
    message: "MarkdownView",
    detail:
      "Desktop Markdown viewer with Mermaid, PlantUML, syntax highlighting, diff mode, and live reload."
  });
}

async function showOpenMarkdownDialog() {
  if (process.env.MARKDOWNVIEW_E2E_OPEN_FILE) {
    e2eLog(`showOpenMarkdownDialog:${process.env.MARKDOWNVIEW_E2E_OPEN_FILE}`);
    return registerAllowedPath(await statPath(process.env.MARKDOWNVIEW_E2E_OPEN_FILE));
  }
  const result = await dialog.showOpenDialog({
    properties: ["openFile", "openDirectory"],
    filters: [
      {
        name: "Documentation",
        extensions: ["md", "markdown", "mmd", "mermaid", "puml", "plantuml", "svg", "png", "jpg", "jpeg", "gif", "webp", "bmp"]
      }
    ]
  });
  if (result.canceled || !result.filePaths[0]) {
    return null;
  }
  return registerAllowedPath(await statPath(result.filePaths[0]));
}

function dispatchSelectedPath(win, payload) {
  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    e2eLog("dispatchSelectedPath:window-destroyed");
    return;
  }
  const webContentsId = win.webContents.id;
  if (rendererReady.has(webContentsId)) {
    e2eLog(`dispatchSelectedPath:sent:${payload.path}:${payload.type}`);
    win.webContents.send("path:selected", payload);
  } else {
    e2eLog(`dispatchSelectedPath:queued:${payload.path}:${payload.type}`);
    pendingOpenSelections.set(webContentsId, payload);
  }
}

function sendMenuAction(win, action) {
  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    return;
  }
  win.webContents.send("menu:action", action);
}

function buildAppMenu(win) {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { label: "About MarkdownView", click: () => showAbout(win) },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" }
            ]
          }
        ]
      : []),
    {
      label: "File",
      submenu: [
        {
          label: "Open File or Folder",
          accelerator: "CmdOrCtrl+O",
          click: async () => {
            const selectedPath = await showOpenMarkdownDialog();
            if (selectedPath) {
              dispatchSelectedPath(win, selectedPath);
            }
          }
        },
        { type: "separator" },
        {
          label: "Export Comments",
          accelerator: "CmdOrCtrl+Shift+E",
          click: () => sendMenuAction(win, "comments-export")
        },
        {
          label: "Clear Comments For This File",
          click: () => sendMenuAction(win, "comments-clear-file")
        },
        ...(isMac ? [] : [{ type: "separator" }, { role: "quit" }])
      ]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [
        {
          label: "Preview",
          accelerator: "CmdOrCtrl+1",
          click: () => sendMenuAction(win, "view-preview")
        },
        {
          label: "Split Diff View",
          accelerator: "CmdOrCtrl+2",
          click: () => sendMenuAction(win, "view-diff")
        },
        { type: "separator" },
        {
          label: "Toggle Developer Tools",
          accelerator: "F12",
          click: () => win.webContents.toggleDevTools()
        }
      ]
    },
    ...(!isMac
      ? [
          {
            label: "Help",
            submenu: [{ label: "About MarkdownView", click: () => showAbout(win) }]
          }
        ]
      : [])
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  buildAppMenu(win);
  win.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (canOpenExternally(url)) {
      shell.openExternal(url);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (canOpenExternally(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
  const webContentsId = win.webContents.id;
  win.on("closed", () => {
    rendererReady.delete(webContentsId);
    pendingOpenSelections.delete(webContentsId);
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
  return win;
}

secureHandle("file:openDialog", async () => {
  return showOpenMarkdownDialog();
});

ipcMain.on("renderer:ready", (event) => {
  assertTrustedSender(event);
  const webContentsId = event.sender.id;
  e2eLog(`renderer:ready:${webContentsId}`);
  rendererReady.add(webContentsId);
  const pendingSelection = pendingOpenSelections.get(webContentsId);
  if (pendingSelection) {
    e2eLog(`renderer:ready:flush:${pendingSelection.path}:${pendingSelection.type}`);
    event.sender.send("path:selected", pendingSelection);
    pendingOpenSelections.delete(webContentsId);
  }
});

secureHandle("file:read", async (_, filePath) => fs.readFile(assertAllowedPath(filePath), "utf8"));
secureHandle("path:tree", async (_, rootPath) => buildTree(assertAllowedPath(rootPath)));
secureHandle("comments:add", async (_, comment) => {
  assertAllowedPath(comment?.sourcePath);
  return addComment(comment);
});
secureHandle("comments:list", async (_, sourcePath) => listComments(assertAllowedPath(sourcePath)));
secureHandle("comments:clear", async (_, sourcePath) => clearComments(assertAllowedPath(sourcePath)));
secureHandle("comments:update", async (_, sourcePath, commentId, updates) =>
  updateComment(assertAllowedPath(sourcePath), commentId, updates)
);
secureHandle("comments:delete", async (_, sourcePath, commentId) =>
  deleteComment(assertAllowedPath(sourcePath), commentId)
);
secureHandle("comments:clearExports", async () => clearExportBundles());
secureHandle("comments:export", async (_, sourcePath) => {
  const exported = await exportComments({ sourcePath: assertAllowedPath(sourcePath) });
  clipboard.writeText(exported.markdownPath);
  return exported;
});
secureHandle("comments:copyMarkdown", async (_, sourcePath) => {
  const exported = await exportComments({ sourcePath: assertAllowedPath(sourcePath) });
  clipboard.writeText(exported.markdown);
  return exported;
});
secureHandle("shell:openPath", async (_, targetPath) => shell.openPath(assertAllowedPath(targetPath)));

secureHandle("file:watch", async (event, filePath) => {
  const watchedPath = assertAllowedPath(filePath);
  const id = watcherIdCounter++;
  const watcher = chokidar.watch(watchedPath, { ignoreInitial: true });
  watcher.on("change", () => {
    event.sender.send("file:changed", { id, filePath: watchedPath });
  });
  watcher.on("unlink", () => {
    event.sender.send("file:deleted", { id, filePath: watchedPath });
  });
  watchers.set(id, watcher);
  return id;
});

secureHandle("file:unwatch", async (_, id) => {
  const watcher = watchers.get(id);
  if (watcher) {
    await watcher.close();
    watchers.delete(id);
  }
});

secureHandle("git:listCommits", async (_, filePath) => listCommitsForFile(assertAllowedPath(filePath)));

secureHandle("git:fileAtCommit", async (_, filePath, commitHash) =>
  getFileAtCommit(assertAllowedPath(filePath), commitHash)
);

app.whenReady().then(() => {
  const win = createWindow();
  const startupTarget = process.argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((arg) => arg && !arg.startsWith("-"))
    .at(-1);
  if (startupTarget) {
    statPath(path.resolve(startupTarget))
      .then((payload) => dispatchSelectedPath(win, registerAllowedPath(payload)))
      .catch(() => {});
  }
});

app.on("window-all-closed", async () => {
  for (const watcher of watchers.values()) {
    await watcher.close();
  }
  watchers.clear();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
