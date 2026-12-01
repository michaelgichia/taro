import { describe, expect, it, vi } from "vitest";

import { postGradeComment } from "#cli/commands/ci-comment.ts";
import { GRADE_COMMENT_MARKER } from "#cli/commands/grade-format.ts";

const target = {
  repository: "example/project",
  pullRequest: 42,
  token: "test-token",
};

describe("sticky grade comment", () => {
  it("creates one marked comment when there is no existing report", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ id: 8, body: "Ordinary comment" }]))
      )
      .mockResolvedValueOnce(new Response("{}", { status: 201 }));

    await expect(postGradeComment(target, "Grade report", fetch)).resolves.toBe(
      "created"
    );
    expect(fetch.mock.calls.map(([, options]) => options?.method)).toEqual([
      "GET",
      "POST",
    ]);
    expect(fetch.mock.calls[1]?.[0]).toBe(
      "https://api.github.com/repos/example/project/issues/42/comments"
    );
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).body).toBe(
      `${GRADE_COMMENT_MARKER}\nGrade report`
    );
  });

  it("updates the marked comment on a later page", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response("[]", {
          headers: { link: '<https://api.github.com/?page=2>; rel="next"' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { id: 15, body: `${GRADE_COMMENT_MARKER}\nEarlier grade report` },
          ])
        )
      )
      .mockResolvedValueOnce(new Response("{}"));

    await expect(
      postGradeComment(target, `${GRADE_COMMENT_MARKER}\nUpdated report`, fetch)
    ).resolves.toBe("updated");
    expect(fetch.mock.calls.map(([, options]) => options?.method)).toEqual([
      "GET",
      "GET",
      "PATCH",
    ]);
    expect(fetch.mock.calls[2]?.[0]).toBe(
      "https://api.github.com/repos/example/project/issues/comments/15"
    );
  });
});
