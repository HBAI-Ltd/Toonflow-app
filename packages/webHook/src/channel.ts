import type { Express, RequestHandler } from "express";
import { z } from "zod";
import type { AuthenticatedOptions } from "@toonflow/contracts/channel";
import { Toonflow } from "@toonflow/server/toonflow";
import type { BrowserRequest } from "./expressHook/request";
import { getAccountToken } from "./settings";

// 只注册明确支持的渠道操作。上游地址、请求头和响应校验均由 Toonflow 处理。
function route<T>(schema: z.ZodType<T>, run: (input: T, options: AuthenticatedOptions) => Promise<unknown>, account = true): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.get("x-toonflow-workspace") !== "1") throw Object.assign(new Error("只允许 Toonflow 页面访问渠道接口"), { status: 403 });
    const input = schema.parse(req.method === "POST" ? req.body : req.query);
    const token = account ? await getAccountToken() : "";
    if (account && (!token || req.get("authorization") !== `Bearer ${token}`)) {
      throw Object.assign(new Error("账号已变更或未登录，请重新登录"), { status: 401 });
    }
    const { signal } = (req as unknown as BrowserRequest).source;
    signal.throwIfAborted();
    const data = await run(input, { token, signal });
    if (account && await getAccountToken() !== token) throw Object.assign(new Error("账号已变更，请刷新后重试"), { status: 401 });
    res.json({ code: 200, data: data ?? null, message: "成功" });
  };
}

export function registerChannel(app: Express) {
  const channel = new Toonflow();
  const empty = z.strictObject({});
  const phone = z.string().trim().min(1).max(64);
  const verificationCode = z.string().trim().min(1).max(128);
  const password = z.string().min(6).max(4096);
  const bit = z.union([z.literal(0), z.literal(1)]);
  const id = z.number().int().positive();
  const timestamp = z.number().int().refine(value => Number.isFinite(new Date(value).getTime()));
  const pagination = {
    page: z.string().regex(/^\d+$/).transform(Number).pipe(id),
    limit: z.string().regex(/^\d+$/).transform(Number).pipe(id.max(100)),
  };

  app.get("/api/channel/user/getCaptcha", route(empty, (_, options) => channel.getCaptcha(options), false));
  app.post("/api/channel/user/login", route(z.strictObject({
    userName: z.string().trim().min(1).max(320), password: z.string().min(1).max(4096),
    captcha: verificationCode, originalCaptcha: z.string().min(1).max(4096),
  }), (input, options) => channel.login(input, options), false));
  app.post("/api/channel/user/sendSmsCode", route(z.strictObject({
    phone, verify: z.strictObject({ ticket: z.string().min(1).max(16384), randstr: z.string().min(1).max(4096) }),
    isForget: bit.nullable().optional(),
  }), (input, options) => channel.sendSmsCode(input, options), false));
  app.post("/api/channel/user/register", route(z.strictObject({
    userName: z.string().trim().min(1).max(200), phone, password, verificationCode, invitationCode: z.string().trim().max(200).optional(),
  }), (input, options) => channel.register(input, options), false));
  app.post("/api/channel/user/forgotPassword", route(z.strictObject({
    phone, verificationCode, newPassword: password, confirmPassword: password,
  }), (input, options) => channel.forgotPassword(input, options), false));

  app.get("/api/channel/account/getPreviewData", route(empty, (_, options) => channel.getPreviewData(options)));
  app.post("/api/channel/account/getUsageStatistics", route(z.strictObject({
    startTime: timestamp, finishTime: timestamp, modelName: z.string().trim().max(200).optional(), keyId: id.optional(),
    groupBy: z.enum(["model", "key"]).optional(),
  }), (input, options) => channel.getUsageStatistics(input, options)));
  app.post("/api/channel/account/getPointsConsumption", route(z.strictObject({
    startTime: timestamp, finishTime: timestamp, key: z.string().trim().max(1000).optional(),
  }), (input, options) => channel.getPointsConsumption(input, options)));
  app.get("/api/channel/account/getTaskRecords", route(z.strictObject({
    ...pagination, taskId: z.string().trim().max(200).optional(),
  }), (input, options) => channel.getTaskRecords(input, options)));
  app.get("/api/channel/model/getModelData", route(z.strictObject({
    type: z.enum(["all", "text", "image", "video", "audio"]),
  }), (input, options) => channel.getModelData(input, options)));
  app.get("/api/channel/provider/getSource", route(empty, (_, options) => channel.getProviderSource(options)));

  app.get("/api/channel/community/getAdvertisements", route(empty, (_, options) => channel.getAdvertisements(options), false));
  app.get("/api/channel/community/getSponsorList", route(empty, (_, options) => channel.getSponsorList(options), false));
  app.post("/api/channel/community/getExploreProjects", route(z.strictObject({
    cursor: z.string().max(4096).optional(), limit: id.max(50),
    categoryId: z.string().trim().max(200).optional(), searchKeyword: z.string().trim().max(1000).optional(),
  }), (input, options) => channel.getExploreProjects(input, options), false));
  const project = z.strictObject({ projectId: z.string().trim().min(1).max(200) });
  app.post("/api/channel/community/getExploreProject", route(project, ({ projectId }, options) => channel.getExploreProject(projectId, options), false));
  app.post("/api/channel/community/getExploreProcess", route(project, ({ projectId }, options) => channel.getExploreProcess(projectId, options), false));
  app.post("/api/channel/community/getExploreDownload", route(project, ({ projectId }, options) => channel.getExploreDownload(projectId, options), false));
  const extensions = { cover: /\.(jpe?g|png|webp)$/i, video: /\.(mp4|webm)$/i, download: /\.zip$/i };
  app.post("/api/channel/community/getExploreUploadSignature", route(z.strictObject({
    kind: z.enum(["cover", "video", "download"]), fileName: z.string().trim().min(1).max(255),
  }).refine(input => extensions[input.kind].test(input.fileName)), (input, options) => channel.getExploreUploadSignature(input, options)));
  const fileKey = z.string().min(1).max(512);
  app.post("/api/channel/community/uploadExploreProject", route(z.strictObject({
    title: z.string().trim().min(1).max(80), description: z.string().trim().max(500).optional(),
    coverKey: fileKey.startsWith("toonflow/explore/cover/"), videoKey: fileKey.startsWith("toonflow/explore/video/"),
    downloadKey: fileKey.startsWith("toonflow/explore/download/").optional(),
  }), (input, options) => channel.uploadExploreProject(input, options)));

  app.post("/api/channel/subAccounts/get", route(z.strictObject({
    page: id, limit: id.max(100), credential: z.string().trim().max(1000).optional(),
  }), (input, options) => channel.getSubAccounts(input, options)));
  app.post("/api/channel/subAccounts/create", route(z.strictObject({
    name: z.string().trim().min(1).max(200), quotaType: bit, expirationType: bit, balance: z.number().nonnegative().optional(), expiresAt: timestamp.optional(),
  }), (input, options) => channel.createSubAccount(input, options)));
  app.post("/api/channel/subAccounts/remove", route(z.strictObject({ id }), (input, options) => channel.removeSubAccount(input.id, options)));

  app.get("/api/channel/wallet/getPlans", route(empty, (_, options) => channel.getWalletPlans(options)));
  app.get("/api/channel/wallet/getPresentation", route(empty, (_, options) => channel.getWalletPresentation(options)));
  app.get("/api/channel/wallet/getActivity", route(empty, (_, options) => channel.getWalletActivity(options)));
  app.get("/api/channel/wallet/getOrders", route(z.strictObject(pagination), (input, options) => channel.getWalletOrders(input, options)));
  app.get("/api/channel/wallet/getBonusBatches", route(z.strictObject({
    ...pagination, status: z.enum(["available", "used", "expired"]),
  }), (input, options) => channel.getWalletBonusBatches(input, options)));
  app.get("/api/channel/wallet/getPaymentStatus", route(z.strictObject({
    orderNumber: z.string().trim().min(1).max(200),
  }), (input, options) => channel.getWalletPaymentStatus(input.orderNumber, options)));
  app.post("/api/channel/wallet/exchange", route(z.strictObject({
    code: z.string().trim().min(1).max(200),
  }), (input, options) => channel.exchangeWalletCode(input.code, options)));
  const money = z.number().refine(value => Number(value.toFixed(2)) === value);
  app.post("/api/channel/wallet/pay", route(z.strictObject({
    comboId: z.union([z.literal(-1), id]), payType: z.enum(["wechat", "alipay"]), customMoney: money.min(1).optional(),
    expectedAmount: money.min(0.01), expectedBonusAmount: z.number().nonnegative(),
    expectedBonus: z.strictObject({
      bonusAmount: z.number().nonnegative(), bonusActivityName: z.string().nullable(), bonusExpireMode: z.enum(["days", "fixed"]).nullable(),
      bonusValidDays: id.nullable(), bonusExpiresAt: timestamp.nonnegative().nullable(),
    }),
  }), (input, options) => channel.createWalletPayment(input, options)));

  app.post("/api/channel/plugin/getPlugins", route(z.strictObject({
    page: id, limit: id.max(50), type: z.enum(["node", "tool", "skill", "agent", "ext", "panel", "all", "my", "collection"]),
    searchKeyword: z.string().trim().max(1000).optional(),
  }), (input, options) => channel.getPlugins(input, options)));
  app.post("/api/channel/plugin/toggleCollection", route(z.strictObject({ pluginId: id }), (input, options) => channel.toggleCollection(input.pluginId, options)));
  const plugin = z.strictObject({ type: z.enum(["node", "tool", "skill", "agent", "ext"]), identifier: z.string().trim().min(1).max(200) });
  app.post("/api/channel/plugin/getUploadSignature", route(z.strictObject({
    kind: z.enum(["cover", "video"]), fileName: z.string().trim().min(1).max(255),
  }).refine(input => extensions[input.kind].test(input.fileName)), async (input, options) => {
    const signature = await channel.getPluginUploadSignature(input, options);
    if (new URL(signature.uploadUrl).protocol !== "https:") throw Object.assign(new Error("插件素材上传地址必须使用 HTTPS"), { status: 502 });
    return signature;
  }));
  const pluginFile = z.strictObject({
    name: z.string().trim().min(1).max(200), desc: z.string().trim().max(20000).optional(),
    fileBase64: z.string().min(1).max(Math.ceil(20 * 1024 * 1024 / 3) * 4).base64(),
    fileName: z.string().trim().min(1).max(255).regex(/\.(js|zip)$/i),
    version: z.string().trim().min(1).max(128), demoVideoKey: fileKey.optional(), coverKey: fileKey.optional(),
  }).refine(({ fileName, fileBase64 }) => {
    const padding = fileBase64.endsWith("==") ? 2 : fileBase64.endsWith("=") ? 1 : 0;
    return fileBase64.length / 4 * 3 - padding <= (/\.zip$/i.test(fileName) ? 20 : 10) * 1024 * 1024;
  });
  app.post("/api/channel/plugin/uploadPlugin", route(pluginFile.safeExtend(plugin.shape)
    .refine(input => input.type !== "skill" || !!input.demoVideoKey)
    .refine(input => input.type !== "node" || !!input.coverKey)
    .refine(input => (input.type === "skill" || input.type === "agent") === /\.zip$/i.test(input.fileName)),
  (input, options) => channel.uploadPlugin(input, options)));
  app.post("/api/channel/plugin/updatePlugin", route(pluginFile.safeExtend({ id }), (input, options) => channel.updatePlugin(input, options)));
  const identity = plugin.extend({ type: plugin.shape.type.or(z.literal("panel")) });
  const results = z.array(identity.extend({ exists: z.boolean() }));
  app.post("/api/channel/plugin/getPluginExistence", route(z.strictObject({ plugins: z.array(identity).min(1) }), async ({ plugins }, options) => {
    const pending = new Set(plugins.map(item => `${item.type}:${item.identifier}`));
    if (pending.size !== plugins.length) throw Object.assign(new Error("待检查插件不能重复"), { status: 400 });
    const result = results.safeParse(await channel.getPluginExistence(plugins, options));
    if (!result.success || result.data.length !== plugins.length || result.data.some(item => !pending.delete(`${item.type}:${item.identifier}`))) {
      throw Object.assign(new Error("插件市场批量存在性响应格式不正确"), { status: 502 });
    }
    return result.data;
  }));
}
