import { describe, expect, test } from "bun:test";
import {
  applyBatchToShots,
  buildStoryboardCsv,
  buildStoryboardJson,
  buildStoryboardMarkdown,
  defaultStoryboardPromptTemplate,
  diffStoryboardRows,
  ensureShotRowIds,
  groupShotsByScene,
  markdownCell,
  normalizeShotRows,
  renderStoryboardPrompt,
  renumberShots,
  totalDuration,
  validateStoryboard,
  type StoryboardShot,
} from "./storyboardScript";

const shots: StoryboardShot[] = [
  { shot: "1", shotSize: "中景", camera: "固定", content: "第一行\n第二行|结尾", character: "女主", dialogue: "台词", duration: "3", emotion: "紧张", sceneId: "scene-a" },
  { shot: "2", shotSize: "近景", camera: "推", content: "画面二", character: "男主", dialogue: "无", duration: "4", emotion: "平静", sceneId: "" },
  { shot: "3", shotSize: "远景", camera: "跟", content: "画面三", character: "路人", dialogue: "旁白", duration: "2", emotion: "温馨", sceneId: "scene-b" },
];

describe("normalizeShotRows", () => {
  test("过滤非法行并补齐默认值", () => {
    const rows = normalizeShotRows([{ shot: 1, content: "内容" }, null, "无效"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      shot: "1",
      shotSize: "中景",
      camera: "固定",
      content: "内容",
      character: "",
      dialogue: "无",
      duration: "3",
      emotion: "平静",
      sceneId: "",
    });
  });

  test("最多保留 40 行", () => {
    const rows = normalizeShotRows(Array.from({ length: 50 }, (_, index) => ({ shot: index + 1 })));
    expect(rows).toHaveLength(40);
    expect(rows[39]!.shot).toBe("40");
  });

  test("保留已保存的场景映射", () => {
    expect(normalizeShotRows([{ shot: "1", sceneId: "scene-a" }])[0]!.sceneId).toBe("scene-a");
  });

  test("时长限制在 1-30 秒", () => {
    expect(normalizeShotRows([{ duration: "0" }])[0]!.duration).toBe("1");
    expect(normalizeShotRows([{ duration: "99" }])[0]!.duration).toBe("30");
    expect(normalizeShotRows([{ duration: "abc" }])[0]!.duration).toBe("3");
  });

  test("保留已有的稳定行标识，缺失时补齐且不改动已有行", () => {
    expect(normalizeShotRows([{ shot: "1", rowId: "row-1" }])[0]!.rowId).toBe("row-1");
    const withoutId = normalizeShotRows([{ shot: "1" }])[0]!;
    expect(withoutId.rowId).toBeUndefined();
    const withId = { ...withoutId, rowId: "keep-me" };
    const ensured = ensureShotRowIds([withId, withoutId]);
    expect(ensured[0]).toBe(withId);
    expect(ensured[1]!.rowId).toBeTruthy();
    expect(ensured[1]!.rowId).not.toBe("keep-me");
  });
});

describe("groupShotsByScene", () => {
  test("按场景分组，空场景使用默认场景", () => {
    const groups = groupShotsByScene(shots, "scene-a");
    expect(groups.get("scene-a")).toHaveLength(2);
    expect(groups.get("scene-b")).toHaveLength(1);
  });

  test("保持空输入返回空分组", () => {
    expect(groupShotsByScene([], "scene-a").size).toBe(0);
  });
});

describe("buildStoryboardMarkdown", () => {
  test("转义单元格换行和竖线", () => {
    const text = buildStoryboardMarkdown(shots, "悬疑", "红果");
    expect(text).toContain("# 悬疑 · 红果 分镜脚本");
    expect(text).toContain("第一行 第二行／结尾");
    expect(text).not.toContain("| 第一行\n第二行");
    expect(text).toContain("| 2 | 近景 | 推 | 画面二 | 男主 | 无 | 4 | 平静 |");
  });

  test("单单元格转义", () => {
    expect(markdownCell("第一行\n第二行|结尾")).toBe("第一行 第二行／结尾");
  });
});

describe("分镜校验", () => {
  test("统计总时长", () => {
    expect(totalDuration(shots)).toBe(9);
  });

  test("报告重复镜号、空画面和异常时长", () => {
    const result = validateStoryboard([
      { ...shots[0]!, shot: "1", content: "", duration: "0" },
      { ...shots[1]!, shot: "1", duration: "31" },
    ], 90);
    expect(result.total).toBe(31);
    expect(result.warnings.some(item => item.includes("镜号 1 重复"))).toBe(true);
    expect(result.warnings.some(item => item.includes("缺少画面内容"))).toBe(true);
    expect(result.warnings.some(item => item.includes("时长需在 1-30 秒"))).toBe(true);
    expect(result.warnings.some(item => item.includes("偏差超过 20%"))).toBe(true);
  });
});

describe("历史版本对比", () => {
  test("识别字段修改、当前新增与历史独有", () => {
    const current = [
      { ...shots[0]!, emotion: "热血" },
      { ...shots[1]! },
      { ...shots[2]!, shot: "4" },
    ];
    const history = [
      { ...shots[0]! },
      { ...shots[1]! },
      { ...shots[2]!, shot: "3" },
      { ...shots[2]!, shot: "5" },
    ];
    const diffs = diffStoryboardRows(current, history);
    expect(diffs.some(item => item.kind === "modified" && item.field === "情绪" && item.currentValue === "热血")).toBe(true);
    expect(diffs.some(item => item.kind === "modified" && item.field === "镜号" && item.historyValue === "3")).toBe(true);
    expect(diffs.some(item => item.kind === "removed" && item.shot === "5")).toBe(true);

    const added = diffStoryboardRows([...current, { ...shots[2]!, shot: "6" }], current);
    expect(added).toEqual([{ kind: "added", shot: "6" }]);
  });

  test("内容一致时返回空差异", () => {
    expect(diffStoryboardRows(shots, shots.map(row => ({ ...row })))).toEqual([]);
  });
});

describe("批量编辑镜头", () => {
  test("只修改选中行且忽略空值", () => {
    const next = applyBatchToShots(shots, [0, 2], { shotSize: "特写", camera: "", duration: "9" });
    expect(next[0]!.shotSize).toBe("特写");
    expect(next[0]!.duration).toBe("9");
    expect(next[0]!.camera).toBe("固定");
    expect(next[1]).toBe(shots[1]);
    expect(next[2]!.shotSize).toBe("特写");
    expect(next[2]!.duration).toBe("9");
  });

  test("无有效字段或索引时原样返回", () => {
    expect(applyBatchToShots(shots, [0], {})).toBe(shots);
    expect(applyBatchToShots(shots, [], { camera: "推" })).toBe(shots);
    expect(applyBatchToShots(shots, [99], { camera: "推" })).toBe(shots);
  });

  test("时长仍限制在 1-30 秒", () => {
    expect(applyBatchToShots(shots, [0], { duration: "99" })[0]!.duration).toBe("30");
    expect(applyBatchToShots(shots, [0], { duration: "0" })[0]!.duration).toBe("1");
  });
});

describe("提示词模板", () => {
  test("替换已提供的占位符并保留未知占位符", () => {
    const text = renderStoryboardPrompt(defaultStoryboardPromptTemplate, {
      genre: "悬疑",
      platform: "红果",
      targetShots: "8",
      targetDuration: "90",
      aspectRatio: "9:16",
      visualStyle: "国漫",
      aiLabelNote: "画面中需标注 AI 生成内容。",
      story: "雨夜追凶",
    });
    expect(text).toContain("题材：悬疑；目标平台：红果");
    expect(text).toContain("镜头数量：8 镜");
    expect(text).toContain("故事：雨夜追凶");
    expect(text).not.toContain("{{genre}}");
    expect(renderStoryboardPrompt("保留 {{unknown}}", {})).toBe("保留 {{unknown}}");
  });
});

describe("重排镜号", () => {
  test("按当前顺序重排为连续编号", () => {
    const next = renumberShots([
      { ...shots[0]!, shot: "5" },
      { ...shots[1]!, shot: "2" },
      { ...shots[2]!, shot: "" },
    ]);
    expect(next.map(row => row.shot)).toEqual(["1", "2", "3"]);
    expect(next[0]!.content).toBe(shots[0]!.content);
  });

  test("编号已连续时保持原对象", () => {
    const next = renumberShots(shots);
    expect(next[0]).toBe(shots[0]);
    expect(next[2]).toBe(shots[2]);
  });
});

describe("CSV / JSON 导出", () => {
  test("CSV 转义引号和逗号", () => {
    const csv = buildStoryboardCsv([{ ...shots[0]!, content: '他说,"快走"' }]);
    expect(csv).toContain('"他说,""快走"""');
    expect(csv.split("\r\n")).toHaveLength(2);
  });

  test("JSON 包含元信息和镜头", () => {
    const json = JSON.parse(buildStoryboardJson(shots, "悬疑", "红果")) as { genre: string; rows: StoryboardShot[] };
    expect(json.genre).toBe("悬疑");
    expect(json.rows).toHaveLength(3);
    expect(json.rows[0]!.content).toContain("第一行");
  });
});
