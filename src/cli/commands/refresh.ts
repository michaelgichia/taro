import { cwd } from "node:process";

import { Command } from "commander";

import { reportStateCommandError } from "#cli/commands/utils.ts";
import { resolveTaroPackageRoot } from "#core/package-root.ts";
import { formatStateSummary, refreshTaroState } from "#core/state.ts";

export function createRefreshCommand(): Command {
  const refresh = new Command("__refresh");

  refresh
    .description(
      "Internal runtime-only state refresher for Taro package profiles"
    )
    .action(async () => {
      try {
        const projectRoot = await resolveTaroPackageRoot(cwd());
        const result = await refreshTaroState(projectRoot);
        for (const line of formatStateSummary(result.summary, "refresh")) {
          console.log(line);
        }
      } catch (error) {
        reportStateCommandError(error);
      }
    });

  return refresh;
}
