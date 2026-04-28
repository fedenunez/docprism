const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs/promises");

const SCHEMA_VERSION = 1;

function getCommentStorePath(sourcePath) {
  const parsed = path.parse(sourcePath);
  return path.join(parsed.dir || ".", `.${parsed.base}.viewercomments.json`);
}

async function readStore(sourcePath) {
  const storePath = getCommentStorePath(sourcePath);
  try {
    const parsed = JSON.parse(await fs.readFile(storePath, "utf8"));
    return {
      schemaVersion: parsed.schemaVersion || SCHEMA_VERSION,
      comments: Array.isArray(parsed.comments) ? parsed.comments : []
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { schemaVersion: SCHEMA_VERSION, comments: [] };
    }
    throw error;
  }
}

async function writeStore(sourcePath, store) {
  const storePath = getCommentStorePath(sourcePath);
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  await fs.writeFile(
    storePath,
    `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, comments: store.comments }, null, 2)}\n`,
    "utf8"
  );
}

function nowIso() {
  return new Date().toISOString();
}

function createId() {
  return `comment-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function addComment(input) {
  if (!input?.sourcePath) {
    throw new Error("sourcePath is required");
  }
  if (!input?.comment?.trim()) {
    throw new Error("comment is required");
  }

  const store = await readStore(input.sourcePath);
  const timestamp = nowIso();
  const comment = {
    id: input.id || createId(),
    schemaVersion: SCHEMA_VERSION,
    createdAt: input.createdAt || timestamp,
    updatedAt: timestamp,
    sourcePath: input.sourcePath,
    sourceType: input.sourceType || "unknown",
    sourceVersion: input.sourceVersion || "working-tree",
    pane: input.pane || "preview",
    anchorType: input.anchorType,
    anchor: input.anchor || {},
    comment: input.comment.trim(),
    exportedAt: Array.isArray(input.exportedAt) ? input.exportedAt : []
  };
  store.comments.push(comment);
  await writeStore(input.sourcePath, store);
  return comment;
}

async function listComments(sourcePath) {
  return (await readStore(sourcePath)).comments;
}

async function clearComments(sourcePath) {
  await writeStore(sourcePath, { comments: [] });
}

async function updateComment(sourcePath, commentId, updates = {}) {
  const store = await readStore(sourcePath);
  const index = store.comments.findIndex((comment) => comment.id === commentId);
  if (index === -1) {
    throw new Error("comment not found");
  }
  const existing = store.comments[index];
  const nextComment = typeof updates.comment === "string" ? updates.comment.trim() : existing.comment;
  if (!nextComment) {
    throw new Error("comment is required");
  }
  store.comments[index] = {
    ...existing,
    comment: nextComment,
    updatedAt: nowIso()
  };
  await writeStore(sourcePath, store);
  return store.comments[index];
}

async function deleteComment(sourcePath, commentId) {
  const store = await readStore(sourcePath);
  const nextComments = store.comments.filter((comment) => comment.id !== commentId);
  if (nextComments.length === store.comments.length) {
    throw new Error("comment not found");
  }
  await writeStore(sourcePath, { comments: nextComments });
}

function quoteMarkdown(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");
}

function safeAssetName(comment, extension) {
  const base = path.basename(comment.sourcePath).replace(/[^a-z0-9._-]/gi, "_");
  const stamp = String(comment.createdAt || "unknown").replace(/[^a-z0-9_-]/gi, "_");
  const id = String(comment.id || "comment").replace(/[^a-z0-9_-]/gi, "_");
  const safeExtension = String(extension || "bin").replace(/[^a-z0-9]/gi, "") || "bin";
  return `${stamp}-${id}-${base}.${safeExtension}`;
}

function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/i.exec(dataUrl || "");
  if (!match) return null;
  const mime = match[1];
  const encoded = match[3];
  const buffer = match[2] ? Buffer.from(encoded, "base64") : Buffer.from(decodeURIComponent(encoded));
  const extension = mime.includes("svg") ? "svg" : mime.split("/")[1] || "png";
  return { buffer, extension };
}

async function writeVisualAsset(comment, assetDir) {
  const decoded = decodeDataUrl(comment.anchor?.screenshotDataUrl);
  if (!decoded) return null;
  await fs.mkdir(assetDir, { recursive: true });
  const assetName = safeAssetName(comment, decoded.extension);
  const assetPath = path.join(assetDir, assetName);
  await fs.writeFile(assetPath, decoded.buffer);
  return { assetName, assetPath };
}

function titleForComment(comment) {
  if (comment.anchorType === "text") {
    const start = comment.anchor?.lineStart;
    const end = comment.anchor?.lineEnd;
    if (start && end && start !== end) return `${comment.sourcePath}:${start}-${end}`;
    if (start) return `${comment.sourcePath}:${start}`;
  }
  return `${comment.sourcePath} [screenshot]`;
}

async function renderCommentMarkdown(comment, assetDir) {
  const lines = [`## ${titleForComment(comment)}`, "", `Timestamp: ${comment.createdAt}`, ""];

  if (comment.sourceVersion) {
    lines.push(`Source version: ${comment.sourceVersion}`, "");
  }

  if (comment.anchorType === "text") {
    lines.push(quoteMarkdown(comment.anchor?.selectedText), "");
  } else if (comment.anchorType === "visual") {
    const asset = await writeVisualAsset(comment, assetDir);
    if (asset) {
      lines.push(
        `Selected region: [comment-assets/${asset.assetName}](comment-assets/${asset.assetName})`,
        ""
      );
    }
    if (comment.anchor?.selection) {
      lines.push(`Selection: \`${JSON.stringify(comment.anchor.selection)}\``, "");
    }
  }

  lines.push("Comment:", comment.comment, "");
  return lines.join("\n");
}

async function exportComments({ sourcePath, exportRoot, comments } = {}) {
  const selectedComments = comments || (sourcePath ? await listComments(sourcePath) : []);
  const createdAt = nowIso();
  const safeStamp = createdAt.replace(/[:.]/g, "-");
  const root = exportRoot || path.join(os.tmpdir(), "docviewer-comments");
  const exportDir = path.join(root, safeStamp);
  const assetDir = path.join(exportDir, "comment-assets");
  await fs.mkdir(exportDir, { recursive: true });

  const sections = [];
  for (const comment of selectedComments) {
    sections.push(await renderCommentMarkdown(comment, assetDir));
  }

  const markdown = [
    "# Documentation Review Comments",
    "",
    `Created: ${createdAt}`,
    sourcePath ? `Source: ${sourcePath}` : null,
    `Comment count: ${selectedComments.length}`,
    "",
    ...sections
  ]
    .filter((line) => line !== null)
    .join("\n");

  const markdownPath = path.join(exportDir, "comments.md");
  await fs.writeFile(markdownPath, markdown, "utf8");

  let assetPaths = [];
  try {
    assetPaths = (await fs.readdir(assetDir)).map((fileName) => path.join(assetDir, fileName));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  return { markdownPath, exportDir, assetPaths, markdown };
}

async function clearExportBundles(exportRoot) {
  const root = exportRoot || path.join(os.tmpdir(), "docviewer-comments");
  await fs.rm(root, { recursive: true, force: true });
}

module.exports = {
  addComment,
  clearComments,
  clearExportBundles,
  deleteComment,
  exportComments,
  getCommentStorePath,
  listComments,
  updateComment
};
