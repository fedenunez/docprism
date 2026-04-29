const path = require("node:path");
const fs = require("node:fs/promises");
const { buildTree, findFileByBasename, statPath } = require("../../shared/services/pathService.cjs");

function resolvePath(rootDir, requested) {
  const resolved = path.isAbsolute(requested || "")
    ? path.resolve(requested)
    : path.resolve(rootDir, requested || "");
  // Must be inside rootDir (or be rootDir itself)
  const rel = path.relative(rootDir, resolved);
  if (rel.startsWith("..") && rel !== "..") return null;
  return resolved;
}

function init(router, rootDir) {
  router.get("/files/read", async (req, res) => {
    try {
      const filePath = resolvePath(rootDir, req.query.path);
      if (!filePath) return res.status(403).send("Forbidden");
      const content = await fs.readFile(filePath, "utf8");
      res.send(content);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.get("/files/tree", async (req, res) => {
    try {
      const targetPath = resolvePath(rootDir, req.query.path);
      if (!targetPath) return res.status(403).send("Forbidden");
      const tree = await buildTree(targetPath);
      res.json(tree);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.get("/files/stat", async (req, res) => {
    try {
      const filePath = resolvePath(rootDir, req.query.path);
      if (!filePath) return res.status(403).send("Forbidden");
      const result = await statPath(filePath);
      res.json(result);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  // Search for a file by basename anywhere under rootDir
  router.get("/files/search", async (req, res) => {
    try {
      const name = req.query.name || "";
      if (!name) return res.status(400).send("name required");
      const found = await findFileByBasename(rootDir, name);
      if (!found) return res.status(404).send("File not found");
      const result = await statPath(found);
      res.json(result);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });
}

module.exports = { init };
