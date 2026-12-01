import { execFileSync } from "node:child_process";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = fileURLToPath(new URL("../ui/out/", import.meta.url));
const target = new URL("../dist/ui/", import.meta.url);

execFileSync(
  process.platform === "win32" ? "pnpm.cmd" : "pnpm",
  ["--dir", "ui", "build"],
  {
    cwd: root,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: "inherit",
  }
);
await rm(target, { recursive: true, force: true });
await cp(output, fileURLToPath(target), {
  recursive: true,
  filter: (source) => source !== join(output, "data.json"),
});
