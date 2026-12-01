// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { Form } from "../Form";

function setup(onSubmit: React.ComponentProps<typeof Form>["onSubmit"]) {
  const user = userEvent.setup();
  const renderResult = render(<Form onSubmit={onSubmit} />);
  return { user, ...renderResult };
}

describe("Form", () => {
  it("submits the form exactly once", async () => {
    const onSubmit = vi.fn();
    const { user } = setup(onSubmit);
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Ada");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
