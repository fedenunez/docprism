# Repository Guidelines

## Commands

- `npm install` uses the committed `package-lock.json`; there is no alternate package manager or workspace config.
- `npm run dev` starts Vite, waits on `tcp:5173`, then launches Electron with `VITE_DEV_SERVER_URL=http://127.0.0.1:5173`; extra args are forwarded to Electron, e.g. `npm run dev -- /path/to/docs`.
- `npm run dev:web -- /path/to/docs` starts Vite dev server and Express API server (port 3456), proxying `/api` and `/ws` to Express. Open a browser at `http://localhost:5173`.
- `npm start /path/to/docs` runs the production web server (requires `npm run build` first), serving the renderer from `dist/` and the API on port 3456.
- `npm test` runs Vitest once. Focus tests with paths, for example `npm test -- src/lib/markdown.test.js shared/services/commentService.test.js`.
- `npm run test:e2e` runs `npm run build:renderer` before Playwright; it does not run the Vitest suite first.
- `npm run build` is the full local verification for renderer changes: `npm run test` then `vite build`.
- `npm run dist` runs the full build and then `electron-builder`, writing generated artifacts to `release/`.

## Architecture

 The app supports two runtimes:
  **Electron (desktop)** — `electron/main.cjs` handles menus, IPC, file watching, and startup path.
  **Web** — `server/app.cjs` Express + WebSocket server with the same API routes. The renderer is served by Vite (dev) or from `dist/` (production).
  **Bridge** — `src/api/http-bridge.js` implements `window.desktopApi` over fetch+WS for web mode.
  `src/api/index.js` auto-detects Electron vs browser and loads the correct bridge.

- Business logic (`commentService.cjs`, `gitService.cjs`, `pathService.cjs`) lives in `shared/services/` and is imported by both `electron/main.cjs` and `server/`.
- Renderer code is ESM under `src/`; `src/App.jsx` owns the main UI flow and calls helpers in `src/lib/`. The renderer never imports Electron or Node directly.
- Renderer access to Electron must stay behind `electron/preload.cjs` and `window.desktopApi`; `nodeIntegration` is disabled and `contextIsolation` is enabled.
- Supported document types are duplicated in `src/lib/markdown.js` and `shared/services/pathService.cjs`; update both when adding file extensions.
- Comments are stored beside the source file as `.<filename>.viewercomments.json`; comment exports go under the OS temp dir `docviewer-comments/` unless tests pass an explicit export root.
- PlantUML rendering is disabled by default (privacy placeholder). Mermaid rendering happens locally in the renderer.
- Separate Vite proxy in `vite.config.js` routes `/api` and `/ws` to Express (port 3456) in web dev mode.

## Tests

- Vitest includes only `src/**/*.test.{js,jsx}` and `shared/services/**/*.test.{js,jsx}` and `electron/**/*.test.{js,jsx}`; `e2e/**` is excluded by Vite config.
- `src/App.test.jsx` uses jsdom and a mocked `window.desktopApi`; Electron IPC behavior needs service tests or Playwright coverage.
- Service test files live alongside their source: `shared/services/commentService.test.js`, `shared/services/gitService.test.js`, `shared/services/pathService.test.js`.
- Playwright Electron E2E tests live in `e2e/` and are configured serially (`workers: 1`, `fullyParallel: false`).
- E2E tests rely on real Electron launch plus env hooks in `electron/main.cjs`: `MARKDOWNVIEW_E2E_OPEN_FILE` and `MARKDOWNVIEW_E2E_LOG_PATH`.

## Packaging

- The Electron app entrypoint is `electron/main.cjs`; packaged files are limited to `dist/**/*`, `electron/**/*`, `scripts/**/*`, and `package.json`.
- The web server entrypoint is `server/app.cjs`.
- `scripts/afterPack.cjs` only changes Linux packages by wrapping the executable with `--no-sandbox --disable-setuid-sandbox`; keep this in mind when touching Electron launch or packaging.
- Do not edit generated `dist/` or `release/` output by hand.

## Style

- Use two-space indentation, double quotes, and semicolons to match the existing JavaScript.
- Keep renderer modules as ES modules and Electron modules as CommonJS unless the package boundary changes deliberately.
