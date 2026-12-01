import { access } from "node:fs/promises";
import { join } from "node:path";

export async function findReadableStatePath(projectRoot, ...segments) {
  const candidate = getPrimaryStatePath(projectRoot, ...segments);
  try {
    await access(candidate);
    return candidate;
  } catch {
    return null;
  }
}

export function findStateManifest(projectRoot) {
  return findReadableStatePath(projectRoot, "manifest.json");
}

export function getPrimaryStatePath(projectRoot, ...segments) {
  return join(projectRoot, ".taro", ...segments);
}
