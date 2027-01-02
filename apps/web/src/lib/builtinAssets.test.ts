import { describe, expect, test } from "bun:test";
import { builtinAssets } from "./builtinAssets";

describe("builtinAssets", () => {
  test("内置图像素材共 54 条且构成为 26 角色 + 27 场景 + 1 封面", () => {
    expect(builtinAssets).toHaveLength(54);
    expect(builtinAssets.filter(asset => asset.category === "role")).toHaveLength(26);
    expect(builtinAssets.filter(asset => asset.category === "scene")).toHaveLength(27);
    expect(builtinAssets.filter(asset => asset.category === "cover")).toHaveLength(1);
    expect(new Set(builtinAssets.map(asset => asset.id)).size).toBe(54);
  });

  test("每条素材都有可展示图像与基础信息", () => {
    for (const asset of builtinAssets) {
      expect(asset.name.length).toBeGreaterThan(0);
      expect(asset.image.length).toBeGreaterThan(0);
      expect(asset.description.length).toBeGreaterThan(0);
      expect(asset.tags.length).toBeGreaterThan(0);
    }
  });
});
