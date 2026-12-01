import { execFileSync } from "node:child_process";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = fileURLToPath(new URL("../ui/out/", import.meta.url));
const target = new URL("../dist/ui/", import.meta.url);

// Run the ui build with the same pnpm that runs this script (npm_execpath),
// so a different global pnpm on PATH cannot take over.
const pnpmArgs = ["--dir", "ui", "build"];
const [command, args] = process.env.npm_execpath
  ? [process.execPath, [process.env.npm_execpath, ...pnpmArgs]]
  : [process.platform === "win32" ? "pnpm.cmd" : "pnpm", pnpmArgs];

execFileSync(
  command,
  args,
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
