const { spawn } = require("node:child_process");
const path = require("node:path");
const electronPath = require("electron");
const waitOn = require("wait-on");

const root = path.join(__dirname, "..");
const devServerUrl = "http://127.0.0.1:5173";
const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
const electronArgs = ["--no-sandbox", "--disable-setuid-sandbox", ".", ...process.argv.slice(2)];
const children = new Set();
let shuttingDown = false;

function start(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: "inherit",
    ...options
  });
  children.add(child);
  child.on("exit", () => children.delete(child));
  return child;
}

function stopAll(signal = "SIGTERM") {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
}

process.on("SIGINT", () => stopAll("SIGINT"));
process.on("SIGTERM", () => stopAll("SIGTERM"));

async function main() {
  const vite = start(process.execPath, [viteBin]);
  vite.on("exit", (code, signal) => {
    if (!shuttingDown) {
      stopAll();
      process.exit(code || (signal ? 1 : 0));
    }
  });

  await waitOn({ resources: ["tcp:5173"] });

  const electron = start(electronPath, electronArgs, {
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: devServerUrl
    }
  });
  electron.on("exit", (code, signal) => {
    if (!shuttingDown) {
      stopAll();
      process.exit(code || (signal ? 1 : 0));
    }
  });
}

main().catch((error) => {
  console.error(error);
  stopAll();
  process.exit(1);
});
