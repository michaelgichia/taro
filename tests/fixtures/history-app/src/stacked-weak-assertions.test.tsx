// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

function SaveStatus() {
  return <p role="status">Saved</p>;
}

describe("SaveStatus", () => {
  it("shows the status", () => {
    render(<SaveStatus />);
    expect(screen.getByRole("status")).toBeVisible();
  });

  it("renders a status element", () => {
    render(<SaveStatus />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
