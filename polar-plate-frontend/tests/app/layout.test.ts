import { describe, expect, it, vi } from "vitest";
import * as layout from "@/app/layout";

// next/font only works inside Next's own build, so the test replaces it with empty fonts.
vi.mock("next/font/google", () => ({
  Fraunces: () => ({ variable: "" }),
  Public_Sans: () => ({ variable: "" }),
}));

describe("root layout tags for the installed app", () => {
  it("gives iPhones the app's name and icon", () => {
    expect(layout.metadata).toMatchObject({
      appleWebApp: { title: "Polar Plate" },
      icons: { apple: "/icons/apple-touch-icon.png" },
    });
  });

  it("colors the phone's status bar brick", () => {
    expect(layout).toHaveProperty("viewport.themeColor", "#9B2822");
  });

  it("lets the page know how much room the iPhone home bar needs", () => {
    // Without "cover", env(safe-area-inset-bottom) is always 0 and the padding for the home bar does nothing.
    expect(layout).toHaveProperty("viewport.viewportFit", "cover");
  });
});
