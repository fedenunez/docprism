// Load the HTTP+WS desktopApi bridge for web mode.
// In Electron mode the bridge is injected by preload.cjs first,
// so http-bridge.js skips itself — see the guard at the top.
import "./http-bridge.js";
