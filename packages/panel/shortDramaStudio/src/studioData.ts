import type { PanelContext } from "@toonflow/panel-scaffold/runtime";
import { readProjects, type DramaProject } from "./projects";
import { defaultPrompts } from "./prompts";

export type PromptKey = keyof typeof defaultPrompts;
export type StudioPrompts = Record<PromptKey, string>;
export const promptNames: Record<PromptKey, string> = {
  episodeRegex: "分集规则",
  extractRole: "人物与造型提取",
  extractScene: "场景提取",
  extractProp: "道具提取",
  extractAssetIds: "剧集资产匹配",
  splitScript: "剧本拆分",
  assetImage: "资产绘图",
  videoPrompt: "分镜视频",
  refinePrompt: "提示词优化",
};
export const promptKeys = Object.keys(promptNames) as PromptKey[];
const promptVersion = 1;

// 登记项目时也曾将内置正文整套保存。按原版发布内容的指纹识别未编辑项，不能仅凭版本号覆盖用户修改。
const bundledDigests: StudioPrompts = {
  episodeRegex: "f51cd8967487e537e8bccf7bcebb2e159f9a512a69180b24bd594127c415b75e",
  extractRole: "ba996ad8398d8367dd6165b54d4e70770caa97e133268c7a449e7f92ffb98654",
  extractScene: "7e8f05c05afd44cd9b301b0b7b700699a61b134b5cb9f437214a89664fc2f65f",
  extractProp: "870c79c67fa9fff6e35d4917ef7bb580b5ca4c3b1bc526fb05fea8852770873c",
  extractAssetIds: "df0f3f232038cb8bc49e8947b6e38adc450648e24a1df718e19cb8b58d3e70ef",
  splitScript: "e0a97205dba7bb20728816e975fd4e7010ecd21f3ea81d985f8f96873f6ba246",
  assetImage: "52da0db6b89aa11b6381dd1123551476ebc79e3a33cb221ee2a7e7ecaf0225d1",
  videoPrompt: "8c41d4d86820da77b41cc1f87131f331557fccac4bf2e1e736ae11a96f6d1cd8",
  refinePrompt: "2d2c4c06d7541f11266edc25fc906482b523125d39a7db0427c0bbe87b84d14d",
};

export async function readStudio(data: Record<string, unknown>) {
  if (data.promptVersion !== undefined && data.promptVersion !== promptVersion) {
    throw new Error("提示词版本不匹配，请检查短剧工作室版本");
  }
  const saved = data.prompts;
  if (saved !== undefined && (!saved || typeof saved !== "object" || Array.isArray(saved))) {
    throw new Error("短剧提示词数据格式有误，已停止读写");
  }
  const prompts = { ...defaultPrompts, ...saved };
  await Promise.all(promptKeys.map(async key => {
    if (typeof prompts[key] !== "string" || !prompts[key].trim()) throw new Error(`「${promptNames[key]}」提示词格式有误`);
    if (prompts[key] === defaultPrompts[key] || !crypto.subtle) return;
    const bytes = new TextEncoder().encode(prompts[key]);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (hex === bundledDigests[key]) prompts[key] = defaultPrompts[key];
  }));
  return { ...data, projects: readProjects(data), promptVersion, prompts };
}

export async function registerProject(db: PanelContext["db"], project: DramaProject) {
  const data = await readStudio(await db.read());
  data.projects = [project, ...data.projects.filter(item => item.directory !== project.directory)];
  await db.write(data);
  return data.projects;
}

export async function removeProjectEntry(db: PanelContext["db"], directory: string) {
  // 仅更新插件索引。即使工作目录已移动或无法访问，也能移除失效的卡片。
  const data = await db.read();
  const projects = readProjects(data).filter(item => item.directory !== directory);
  await db.write({ ...data, projects });
  return projects;
}

export async function savePrompts(db: PanelContext["db"], initial: StudioPrompts, draft: StudioPrompts) {
  const data = await readStudio(await db.read());
  for (const key of promptKeys) {
    if (draft[key] === initial[key]) continue;
    if (data.prompts[key] !== initial[key] && data.prompts[key] !== draft[key]) {
      throw new Error(`「${promptNames[key]}」已在其他窗口修改，请保留当前编辑内容并重新打开设置`);
    }
    if (!draft[key].trim()) throw new Error(`「${promptNames[key]}」不能为空`);
    const variables = defaultPrompts[key].match(/\{[a-zA-Z]+\}/g) ?? [];
    const missing = variables.find(variable => !draft[key].includes(variable));
    if (missing) throw new Error(`「${promptNames[key]}」缺少参数 ${missing}`);
    data.prompts[key] = draft[key];
  }
  await db.write(data);
}
