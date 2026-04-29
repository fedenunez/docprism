const fs = require("node:fs/promises");
const path = require("node:path");

function detectFileType(filePath) {
  if (/\.(md|markdown)$/i.test(filePath)) return "markdown";
  if (/\.(mmd|mermaid)$/i.test(filePath)) return "mermaid";
  if (/\.(puml|plantuml)$/i.test(filePath)) return "plantuml";
  if (/\.svg$/i.test(filePath)) return "svg";
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(filePath)) return "image";
  return "unsupported";
}

function isSupportedDocument(filePath) {
  return detectFileType(filePath) !== "unsupported";
}

async function statPath(targetPath) {
  const stats = await fs.stat(targetPath);
  return {
    path: targetPath,
    name: path.basename(targetPath),
    type: stats.isDirectory() ? "directory" : "file",
    documentType: stats.isDirectory() ? "directory" : detectFileType(targetPath)
  };
}

async function buildTree(targetPath) {
  const info = await statPath(targetPath);
  if (info.type === "file") {
    return {
      ...info,
      children: []
    };
  }

  const entries = await fs.readdir(targetPath, { withFileTypes: true });
  const children = [];

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const childPath = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      const subtree = await buildTree(childPath);
      if (subtree.children.length > 0) {
        children.push(subtree);
      }
    } else if (entry.isFile() && isSupportedDocument(childPath)) {
      children.push({
        path: childPath,
        name: entry.name,
        type: "file",
        documentType: detectFileType(childPath),
        children: []
      });
    }
  }

  return {
    ...info,
    children
  };
}

function findFirstDocumentFile(tree) {
  if (tree.type === "file") {
    return tree.path;
  }

  for (const child of tree.children) {
    const match = findFirstDocumentFile(child);
    if (match) {
      return match;
    }
  }

  return null;
}

async function findFileByBasename(rootDir, basename) {
  const tree = await buildTree(rootDir);
  function search(node) {
    if (node.name === basename) return node.path;
    if (node.children) {
      for (const child of node.children) {
        const found = search(child);
        if (found) return found;
      }
    }
    return null;
  }
  return search(tree);
}

module.exports = {
  buildTree,
  detectFileType,
  findFileByBasename,
  findFirstDocumentFile,
  isSupportedDocument,
  statPath
};
