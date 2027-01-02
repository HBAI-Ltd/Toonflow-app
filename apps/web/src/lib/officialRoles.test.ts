import { describe, expect, test } from "bun:test";
import { officialRoles } from "./officialRoles";

describe("officialRoles", () => {
  test("官方锚定角色库共 26 个且标识唯一", () => {
    expect(officialRoles).toHaveLength(26);
    expect(new Set(officialRoles.map(role => role.id)).size).toBe(26);
    expect(new Set(officialRoles.map(role => role.name)).size).toBe(26);
  });

  test("每个官方角色都包含设定与配音信息", () => {
    for (const role of officialRoles) {
      expect(role.genre.length).toBeGreaterThan(0);
      expect(role.appearance.length).toBeGreaterThan(0);
      expect(role.personality.length).toBeGreaterThan(0);
      expect(role.tags.length).toBeGreaterThan(0);
      expect(role.voiceHint.length).toBeGreaterThan(0);
      expect(role.sampleLine.length).toBeGreaterThan(0);
    }
  });
});
