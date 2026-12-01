import { createHash } from "node:crypto";

export function computeFileId(packagePath: string, testFile: string): string {
  return createHash("sha1")
    .update(`${packagePath}\n${testFile}`)
    .digest("hex")
    .slice(0, 12);
}

export function computeSnapshotId(
  fileId: string,
  createdAt: string,
  contentHash: string | null
): string {
  return createHash("sha1")
    .update(`${fileId}\n${createdAt}\n${contentHash}`)
    .digest("hex")
    .slice(0, 16);
}

export function computeContentHash(content: Uint8Array): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}
