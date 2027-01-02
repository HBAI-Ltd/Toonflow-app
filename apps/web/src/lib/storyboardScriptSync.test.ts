import { describe, expect, test } from "bun:test";
import type { StoryboardShot } from "./storyboardScript";
import {
  applyScriptRowsToStoryboard,
  applyStoryboardScriptSync,
  buildStoryboardScriptPreview,
  linkedFieldsFromShot,
  normalizeScriptRows,
  removeStoryboardRowForScriptRow,
  type StoryboardScriptRow,
} from "./storyboardScriptSync";

function shot(overrides: Partial<StoryboardShot> = {}): StoryboardShot {
  return {
    rowId: "row-1",
    shot: "1",
    shotSize: "中景",
    camera: "固定",
    content: "雨夜街道",
    character: "女主",
    dialogue: "快走",
    duration: "3",
    emotion: "紧张",
    sceneId: "scene-a",
    ...overrides,
  };
}

function syncedRows(storyboardRows: StoryboardShot[]): StoryboardScriptRow[] {
  return applyStoryboardScriptSync(storyboardRows, []).rows;
}

describe("storyboardScriptSync", () => {
  test("字段完整映射到分镜剧本，包含场景描述与画面备注对应字段", () => {
    expect(linkedFieldsFromShot(shot())).toEqual({
      shot: "1",
      shotSize: "中景",
      camera: "固定",
      sceneDescription: "雨夜街道",
      character: "女主",
      dialogue: "快走",
      duration: "3",
      emotion: "紧张",
      sceneId: "scene-a",
    });
  });

  test("批量生成分镜：预览列出新增条目，应用后字段无遗漏", () => {
    const storyboard = [shot({ rowId: "row-1" }), shot({ rowId: "row-2", shot: "2", content: "天台" })];
    const preview = buildStoryboardScriptPreview(storyboard, []);
    expect(preview.added).toBe(2);
    expect(preview.hasChanges).toBe(true);
    expect(preview.changes.map(change => change.kind)).toEqual(["added", "added"]);

    const result = applyStoryboardScriptSync(storyboard, []);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      sourceId: "row-1",
      shot: "1",
      shotSize: "中景",
      camera: "固定",
      sceneDescription: "雨夜街道",
      character: "女主",
      dialogue: "快走",
      duration: "3",
      emotion: "紧张",
      sceneId: "scene-a",
      note: "",
      extraNote: "",
      manual: false,
    });
    expect(result.rows[0]!.base).toEqual(linkedFieldsFromShot(storyboard[0]!));
  });

  test("新增分镜：只新增对应条目并保留已有自定义备注", () => {
    const first = shot({ rowId: "row-1" });
    const rows = syncedRows([first]);
    rows[0]!.note = "自定义画面备注";
    rows[0]!.extraNote = "额外备注";

    const storyboard = [first, shot({ rowId: "row-2", shot: "2", content: "新增镜头" })];
    const preview = buildStoryboardScriptPreview(storyboard, rows);
    expect(preview.added).toBe(1);
    expect(preview.modified).toBe(0);

    const result = applyStoryboardScriptSync(storyboard, rows);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]!.note).toBe("自定义画面备注");
    expect(result.rows[0]!.extraNote).toBe("额外备注");
    expect(result.rows[1]!.sceneDescription).toBe("新增镜头");
  });

  test("修改现有分镜：仅覆盖关联字段，保留自定义备注与额外字段", () => {
    const original = shot({ rowId: "row-1" });
    const rows = syncedRows([original]);
    rows[0]!.note = "导演备注：保留";
    rows[0]!.extraNote = "用户手写备注";
    (rows[0] as unknown as Record<string, unknown>).customField = "keep";

    const modified = shot({
      rowId: "row-1",
      shot: "2",
      shotSize: "特写",
      camera: "推",
      content: "雨夜街道特写",
      character: "男主",
      dialogue: "别回头",
      duration: "5",
      emotion: "惊恐",
      sceneId: "scene-b",
    });
    const preview = buildStoryboardScriptPreview([modified], rows);
    expect(preview.modified).toBe(9);
    expect(preview.changes.every(change => change.kind === "modified")).toBe(true);
    expect(preview.changes.map(change => change.fieldLabel)).toContain("场景描述");
    expect(preview.changes.map(change => change.fieldLabel)).toContain("运镜方式");

    const result = applyStoryboardScriptSync([modified], rows);
    expect(result.rows[0]).toMatchObject({
      shot: "2",
      shotSize: "特写",
      camera: "推",
      sceneDescription: "雨夜街道特写",
      character: "男主",
      dialogue: "别回头",
      duration: "5",
      emotion: "惊恐",
      sceneId: "scene-b",
      note: "导演备注：保留",
      extraNote: "用户手写备注",
      customField: "keep",
    });
  });

  test("删除分镜：无备注条目移除，有自定义备注的条目保留为手动条目", () => {
    const storyboard = [shot({ rowId: "row-1" }), shot({ rowId: "row-2", shot: "2" })];
    const rows = syncedRows(storyboard);
    rows[1]!.note = "用户手写备注不能丢";

    const preview = buildStoryboardScriptPreview([storyboard[0]!], rows);
    expect(preview.removed).toBe(0);
    expect(preview.preserved).toBe(1);
    expect(preview.changes.find(change => change.kind === "preserved")?.preservedNote).toBe("用户手写备注不能丢");

    const result = applyStoryboardScriptSync([storyboard[0]!], rows);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]!.sourceId).toBe("row-1");
    expect(result.rows[1]).toMatchObject({
      note: "用户手写备注不能丢",
      manual: true,
      sourceId: "",
    });

    const plain = syncedRows(storyboard);
    const plainPreview = buildStoryboardScriptPreview([storyboard[0]!], plain);
    expect(plainPreview.removed).toBe(1);
    expect(plainPreview.preserved).toBe(0);
    const plainResult = applyStoryboardScriptSync([storyboard[0]!], plain);
    expect(plainResult.rows).toHaveLength(1);
    expect(plainResult.rows[0]!.sourceId).toBe("row-1");
  });

  test("批量重新生成：同镜号按镜头序号匹配并保留备注，旧条目无备注时清理", () => {
    const oldRows = syncedRows([shot({ rowId: "row-1" }), shot({ rowId: "row-2", shot: "2" })]);
    oldRows[0]!.note = "保留备注";

    const regenerated = [
      shot({ rowId: "new-1", shot: "1", content: "重生成镜头 1", dialogue: "新台词" }),
      shot({ rowId: "new-2", shot: "3", content: "重生成镜头 3" }),
    ];
    const preview = buildStoryboardScriptPreview(regenerated, oldRows);
    expect(preview.added).toBe(1);
    expect(preview.removed).toBe(1);
    expect(preview.modified).toBeGreaterThan(0);

    const result = applyStoryboardScriptSync(regenerated, oldRows);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      shot: "1",
      sceneDescription: "重生成镜头 1",
      dialogue: "新台词",
      note: "保留备注",
      sourceId: "new-1",
    });
    expect(result.rows[1]!.shot).toBe("3");
  });

  test("冲突检测：双方修改同一字段时标记冲突，可选择保留分镜剧本内容", () => {
    const original = shot({ rowId: "row-1" });
    const rows = syncedRows([original]);
    rows[0]!.dialogue = "分镜剧本改的台词";
    rows[0]!.note = "保留备注";

    const modified = shot({ rowId: "row-1", dialogue: "分镜生成改的台词" });
    const preview = buildStoryboardScriptPreview([modified], rows);
    expect(preview.conflicts).toHaveLength(1);
    expect(preview.conflicts[0]).toMatchObject({
      field: "dialogue",
      fieldLabel: "台词内容",
      before: "分镜剧本改的台词",
      after: "分镜生成改的台词",
      conflict: true,
    });

    const skipped = applyStoryboardScriptSync([modified], rows, { skipConflicts: true });
    expect(skipped.rows[0]!.dialogue).toBe("分镜剧本改的台词");
    expect(skipped.rows[0]!.note).toBe("保留备注");
    expect(skipped.preview.changes.find(change => change.conflict)?.applied).toBe(false);

    const overwritten = applyStoryboardScriptSync([modified], rows);
    expect(overwritten.rows[0]!.dialogue).toBe("分镜生成改的台词");
    expect(overwritten.rows[0]!.note).toBe("保留备注");
  });

  test("反向联动：分镜剧本编辑、新增同步回分镜生成，删除时移除对应镜头", () => {
    const original = [shot({ rowId: "row-1" }), shot({ rowId: "row-2", shot: "2" })];
    const rows = syncedRows(original);
    rows[0] = {
      ...rows[0]!,
      shotSize: "特写",
      camera: "推",
      sceneDescription: "新场景描述",
      character: "男主",
      dialogue: "新台词",
      duration: "6",
      emotion: "热血",
      sceneId: "scene-b",
      note: "保留备注",
    };

    const edited = applyScriptRowsToStoryboard(rows, original);
    expect(edited.conflicts).toHaveLength(0);
    expect(edited.storyboardRows[0]).toMatchObject({
      rowId: "row-1",
      shot: "1",
      shotSize: "特写",
      camera: "推",
      content: "新场景描述",
      character: "男主",
      dialogue: "新台词",
      duration: "6",
      emotion: "热血",
      sceneId: "scene-b",
    });
    expect(edited.scriptRows[0]!.base).toEqual(linkedFieldsFromShot(edited.storyboardRows[0]!));
    expect(edited.scriptRows[0]!.note).toBe("保留备注");

    const addedRows: StoryboardScriptRow[] = [
      ...edited.scriptRows,
      {
        ...edited.scriptRows[0]!,
        id: "manual-1",
        sourceId: "",
        shot: "9",
        sceneDescription: "手动新增镜头",
        note: "手动备注",
        manual: true,
        base: undefined,
      },
    ];
    const added = applyScriptRowsToStoryboard(addedRows, edited.storyboardRows);
    expect(added.storyboardRows).toHaveLength(3);
    expect(added.storyboardRows[2]).toMatchObject({ shot: "9", content: "手动新增镜头" });
    expect(added.scriptRows[2]!.sourceId).toBe(added.storyboardRows[2]!.rowId);
    expect(added.scriptRows[2]!.note).toBe("手动备注");

    const afterDelete = removeStoryboardRowForScriptRow(added.scriptRows[1]!, added.storyboardRows);
    expect(afterDelete.map(item => item.rowId)).toEqual(["row-1", added.storyboardRows[2]!.rowId]);
  });

  test("反向联动冲突：分镜生成侧被外部修改时给出冲突信息", () => {
    const original = [shot({ rowId: "row-1" })];
    const rows = syncedRows(original);
    const storyboardChanged = [shot({ rowId: "row-1", dialogue: "分镜生成侧外部修改" })];
    rows[0]!.dialogue = "分镜剧本侧修改";

    const result = applyScriptRowsToStoryboard(rows, storyboardChanged);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      field: "dialogue",
      fieldLabel: "台词内容",
      storyboardValue: "分镜生成侧外部修改",
      scriptValue: "分镜剧本侧修改",
    });
    expect(result.storyboardRows[0]!.dialogue).toBe("分镜剧本侧修改");
  });

  test("兼容旧数据：content 字段可回退为场景描述，未知字段保留", () => {
    const rows = normalizeScriptRows([{
      id: "legacy-1",
      shot: "1",
      content: "旧场景内容",
      note: "旧备注",
      custom: "保留",
    }]);
    expect(rows[0]).toMatchObject({
      id: "legacy-1",
      sceneDescription: "旧场景内容",
      note: "旧备注",
      custom: "保留",
    });
  });
});
