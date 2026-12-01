// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

function BookmarkButton({ onBookmark }: { onBookmark: () => void }) {
  return (
    <button type="button" onClick={onBookmark}>
      Bookmark
    </button>
  );
}

function setup() {
  const onBookmark = vi.fn();
  render(<BookmarkButton onBookmark={onBookmark} />);
  return { onBookmark, user: userEvent.setup() };
}

describe("BookmarkButton", () => {
  it("calls the handler once when clicked", async () => {
    const { onBookmark, user } = setup();
    await user.click(screen.getByRole("button", { name: "Bookmark" }));
    expect(onBookmark).toHaveBeenCalledTimes(1);
  });

  it("calls the handler once when activated by keyboard", async () => {
    const { onBookmark, user } = setup();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(onBookmark).toHaveBeenCalledTimes(1);
  });
});
