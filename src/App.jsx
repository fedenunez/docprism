import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import mermaid from "mermaid";
import DOMPurify from "dompurify";
import ReactDiffViewer from "react-diff-viewer-continued";
import { detectDocumentType, renderDocument } from "./lib/markdown.js";
import { shouldRefreshFromFileEvent } from "./lib/liveUpdate.js";
import { attachDiagramZoom } from "./lib/zoom.js";

const WORKING = "WORKING";
const MERMAID_RENDER_TIMEOUT_MS = 30000;

// Module-level SVG cache: source text → rendered SVG outerHTML.
// Persists across file navigation; cleared only on app restart.
const diagramSvgCache = new Map();

// Semaphore: limit concurrent mermaid.run() calls to avoid overwhelming
// the mermaid singleton (which uses a global ID counter and shared DOM).
function createSemaphore(max) {
  let active = 0;
  const queue = [];
  return {
    acquire() {
      return new Promise((resolve) => {
        if (active < max) { active++; resolve(); return; }
        queue.push(() => { active++; resolve(); });
      });
    },
    release() {
      active = Math.max(0, active - 1);
      if (queue.length > 0) queue.shift()();
    }
  };
}
// Shared render semaphore: serialize diagram renders. Mermaid is a singleton
// with global ID counter and shared DOM — concurrent renders interfere and
// cause spurious failures. Retry works because it runs alone.
const diagramRenderSemaphore = createSemaphore(1);

mermaid.initialize({
  startOnLoad: false,
  // "antiscript" strips <script> tags from labels (the real XSS vector) while
  // allowing parentheses, special characters, and HTML entities that legitimate
  // diagrams use. "strict" is too aggressive — it rejects '!' and '()' in labels.
  securityLevel: "antiscript",
  theme: "default"
});


function e2eLog(message) {
  if (window.__DOCPRISM_E2E__) {
    console.info(message);
  }
}

async function loadRevision(filePath, revision, workingContent) {
  if (revision === WORKING) return workingContent;
  return window.desktopApi.getFileAtCommit(filePath, revision);
}

function collectExpandablePaths(tree, paths = new Set()) {
  if (tree?.type === "directory") {
    paths.add(tree.path);
    for (const child of tree.children) {
      collectExpandablePaths(child, paths);
    }
  }
  return paths;
}

function findFirstMarkdown(tree) {
  if (!tree) return null;
  if (tree.type === "file") return tree.path;
  for (const child of tree.children) {
    const match = findFirstMarkdown(child);
    if (match) return match;
  }
  return null;
}

function estimateLineRange(content, selectedText) {
  const index = content.indexOf(selectedText);
  if (index === -1) return {};
  const before = content.slice(0, index);
  const lineStart = before.split(/\r?\n/).length;
  const lineEnd = lineStart + selectedText.split(/\r?\n/).length - 1;
  return { lineStart, lineEnd };
}

function toSvgDataUrl(label) {
  const escaped = String(label || "Visual selection")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="100%" height="100%" fill="#f8fafc"/><rect x="24" y="24" width="912" height="492" fill="none" stroke="#2563eb" stroke-width="4"/><text x="48" y="82" font-family="Arial, sans-serif" font-size="28" fill="#1f2937">${escaped}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

function canDiffDocument(filePath) {
  const type = detectDocumentType(filePath);
  return type !== "image";
}

function formatCommentTimestamp(value) {
  if (!value) return "Unknown time";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function commentTitle(comment) {
  if (comment.anchorType === "text") {
    const start = comment.anchor?.lineStart;
    const end = comment.anchor?.lineEnd;
    if (start && end && start !== end) return `Lines ${start}-${end}`;
    if (start) return `Line ${start}`;
    return "Text comment";
  }
  return "Visual comment";
}

function renderVisualPreview(screenshotDataUrl) {
  if (!screenshotDataUrl) return null;
  // New format: raw SVG markup. Render inline through DOMPurify.
  if (screenshotDataUrl.startsWith("<svg")) {
    return (
      <div
        className="visual-preview"
        dangerouslySetInnerHTML={{
          __html: DOMPurify.sanitize(screenshotDataUrl)
        }}
      />
    );
  }
  // Old format: data:image/svg+xml,... data URL (fallback <img> works but won't load external fonts).
  if (screenshotDataUrl.startsWith("data:")) {
    return <img alt="Selected visual region" src={screenshotDataUrl} />;
  }
  return null;
}

function commentTop(comment, index) {
  const lineStart = comment.anchorType === "text" ? comment.anchor?.lineStart : null;
  return lineStart ? Math.max(12, lineStart * 24) : 18 + index * 48;
}

function attachCommentMarkers(previewNode, comments, selectedCommentId, onSelect) {
  for (const el of previewNode.querySelectorAll(".comment-highlight")) {
    const parent = el.parentNode;
    if (parent) {
      parent.replaceChild(document.createTextNode(el.textContent), el);
      parent.normalize();
    }
  }

  const targets = comments
    .filter((c) => c.anchorType === "text" && c.anchor?.selectedText)
    .map((c) => ({
      id: c.id,
      text: c.anchor.selectedText,
      lineStart: c.anchor.lineStart,
      comment: c.comment,
      active: c.id === selectedCommentId
    }));

  if (targets.length === 0) return;

  const remaining = new Set(targets.map((t) => t.id));
  const positions = [];

  const walker = document.createTreeWalker(previewNode, NodeFilter.SHOW_TEXT);
  let lineCount = 0;

  while (walker.nextNode() && remaining.size > 0) {
    const node = walker.currentNode;
    const text = node.textContent;
    lineCount += (text.match(/\n/g) || []).length;

    for (const target of targets) {
      if (!remaining.has(target.id)) continue;
      const idx = text.indexOf(target.text);
      if (idx === -1) continue;

      if (target.lineStart && Math.abs(lineCount - target.lineStart) > 3) continue;

      remaining.delete(target.id);
      positions.push({ node, idx, target });
      break;
    }
  }

  for (let i = positions.length - 1; i >= 0; i--) {
    const { node, idx, target } = positions[i];
    if (!node.isConnected) continue;
    const range = document.createRange();
    try { range.setStart(node, idx); } catch { continue; }
    try { range.setEnd(node, idx + target.text.length); } catch { continue; }
    const marker = document.createElement("span");
    marker.className = "comment-highlight";
    if (target.active) marker.classList.add("active");
    marker.dataset.commentId = target.id;
    marker.title = target.comment;
    marker.addEventListener("click", (event) => {
      event.stopPropagation();
      onSelect(target.id);
    });
    try {
      range.surroundContents(marker);
    } catch {
      /* sibling node was modified by a prior surroundContents */
    }
  }
}

function CommentMargin({ comments, selectedCommentId, onSelect }) {
  if (comments.length === 0) {
    return <aside className="comment-margin" aria-label="Comments" />;
  }

  return (
    <aside className="comment-margin" aria-label="Comments">
      {comments.map((comment, index) => (
        <button
          key={comment.id}
          type="button"
          className={selectedCommentId === comment.id ? "comment-bubble active" : "comment-bubble"}
          style={{ top: `${commentTop(comment, index)}px` }}
          title={`${commentTitle(comment)}: ${comment.comment}`}
          onClick={() => onSelect(comment.id)}
        >
          {index + 1}
        </button>
      ))}
    </aside>
  );
}

function CommentDetails({ comment, draft, editing, onClose, onEdit, onDraftChange, onSave, onDelete }) {
  if (!comment) return null;

  return (
    <section className="comment-detail-popover" aria-label="Comment details">
      <div className="comment-detail-header">
        <strong>{commentTitle(comment)}</strong>
        <button type="button" onClick={onClose} aria-label="Close comment details">
          ×
        </button>
      </div>
      <dl className="comment-metadata">
        <div>
          <dt>Created</dt>
          <dd>{formatCommentTimestamp(comment.createdAt)}</dd>
        </div>
        <div>
          <dt>Updated</dt>
          <dd>{formatCommentTimestamp(comment.updatedAt)}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>{comment.sourceVersion || "working-tree"}</dd>
        </div>
        <div>
          <dt>Pane</dt>
          <dd>{comment.pane || "preview"}</dd>
        </div>
      </dl>
      {comment.anchorType === "text" ? (
        <blockquote>{comment.anchor?.selectedText || "No selected text recorded."}</blockquote>
      ) : (
        renderVisualPreview(comment.anchor?.screenshotDataUrl)
      )}
      {editing ? (
        <label>
          Edit comment
          <textarea
            aria-label="Edit comment"
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
          />
        </label>
      ) : (
        <p className="comment-detail-text">{comment.comment}</p>
      )}
      <div className="comment-actions">
        {editing ? (
          <>
            <button type="button" onClick={onSave}>Save</button>
            <button type="button" onClick={onEdit}>Cancel</button>
          </>
        ) : (
          <>
            <button type="button" onClick={onEdit}>Edit</button>
            <button type="button" onClick={onDelete}>Remove</button>
          </>
        )}
      </div>
    </section>
  );
}

function TreeNode({ node, expandedPaths, selectedFilePath, onToggle, onSelect, depth = 0 }) {
  if (node.type === "file") {
    return (
      <div className="tree-node tree-file">
        <button
          className={selectedFilePath === node.path ? "tree-label active" : "tree-label"}
          style={{ "--tree-depth": depth }}
          onClick={() => onSelect(node.path)}
        >
          <span className="tree-label-icon">
            <svg viewBox="0 0 16 16" fill="currentColor" width="14" height="14">
              <path d="M2 3.5A1.5 1.5 0 0 1 3.5 2h3l1.5 2H12a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 12 13H3.5A1.5 1.5 0 0 1 2 11.5Z"/>
            </svg>
          </span>
          {node.name}
        </button>
      </div>
    );
  }

  const expanded = expandedPaths.has(node.path);
  return (
    <div className="tree-node tree-directory">
      <button
        className="tree-branch"
        style={{ "--tree-depth": depth }}
        onClick={() => onToggle(node.path)}
      >
        <span className="tree-caret">{expanded ? "\u25BE" : "\u25B8"}</span>
        <span className="tree-label-icon">
          {expanded ? (
            <svg viewBox="0 0 16 16" fill="currentColor" width="14" height="14">
              <path d="M1.75 3A.75.75 0 0 0 1 3.75v8.5c0 .414.336.75.75.75h12.5a.75.75 0 0 0 .75-.75v3.5a.75.75 0 0 1-.75.75H1.75a.75.75 0 0 1-.75-.75V3.75Z"/>
              <path d="M14 6v3.25a.75.75 0 0 1-.75.75H1.75a.75.75 0 0 1-.75-.75V6h13Z"/>
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" fill="currentColor" width="14" height="14">
              <path d="M1.75 3A.75.75 0 0 0 1 3.75v8.5c0 .414.336.75.75.75h12.5a.75.75 0 0 0 .75-.75V3.75a.75.75 0 0 0-.75-.75H1.75Z"/>
            </svg>
          )}
        </span>
        <span>{node.name}</span>
      </button>
      {expanded ? (
        <div className="tree-children">
          {node.children.map((child) => (
            <TreeNode
              key={child.path}
              node={child}
              expandedPaths={expandedPaths}
              selectedFilePath={selectedFilePath}
              onToggle={onToggle}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function App() {
  const [filePath, setFilePath] = useState("");
  const [browserOpen, setBrowserOpen] = useState(false);
  const [content, setContent] = useState("");
  const [documentType, setDocumentType] = useState("markdown");
  const [mode, setMode] = useState("preview");
  const [watcherId, setWatcherId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rootPath, setRootPath] = useState("");
  const [tree, setTree] = useState(null);
  const [expandedPaths, setExpandedPaths] = useState(() => new Set());
  const [commits, setCommits] = useState([]);
  const [leftRevision, setLeftRevision] = useState(WORKING);
  const [rightRevision, setRightRevision] = useState(WORKING);
  const [leftContent, setLeftContent] = useState("");
  const [rightContent, setRightContent] = useState("");
  const [status, setStatus] = useState("Open a Markdown file.");
  const [comments, setComments] = useState([]);
  const [selectedCommentId, setSelectedCommentId] = useState(null);
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [editingCommentText, setEditingCommentText] = useState("");
  const [commentTarget, setCommentTarget] = useState(null);
  const [commentText, setCommentText] = useState("");
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  function showToast(message) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => { setToast(null); toastTimer.current = null; }, 4000);
  }
  const previewRef = useRef(null);
  const rendered = useMemo(() => renderDocument(filePath, content), [filePath, content]);
  const previewHtml = useMemo(() => ({ __html: rendered.html }), [rendered.html]);
  const selectedComment = comments.find((comment) => comment.id === selectedCommentId) || null;

  async function refreshCurrentFile(targetPath) {
    try {
      const updated = await window.desktopApi.readFile(targetPath);
      setContent(updated);
    } catch (error) {
      setStatus(`Read failed: ${error.message}`);
    }
  }

  async function refreshComments(targetPath = filePath) {
    if (!targetPath) {
      setComments([]);
      setSelectedCommentId(null);
      return;
    }
    const nextComments = await window.desktopApi.listComments(targetPath);
    setComments(nextComments);
    setSelectedCommentId((currentId) =>
      nextComments.some((comment) => comment.id === currentId) ? currentId : null
    );
  }

  async function loadFile(targetPath) {
    try {
      setBrowserOpen(false);
      e2eLog(`loadFile:start:${targetPath}`);
      if (watcherId !== null) {
        await window.desktopApi.unwatchFile(watcherId);
        setWatcherId(null);
      }

      setFilePath(targetPath);
      const nextContent = await window.desktopApi.readFile(targetPath);
      setContent(nextContent);
      setDocumentType(detectDocumentType(targetPath));
      await refreshComments(targetPath);
      const id = await window.desktopApi.watchFile(targetPath);
      setWatcherId(id);

      const history = await window.desktopApi.listFileCommits(targetPath);
      setCommits(history);
      setLeftRevision(history[1]?.hash || WORKING);
      setRightRevision(WORKING);
      setCommentTarget(null);
      setCommentText("");
      setEditingCommentId(null);
      setEditingCommentText("");
      setStatus(`Loaded ${targetPath}`);
      window.desktopApi.notifyFileLoaded();
      e2eLog(`loadFile:done:${targetPath}`);
    } catch (error) {
      setStatus(`Open failed: ${error.message}`);
      e2eLog(`loadFile:error:${error.message}`);
    }
  }

  async function loadBrowserFile(target) {
    const targetPath = target?.path || target?.name || "";
    try {
      setBrowserOpen(true);
      e2eLog(`loadBrowserFile:start:${targetPath}`);
      if (watcherId !== null) {
        await window.desktopApi.unwatchFile(watcherId);
        setWatcherId(null);
      }

      setFilePath(targetPath);
      setContent(target?.content || "");
      setDocumentType(detectDocumentType(targetPath));
      setTree(null);
      setRootPath("");
      setExpandedPaths(new Set());
      setCommits([]);
      setLeftRevision(WORKING);
      setRightRevision(WORKING);
      setComments([]);
      setSelectedCommentId(null);
      setCommentTarget(null);
      setCommentText("");
      setEditingCommentId(null);
      setEditingCommentText("");
      setStatus(`Opened local file ${targetPath}. Comments and diff are unavailable in browser mode.`);
      e2eLog(`loadBrowserFile:done:${targetPath}`);
    } catch (error) {
      setStatus(`Open failed: ${error.message}`);
      showToast(`Open failed: ${error.message}`);
      e2eLog(`loadBrowserFile:error:${error.message}`);
    }
  }

  async function loadPath(target) {
    if (!target) return;
    if (target.content != null) {
      await loadBrowserFile(target);
      return;
    }
    if (target.type === "directory") {
      if (watcherId !== null) {
        await window.desktopApi.unwatchFile(watcherId);
        setWatcherId(null);
      }
      const nextTree = await window.desktopApi.loadTree(target.path);
      setRootPath(target.path);
      setTree(nextTree);
      setExpandedPaths(collectExpandablePaths(nextTree));
      setSidebarOpen(true);
      const firstDocument = findFirstMarkdown(nextTree);
      if (firstDocument) {
        await loadFile(firstDocument);
        setStatus(`Loaded ${firstDocument}`);
      } else {
        setContent("");
        setFilePath("");
        setCommits([]);
        setComments([]);
        setSelectedCommentId(null);
        setStatus(`No supported documentation files found in ${target.path}`);
      }
      return;
    }

    setRootPath(pathDirname(target.path));
    setTree(null);
    await loadFile(target.path);
  }

  async function openTarget() {
    try {
      const selected = await window.desktopApi.openMarkdownFile();
      if (!selected) {
        setStatus("Open cancelled or file not found under server root.");
        showToast("Open cancelled or file not found under server root.");
        return;
      }
      await loadPath(selected);
    } catch (error) {
      setStatus(`Open failed: ${error.message}`);
      showToast(`Open failed: ${error.message}`);
    }
  }

  function captureTextSelection() {
    if (!filePath || browserOpen) return;
    const selection = window.getSelection?.();
    const selectedText = selection?.toString().trim();
    if (!selectedText) return;
    const range = selection.rangeCount ? selection.getRangeAt(0) : null;
    const rect = range?.getBoundingClientRect?.() || { left: 24, bottom: 56 };
    setCommentTarget({
      anchorType: "text",
      needsConfirm: true,
      position: { left: rect.left, top: rect.bottom + 8 },
      anchor: {
        selectedText,
        ...estimateLineRange(content, selectedText)
      }
    });
    setCommentText("");
  }

  function captureVisualComment(detail) {
    if (!filePath || browserOpen) return;
    setCommentTarget({
      anchorType: "visual",
      position: { left: 24, top: 72 },
      anchor: {
        // Store raw SVG markup so display can render it inline (avoids the
        // "external resources blocked in <img>" problem with Mermaid SVGs).
        screenshotDataUrl: detail.markup || "",
        source: detail.source || "",
        selection: detail.selection || {}
      }
    });
    setCommentText("");
  }

  async function saveComment() {
    if (browserOpen) {
      setStatus("Comments are unavailable for browser-opened files.");
      return;
    }
    if (!commentTarget || !commentText.trim()) return;
    try {
      await window.desktopApi.addComment({
        sourcePath: filePath,
        sourceType: documentType,
        sourceVersion: mode === "diff" ? `${leftRevision}..${rightRevision}` : "working-tree",
        pane: mode,
        anchorType: commentTarget.anchorType,
        anchor: commentTarget.anchor,
        comment: commentText
      });
      await refreshComments(filePath);
      setCommentTarget(null);
      setCommentText("");
      setStatus("Comment saved.");
    } catch (error) {
      setStatus(`Comment failed: ${error.message}`);
    }
  }

  async function exportReviewComments() {
    if (!filePath || browserOpen) return;
    try {
      const exported = await window.desktopApi.exportComments(filePath);
      setStatus(`Comments exported to ${exported.markdownPath}`);
      showToast(`✓ Path copied to clipboard: ${exported.markdownPath}`);
    } catch (error) {
      setStatus(`Export failed: ${error.message}`);
      showToast(`Export failed: ${error.message}`);
    }
  }

  async function handlePrint() {
    if (typeof window.desktopApi.print === "function") {
      await window.desktopApi.print();
    } else {
      window.print();
    }
  }

  async function handleSavePdf() {
    if (typeof window.desktopApi.savePdf === "function") {
      const savedPath = await window.desktopApi.savePdf();
      if (savedPath) {
        showToast(`✓ PDF saved: ${savedPath}`);
        setStatus(`PDF saved to ${savedPath}`);
      }
    } else {
      window.print();
    }
  }

  async function clearReviewComments() {
    if (!filePath || browserOpen) return;
    try {
      await window.desktopApi.clearComments(filePath);
      await refreshComments(filePath);
      setStatus("Comments cleared for this file.");
      showToast("Comments cleared for this file.");
    } catch (error) {
      setStatus(`Clear failed: ${error.message}`);
      showToast(`Clear failed: ${error.message}`);
    }
  }

  function selectExistingComment(commentId) {
    const comment = comments.find((item) => item.id === commentId);
    setSelectedCommentId(commentId);
    setEditingCommentId(null);
    setEditingCommentText(comment?.comment || "");
  }

  function toggleEditExistingComment() {
    if (!selectedComment) return;
    if (editingCommentId === selectedComment.id) {
      setEditingCommentId(null);
      setEditingCommentText(selectedComment.comment);
    } else {
      setEditingCommentId(selectedComment.id);
      setEditingCommentText(selectedComment.comment);
    }
  }

  async function saveExistingComment() {
    if (browserOpen) {
      setStatus("Comments are unavailable for browser-opened files.");
      return;
    }
    if (!selectedComment) return;
    try {
      await window.desktopApi.updateComment(filePath, selectedComment.id, {
        comment: editingCommentText
      });
      await refreshComments(filePath);
      setEditingCommentId(null);
      setStatus("Comment updated.");
    } catch (error) {
      setStatus(`Update failed: ${error.message}`);
    }
  }

  async function deleteExistingComment() {
    if (browserOpen) {
      setStatus("Comments are unavailable for browser-opened files.");
      return;
    }
    if (!selectedComment) return;
    try {
      await window.desktopApi.deleteComment(filePath, selectedComment.id);
      await refreshComments(filePath);
      setSelectedCommentId(null);
      setEditingCommentId(null);
      setStatus("Comment removed.");
    } catch (error) {
      setStatus(`Remove failed: ${error.message}`);
    }
  }

  useLayoutEffect(() => {
    return () => {
      if (watcherId !== null) {
        window.desktopApi.unwatchFile(watcherId);
      }
    };
  }, [watcherId]);

  useEffect(() => {
    const unsubscribeOpen = window.desktopApi.onPathSelected((selectedPath) => {
      loadPath(selectedPath);
    });
    const unsubscribe = window.desktopApi.onMenuAction((action) => {
      if (action === "view-preview") {
        setMode("preview");
      } else if (action === "view-diff") {
        setMode("diff");
      } else if (action === "comments-export") {
        exportReviewComments();
      } else if (action === "comments-clear-file") {
        clearReviewComments();
      }
    });
    window.desktopApi.notifyRendererReady();
    return () => {
      unsubscribeOpen();
      unsubscribe();
    };
  }, [filePath]);

  useEffect(() => {
    if (browserOpen) return undefined;
    const unsubscribeChanged = window.desktopApi.onFileChanged(async ({ filePath: changedPath }) => {
      if (!shouldRefreshFromFileEvent(filePath, changedPath)) return;
      await refreshCurrentFile(changedPath);
      setStatus(`Live update: ${changedPath}`);
    });
    const unsubscribeDeleted = window.desktopApi.onFileDeleted(({ filePath: deletedPath }) => {
      if (!shouldRefreshFromFileEvent(filePath, deletedPath)) return;
      setStatus("File was deleted from disk.");
    });
    return () => {
      unsubscribeChanged();
      unsubscribeDeleted();
    };
  }, [filePath, browserOpen]);

  useEffect(() => {
    if (!previewRef.current) return undefined;
    let cleanupZoom = () => {};
    let active = true;
    const previewNode = previewRef.current;
    const renderTimers = new Set();
    const clearRenderTimer = (timerId) => {
      window.clearTimeout(timerId);
      renderTimers.delete(timerId);
    };
    const STUCK_TIMEOUT_MS = 45000;

    function ensureRawToggle(frame, source) {
      if (frame.querySelector(".diagram-raw-toggle")) return;
      const src = source ?? frame.querySelector(".mermaid-source")?.textContent ?? frame.dataset.diagramSource ?? "";
      const rawPre = document.createElement("pre");
      rawPre.className = "diagram-raw-source";
      rawPre.hidden = true;
      const rawCode = document.createElement("code");
      rawCode.textContent = src;
      rawPre.appendChild(rawCode);
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "diagram-raw-toggle";
      toggleBtn.dataset.rawToggle = "true";
      toggleBtn.textContent = "Raw";
      frame.appendChild(rawPre);
      frame.appendChild(toggleBtn);
    }

    const showMermaidError = (frame, message) => {
      // Capture source before replaceChildren() wipes .mermaid-source
      const source = frame.querySelector(".mermaid-source")?.textContent || frame.dataset.diagramSource || "";
      console.error("Diagram render failed:", message, "kind:", frame.dataset.diagramKind);
      frame.classList.remove("diagram-loading");
      frame.classList.add("diagram-error");
      delete frame.dataset.loadingStart;
      frame.dataset.mermaidState = "error";
      frame.replaceChildren();
      const statusNode = document.createElement("div");
      statusNode.className = "diagram-status";
      statusNode.textContent = `Mermaid render failed: ${message}`;
      const retryButton = document.createElement("button");
      retryButton.type = "button";
      retryButton.className = "diagram-retry";
      retryButton.dataset.mermaidRetry = "true";
      retryButton.textContent = "Retry";
      frame.append(statusNode, retryButton);
      ensureRawToggle(frame, source);
      // Re-attach zoom so error frames also get a Raw button in the control bar
      cleanupZoom = attachDiagramZoom(previewNode);
    };
    // Registry of diagram renderers keyed by data-diagram-kind.
    // To add a new renderer: implement renderFn(source) → SVG string,
    // then add an entry here. The cache, semaphore, and retry UI are shared.
    const diagramRenderers = {
      mermaid: async (source, renderNode) => {
        const renderId = `docprism-mmd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const result = await Promise.race([
          mermaid.render(renderId, source),
          new Promise((_, reject) => {
            const id = window.setTimeout(
              () => reject(new Error("timed out. Click Retry to try again.")),
              MERMAID_RENDER_TIMEOUT_MS
            );
            renderTimers.add(id);
            renderNode._timeoutId = id;
          })
        ]);
        clearRenderTimer(renderNode._timeoutId);
        renderNode.innerHTML = result.svg;
        const svg = renderNode.querySelector("svg");
        if (!svg) throw new Error("Mermaid did not produce SVG output");
        return svg;
      }
      // plantuml: async (source, renderNode) => { /* local JAR via IPC */ }
    };

    const renderDiagramFrame = async (frame, source, kind) => {
      if (frame.dataset.mermaidState === "rendering" || frame.dataset.mermaidState === "rendered") {
        return;
      }
      const renderer = diagramRenderers[kind];
      if (!renderer) return; // no renderer registered for this kind yet

      // Cache hit: insert cached SVG immediately, skip the renderer entirely.
      const cacheKey = `${kind}:${source}`;
      const cached = diagramSvgCache.get(cacheKey);
      if (cached) {
        frame.classList.remove("diagram-loading", "diagram-error");
        delete frame.dataset.loadingStart;
        frame.dataset.mermaidState = "rendered";
        const tmp = document.createElement("div");
        tmp.innerHTML = cached;
        const svgNode = tmp.firstElementChild;
        if (svgNode) {
          frame.replaceChildren(svgNode);
          ensureRawToggle(frame, source);
          return;
        }
      }

      frame.dataset.mermaidState = "rendering";
      frame.classList.add("diagram-loading");
      frame.classList.remove("diagram-error");
      const renderNode = document.createElement("div");
      renderNode.className = `mermaid mermaid-source`;
      renderNode.textContent = source;
      frame.appendChild(renderNode);

      await diagramRenderSemaphore.acquire();
      try {
        // If the frame got detached from the DOM (e.g. React replaced innerHTML),
        // skip rendering. We do NOT check `!active` here — even if the effect was
        // cleaned up (StrictMode dev double-mount, or effect re-run), the DOM
        // still has the frame and a successful render is useful.
        if (!frame.isConnected) return;
        // Set loadingStart only after acquiring the semaphore — otherwise the
        // stuckCheck would fire for diagrams still waiting in the queue.
        frame.dataset.loadingStart = Date.now();
        const svgNode = await renderer(source, renderNode);
        if (!frame.isConnected) return;
        frame.classList.remove("diagram-loading", "diagram-error");
        delete frame.dataset.loadingStart;
        frame.dataset.mermaidState = "rendered";
        diagramSvgCache.set(cacheKey, svgNode.outerHTML);
        frame.replaceChildren(svgNode);
        ensureRawToggle(frame, source);
      } catch (error) {
        if (!frame.isConnected) return;
        console.error("Diagram render exception:", error.message, "kind:", kind);
        delete frame.dataset.loadingStart;
        frame.dataset.mermaidState = "error";
        showMermaidError(frame, error.message);
      } finally {
        diagramRenderSemaphore.release();
      }
    };
    const render = async () => {
      // Dispatch each diagram frame to the registered renderer for its kind,
      // but skip frames that are already rendering or rendered.
      const diagramFrames = [...previewNode.querySelectorAll(".diagram-frame[data-diagram-kind]")];
      const jobs = diagramFrames.map((frame) => {
        const state = frame.dataset.mermaidState;
        if (state === "rendering" || state === "rendered") return Promise.resolve();
        const kind = frame.dataset.diagramKind;
        // Prefer .mermaid-source textContent (no HTML attr escaping issues)
        // over data-diagram-source (attribute, may be truncated if source has quotes).
        const source = frame.querySelector(".mermaid-source")?.textContent ||
          frame.dataset.diagramSource || "";
        if (!source) return Promise.resolve();
        return renderDiagramFrame(frame, source, kind);
      });
      await Promise.allSettled(jobs);
      // Always attach zoom — even if the effect was cleaned up (StrictMode dev
      // double-mount), the rendered DOM is still useful and needs controls.
      cleanupZoom = attachDiagramZoom(previewNode);
      if (active) window.desktopApi.notifyRenderComplete();
    };
    let observerRenderQueued = false;
    const observer = new MutationObserver((mutations) => {
      // Only schedule render if a new .diagram-frame[data-diagram-kind] was
      // added to the DOM (e.g. after Markdown re-render). Ignore mutations
      // from our own renderDiagramFrame which appends .mermaid-source divs.
      const hasNewDiagram = mutations.some((mutation) =>
        [...mutation.addedNodes].some((node) =>
          node.nodeType === 1 && (
            node.matches?.(".diagram-frame[data-diagram-kind]") ||
            node.querySelector?.(".diagram-frame[data-diagram-kind]")
          )
        )
      );
      if (!hasNewDiagram) return;
      if (observerRenderQueued) return;
      observerRenderQueued = true;
      requestAnimationFrame(() => {
        observerRenderQueued = false;
        render();
      });
    });
    const visualCommentHandler = (event) => captureVisualComment(event.detail || {});
    const clickHandler = async (event) => {
      const retryButton = event.target.closest("[data-mermaid-retry]");
      if (retryButton) {
        const frame = retryButton.closest(".diagram-frame");
        const kind = frame?.dataset.diagramKind;
        const source = frame?.querySelector(".diagram-raw-source code")?.textContent ||
          frame?.dataset.diagramSource || "";
        if (!frame || !kind || !source) return;
        cleanupZoom();
        cleanupZoom = () => {};
        frame.replaceChildren();
        frame.dataset.mermaidState = "";
        delete frame.dataset.loadingStart;
        frame.classList.remove("diagram-error");
        const statusNode = document.createElement("div");
        statusNode.className = "diagram-status";
        statusNode.textContent = "Rendering diagram...";
        frame.appendChild(statusNode);
        await renderDiagramFrame(frame, source, kind);
        if (active) {
          cleanupZoom = attachDiagramZoom(previewNode);
        }
        return;
      }
      const rawToggle = event.target.closest("[data-raw-toggle]");
      if (rawToggle) {
        const frame = rawToggle.closest(".diagram-frame");
        if (!frame) return;
        const rawSource = frame.querySelector(".diagram-raw-source");
        if (!rawSource) return;
        const wasShowingRaw = !rawSource.hidden;
        rawSource.hidden = wasShowingRaw;
        rawToggle.textContent = wasShowingRaw ? "Raw" : "Diagram";
        for (const child of frame.children) {
          if (child !== rawSource && child !== rawToggle) {
            child.hidden = !wasShowingRaw;
          }
        }
        if (wasShowingRaw) {
          cleanupZoom = attachDiagramZoom(previewNode);
        }
        return;
      }
    };
    const stuckCheck = setInterval(() => {
      if (!active) return;
      const now = Date.now();
      const stuckFrames = previewNode.querySelectorAll(".diagram-frame.diagram-loading[data-loading-start]");
      stuckFrames.forEach((frame) => {
        const start = parseInt(frame.dataset.loadingStart, 10);
        if (!start || now - start < STUCK_TIMEOUT_MS) return;
        console.error("Diagram render stuck:", frame.dataset.diagramKind, "after", now - start, "ms");
        showMermaidError(frame, "Rendering timed out after " + Math.round((now - start) / 1000) + "s");
      });
    }, 5000);
    previewNode.addEventListener("viewer:visual-comment", visualCommentHandler);
    previewNode.addEventListener("click", clickHandler);
    observer.observe(previewNode, { childList: true });
    render();

    return () => {
      active = false;
      clearInterval(stuckCheck);
      // Don't cancel render timers — let them fire so mermaid timeout rejects
      // properly. Otherwise mermaid.run() hangs forever, blocking the semaphore.
      // The catch block guards against state changes via `if (!active)`.
      observer.disconnect();
      previewNode.removeEventListener("viewer:visual-comment", visualCommentHandler);
      previewNode.removeEventListener("click", clickHandler);
      cleanupZoom();
    };
    // Deps: only re-render diagrams when the rendered HTML changes or mode flips.
    // leftRevision/rightRevision change during loadFile() AFTER setContent, which
    // would tear down mid-flight diagram renders and restart them in a bad state.
  }, [rendered.html, mode]);

  // Rebuild inline comment markers when comments or selection changes
  useEffect(() => {
    if (!previewRef.current) return;
    attachCommentMarkers(previewRef.current, comments, selectedCommentId, selectExistingComment);
  }, [rendered.html, comments, selectedCommentId]);

  useEffect(() => {
    if (browserOpen) {
      setCommits([]);
      setLeftContent("");
      setRightContent("");
      return undefined;
    }
    let cancelled = false;
    const refresh = async () => {
      if (!filePath) return;
      const [left, right] = await Promise.all([
        loadRevision(filePath, leftRevision, content),
        loadRevision(filePath, rightRevision, content)
      ]);
      if (!cancelled) {
        setLeftContent(left);
        setRightContent(right);
      }
    };
    refresh();
    return () => {
      cancelled = true;
    };
  }, [filePath, content, leftRevision, rightRevision, browserOpen]);

  return (
    <div className="app">
      <header className="toolbar">
        <button onClick={openTarget}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 2H12a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 12 13H3.5A1.5 1.5 0 0 1 2 11.5Z"/>
          </svg>
          Open
        </button>
        <div className="toolbar-divider" />
        <button onClick={() => setSidebarOpen((value) => !value)} disabled={!tree}>
          {sidebarOpen ? (
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="3" width="12" height="10" rx="1.5"/>
              <path d="M9 3v10"/>
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="3" width="12" height="10" rx="1.5"/>
            </svg>
          )}
          Sidebar
        </button>
        <div className="toolbar-divider" />
        <button onClick={() => setMode("preview")} className={mode === "preview" ? "active" : ""}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="3" width="12" height="10" rx="1.5"/>
            <circle cx="8" cy="8" r="2"/>
          </svg>
          Preview
        </button>
        <button onClick={() => setMode("diff")} className={mode === "diff" ? "active" : ""} disabled={browserOpen}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 8h6M8 5v6"/>
          </svg>
          Diff
        </button>
        <div className="toolbar-divider" />
        <button onClick={exportReviewComments} disabled={!filePath || browserOpen}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 10.5v2a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 3 12.5v-6A1.5 1.5 0 0 1 4.5 5h1.5"/>
            <path d="M8 3h4.5v4.5"/>
            <path d="m7.5 8 4.5-4.5"/>
          </svg>
          Export
        </button>
        <button onClick={clearReviewComments} disabled={!filePath || browserOpen}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 4h10M6 4V2.5A.5.5 0 0 1 6.5 2h3a.5.5 0 0 1 .5.5V4"/>
            <path d="M5 4v8.5A1.5 1.5 0 0 0 6.5 14h3a1.5 1.5 0 0 0 1.5-1.5V4"/>
          </svg>
          Clear
        </button>
        <div className="toolbar-divider" />
        <button onClick={handlePrint} disabled={!filePath && !browserOpen}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 6V3.5A1.5 1.5 0 0 1 5.5 2h5A1.5 1.5 0 0 1 12 3.5V6"/>
            <rect x="3" y="6" width="10" height="5" rx="1.5"/>
            <path d="M5 11h6"/>
          </svg>
          Print
        </button>
        <button onClick={handleSavePdf} disabled={!filePath && !browserOpen}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 1.5v10a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-10Z"/>
            <path d="M5.5 1.5h5v4a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5v-4Z"/>
            <path d="M2.5 8.5h11"/>
          </svg>
          PDF
        </button>
        <span className="status">{status}</span>
      </header>
      {toast ? <div className="toast">{toast}</div> : null}
      <div className={sidebarOpen && tree ? "workspace with-sidebar" : "workspace"}>
        {sidebarOpen && tree ? (
          <aside className="sidebar">
            <div className="sidebar-header">{rootPath}</div>
            <div className="tree-view">
              <TreeNode
                node={tree}
                expandedPaths={expandedPaths}
                selectedFilePath={filePath}
                onToggle={(targetPath) =>
                  setExpandedPaths((current) => {
                    const next = new Set(current);
                    if (next.has(targetPath)) next.delete(targetPath);
                    else next.add(targetPath);
                    return next;
                  })
                }
                onSelect={(targetPath) => loadFile(targetPath)}
              />
            </div>
          </aside>
        ) : null}
        <div className="review-surface">
          {mode === "preview" ? (
            <main
              className="preview"
              ref={previewRef}
              onMouseUp={captureTextSelection}
              dangerouslySetInnerHTML={previewHtml}
            />
          ) : (
            <main className="diff-mode" onMouseUp={captureTextSelection}>
              <div className="selectors">
                <label>
                  Left
                  <select value={leftRevision} onChange={(e) => setLeftRevision(e.target.value)}>
                    <option value={WORKING}>Working Tree</option>
                    {commits.map((commit) => (
                      <option key={commit.hash} value={commit.hash}>
                        {commit.hash.slice(0, 8)} {commit.message}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Right
                  <select value={rightRevision} onChange={(e) => setRightRevision(e.target.value)}>
                    <option value={WORKING}>Working Tree</option>
                    {commits.map((commit) => (
                      <option key={commit.hash} value={commit.hash}>
                        {commit.hash.slice(0, 8)} {commit.message}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <ReactDiffViewer
                oldValue={leftContent}
                newValue={rightContent}
                splitView
                useDarkTheme={false}
                leftTitle={leftRevision === WORKING ? "Working Tree" : leftRevision.slice(0, 8)}
                rightTitle={rightRevision === WORKING ? "Working Tree" : rightRevision.slice(0, 8)}
              />
            </main>
          )}
          <CommentMargin
            comments={comments}
            selectedCommentId={selectedCommentId}
            onSelect={selectExistingComment}
          />
          <CommentDetails
            comment={selectedComment}
            draft={editingCommentText}
            editing={editingCommentId === selectedComment?.id}
            onClose={() => {
              setSelectedCommentId(null);
              setEditingCommentId(null);
            }}
            onEdit={toggleEditExistingComment}
            onDraftChange={setEditingCommentText}
            onSave={saveExistingComment}
            onDelete={deleteExistingComment}
          />
        </div>
        {commentTarget ? (
          <div
            className="comment-popover"
            style={{
              left: `${Math.max(16, commentTarget.position?.left || 24)}px`,
              top: `${Math.max(56, commentTarget.position?.top || 72)}px`
            }}
          >
            <div className="comment-popover-title">
              {commentTarget.anchorType === "text" ? "Text comment" : "Visual comment"}
            </div>
            {commentTarget.anchorType === "text" ? (
              <blockquote>{commentTarget.anchor.selectedText}</blockquote>
            ) : (
              renderVisualPreview(commentTarget.anchor.screenshotDataUrl)
            )}
            {commentTarget.needsConfirm ? (
              <div className="comment-actions">
                <button
                  type="button"
                  onClick={() => setCommentTarget((target) => ({ ...target, needsConfirm: false }))}
                >
                  Add comment
                </button>
                <button type="button" onClick={() => setCommentTarget(null)}>
                  Cancel
                </button>
              </div>
            ) : (
              <>
                <label>
                  Comment
                  <textarea
                    aria-label="Comment"
                    value={commentText}
                    onChange={(event) => setCommentText(event.target.value)}
                  />
                </label>
                <div className="comment-actions">
                  <button type="button" onClick={saveComment}>
                    Save comment
                  </button>
                  <button type="button" onClick={() => setCommentTarget(null)}>
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function pathDirname(filePath) {
  const idx = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return idx === -1 ? "" : filePath.slice(0, idx);
}
