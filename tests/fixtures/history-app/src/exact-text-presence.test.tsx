// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

function DeliveryNotice({ dispatched }: { dispatched: boolean }) {
  return (
    <p>
      {dispatched ? "Your parcel has shipped" : "Your parcel is being packed"}
    </p>
  );
}

describe("DeliveryNotice", () => {
  it("shows that an order is still being packed", () => {
    render(<DeliveryNotice dispatched={false} />);
    expect(screen.getByText("Your parcel is being packed")).toBeVisible();
  });

  it("shows that an order has shipped", () => {
    render(<DeliveryNotice dispatched />);
    expect(screen.getByText(`Your parcel has shipped`)).toBeVisible();
  });
});
