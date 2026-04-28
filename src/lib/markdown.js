import { marked } from "marked";
import hljs from "highlight.js";
import DOMPurify from "dompurify";

const renderer = new marked.Renderer();

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

// For use inside double-quoted HTML attribute values — also escapes " itself.
function escapeAttr(value) {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

function renderMermaidSource(source) {
  return `<div class="diagram-frame diagram-loading" data-diagram-kind="mermaid" data-diagram-source="${escapeAttr(source)}"><div class="diagram-status">Rendering Mermaid diagram...</div><div class="mermaid mermaid-source">${escapeHtml(source)}</div></div>`;
}

function renderPlantUmlPlaceholder(source) {
  return `<div class="diagram-frame diagram-error" data-diagram-kind="plantuml" data-diagram-source="${escapeAttr(source)}"><div class="diagram-status">PlantUML remote rendering is disabled. Source is preserved for future local rendering support.</div></div>`;
}

renderer.code = ({ text, lang }) => {
  const normalized = (lang || "").toLowerCase();
  if (normalized === "mermaid") {
    return renderMermaidSource(text);
  }
  if (normalized === "plantuml" || normalized === "puml") {
    return renderPlantUmlPlaceholder(text);
  }

  if (normalized && hljs.getLanguage(normalized)) {
    const highlighted = hljs.highlight(text, { language: normalized }).value;
    return `<pre><code class="hljs language-${normalized}">${highlighted}</code></pre>`;
  }
  const highlighted = hljs.highlightAuto(text).value;
  return `<pre><code class="hljs">${highlighted}</code></pre>`;
};

marked.setOptions({
  gfm: true,
  breaks: true,
  renderer
});

export function renderMarkdown(markdown, windowObject = window) {
  const html = marked.parse(markdown);
  return DOMPurify(windowObject).sanitize(html);
}

export function detectDocumentType(filePath) {
  if (/\.(md|markdown)$/i.test(filePath)) return "markdown";
  if (/\.(mmd|mermaid)$/i.test(filePath)) return "mermaid";
  if (/\.(puml|plantuml)$/i.test(filePath)) return "plantuml";
  if (/\.svg$/i.test(filePath)) return "svg";
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(filePath)) return "image";
  return "text";
}

export function toFileUrl(filePath) {
  const normalized = filePath.replaceAll("\\", "/");
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return encodeURI(`file://${prefixed}`);
}

export function renderDocument(filePath, content, windowObject = window) {
  const documentType = detectDocumentType(filePath);

  if (documentType === "markdown") {
    return { kind: "html", documentType, html: renderMarkdown(content, windowObject) };
  }

  if (documentType === "mermaid") {
    return {
      kind: "html",
      documentType,
      html: DOMPurify(windowObject).sanitize(renderMermaidSource(content))
    };
  }

  if (documentType === "plantuml") {
    return {
      kind: "html",
      documentType,
      html: DOMPurify(windowObject).sanitize(renderPlantUmlPlaceholder())
    };
  }

  if (documentType === "svg") {
    return {
      kind: "html",
      documentType,
      html: DOMPurify(windowObject).sanitize(`<div class="diagram-frame">${content}</div>`)
    };
  }

  if (documentType === "image") {
    return {
      kind: "html",
      documentType,
      html: DOMPurify(windowObject).sanitize(
        `<div class="diagram-frame"><img class="asset-image" alt="${filePath}" src="${toFileUrl(filePath)}" /></div>`
      )
    };
  }

  const escaped = hljs.highlightAuto(content).value;
  return {
    kind: "html",
    documentType,
    html: DOMPurify(windowObject).sanitize(`<pre><code class="hljs">${escaped}</code></pre>`)
  };
}
