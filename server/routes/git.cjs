const path = require("node:path");
const { listCommitsForFile, getFileAtCommit } = require("../../shared/services/gitService.cjs");

function resolvePath(rootDir, requested) {
  const resolved = path.isAbsolute(requested || "")
    ? path.resolve(requested)
    : path.resolve(rootDir, requested || "");
  const rel = path.relative(rootDir, resolved);
  if (rel.startsWith("..") && rel !== "..") return null;
  return resolved;
}

function init(router, rootDir) {
  router.get("/git/commits", async (req, res) => {
    try {
      const filePath = resolvePath(rootDir, req.query.path);
      if (!filePath) return res.status(403).send("Forbidden");
      const commits = await listCommitsForFile(filePath);
      res.json(commits);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.get("/git/content", async (req, res) => {
    try {
      const filePath = resolvePath(rootDir, req.query.path);
      if (!filePath) return res.status(403).send("Forbidden");
      const content = await getFileAtCommit(filePath, req.query.hash);
      res.send(content);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });
}

module.exports = { init };
