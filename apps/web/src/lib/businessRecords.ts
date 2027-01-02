import axios from "axios";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import useBusinessDocument, { type BusinessRecord } from "@/lib/businessDocument";

// ACT: 漫剧业务记录统一落在工作区 business/<module>.json，避免引入数据库。
// 每个模块一个文件，整文件原子覆盖；量级为数百条时可直接读写，超过 1 万条应改为分页文件。
export const businessModules = {
  workbench: "工作台",
  inspect: "多维体检",
  guide: "使用向导",
  oneClick: "一句话成片",
  novel: "小说改剧",
  prompt: "提示词工坊",
  knowledge: "知识库",
  agentCommand: "Agent 指挥",
  insight: "智能驾驶舱",
  storyboard: "分镜生成",
  storyboardScript: "分镜剧本",
  worldState: "世界状态",
  character: "角色资产",
  assetLibrary: "资产库",
  canvas: "自由画布",
  director: "导演中枢",
  audio: "音频合成",
  editing: "剪辑审查",
  aesthetic: "美学评审",
  review: "专业审查",
  compliance: "合规收益",
  notary: "存证确权",
  benchmark: "爆款拆解",
  policy: "政策规则",
  traffic: "投流分析",
  consumption: "内容消费",
  audience: "观众洞察",
  fans: "粉丝互动",
  crisis: "舆情预警",
  rival: "竞品监测",
  accountMatrix: "账号矩阵",
  idea: "灵感选题",
  schedule: "档期排播",
  genreOps: "题材发行",
  production: "制片协同",
  biz: "经营分析",
  mode: "双轨模式",
  ledger: "资产账本",
  merch: "衍生商业",
  series: "系列规划",
  pilot: "项目驾驶舱",
  platform: "发布平台",
  release: "封装发布",
  overseas: "出海工作流",
  characterOps: "角色运营",
  evolve: "共创进化",
  harness: "调度降本",
  governance: "共创治理",
  match: "撮合生态",
  academy: "创作者学院",
  digitalHuman: "数字人分身",
} as const;

export type BusinessModuleKey = keyof typeof businessModules;
export type { BusinessRecord } from "@/lib/businessDocument";

const businessDirectory = "business";

export function businessFileOf(module: BusinessModuleKey) {
  return `${businessDirectory}/${module}.json`;
}

function isNotFound(error: unknown) {
  return axios.isAxiosError(error) && error.response?.status === 404;
}

export async function readBusinessRecords(directory: string, module: BusinessModuleKey): Promise<BusinessRecord[]> {
  return useBusinessDocument(directory, module).readAll();
}

export async function writeBusinessRecords(directory: string, module: BusinessModuleKey, records: BusinessRecord[]) {
  await useBusinessDocument(directory, module).write(records);
}

export async function addBusinessRecord(
  directory: string,
  module: BusinessModuleKey,
  input: { title: string; status?: string; fields?: Record<string, unknown> },
) {
  const now = Date.now();
  const record: BusinessRecord = {
    id: crypto.randomUUID(),
    title: input.title.trim() || "未命名记录",
    status: input.status ?? "todo",
    createdAt: now,
    updatedAt: now,
    fields: input.fields ?? {},
  };
  await useBusinessDocument(directory, module).append(record);
  return record;
}

export async function updateBusinessRecord(
  directory: string,
  module: BusinessModuleKey,
  id: string,
  patch: Partial<Pick<BusinessRecord, "title" | "status" | "fields">>,
) {
  const document = useBusinessDocument(directory, module);
  const records = await document.readAll();
  if (!records.some(item => item.id === id)) throw new Error("记录不存在，可能已被删除");
  const { record } = await document.patch(id, patch);
  return record;
}

export async function removeBusinessRecord(directory: string, module: BusinessModuleKey, id: string) {
  const document = useBusinessDocument(directory, module);
  const records = await document.readAll();
  const next = records.filter(item => item.id !== id);
  if (next.length === records.length) return;
  await document.write(next);
}

// ACT: 只读取实际存在的模块文件，并按页取首屏，避免工作台全量并发读取数百条记录。
export async function readAllBusinessRecords(directory: string, modules: BusinessModuleKey[] = Object.keys(businessModules) as BusinessModuleKey[]) {
  const result = Object.fromEntries(modules.map(module => [module, [] as BusinessRecord[]])) as Record<BusinessModuleKey, BusinessRecord[]>;
  const files = useWorkspaceFiles(directory);
  let entries: { name: string; type: "file" | "directory" }[];
  try {
    ({ entries } = await files.list(businessDirectory));
  } catch (error) {
    if (isNotFound(error)) return result;
    throw error;
  }
  const existing = new Set(entries.filter(entry => entry.type === "file" && /\.json$/i.test(entry.name)).map(entry => entry.name.replace(/\.json$/i, "")));
  await Promise.all(modules.map(async module => {
    if (existing.has(module)) result[module] = (await useBusinessDocument(directory, module).read({ page: 1 })).records;
  }));
  return result;
}