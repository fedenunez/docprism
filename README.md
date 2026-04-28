# MarkdownView

Desktop Markdown viewer and renderer for Linux, macOS, and Windows.

## Features

- Markdown preview with syntax highlighting
- Mermaid fenced block rendering
- PlantUML fenced block rendering
- Side-by-side diff view for working tree and git revisions of the same file
- Live reload when the source markdown file changes on disk
- Zoom and pan for diagrams and embedded images
- Electron packaging for AppImage, `.deb`, DMG, and NSIS installers

## Development

```bash
npm install
npm run test
npm run dev
```

## Packaging

```bash
npm run dist
```

## Notes

PlantUML rendering currently uses the public PlantUML SVG server endpoint. Mermaid rendering is local in the renderer.
