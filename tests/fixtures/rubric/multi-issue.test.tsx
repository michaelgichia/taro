// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { describe, expect, it } from "vitest";

function TogglePanel() {
  const [active, setActive] = useState(false);
  return (
    <section>
      <button type="button" onClick={() => setActive(!active)}>
        Toggle panel
      </button>
      <p role="status" className={active ? "active" : "inactive"}>
        {active ? "Panel active" : "Panel idle"}
      </p>
    </section>
  );
}

describe("TogglePanel", () => {
  it("activates the panel", () => {
    const { container } = render(<TogglePanel />);
    const panel = container.querySelector("button")!.closest("section")!;
    fireEvent.click(panel.querySelector("button")!);

    expect(screen.getByText(/panel active/i)).toHaveClass("active");
  });

  it("returns the panel to idle", () => {
    const { container } = render(<TogglePanel />);
    const panel = container.querySelector("p")!.closest("section")!;
    const toggle = panel.querySelector("button")!;
    fireEvent.click(toggle);
    fireEvent.click(toggle);

    expect(screen.getByText(/panel idle/i)).toHaveClass("inactive");
  });
});
