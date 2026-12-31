import u from "@/utils";
import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { maxSystemPromptLength } from "@/agent/runtime/prompt";
import { t } from "@/lib/i18n";
import { accountProviderSchema, localProviderSchema } from "@/utils/ai";
import { nodeToolPermissionsSchema } from "@toonflow/tool-canvas/runtime";

const router = Router();
let saveQueue = Promise.resolve();
const revision = z.number().int().min(0).max(2147483646);
// 多租户只收个人偏好，白名单外的字段保存时丢弃，不按单机字段校验；版本号必填，用来做条件更新。
const multiTenantFields = validateFields({ expectedRevision: revision, settings: z.record(z.string(), z.json()).and(z.object({ agentNodeTools: nodeToolPermissionsSchema.optional() })) });
const standaloneFields = validateFields({ expectedRevision: revision.optional(), settings: z.record(z.string(), z.json()).and(z.object({
  agentSystemPrompt: z.string().max(maxSystemPromptLength, { error: () => t`系统提示词不能超过 ${maxSystemPromptLength} 个字符` }).optional(),
  agentNodeTools: nodeToolPermissionsSchema.optional(),
  customProviders: z.array(localProviderSchema.and(z.object({
    id: z.string().min(1).refine(value => value.toLowerCase() !== "toonflow", "toonflow 为账号供应商保留 ID"), label: z.string(),
  }))).optional(),
  toonflowProvider: accountProviderSchema.nullable().optional(),
  disabledProviders: z.object({ text: z.array(z.string()).optional(), media: z.array(z.string()).optional() }).optional(),
  desktopAutoUpdate: z.boolean().optional(),
  desktopCloseBehavior: z.enum(["tray", "quit", "ask"]).optional(),
  desktopUpdateSource: z.enum(["official", "github", "custom"]).optional(),
  desktopUpdateCustomUrl: z.string().max(2048).refine(value => !value || u.desktop.isValidUpdateUrl(value),
    "自定义更新源必须是不含账号、查询参数或锚点的 HTTP(S) 地址").optional(),
  mcp: z.object({ enabled: z.boolean().optional(), token: z.string().optional(), port: z.number().int().min(1).max(65535).optional() }).optional(),
})).refine(value => value.desktopUpdateSource !== "custom" || !!value.desktopUpdateCustomUrl, {
  path: ["desktopUpdateCustomUrl"], message: "选择自定义更新源前，请先填写有效地址",
}) });

export default router.put("/", (req, res, next) => (u.multiTenant.isEnabled() ? multiTenantFields : standaloneFields)(req, res, next), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const { settings } = req.body;
  // 多租户只读写当前账号的个人偏好，不接触单机设置；管理员与成员规则相同。
  if (u.multiTenant.isEnabled()) {
    const user = u.multiTenant.requestIdentity(req);
    if (!user) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
    const saved = await u.multiTenant.accountSettings().write(user.id, u.multiTenant.userSettings(settings), req.body.expectedRevision);
    res.set("X-Toonflow-Settings-Revision", String(saved.revision));
    return res.json(success({ aiModels: await u.ai.listAiModels() }, "设置已保存"));
  }
  // ACT: 串行保存完整快照，避免较早的请求覆盖较晚的配置。
  // 带了修订号就先核对：同一服务的别的窗口或客户端先保存过时返回 409，由前端合并后再存，不拿旧快照整份覆盖；不带的调用方照旧直接保存。
  const saving = saveQueue.then(async () => {
    u.removeLegacySettings(settings);
    u.cleanNodeMenuSettings(settings);
    const previousSettings = u.conf.get("settings", {});
    if (req.body.expectedRevision !== undefined && req.body.expectedRevision !== u.settingsRevision(previousSettings)) {
      throw Object.assign(new Error("设置已更新，请重新读取后保存"), { status: 409 });
    }
    const previousAccount = previousSettings.toonflowAccount as { token?: unknown } | null | undefined;
    const nextAccount = settings.toonflowAccount as { token?: unknown } | null | undefined;
    if (!nextAccount?.token || nextAccount.token !== previousAccount?.token) settings.toonflowProvider = null;
    u.conf.set("settings", settings);
    res.set("X-Toonflow-Settings-Revision", String(u.settingsRevision(u.conf.get("settings", {}))));
    await u.mcpRuntime.reloadMcpRuntime();
    return { customProviders: settings.customProviders ?? [], mediaProviderConfigs: settings.mediaProviderConfigs ?? {}, toonflowProvider: settings.toonflowProvider ?? null,
      aiModels: await u.ai.listAiModels(), nodeMenu: u.conf.get("settings.general.nodeMenu") ?? null };
  });
  saveQueue = saving.then(() => {}, () => {});
  res.json(success(await saving, "设置已保存"));
});
