import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import PolarBearMark from "@/components/shared/PolarBearMark";

// Step 19: a new drawing (SystemDesign.md #54). How it looks is checked by eye; this guards what a redraw could lose.
afterEach(cleanup);

it("is one image called 'Polar bear' for screen readers, in the size it is given", () => {
  render(<PolarBearMark className="h-11 w-11" />);
  expect(screen.getAllByRole("img")).toHaveLength(1);
  expect(screen.getByRole("img", { name: "Polar bear" })).toHaveClass("h-11", "w-11");
});
