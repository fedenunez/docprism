// HTTP + WebSocket implementation of window.desktopApi for web mode.
// Replaces electron/preload.cjs when running in the browser.
// Electron injects its own bridge via preload.cjs — skip if already present.
if (typeof window !== "undefined" && window.desktopApi) {
  // already injected by Electron contextBridge
} else if (typeof navigator !== "undefined" && navigator.userAgent?.includes("Electron")) {
  // running in Electron but preload failed to inject (unlikely)
} else {

const API_BASE = "/api";
let ws = null;
let wsReconnectTimer = null;

function connectWs() {
  if (ws && ws.readyState === WebSocket.OPEN) return;
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${protocol}//${location.host}/ws`);

  ws.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }

    if (msg.type === "file:changed" && window._onFileChanged) {
      window._onFileChanged({ filePath: msg.filePath });
    }
    if (msg.type === "file:deleted" && window._onFileDeleted) {
      window._onFileDeleted({ filePath: msg.filePath });
    }
    if (msg.type === "watch:assigned" && window._onWatchAssigned) {
      window._onWatchAssigned(msg.id);
    }
  };

  ws.onclose = () => {
    if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
    wsReconnectTimer = setTimeout(connectWs, 3000);
  };
}

async function api(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  if (!res.ok) throw new Error(await res.text());
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

window.desktopApi = {
  notifyRendererReady: () => {
    connectWs();
  },

  readFile: (filePath) => api(`/files/read?path=${encodeURIComponent(filePath)}`),

  loadTree: (rootPath) => api(`/files/tree?path=${encodeURIComponent(rootPath)}`),

  addComment: (comment) =>
    api("/comments/add", { method: "POST", body: JSON.stringify(comment) }),

  listComments: (sourcePath) =>
    api(`/comments/list?path=${encodeURIComponent(sourcePath)}`),

  clearComments: (sourcePath) =>
    api("/comments/clear", { method: "POST", body: JSON.stringify({ sourcePath }) }),

  updateComment: (sourcePath, commentId, updates) =>
    api("/comments/update", {
      method: "PUT",
      body: JSON.stringify({ sourcePath, commentId, updates })
    }),

  deleteComment: (sourcePath, commentId) =>
    api(`/comments/delete?path=${encodeURIComponent(sourcePath)}&id=${encodeURIComponent(commentId)}`, { method: "DELETE" }),

  clearExportBundles: () =>
    api("/comments/clearExports", { method: "POST" }),

  exportComments: (sourcePath) =>
    api("/comments/export", { method: "POST", body: JSON.stringify({ sourcePath }) }),

  copyCommentsMarkdown: async (sourcePath) => {
    const exported = await api("/comments/export", { method: "POST", body: JSON.stringify({ sourcePath }) });
    try {
      await navigator.clipboard.writeText(exported.markdown);
    } catch {}
    return exported;
  },

  openPath: async (targetPath) => {
    try {
      await navigator.clipboard.writeText(targetPath);
    } catch {}
  },

  openMarkdownFile: async () => {
    const readFile = async (file) => {
      if (!file) return null;
      return {
        path: file.name,
        name: file.name,
        type: "file",
        documentType: "file",
        content: await file.text(),
        external: true
      };
    };

    if (typeof window.showOpenFilePicker === "function") {
      try {
        const [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: "Documentation",
              accept: {
                "text/markdown": [".md", ".markdown", ".mmd", ".mermaid", ".puml", ".plantuml"],
                "image/svg+xml": [".svg"],
                "image/png": [".png"],
                "image/jpeg": [".jpg", ".jpeg"],
                "image/gif": [".gif"],
                "image/webp": [".webp"],
                "image/bmp": [".bmp"]
              }
            }
          ]
        });
        return readFile(await handle.getFile());
      } catch {
        return null;
      }
    }

    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".md,.markdown,.mmd,.mermaid,.puml,.plantuml,.svg,.png,.jpg,.jpeg,.gif,.webp,.bmp";
      input.style.position = "fixed";
      input.style.left = "-9999px";
      input.style.top = "0";
      input.style.width = "1px";
      input.style.height = "1px";
      input.style.opacity = "0";
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        input.remove();
        resolve(await readFile(file));
      }, { once: true });
      document.body.appendChild(input);
      input.click();
    });
  },

  watchFile: (filePath) =>
    new Promise((resolve) => {
      connectWs();
      window._onWatchAssigned = (id) => {
        window._onWatchAssigned = null;
        resolve(id);
      };
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ type: "watch", path: filePath }));
      }, { once: true });
    }),

  unwatchFile: (id) => {
    connectWs();
    ws.send(JSON.stringify({ type: "unwatch", id }));
  },

  listFileCommits: (filePath) =>
    api(`/git/commits?path=${encodeURIComponent(filePath)}`),

  getFileAtCommit: (filePath, commitHash) =>
    api(`/git/content?path=${encodeURIComponent(filePath)}&hash=${encodeURIComponent(commitHash)}`),

  onFileChanged: (cb) => {
    window._onFileChanged = cb;
    return () => { window._onFileChanged = null; };
  },

  onFileDeleted: (cb) => {
    window._onFileDeleted = cb;
    return () => { window._onFileDeleted = null; };
  },

  onMenuAction: (cb) => {
    window._onMenuAction = cb;
    return () => { window._onMenuAction = null; };
  },

  onPathSelected: (cb) => {
    window._onPathSelected = cb;
    return () => { window._onPathSelected = null; };
  },

  print: () => {
    window.print();
  },

  savePdf: () => {
    window.print();
    return null;
  },

  notifyFileLoaded: () => {},
  notifyRenderComplete: () => {}
};

// Auto-load the configured root directory once React mounts and sets up the
// onPathSelected callback. Poll every 50ms instead of a fixed timeout so it
// works regardless of mount speed.
(function autoLoad() {
  const rootPromise = fetch("/api/root").then((r) => r.json());
  function poll() {
    if (!window._onPathSelected) { setTimeout(poll, 50); return; }
    rootPromise.then((root) => {
      if (!root.path) return;
      fetch(`/api/files/stat?path=${encodeURIComponent(root.path)}`)
        .then((r) => r.json())
        .then((payload) => {
          if (payload.type) window._onPathSelected(payload);
        });
    }).catch((e) => console.error("Auto-load root failed:", e));
  }
  poll();
})();
}
