import { readFile } from "node:fs/promises";

import { Command } from "commander";

import { GRADE_COMMENT_MARKER } from "#cli/commands/grade-format.ts";

type CommentTarget = { repository: string; pullRequest: number; token: string };

type CiOptions = { file: string; repo?: string; pr?: string };

async function resolveCommentTarget(
  options: CiOptions,
  env: NodeJS.ProcessEnv
): Promise<CommentTarget> {
  const repository = options.repo ?? env.GITHUB_REPOSITORY;
  if (!repository || !/^[\w.-]+\/[\w.-]+$/u.test(repository)) {
    throw new Error("Pass --repo <owner/repo> or set GITHUB_REPOSITORY.");
  }
  const token = env.GITHUB_TOKEN;
  if (!token)
    throw new Error(
      "Set GITHUB_TOKEN before updating the pull request comment."
    );
  let pullRequest = Number(options.pr);
  if (options.pr === undefined && env.GITHUB_EVENT_PATH) {
    const event: { number?: number; pull_request?: { number?: number } } =
      JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8"));
    pullRequest = event.pull_request?.number ?? event.number ?? Number.NaN;
  }
  if (!Number.isSafeInteger(pullRequest) || pullRequest <= 0) {
    throw new Error("Pass --pr <number> or use a GitHub pull request event.");
  }
  return { repository, pullRequest, token };
}

export async function postGradeComment(
  target: CommentTarget,
  markdown: string,
  send = fetch
): Promise<"created" | "updated"> {
  const base = `https://api.github.com/repos/${target.repository}/issues`;
  const thread = `${base}/${target.pullRequest}/comments`;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${target.token}`,
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  async function request(
    url: string,
    method: "GET" | "POST" | "PATCH",
    body?: string
  ) {
    const response = await send(url, {
      method,
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(
        `GitHub returned HTTP ${response.status} for ${method} on the pull request comment.`
      );
    }
    return response;
  }

  const commentBody = markdown.startsWith(GRADE_COMMENT_MARKER)
    ? markdown
    : `${GRADE_COMMENT_MARKER}\n${markdown}`;
  const body = JSON.stringify({ body: commentBody });
  for (let page = 1; ; page += 1) {
    const response = await request(
      `${thread}?per_page=100&page=${page}`,
      "GET"
    );
    const comments = (await response.json()) as Array<{
      id: number;
      body?: string;
    }>;
    const existing = comments.find(
      (comment) =>
        Number.isSafeInteger(comment.id) &&
        comment.id > 0 &&
        comment.body?.includes(GRADE_COMMENT_MARKER)
    );
    if (existing) {
      await request(`${base}/comments/${existing.id}`, "PATCH", body);
      return "updated";
    }
    if (!response.headers.get("link")?.includes('rel="next"')) break;
  }

  await request(thread, "POST", body);
  return "created";
}

export function createCiCommand(): Command {
  const ci = new Command("ci").description(
    "Publish Taro grading results from CI"
  );
  ci.command("comment")
    .description("Create or update the Taro pull request comment")
    .requiredOption("--file <markdown>", "Path to the grade report")
    .option("--repo <owner/repo>", "GitHub repository")
    .option("--pr <number>", "Pull request number")
    .action(async (options: CiOptions) => {
      try {
        const target = await resolveCommentTarget(options, process.env);
        const markdown = await readFile(options.file, "utf8");
        const outcome = await postGradeComment(target, markdown);
        process.stdout.write(`Taro comment ${outcome}.\n`);
      } catch (error) {
        process.stderr.write(
          `[taro] ${error instanceof Error ? error.message : String(error)}\n`
        );
        process.exitCode = 2;
      }
    });
  return ci;
}
