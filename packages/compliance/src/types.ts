// ACT: 合规管道的核心类型。三层：防撞筛查 → AIGC 标识注入（显式水印 + C2PA manifest）→ 授权链校验。
// 所有结构都设计成"当前能跑 + 后续接外部数据源"的占位模式。

// ========== 防撞筛查 ==========
export type CollisionSeverity = "pass" | "warn" | "block";

export interface CollisionHit {
  /** 撞库对象类型 */
  target: "prompt" | "referenceImage" | "characterName" | "style";
  /** 撞库内容（前 100 字 / hash 前缀） */
  fingerprint: string;
  /** 相似分数 0-100 */
  score: number;
  /** 外部库引用（当前占位，后续接版权数据库） */
  source: string;
  /** 建议动作 */
  severity: CollisionSeverity;
  /** 说明 */
  reason: string;
}

export interface AntiCollisionReport {
  pass: boolean;
  hits: CollisionHit[];
  /** 扫描了多少条目 */
  scanned: number;
  /** 扫描耗时 ms */
  durationMs: number;
}

// ========== AIGC 标识注入 ==========
export interface AigcIdentity {
  /** 生成平台：Toonflow */
  platform: "Toonflow";
  /** 生成时间戳 */
  generatedAt: number;
  /** 生成模型 ID（来自 ModelCatalog） */
  modelIds: string[];
  /** 提示词 hash（前 16 位） */
  promptHash?: string;
  /** 工具链：哪些节点参与了生成 */
  nodeChain: string[];
  /** World State 引用（项目名 + sceneId） */
  projectRef: { name: string; sceneId?: string; episode?: number };
  /** 角色锚定资产引用 */
  anchorRefs?: { characterId: string; assetType: string; assetHash: string }[];
}

export interface WatermarkOptions {
  /** 显式水印文本 */
  text: string;
  /** 位置 */
  position: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** 字号 pt */
  fontSize: number;
  /** 不透明度 0-100 */
  opacity: number;
  /** 字体颜色 */
  color: string;
  /** 是否注入 C2PA manifest */
  c2paEnabled: boolean;
}

export const defaultWatermark: WatermarkOptions = {
  text: "AI生成 · Toonflow",
  position: "bottom-right",
  fontSize: 24,
  opacity: 70,
  color: "white",
  c2paEnabled: true,
};

// ========== C2PA Manifest ==========
// ACT: C2PA 规范 https://c2pa.org/specifications/
// 当前版本输出符合规范结构的 JSON，后续接 c2pa-rs SDK 做真正的签名和 embed。
export interface C2PAAssertion {
  claimType: string;
  label?: string;
  data: Record<string, unknown>;
}

export interface C2PAManifest {
  /** C2PA manifest version */
  version: string;
  /** 生成工具 */
  generator: string;
  /** 生产信息 claim */
  assertions: C2PAAssertion[];
  /** 签名占位（后续接 c2pa-rs 填充） */
  signature?: { type: string; value: string };
  /** 关联的 AIGC 身份 */
  aigcIdentity: AigcIdentity;
}

// ========== 合规总报告 ==========
export interface ComplianceReport {
  pass: boolean;
  /** 防撞筛查结果 */
  collision: AntiCollisionReport;
  /** AIGC 标识是否已注入 */
  identityInjected: boolean;
  /** C2PA manifest 路径（已落盘时） */
  manifestPath?: string;
  /** 显式水印已加 */
  watermarked: boolean;
  /** 总耗时 */
  durationMs: number;
  /** 警告但放行的项 */
  warnings: string[];
  /** 自检七项（可选，旧调用不受影响） */
  selfCheck?: SelfCheckResult;
  /** AIGC 五项标记校验 */
  aigcFive?: AigcFiveResult;
  /** C2PA 三断言校验 */
  c2paAssertions?: C2paAssertionsResult;
  /** 备案材料校验 */
  filing?: FilingResult;
}

// ========== 发布闸门新增校验 ==========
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

export type AigcFiveKey = "headerFirstFiveSeconds" | "lastingAtLeastThreeSeconds" | "centered" | "unobstructed" | "preservedInClips";

export type AigcFiveInput = Record<AigcFiveKey, boolean>;

export interface AigcFiveResult {
  pass: boolean;
  unmet: AigcFiveKey[];
}

export type C2paAssertionKey = "modelId" | "trainingDataCutoff" | "frameSemanticTags";

export interface C2paAssertionInput {
  modelId: string;
  trainingDataCutoff: string;
  frameSemanticTags: string[];
}

export interface C2paAssertionsResult {
  pass: boolean;
  missing: C2paAssertionKey[];
}

export interface FilingInput {
  licenseDoc: string;
  filingNo: string;
  plannedOnlineAt: number | string;
  rule?: { pattern?: string };
}

export interface FilingResult {
  pass: boolean;
  blocks: string[];
  formatPending: boolean;
}

// ========== 授权链范围匹配（M4）==========
export interface LicenseScope {
  licenseId: string;
  /** 授权范围标签，如 ["国内分账","海外分发"] */
  scope: string[];
  /** 授权生效时间戳 ms */
  validFrom: number;
  /** 授权截止时间戳 ms */
  validTo: number;
  /** 授权覆盖的出口代码列表 */
  coveredOutlets: string[];
}

export interface LicenseWindowRisk {
  outlet: string;
  /** 计划上线需要覆盖到的截止时间点 */
  requiredUntil: number;
  /** 授权实际截止时间 */
  validTo: number;
}

export interface LicenseCheckResult {
  /** 是否放行：仅由范围覆盖与字段完整性决定；期限不足只标记风险不阻断（对齐 spec 5.9.1.2） */
  pass: boolean;
  /** 授权未覆盖、需要阻断的出口 */
  blockedOutlets: string[];
  /** 期限短于计划上线周期的出口（窗口期风险，警告） */
  windowRisk: LicenseWindowRisk[];
  /** 缺失的必填字段 */
  missingFields: string[];
}

// ========== C2PA 真签名（M4，仅 server 端加载 native）==========
export interface C2paSignCredentials {
  /** 证书链 PEM：叶证书在前，后跟根 CA */
  certChainPem: string;
  /** 叶证书私钥，PKCS#8 PEM（BEGIN PRIVATE KEY） */
  privateKeyPem: string;
}
