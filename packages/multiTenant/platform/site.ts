import { supportedLocales } from "@toonflow/i18n";
import { bitmapSchema, imageMatches } from "@toonflow/multi-tenant-scaffold";
import { z } from "zod";
import { openPlatformStore } from "./tables";

// 站点与创作端维护：站点名称、公告、标识与登录页图片，以及创作端维护的开关、说明与定时结束。

// 只允许提供这些界面和创作偏好的默认值。未设置的字段由客户端沿用产品默认值。
const color = z.string().regex(/^#[\da-f]{6}$/i);
const canvasPattern = z.enum(["none", "dots", "lines"]);
const siteDefaults = z.strictObject({
  ui: z.strictObject({
    theme: z.enum(["light", "dark", "system"]),
    primaryColor: color,
    language: z.enum(["system", ...supportedLocales.map(locale => locale.code)] as const),
    fontScale: z.number().int().min(85).max(125),
    radius: z.number().int().min(0).max(16),
    desktopScale: z.number().int().min(10).max(300),
    mobileScale: z.number().int().min(10).max(300),
  }).partial(),
  general: z.strictObject({
    agentNotificationsEnabled: z.boolean(),
    canvasLayoutMode: z.enum(["default", "sideSearch", "centerControls", "zoomFirst", "pointerFirst", "compactTools", "cornerSearch"]),
    canvasCompositingEnabled: z.boolean(),
    canvasLightBackground: color,
    canvasLightPattern: canvasPattern,
    canvasLightPatternColor: color,
    canvasDarkBackground: color,
    canvasDarkPattern: canvasPattern,
    canvasDarkPatternColor: color,
    canvasEdgeStyle: z.enum(["dashed", "glow"]),
    canvasEdgeAnimationEnabled: z.boolean(),
    canvasEdgeGlowStyle: z.enum(["smooth", "meteor"]),
    canvasEdgeGlowColor: color,
    canvasEdgeGlowSize: z.number().int().min(1).max(16),
    canvasEdgeTrailLength: z.number().int().min(5).max(80),
    canvasEdgeFlowSpeed: z.number().int().min(25).max(300),
    canvasEdgeDensity: z.number().int().min(1).max(6),
    canvasConnectedNodeHighlightEnabled: z.boolean(),
    canvasDimUnrelatedEnabled: z.boolean(),
    canvasDimUnrelatedOpacity: z.number().int().min(0).max(100),
    canvasEdgeColorMode: z.enum(["none", "theme", "custom"]),
    canvasEdgeColor: color,
  }).partial(),
});

// 名称留空时使用产品默认名称；公告只展示给已登录的账号。
export const siteSettingsSchema = z.strictObject({
  siteName: z.string().trim().max(32).regex(/^[^\u0000-\u001f\u007f]*$/),
  announcement: z.string().trim().max(500),
  defaults: siteDefaults,
});
// 创作端维护：说明会显示在登录页和成员的维护页上，留空时显示默认文字。
// endsAt 是定时结束的时间（毫秒），0 表示不定时；到点后读取时视为已经结束。
export const maintenanceSchema = z.strictObject({ enabled: z.boolean(), message: z.string().trim().max(500), endsAt: z.number().int().min(0).max(8640000000000000) });
// ACT: 站点图片只接受位图；SVG 可以携带脚本，需要时再加上清洗与隔离后开放。标识限 512KB，登录页图片限 5MB（Base64 存在数据库里）。
// 大小不在这里限：保存时按图片分别核对（imageMatches），超出时给出对应的提示；请求体本身有 100MB 的上限。
export const siteImageSchema = bitmapSchema;
export type SiteSettings = z.infer<typeof siteSettingsSchema>;
export type SiteImage = z.infer<typeof siteImageSchema>;
export type Maintenance = z.infer<typeof maintenanceSchema>;
// 图片不传表示保留现有的，传 null 表示恢复默认。
export type SiteImages = { logo?: SiteImage | null; loginImage?: SiteImage | null };
export type SiteSnapshot = { settings: SiteSettings; hasLogo: boolean; hasLoginImage: boolean; revision: number };

const imageLimits = { logo: 512 * 1024, loginImage: 5 * 1024 * 1024 };
const setupSchema = z.strictObject({
  siteName: siteSettingsSchema.shape.siteName.optional(),
  logo: siteImageSchema.optional(),
  loginImage: siteImageSchema.optional(),
});
const defaultSite: SiteSettings = { siteName: "", announcement: "", defaults: { ui: {}, general: {} } };
function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

export function createSite(dataDirectory: string) {
  const database = () => openPlatformStore(dataDirectory);
  async function requireDatabase() {
    return await database() ?? fail("请先设置超级管理员账号", 409);
  }
  async function read(): Promise<SiteSnapshot> {
    const stored = await (await database())?.getSite();
    if (!stored) return { settings: defaultSite, hasLogo: false, hasLoginImage: false, revision: 0 };
    const parsed = siteSettingsSchema.safeParse(stored.configuration);
    if (!parsed.success) fail("站点设置无效，请联系管理员", 503);
    return { settings: parsed.data, hasLogo: stored.hasLogo, hasLoginImage: stored.hasLoginImage, revision: stored.revision };
  }
  return {
    read,
    async setup(values: unknown) {
      const { siteName, ...images } = setupSchema.parse(values);
      const { settings, revision } = await read();
      // 重开时只更新填写过的项。启动配置写回失败后再启动，已生效的设置不重复升版。
      const db = await requireDatabase();
      for (const name of ["logo", "loginImage"] as const) {
        const image = images[name];
        if (!image) continue;
        const previous = await db.getSiteImage(name);
        if (previous?.type === image.type && previous.data === image.data) images[name] = undefined;
      }
      const nextName = siteName || settings.siteName;
      if (nextName === settings.siteName && !images.logo && !images.loginImage) return;
      await this.save({ ...settings, siteName: nextName }, images, revision);
    },
    async readImage(name: keyof SiteImages) {
      const db = await database();
      const image = await db?.getSiteImage(name);
      const parsed = siteImageSchema.safeParse(image);
      return parsed.success ? { type: parsed.data.type, data: Buffer.from(parsed.data.data, "base64") } : undefined;
    },
    async save(input: SiteSettings, images: SiteImages, expectedRevision: number): Promise<SiteSnapshot> {
      const settings = siteSettingsSchema.parse(input);
      const checked: SiteImages = {};
      for (const name of ["logo", "loginImage"] as const) {
        const image = images[name];
        if (image === undefined) continue;
        checked[name] = image === null ? null : siteImageSchema.parse(image);
        if (checked[name] && !imageMatches(checked[name], imageLimits[name])) {
          fail(name === "logo" ? "标识图片须为 512KB 以内的 PNG、JPEG 或 WebP" : "登录页图片须为 5MB 以内的 PNG、JPEG 或 WebP", 400);
        }
      }
      const revision = z.number().int().min(0).max(2147483646).parse(expectedRevision);
      const db = await requireDatabase();
      if (!await db.writeSite(settings, checked, revision)) fail("站点设置已被更新，请重新加载后再保存", 409);
      const stored = await db.getSite();
      return { settings, hasLogo: stored?.hasLogo ?? false, hasLoginImage: stored?.hasLoginImage ?? false, revision: revision + 1 };
    },
    // 返回实际生效的状态：定时结束时间已过就当作没在维护，也不再带着过去的时间。
    async maintenance(): Promise<Maintenance> {
      const db = await database();
      const stored = db ? await db.getMaintenance() : { enabled: false, message: "", endsAt: 0 };
      const expired = !!stored.endsAt && Date.now() >= stored.endsAt;
      return { ...stored, enabled: stored.enabled && !expired, endsAt: expired ? 0 : stored.endsAt };
    },
    async setMaintenance(input: Maintenance) {
      const value = maintenanceSchema.parse(input);
      if (value.enabled && value.endsAt && value.endsAt <= Date.now()) fail("定时结束的时间须晚于现在", 400);
      await (await requireDatabase()).setMaintenance(value);
      return value;
    },
  };
}
