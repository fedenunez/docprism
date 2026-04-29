const path = require("node:path");
const {
  addComment,
  clearComments,
  clearExportBundles,
  deleteComment,
  exportComments,
  listComments,
  updateComment
} = require("../../shared/services/commentService.cjs");

function resolvePath(rootDir, requested) {
  const resolved = path.isAbsolute(requested || "")
    ? path.resolve(requested)
    : path.resolve(rootDir, requested || "");
  const rel = path.relative(rootDir, resolved);
  if (rel.startsWith("..") && rel !== "..") return null;
  return resolved;
}

function init(router, rootDir) {
  router.get("/comments/list", async (req, res) => {
    try {
      const sourcePath = resolvePath(rootDir, req.query.path);
      if (!sourcePath) return res.status(403).send("Forbidden");
      const comments = await listComments(sourcePath);
      res.json(comments);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.post("/comments/add", async (req, res) => {
    try {
      const comment = req.body;
      const sourcePath = resolvePath(rootDir, comment?.sourcePath);
      if (!sourcePath) return res.status(403).send("Forbidden");
      const saved = await addComment({ ...comment, sourcePath });
      res.json(saved);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.put("/comments/update", async (req, res) => {
    try {
      const { sourcePath, commentId, updates } = req.body;
      const resolved = resolvePath(rootDir, sourcePath);
      if (!resolved) return res.status(403).send("Forbidden");
      const updated = await updateComment(resolved, commentId, updates);
      res.json(updated);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.delete("/comments/delete", async (req, res) => {
    try {
      const sourcePath = resolvePath(rootDir, req.query.path);
      const commentId = req.query.id;
      if (!sourcePath) return res.status(403).send("Forbidden");
      await deleteComment(sourcePath, commentId);
      res.send({ ok: true });
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.post("/comments/clear", async (req, res) => {
    try {
      const sourcePath = resolvePath(rootDir, req.body?.sourcePath);
      if (!sourcePath) return res.status(403).send("Forbidden");
      await clearComments(sourcePath);
      res.send({ ok: true });
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.post("/comments/export", async (req, res) => {
    try {
      const sourcePath = resolvePath(rootDir, req.body?.sourcePath);
      if (!sourcePath) return res.status(403).send("Forbidden");
      const exported = await exportComments({ sourcePath });
      res.json(exported);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.post("/comments/clearExports", async (_req, res) => {
    try {
      await clearExportBundles();
      res.send({ ok: true });
    } catch (error) {
      res.status(500).send(error.message);
    }
  });
}

module.exports = { init };
