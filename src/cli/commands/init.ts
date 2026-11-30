import { cwd } from "node:process";

import { Command } from "commander";

import { resolveTaroPackageRoot } from "#core/package-root.ts";
import { formatStateSummary, initTaroState } from "#core/state.ts";

export function createInitCommand(): Command {
  const init = new Command("__init");

  init
    .description(
      "Internal runtime-only state initializer for brownfield repositories"
    )
    .action(async () => {
      const projectRoot = await resolveTaroPackageRoot(cwd());
      const result = await initTaroState(projectRoot);
      for (const line of formatStateSummary(result.summary, "init")) {
        console.log(line);
      }
      console.log(
        "[taro] Add /taro-report.html to your repository’s .gitignore to keep generated reports local."
      );
    });

  return init;
}
