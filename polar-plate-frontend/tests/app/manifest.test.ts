import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

/**
 * Reads the real size of a PNG in `public/`. Every PNG starts with a fixed header that holds the width at
 * byte 16 and the height at byte 20, so no image library is needed.
 * @param src The address used on the site, e.g. "/icons/icon-192.png".
 * @returns The size as the manifest writes it, e.g. "192x192". Throws when the file is missing.
 */
function pngSize(src: string): string {
  const file = readFileSync(join(process.cwd(), "public", src));
  return `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`;
}

describe("web app manifest", () => {
  it("opens the dashboard in its own window, without the browser bar", () => {
    expect(manifest()).toMatchObject({ start_url: "/dashboard", display: "standalone" });
  });

  it("has a full name, and a short one that fits under a home screen icon", () => {
    const { name, short_name } = manifest();
    expect(name).toBe("The Polar Plate");
    expect(short_name).toBe("Polar Plate");
  });

  it("uses the brick and cream of the site", () => {
    expect(manifest()).toMatchObject({ theme_color: "#9B2822", background_color: "#F6F0E4" });
  });

  it("offers the two icon sizes Chrome needs before it allows installing", () => {
    const normal = (manifest().icons ?? []).filter((icon) => icon.purpose !== "maskable");
    expect(normal.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  });

  it("offers a maskable icon, which Android can cut into a circle", () => {
    expect(manifest().icons).toContainEqual(expect.objectContaining({ purpose: "maskable", sizes: "512x512" }));
  });

  it("only lists icons that exist and really have the size it says", () => {
    const icons = manifest().icons ?? [];
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(existsSync(join(process.cwd(), "public", icon.src)), icon.src).toBe(true);
      expect(pngSize(icon.src), icon.src).toBe(icon.sizes);
    }
  });

  it("has a 180px icon for iPhones", () => {
    expect(pngSize("/icons/apple-touch-icon.png")).toBe("180x180");
  });
});
