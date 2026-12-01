// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import { Greeting } from "../Greeting";

describe("Greeting", () => {
  it("greets the person by name", () => {
    render(<Greeting name="Ada" />);

    expect(screen.getByRole("heading")).toHaveTextContent("Hello, Ada!");
  });
});
