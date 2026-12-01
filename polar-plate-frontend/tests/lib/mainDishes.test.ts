import { describe, expect, it } from "vitest";
import { mainDishes } from "@/lib/mainDishes";

describe("mainDishes", () => {
  it("returns only the dishes under 'Main Course'", () => {
    const menu = [
      { category: "Soup", items: ["Tomato Soup"] },
      { category: "Main Course", items: ["Burger", "Veggie Burger"] },
      { category: "Desserts", items: ["Cookie"] },
    ];
    expect(mainDishes(menu)).toEqual(["Burger", "Veggie Burger"]);
  });

  it("joins several Main Course groups and ignores letter case", () => {
    const menu = [
      { category: "main course", items: ["Pasta"] },
      { category: "Main Course", items: ["Pizza"] },
    ];
    expect(mainDishes(menu)).toEqual(["Pasta", "Pizza"]);
  });

  it("returns an empty list when there is no Main Course, or no menu at all", () => {
    expect(mainDishes([{ category: "Soup", items: ["Chowder"] }])).toEqual([]);
    expect(mainDishes([])).toEqual([]);
    expect(mainDishes(null)).toEqual([]);
  });
});
