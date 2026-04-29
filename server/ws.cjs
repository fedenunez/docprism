const path = require("node:path");
const chokidar = require("chokidar");

function init(wss) {
  const watchers = new Map();
  let watcherIdCounter = 1;

  wss.on("connection", (ws) => {
    const clientWatchers = new Set();

    ws.on("message", (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }

      if (msg.type === "watch") {
        const id = watcherIdCounter++;
        const watcher = chokidar.watch(msg.path, { ignoreInitial: true });
        watcher.on("change", () => {
          try { ws.send(JSON.stringify({ type: "file:changed", id, filePath: msg.path })); } catch {}
        });
        watcher.on("unlink", () => {
          try { ws.send(JSON.stringify({ type: "file:deleted", id, filePath: msg.path })); } catch {}
        });
        watchers.set(id, watcher);
        clientWatchers.add(id);
        try { ws.send(JSON.stringify({ type: "watch:assigned", id })); } catch {}
      }

      if (msg.type === "unwatch") {
        const watcher = watchers.get(msg.id);
        if (watcher) {
          watcher.close();
          watchers.delete(msg.id);
          clientWatchers.delete(msg.id);
        }
      }
    });

    ws.on("close", () => {
      for (const id of clientWatchers) {
        const watcher = watchers.get(id);
        if (watcher) {
          watcher.close();
          watchers.delete(id);
        }
      }
      clientWatchers.clear();
    });
  });
}

module.exports = { init };
