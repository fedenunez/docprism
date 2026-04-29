const { spawn } = require("node:child_process");
const path = require("node:path");

const root = path.join(__dirname, "..");
const children = new Set();
let shuttingDown = false;

function start(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: "inherit",
    ...options
  });
  children.add(child);
  child.on("exit", (code, signal) => {
    children.delete(child);
    if (!shuttingDown) {
      stopAll();
      process.exit(code || (signal ? 1 : 0));
    }
  });
  return child;
}

function stopAll(signal = "SIGTERM") {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

process.on("SIGINT", () => stopAll("SIGINT"));
process.on("SIGTERM", () => stopAll("SIGTERM"));

const rootDir = process.argv[2] || process.cwd();

// Start Express API server with the root directory
const apiServer = start(process.execPath, [
  path.join(root, "server", "app.cjs"),
  rootDir
], {
  env: { ...process.env, PORT: "3456" }
});

// Start Vite dev server — it proxies /api/* to Express
const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
start(process.execPath, [viteBin]);
