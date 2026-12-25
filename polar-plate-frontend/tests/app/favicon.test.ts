import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Step 19: the browser tab icon used to be a 512px PNG that was only named .ico.
it("favicon.ico is a real .ico file with 16, 32 and 48px versions", () => {
  const file = readFileSync(join(process.cwd(), "public/favicon.ico"));
  // An .ico starts with 0, then its type (1 = icon), then how many images it holds, each as a 2-byte number.
  expect([file.readUInt16LE(0), file.readUInt16LE(2), file.readUInt16LE(4)]).toEqual([0, 1, 3]);
  // After that comes a 16-byte entry per image, which starts with its width and height.
  const sizes = [0, 1, 2].map((i) => [file.readUInt8(6 + i * 16), file.readUInt8(7 + i * 16)]);
  expect(sizes).toEqual([[16, 16], [32, 32], [48, 48]]);
});
