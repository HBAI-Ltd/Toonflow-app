import axios from "axios";
import useWorkspaceFiles from "@/lib/workspaceFiles";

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

export interface BusinessRecord {
  id: string;
  title: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  fields: Record<string, unknown>;
}

interface BusinessFile {
  schemaVersion: number;
  module: string;
  records: BusinessRecord[];
  updatedAt: number;
}

const businessDirectory = "business";

export function businessFileOf(module: BusinessModuleKey) {
  return `${businessDirectory}/${module}.json`;
}

function isNotFound(error: unknown) {
  return axios.isAxiosError(error) && error.response?.status === 404;
}

async function ensureBusinessDirectory(directory: string) {
  const files = useWorkspaceFiles(directory);
  const { entries } = await files.list();
  if (entries.some(entry => entry.type === "directory" && entry.name.toLowerCase() === businessDirectory)) return files;
  await files.mkdir(businessDirectory);
  return files;
}

export async function readBusinessRecords(directory: string, module: BusinessModuleKey): Promise<BusinessRecord[]> {
  const files = useWorkspaceFiles(directory);
  try {
    const data = await files.readJson<BusinessFile>(businessFileOf(module));
    return Array.isArray(data.records) ? data.records : [];
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
}

export async function writeBusinessRecords(directory: string, module: BusinessModuleKey, records: BusinessRecord[]) {
  const files = await ensureBusinessDirectory(directory);
  const data: BusinessFile = { schemaVersion: 1, module, records, updatedAt: Date.now() };
  await files.writeJson(businessFileOf(module), data);
}

export async function addBusinessRecord(
  directory: string,
  module: BusinessModuleKey,
  input: { title: string; status?: string; fields?: Record<string, unknown> },
) {
  const records = await readBusinessRecords(directory, module);
  const now = Date.now();
  const record: BusinessRecord = {
    id: crypto.randomUUID(),
    title: input.title.trim() || "未命名记录",
    status: input.status ?? "todo",
    createdAt: now,
    updatedAt: now,
    fields: input.fields ?? {},
  };
  records.push(record);
  await writeBusinessRecords(directory, module, records);
  return record;
}

export async function updateBusinessRecord(
  directory: string,
  module: BusinessModuleKey,
  id: string,
  patch: Partial<Pick<BusinessRecord, "title" | "status" | "fields">>,
) {
  const records = await readBusinessRecords(directory, module);
  const record = records.find(item => item.id === id);
  if (!record) throw new Error("记录不存在，可能已被删除");
  Object.assign(record, patch, { fields: patch.fields ?? record.fields, updatedAt: Date.now() });
  await writeBusinessRecords(directory, module, records);
  return record;
}

export async function removeBusinessRecord(directory: string, module: BusinessModuleKey, id: string) {
  const records = await readBusinessRecords(directory, module);
  const next = records.filter(item => item.id !== id);
  if (next.length === records.length) return;
  await writeBusinessRecords(directory, module, next);
}

export async function readAllBusinessRecords(directory: string) {
  const modules = Object.keys(businessModules) as BusinessModuleKey[];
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
    if (existing.has(module)) result[module] = await readBusinessRecords(directory, module);
  }));
  return result;
}
