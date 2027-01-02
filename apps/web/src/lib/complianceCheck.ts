import http from "@/lib/http";

// ACT: 合规校验统一入口。判定规则全部由服务端 @toonflow/compliance 提供，前端只负责收集输入与展示结论。

export interface AigcFiveInput {
  headerFirstFiveSeconds: boolean;
  lastingAtLeastThreeSeconds: boolean;
  centered: boolean;
  unobstructed: boolean;
  preservedInClips: boolean;
}

export interface AigcFiveResult {
  pass: boolean;
  unmet: string[];
}

export interface C2paInput {
  modelId: string;
  trainingDataCutoff: string;
  frameSemanticTags: string[];
}

export interface C2paResult {
  pass: boolean;
  missing: string[];
}

export interface FilingInput {
  licenseDoc: string;
  filingNo: string;
  plannedOnlineAt: string;
  rule?: { pattern?: string };
}

export interface FilingResult {
  pass: boolean;
  blocks: string[];
  formatPending: boolean;
}

export type SelfCheckState = "todo" | "done" | "na";

export interface SelfCheckItem {
  key: string;
  label?: string;
  state: SelfCheckState;
}

export interface SelfCheckResult {
  pass: boolean;
  todo: string[];
  na: string[];
}

export async function checkAigcMark(input: AigcFiveInput) {
  return http<AigcFiveResult>({ method: "POST", url: "/api/compliance/aigcCheck", data: input });
}

export async function validateC2pa(input: C2paInput) {
  return http<C2paResult>({ method: "POST", url: "/api/compliance/c2paManifest", data: input });
}

export async function validateFiling(input: FilingInput) {
  return http<FilingResult>({ method: "POST", url: "/api/compliance/filing", data: input });
}

export async function runSelfCheck(items: SelfCheckItem[]) {
  return http<SelfCheckResult>({ method: "POST", url: "/api/compliance/selfCheck", data: { items } });
}
