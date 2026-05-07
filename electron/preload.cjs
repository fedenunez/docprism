const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApi", {
  notifyRendererReady: () => ipcRenderer.send("renderer:ready"),
  openMarkdownFile: () => ipcRenderer.invoke("file:openDialog"),
  readFile: (filePath) => ipcRenderer.invoke("file:read", filePath),
  loadTree: (rootPath) => ipcRenderer.invoke("path:tree", rootPath),
  addComment: (comment) => ipcRenderer.invoke("comments:add", comment),
  listComments: (sourcePath) => ipcRenderer.invoke("comments:list", sourcePath),
  clearComments: (sourcePath) => ipcRenderer.invoke("comments:clear", sourcePath),
  updateComment: (sourcePath, commentId, updates) =>
    ipcRenderer.invoke("comments:update", sourcePath, commentId, updates),
  deleteComment: (sourcePath, commentId) =>
    ipcRenderer.invoke("comments:delete", sourcePath, commentId),
  clearExportBundles: () => ipcRenderer.invoke("comments:clearExports"),
  exportComments: (sourcePath) => ipcRenderer.invoke("comments:export", sourcePath),
  copyCommentsMarkdown: (sourcePath) => ipcRenderer.invoke("comments:copyMarkdown", sourcePath),
  openPath: (targetPath) => ipcRenderer.invoke("shell:openPath", targetPath),
  watchFile: (filePath) => ipcRenderer.invoke("file:watch", filePath),
  unwatchFile: (id) => ipcRenderer.invoke("file:unwatch", id),
  listFileCommits: (filePath) => ipcRenderer.invoke("git:listCommits", filePath),
  getFileAtCommit: (filePath, commitHash) =>
    ipcRenderer.invoke("git:fileAtCommit", filePath, commitHash),
  onFileChanged: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on("file:changed", handler);
    return () => ipcRenderer.removeListener("file:changed", handler);
  },
  onFileDeleted: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on("file:deleted", handler);
    return () => ipcRenderer.removeListener("file:deleted", handler);
  },
  onMenuAction: (cb) => {
    const handler = (_, action) => cb(action);
    ipcRenderer.on("menu:action", handler);
    return () => ipcRenderer.removeListener("menu:action", handler);
  },
  onPathSelected: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on("path:selected", handler);
    return () => ipcRenderer.removeListener("path:selected", handler);
  },
  print: () => ipcRenderer.invoke("print:print"),
  savePdf: () => ipcRenderer.invoke("print:pdf"),
  notifyFileLoaded: () => ipcRenderer.send("renderer:file-loaded"),
  notifyRenderComplete: () => ipcRenderer.send("renderer:render-complete")
});
