import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { lstat, mkdir, readFile, withFileAccess, writeAtomic } from "@toonflow/file";
import { z } from "zod";
import conf from "@/utils/conf";
import { makeLocator, type Locator } from "./locatorRules";
import { canvasSite } from "./platforms";

const directory = join(dirname(conf.path), "canvasImportRules");
const byteLimit = 64 * 1024;

function validLocator({ selector, attributes }: Locator) {
  const className = selector.startsWith(".") ? selector.slice(1, selector.indexOf("[")) : undefined;
  try { return selector === makeLocator(className, ...attributes).selector; }
  catch { return false; }
}

// 只保存已验证的定位模板，节点 ID、连线端点、素材地址和对话均不进入文件。
const selector = z.string().min(1).max(192);
const attribute = z.string().min(1).max(61);
const ruleSchema = z.strictObject({
  nodes: z.array(z.strictObject({
    selector, attributes: z.array(attribute).length(1), kind: z.enum(["text", "image", "video", "audio", "group"]), exclude: z.literal(true).optional(),
  }).refine(validLocator).refine(({ attributes: [id] }) => id === "id" || id?.startsWith("data-"))).min(1).max(64).refine(nodes => nodes.some(node => !node.exclude)),
  edges: z.array(z.strictObject({
    selector, attributes: z.array(attribute).length(2), exclude: z.literal(true).optional(),
  }).refine(validLocator).refine(({ attributes: [from, to] }) =>
    from === "aria-label" ? to === from : from !== to && (from === "source" || from?.startsWith("data-"))
      && (to === "target" || to?.startsWith("data-")))).max(64),
});
export type PlatformRule = z.infer<typeof ruleSchema>;

function rulePath(origin: string) {
  const url = URL.parse(origin);
  if (!url || url.origin !== origin || !canvasSite("other", url)) {
    throw Object.assign(new Error("无法确定画布规则所属的网站。"), { status: 400 });
  }
  return join(directory, createHash("sha256").update(origin).digest("hex") + ".json");
}

async function checkDirectory() {
  if (!(await lstat(directory)).isDirectory()) throw new Error("画布规则目录无效。");
}

export async function loadRule(origin: string): Promise<PlatformRule | undefined> {
  const path = rulePath(origin);
  try {
    return await withFileAccess([path + ".lock"], "read", async () => {
      await checkDirectory();
      const info = await lstat(path);
      if (!info.isFile() || info.size > byteLimit) return;
      const content = await readFile(path, "utf8");
      return ruleSchema.safeParse(JSON.parse(content)).data;
    });
  } catch (cause) {
    if (cause instanceof SyntaxError || (cause as NodeJS.ErrnoException)?.code === "ENOENT") return;
    throw Object.assign(new Error("无法读取本机画布检测规则，请检查数据目录权限。", { cause }), { status: 500 });
  }
}

export async function saveRule(origin: string, rule: PlatformRule): Promise<void> {
  const path = rulePath(origin);
  const parsed = ruleSchema.safeParse(rule);
  if (!parsed.success) throw Object.assign(new Error("检测规则格式无效，未覆盖原有规则。"), { status: 422 });
  const content = JSON.stringify(parsed.data);
  if (Buffer.byteLength(content) > byteLimit) throw Object.assign(new Error("检测规则过大，未覆盖原有规则。"), { status: 413 });
  try {
    await withFileAccess([path + ".lock"], "write", async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await checkDirectory();
      await writeAtomic(path, content, { mode: 0o600 });
    });
  } catch (cause) {
    throw Object.assign(new Error("无法保存本机画布检测规则，请检查数据目录权限和磁盘空间。", { cause }), { status: 500 });
  }
}
