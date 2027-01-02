import { z } from "zod";

// ACT: @toonflow/publish —— 单平台发布适配器。
// 最小可验收子集：配置校验 + 输入归一化 + 上传抽象 + 合规元数据注入 + 状态查询。
// 后续扩展：封面 / 分区 / 声明 / 草稿保存 / 自动重试。

// ========== 平台枚举 ==========

export const platformCodes = z.enum(["douyin", "hongguo", "dramabox", "dramawave", "netshort", "reelshort"]);
export type PlatformCode = z.infer<typeof platformCodes>;

export const platformMeta: Record<PlatformCode, { label: string; site: string; baseApi: string }> = {
  douyin: { label: "抖音", site: "douyin.com", baseApi: "https://open.douyin.com" },
  hongguo: { label: "红果", site: "hongguo.baidu.com", baseApi: "https://openapi.hongguo.baidu.com" },
  // 海外平台（stub，baseApi 为占位，不真实调用；spec 5.10.1.5）
  dramabox: { label: "DramaBox", site: "dramabox.com", baseApi: "https://api.dramabox.com" },
  dramawave: { label: "DramaWave", site: "dramawave.com", baseApi: "https://api.dramawave.com" },
  netshort: { label: "NetShort", site: "netshort.com", baseApi: "https://api.netshort.com" },
  reelshort: { label: "ReelShort", site: "reelshort.com", baseApi: "https://api.reelshort.com" },
};

/** 海外平台集合：变现模式按市场区分，且必须可降级（OVERSEAS_PLATFORM_DOWN）。 */
export const overseasPlatforms: readonly PlatformCode[] = ["dramabox", "dramawave", "netshort", "reelshort"];
export function isOverseasPlatform(platform: PlatformCode): boolean {
  return overseasPlatforms.includes(platform);
}

// ========== 发布配置 Schema（输入归一化在 schema 层做） ==========

// ACT: 所有平台配置统一走 publishSchema.safeParse → 缺失字段 / 类型错误在进入适配器前被拦截。
// 避免经验里 file_path vs file_name 不一致的问题。

export const publishSchema = z.object({
  /** 平台代码 */
  platform: platformCodes,
  /** 视频文件路径（工作区内相对路径或绝对路径） */
  videoPath: z.string().min(1),
  /** 标题 */
  title: z.string().min(1).max(50),
  /** 描述 */
  description: z.string().max(500).optional(),
  /** 标签（#话题） */
  tags: z.array(z.string().startsWith("#")).max(10).optional().default([]),
  /** AIGC 标识显式水印文本（合规强制注入） */
  aigcLabel: z.string().default("AI生成 · Toonflow"),
  /** C2PA manifest 伴生文件路径 */
  c2paManifestPath: z.string().optional(),
  /** FFmpeg drawtext 水印滤镜（合规管道生成） */
  drawtextFilter: z.string().optional(),
  /** 发布可见性 */
  visibility: z.enum(["public", "private", "friend"]).default("public"),
  /** 额外平台强相关参数（不做 schema 校验，各适配器自己处理） */
  platformExtra: z.record(z.string(), z.unknown()).optional(),
  /** 三关卡门禁输入（授权链 + 防撞 + AIGC 标识），发布前强制校验，不可绕过。
   *  schema 在本包内定义（与 server 各自维护），避免 Bun 隔离安装下跨包 zod 版本类型不兼容。 */
  compliance: z.object({
    outlets: z.array(z.string().min(1)).min(1),
    plannedUntil: z.number().nonnegative(),
    license: z.object({
      licenseId: z.string().optional(),
      scope: z.array(z.string()).optional(),
      validFrom: z.number().optional(),
      validTo: z.number().optional(),
      coveredOutlets: z.array(z.string()).optional(),
    }).optional(),
    licenseRequired: z.boolean().optional(),
    scanInput: z.object({
      prompt: z.string().optional(),
      referenceHashes: z.array(z.string()).optional(),
      characterNames: z.array(z.string()).optional(),
      styleKeywords: z.array(z.string()).optional(),
    }).default({}),
    identity: z.object({
      platform: z.literal("Toonflow"),
      generatedAt: z.number(),
      modelIds: z.array(z.string()).default([]),
      promptHash: z.string().optional(),
      nodeChain: z.array(z.string()).default([]),
      projectRef: z.object({ name: z.string(), sceneId: z.string().optional(), episode: z.number().optional() }),
      anchorRefs: z.array(z.object({ characterId: z.string(), assetType: z.string(), assetHash: z.string() })).optional(),
    }),
    watermarked: z.boolean(),
    c2paEmbedded: z.boolean(),
  }),
});

export type PublishInput = z.infer<typeof publishSchema>;

// ========== 发布任务状态 ==========

export type PublishStatus = "pending" | "uploading" | "uploaded" | "publishing" | "published" | "simulated" | "failed";

export interface PublishResult {
  /** 关联的输入（归一化后） */
  input: PublishInput;
  /** 平台返回的发布 ID */
  platformPostId?: string;
  /** 发布 URL（如果有） */
  publishUrl?: string;
  /** 最终状态 */
  status: PublishStatus;
  /** 是否为模拟发布（未真实上传） */
  simulated?: boolean;
  /** 是否发生降级（如海外平台不可用转物料包/排队） */
  degraded?: boolean;
  /** 耗时 ms */
  elapsedMs: number;
  /** 合规注入详情 */
  compliance: { aigcInjected: boolean; c2paAttached: boolean };
  /** 错误信息（失败时） */
  error?: string;
  /** 平台原始响应（调试用） */
  rawResponse?: unknown;
}

// ========== 适配器接口 ==========

/**
 * 每个平台实现这个接口。registry 统一注册，publish 总入口调度。
 * 签名：(归一化后输入) → Promise<PublishResult>
 */
export interface PublishAdapter {
  readonly platform: PlatformCode;
  readonly label: string;
  /** 是否海外平台（用于出海独立核算与降级处理） */
  readonly overseas?: boolean;

  /** 上传 + 发布 + 合规注入，一次性完成。当前版本是 stub（不调真实 API）。 */
  publish(input: PublishInput): Promise<PublishResult>;

  /** 查询发布状态（如果平台支持轮询） */
  getStatus?(platformPostId: string): Promise<PublishStatus>;
}
