const path = require("node:path");
const { simpleGit } = require("simple-git");

async function resolveGitContext(filePath) {
  const git = simpleGit(path.dirname(filePath));
  const root = (await git.revparse(["--show-toplevel"])).trim();
  const relativePath = path.relative(root, filePath).replaceAll(path.sep, "/");
  return { git: simpleGit(root), root, relativePath };
}

async function listCommitsForFile(filePath) {
  try {
    const { git, relativePath } = await resolveGitContext(filePath);
    const log = await git.log({ file: relativePath, maxCount: 100 });
    return log.all.map((entry) => ({
      hash: entry.hash,
      date: entry.date,
      message: entry.message
    }));
  } catch {
    return [];
  }
}

async function getFileAtCommit(filePath, commitHash) {
  const { git, relativePath } = await resolveGitContext(filePath);
  return git.show([`${commitHash}:${relativePath}`]);
}

module.exports = {
  listCommitsForFile,
  getFileAtCommit
};
