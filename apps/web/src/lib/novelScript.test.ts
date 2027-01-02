import { describe, expect, test } from "bun:test";
import {
  buildAllExport,
  buildEpisodeExport,
  buildEpisodePromptText,
  buildOutlineDigest,
  buildOutlinePromptText,
  buildStoryboardStory,
  isNovelImportFile,
  normalizeNovelParams,
  parseScriptRows,
  restoreScripts,
  type NovelPromptParams,
} from "./novelScript";

const scriptTable = `| 镜号 | 场景 | 画面内容 | 角色 | 对白 | 时长(秒) |
|---|---|---|---|---|---|
| 1 | 街道-夜 | 女主奔跑 | 女主 | 快走！ | 3 |
| 2 | 巷口-夜 | 男主回头 | 男主 | 谁？ | 4 |`;

const params: NovelPromptParams = {
  styleLabel: "平衡改编",
  targetEpisodes: 8,
  episodeDuration: 120,
  genre: "悬疑",
  audience: "女频",
  customRequirement: "加强女主视角",
};

describe("parseScriptRows", () => {
  test("解析六列表格并跳过表头", () => {
    const rows = parseScriptRows(scriptTable);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.shot).toBe("1");
    expect(rows[0]!.scene).toBe("街道-夜");
    expect(rows[0]!.content).toBe("女主奔跑");
    expect(rows[0]!.character).toBe("女主");
    expect(rows[0]!.dialogue).toBe("快走！");
    expect(rows[0]!.duration).toBe("3");
  });

  test("空对白和空时长使用默认值", () => {
    const rows = parseScriptRows("| 镜号 | 场景 | 画面内容 | 角色 | 对白 | 时长(秒) |\n|---|---|---|---|---|---|\n| 1 | 场景 | 内容 | 角色 |  |  |");
    expect(rows[0]!.dialogue).toBe("无");
    expect(rows[0]!.duration).toBe("3");
  });

  test("列数不足时不渲染表格", () => {
    expect(parseScriptRows("| 1 | 场景 | 内容 | 角色 | 对白 |")).toHaveLength(0);
  });

  test("普通文本和空字符串返回空数组", () => {
    expect(parseScriptRows("第一场：街道-夜，女主奔跑。")).toHaveLength(0);
    expect(parseScriptRows("")).toHaveLength(0);
  });
});

describe("normalizeNovelParams", () => {
  test("空记录使用默认参数", () => {
    expect(normalizeNovelParams({})).toEqual({
      targetEpisodes: 12,
      episodeDuration: 90,
      genre: "都市",
      audience: "全年龄",
      customRequirement: "",
    });
  });

  test("集数被限制在 6 到 20 之间", () => {
    expect(normalizeNovelParams({ targetEpisodes: 1 }).targetEpisodes).toBe(6);
    expect(normalizeNovelParams({ targetEpisodes: 99 }).targetEpisodes).toBe(20);
    expect(normalizeNovelParams({ targetEpisodes: 8 }).targetEpisodes).toBe(8);
  });

  test("非法时长、题材和受众回落到默认值", () => {
    const value = normalizeNovelParams({
      episodeDuration: 45,
      genre: "不存在的题材",
      audience: "不存在的受众",
      customRequirement: 123,
    });
    expect(value.episodeDuration).toBe(90);
    expect(value.genre).toBe("都市");
    expect(value.audience).toBe("全年龄");
    expect(value.customRequirement).toBe("");
  });

  test("合法参数原样保留", () => {
    const value = normalizeNovelParams({
      targetEpisodes: 8,
      episodeDuration: 120,
      genre: "悬疑",
      audience: "女频",
      customRequirement: "加强女主视角",
    });
    expect(value).toEqual({
      targetEpisodes: 8,
      episodeDuration: 120,
      genre: "悬疑",
      audience: "女频",
      customRequirement: "加强女主视角",
    });
  });
});

describe("提示词参数", () => {
  test("大纲提示词包含全部生成参数", () => {
    const prompt = buildOutlinePromptText({ source: "小说原文", params });
    expect(prompt).toContain("目标集数：8 集");
    expect(prompt).toContain("单集时长约 120 秒");
    expect(prompt).toContain("题材：悬疑");
    expect(prompt).toContain("受众：女频");
    expect(prompt).toContain("加强女主视角");
    expect(prompt).toContain("小说原文");
  });

  test("自定义要求为空时不输出空行", () => {
    const prompt = buildOutlinePromptText({ source: "原文", params: { ...params, customRequirement: "  " } });
    expect(prompt).not.toContain("自定义改编要求");
  });

  test("第一集提示词包含本集信息", () => {
    const prompt = buildEpisodePromptText({
      episode: { index: 1, title: "开端", event: "女主发现秘密" },
      outlineDigest: "主线：女主追查真相。",
      source: "第一章原文",
      params,
    });
    expect(prompt).toContain("第 1 集");
    expect(prompt).toContain("本集为第一集");
    expect(prompt).toContain("120 秒");
    expect(prompt).toContain("女频");
    expect(prompt).toContain("加强女主视角");
  });

  test("后续集提示词带上上一集摘要", () => {
    const prompt = buildEpisodePromptText({
      episode: { index: 2, title: "发展", event: "男主介入" },
      previous: { index: 1, title: "开端", event: "女主发现秘密" },
      previousScript: "上一集剧本内容",
      outlineDigest: "主线：女主追查真相。",
      source: "第二章原文",
      params,
    });
    expect(prompt).toContain("上一集：第 1 集《开端》");
    expect(prompt).toContain("上一集剧本内容");
    expect(prompt).toContain("第 2 集");
  });
});

describe("大纲摘要", () => {
  test("只保留表格前的评估内容", () => {
    const digest = buildOutlineDigest("改编评估：主线清晰。\n\n| 集数 | 标题 |\n|---|---|\n| 1 | 开端 |");
    expect(digest).toContain("改编评估：主线清晰。");
    expect(digest).not.toContain("| 集数 |");
  });

  test("摘要长度不超过 2000 字", () => {
    expect(buildOutlineDigest("长".repeat(3000))).toHaveLength(2000);
  });
});

describe("导出", () => {
  test("单集导出文件名会清理非法字符", () => {
    const exported = buildEpisodeExport({ index: 1, title: "开端/第一幕", event: "女主发现秘密" }, scriptTable);
    expect(exported.fileName).toBe("第1集-开端／第一幕.md");
    expect(exported.content).toContain("# 第 1 集 开端/第一幕");
    expect(exported.content).toContain("女主发现秘密");
    expect(exported.content).toContain("女主奔跑");
  });

  test("全部导出包含大纲、已生成剧本和未生成占位", () => {
    const exported = buildAllExport(
      [
        { index: 1, title: "开端", event: "A" },
        { index: 2, title: "发展", event: "B" },
      ],
      { 1: "第一集剧本" },
      "分集大纲内容",
      new Date("2026-01-02T03:04:05Z"),
    );
    expect(exported.fileName).toBe("小说改剧-2026-01-02.md");
    expect(exported.content).toContain("分集大纲内容");
    expect(exported.content).toContain("第 1 集 开端");
    expect(exported.content).toContain("第一集剧本");
    expect(exported.content).toContain("第 2 集 发展");
    expect(exported.content).toContain("（未生成剧本）");
  });

  test("分镜原文最多 4000 字", () => {
    const story = buildStoryboardStory({ index: 3, title: "高潮", event: "真相揭晓" }, "原文".repeat(3000));
    expect(story.length).toBe(4000);
    expect(story).toContain("第3集《高潮》");
    expect(story).toContain("核心事件：真相揭晓");
  });
});

describe("导入格式过滤", () => {
  test("常见小说文档格式可通过", () => {
    const names = ["第一章.txt", "第一章.MD", "a.markdown", "a.text", "a.doc", "a.docx", "a.pdf", "a.epub", "a.rtf", "a.odt", "a.html", "a.htm"];
    for (const name of names) expect(isNovelImportFile(name)).toBe(true);
  });

  test("图片、表格、代码和未知格式被过滤", () => {
    const names = ["cover.png", "data.json", "table.xlsx", "script.ts", "README", "foo."];
    for (const name of names) expect(isNovelImportFile(name)).toBe(false);
  });

  test("支持带目录的路径且不区分大小写", () => {
    expect(isNovelImportFile("小说/第一卷/开端.TXT")).toBe(true);
    expect(isNovelImportFile("小说/第一卷/封面.PNG")).toBe(false);
  });
});

describe("历史剧本恢复", () => {
  test("只恢复合法的集数与字符串剧本", () => {
    const scripts = restoreScripts({ "1": "剧本一", "2": "剧本二", bad: "无效", "3": 42 });
    expect(scripts).toEqual({ 1: "剧本一", 2: "剧本二" });
  });

  test("空值和非对象返回空记录", () => {
    expect(restoreScripts(null)).toEqual({});
    expect(restoreScripts("abc")).toEqual({});
  });
});
