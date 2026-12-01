// @vitest-environment jsdom

import { render } from "@testing-library/react";
import React from "react";
import { it } from "vitest";

import { ProfileForm } from "./ProfileForm";

it("renders the profile form", () => {
  render(<ProfileForm />);
});
