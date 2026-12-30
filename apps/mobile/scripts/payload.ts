import { cp, existsSync, mkdir, readFile, readdir, realpath, rm, writeAtomic } from "@toonflow/file";
import { isAbsolute, join, relative, resolve } from "node:path";
import { version } from "../../../package.json";

const mobileRoot = resolve(import.meta.dir, "..");
const projectRoot = resolve(mobileRoot, "../..");

type PayloadTarget = { platform: "android" | "ohos" } | { platform: "ios"; bundleName: string };

export async function buildPayload(staging: string, target: PayloadTarget) {
  const { platform } = target;
  const buildRoot = resolve(projectRoot, "build", platform === "android" ? "mobile" : platform);
  const bundleName = platform === "ios" ? target.bundleName : undefined;
  await mkdir(buildRoot, { recursive: true });
  if (existsSync(staging)) {
    const path = relative(await realpath(buildRoot), await realpath(staging));
    if (!path || path.startsWith("..") || isAbsolute(path)) throw new Error(`拒绝清理构建目录之外的路径：${staging}`);
    await rm(staging, { recursive: true });
  }
  const payload = platform === "ohos" ? staging : join(staging, "payload");
  await mkdir(payload, { recursive: true });

  const entrypoints = [join(mobileRoot, "src/server.ts")];
  if (platform === "ohos") entrypoints.push(join(projectRoot, "compat/ohos/host.ts"));
  if (!bundleName) entrypoints.push(
    join(projectRoot, "packages/mcp/src/stdio.ts"), join(projectRoot, "packages/ffmpeg/src/ffmpegWorker.ts"),
    join(projectRoot, "apps/server/src/utils/localModel/onnx/localModelProcess.ts"), join(projectRoot, "packages/tools/sandbox/src/sandboxProcess.ts"),
  );
  const result = await Bun.build({
    entrypoints, target: "bun", format: "esm", splitting: !bundleName, outdir: bundleName ? staging : payload,
    naming: bundleName ?? "[name].js", minify: true,
    external: ["@silvia-odwyer/photon-node", "@firecrawl/anydoc", "@firecrawl/anydoc-wasm", "just-bash"],
    define: { "process.env.appVersion": JSON.stringify(process.env.appVersion?.trim() || version) },
  });
  if (!result.success) throw new AggregateError(result.logs, "构建移动端服务失败");
  for (const directory of ["web", "nodes", "tools", "ext", "panel", "skills"]) {
    await cp(join(projectRoot, "build", directory), join(payload, directory), { recursive: true });
  }
  // 单文件入口不加载外部模块，鸿蒙的 anydoc 只保留 WASM。
  if (!bundleName) await cp(join(projectRoot, "build/server/node_modules"), join(payload, "node_modules"), {
    recursive: true,
    filter: (source) => !/[\\/]@firecrawl[\\/]anydoc-(?!wasm$)[^\\/]+$/.test(source) || (platform === "android" && source.endsWith("anydoc-android-arm64")),
  });
  const revision = new Bun.CryptoHasher("sha256");
  const files: Record<string, Uint8Array | string> = {};
  async function hashPayload(directory: string) {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await hashPayload(path);
      else {
        const name = relative(payload, path).replaceAll("\\", "/");
        const bytes = await readFile(path);
        revision.update(name).update("\0").update(bytes).update("\0");
        if (platform === "android") files[name] = bytes;
      }
    }
  }
  await hashPayload(payload);
  files["revision.txt"] = revision.digest("hex");
  if (platform !== "android") await writeAtomic(join(payload, "revision.txt"), files["revision.txt"]);
  return files;
}
