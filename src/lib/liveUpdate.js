export function shouldRefreshFromFileEvent(activePath, eventPath) {
  if (!activePath || !eventPath) return false;
  return activePath === eventPath;
}
