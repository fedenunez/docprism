const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { WebSocketServer } = require("ws");
const { init: initWs } = require("./ws.cjs");

const rootDir = path.resolve(process.argv[2] || ".");
const port = parseInt(process.env.PORT || "3456", 10);

const app = express();
app.use(express.json());

// CORS for Vite dev server
app.use((_req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (_req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// API routes
const filesRouter = express.Router();
const commentsRouter = express.Router();
const gitRouter = express.Router();

require("./routes/files.cjs").init(filesRouter, rootDir);
require("./routes/comments.cjs").init(commentsRouter, rootDir);
require("./routes/git.cjs").init(gitRouter, rootDir);

app.use("/api", filesRouter);
app.use("/api", commentsRouter);
app.use("/api", gitRouter);

// Expose the configured root directory so the web client auto-loads it
app.get("/api/root", (_req, res) => {
  res.json({ path: rootDir });
});

// Serve static dist/ in production web mode
const distDir = path.join(__dirname, "..", "dist");
app.use(express.static(distDir));
// Serve index.html as fallback for SPA client-side routing
app.get("/{*path}", (_req, res, next) => {
  res.sendFile(path.join(distDir, "index.html"), (error) => {
    if (error) next();
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
initWs(wss);

server.listen(port, () => {
  console.log(`MarkdownView server listening on http://localhost:${port}`);
  console.log(`Root directory: ${rootDir}`);
});
