const fs = require("node:fs/promises");
const path = require("node:path");

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== "linux") {
    return;
  }

  const executableName = context.packager.executableName;
  const appOutDir = context.appOutDir;
  const binaryPath = path.join(appOutDir, executableName);
  const wrappedBinaryPath = path.join(appOutDir, `${executableName}-bin`);

  await fs.rename(binaryPath, wrappedBinaryPath);
  await fs.writeFile(
    binaryPath,
    `#!/bin/sh
HERE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec "$HERE/${executableName}-bin" --no-sandbox --disable-setuid-sandbox "$@"
`,
    { mode: 0o755 }
  );
};
