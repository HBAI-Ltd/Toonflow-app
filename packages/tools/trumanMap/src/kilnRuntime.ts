import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdir, readFile, writeAtomic } from "@toonflow/file";
import { validateSourcePolicy } from "./sourcePolicy";

export type KilnRenderResult = { glb: Buffer; tris: number; meta: Record<string, unknown>; warnings: string[]; artifactGlbSha256: string; buildCache?: { key: string; hit: boolean }; [key: string]: unknown };
type KilnControls = { deadlineMs?: number; maxGlbBytes?: number; maxResponseBytes?: number; signal?: AbortSignal };
type KilnTransportControls = { deadlineMs: number; maxResponseBytes: number; signal?: AbortSignal };
type KilnContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type KilnHost = {
  defs: { name: string; description: string; inputSchema: unknown }[];
  callTool(name: string, args: Record<string, unknown>, request: { signal: AbortSignal }): Promise<{ content: KilnContent[]; isError?: boolean }>;
};
type KilnRuntime = {
  mcp: { createKilnToolHost(context: Record<string, unknown>): KilnHost };
  cache: { createCachedEvaluatorPort(evaluator: { render: typeof evaluateKiln }, options: { cache: { get(key: string): Promise<KilnRenderResult | undefined>; put(key: string, result: KilnRenderResult): Promise<void> }; identity(): string }): { render: typeof evaluateKiln } };
  views: { MemoryCaptureCache: new (maxBytes: number) => unknown };
  evaluator: {
    MAX_EVALUATOR_CODE_BYTES: number;
    sanitizedEvaluatorEnv(): NodeJS.ProcessEnv;
    createEvaluatorPortV2(transport: (request: string, controls: KilnTransportControls) => Promise<string>): { render: typeof evaluateKiln };
  };
  helperNames: ReadonlySet<string>;
  nodePath: string;
};
const toolDirectory = dirname(fileURLToPath(import.meta.url));
const resourceDirectory = join(toolDirectory, "pluginResources", "trumanMap");
const bridgePath = join(resourceDirectory, "evaluatorBridge.mjs");
const runtimePackage = { private: true, type: "module", dependencies: { "@instruktlabs/kiln": "1.6.0" } };
// Kiln 1.6.0 官方 V2 协议允许的最大规格。内置 worker 未转发响应预算，改用同一官方处理器在独立受限进程中接收预算。
export const kilnGlbBytes = 64 * 1024 * 1024;
export const kilnRequestBytes = 1024 * 1024;
const kilnResponseBytes = 96 * 1024 * 1024;
const bridgeSource = `import {evaluateEvaluatorRequestV2} from "@instruktlabs/kiln/evaluator";
const deadlineMs = Number(process.argv[2]);
const maxResponseBytes = Number(process.argv[3]);
let inputBytes = 0;
let request = "";
for await (const chunk of process.stdin.setEncoding("utf8")) {
  inputBytes += Buffer.byteLength(chunk);
  if (inputBytes > ${kilnRequestBytes}) throw new Error("Kiln 编译请求超过安全预算");
  request += chunk;
}
const reply = await evaluateEvaluatorRequestV2(request, {}, {deadlineMs, maxResponseBytes});
process.stdout.end(reply);
`;
let runtime: Promise<KilnRuntime> | undefined;
let preparation: Promise<KilnRuntime> | undefined;
// ACT: 一个进程同时只编译一个模型（每个编译子进程最多 512MB）；别的会话排队等，不再直接报“正在编译另一个模型”让 Agent 失败放弃。
// 上限：多人同时建模时要排队（每个最多 45 秒）；以后要提速可按 CPU 核数开几个编译槽。
let compileQueue: Promise<void> = Promise.resolve();

/** 排到自己时 ready 完成；排队时被取消就立刻放弃（release 仍要调用，后面的人才接得上）。 */
function waitCompileTurn(signal?: AbortSignal) {
  const previous = compileQueue;
  let release!: () => void;
  const mine = new Promise<void>(resolve => { release = resolve; });
  compileQueue = previous.then(() => mine);
  const ready = new Promise<void>((resolve, reject) => {
    const abort = () => reject(signal!.reason instanceof Error ? signal!.reason : new Error("Kiln 编译已取消"));
    signal?.addEventListener("abort", abort, { once: true });
    void previous.then(() => { signal?.removeEventListener("abort", abort); resolve(); });
  });
  return { ready, release };
}

async function loadRuntime(): Promise<KilnRuntime> {
  const manifest = JSON.parse(await readFile(join(resourceDirectory, "node_modules", "@instruktlabs", "kiln", "package.json"), "utf8"));
  if (manifest.version !== "1.6.0") throw new Error("Kiln 运行版本不一致，请调用 kilnPrepare 准备固定版本");
  if (await readFile(bridgePath, "utf8") !== bridgeSource) throw new Error("Kiln 执行桥未准备好，请调用 kilnPrepare");
  const nodePath = Bun.which("node");
  if (!nodePath) throw new Error("Kiln 需要 Node.js 22.2 或更新版本，请安装后调用 kilnPrepare");
  const load = (specifier: string) => import(pathToFileURL(Bun.resolveSync(specifier, resourceDirectory)).href);
  const [mcp, evaluator, primitives, cache, views] = await Promise.all([load("@instruktlabs/kiln/mcp"), load("@instruktlabs/kiln/evaluator"), load("@instruktlabs/kiln/primitives"), load("@instruktlabs/kiln/cache"), load("@instruktlabs/kiln/views")]);
  const globals = primitives.buildSandboxGlobals() as Record<string, unknown>;
  const helperNames = new Set(Object.keys(globals).filter(name => typeof globals[name] === "function" && name !== "console"));
  return { mcp, evaluator, cache, views, helperNames, nodePath };
}

export async function getKilnRuntime() {
  if (preparation) return preparation;
  runtime ??= loadRuntime().catch(error => { runtime = undefined; throw new Error(`Kiln 尚未就绪，请先调用 kilnPrepare。${error instanceof Error ? error.message : ""}`); });
  return runtime;
}

export async function prepareKiln(signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (preparation) return preparation;
  if (runtime) {
    try { const loaded = await runtime; signal?.throwIfAborted(); return loaded; }
    catch { signal?.throwIfAborted(); }
  }
  const pending = (async () => {
    const nodePath = Bun.which("node");
    if (!nodePath) throw new Error("Kiln 需要 Node.js 22.2 或更新版本，请安装后重试");
    const version = Bun.spawn([nodePath, "--version"], { stdout: "pipe", stderr: "pipe", windowsHide: true });
    const versionText = (await new Response(version.stdout).text()).trim();
    const match = /^v(\d+)\.(\d+)\./.exec(versionText);
    if (await version.exited || !match || Number(match[1]) < 22 || Number(match[1]) === 22 && Number(match[2]) < 2) throw new Error("Kiln 执行需要 Node.js 22.2 或更新版本");
    const directory = join(resourceDirectory, "node_modules", "@instruktlabs", "kiln");
    const installed = await readFile(join(directory, "package.json"), "utf8").then(content => JSON.parse(content).version === "1.6.0").catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT" || error instanceof SyntaxError) return false; throw error; });
    await mkdir(resourceDirectory, { recursive: true });
    await writeAtomic(join(resourceDirectory, "package.json"), JSON.stringify(runtimePackage, null, 2));
    await writeAtomic(bridgePath, bridgeSource);
    let prepared: KilnRuntime | undefined;
    if (installed) {
      try { prepared = await loadRuntime(); }
      catch { /* 中断安装可能留下 manifest；只有完整运行时可加载才算准备完成。 */ }
    }
    if (!prepared) {
      const controller = new AbortController();
      const prepareSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const child = Bun.spawn([process.execPath, "install", "--production", "--ignore-scripts", "--no-progress"], { cwd: resourceDirectory, stdout: "ignore", stderr: "pipe", windowsHide: true });
      const cancel = () => child.kill();
      prepareSignal.addEventListener("abort", cancel, { once: true });
      if (prepareSignal.aborted) cancel();
      const timer = setTimeout(() => controller.abort(new Error("Kiln 运行准备超过 3 分钟，请检查网络后重试")), 180000);
      try {
        let errors = "";
        for await (const chunk of child.stderr) if (errors.length < 16000) errors += Buffer.from(chunk).toString("utf8").slice(0, 16000 - errors.length);
        const code = await child.exited;
        prepareSignal.throwIfAborted();
        if (code !== 0) throw new Error(`Kiln 依赖准备失败，请检查网络后调用 kilnPrepare 重试。${errors.slice(-1500)}`);
      } finally { clearTimeout(timer); prepareSignal.removeEventListener("abort", cancel); }
    }
    signal?.throwIfAborted();
    runtime = prepared ? Promise.resolve(prepared) : loadRuntime();
    return await runtime;
  })();
  preparation = pending;
  try { return await pending; }
  finally { if (preparation === pending) preparation = undefined; }
}

function runEvaluator(loaded: KilnRuntime, request: string, { deadlineMs, maxResponseBytes, signal }: KilnTransportControls) {
  signal?.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const child = spawn(loaded.nodePath, ["--max-old-space-size=512", "--disable-proto=delete", bridgePath, String(deadlineMs), String(maxResponseBytes)], {
      env: loaded.evaluator.sanitizedEvaluatorEnv(), stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    });
    let response = "";
    let bytes = 0;
    let failure: Error | undefined;
    const cancel = (reason: Error) => {
      failure ??= reason;
      child.kill("SIGKILL");
    };
    const abort = () => cancel(signal?.reason instanceof Error ? signal.reason : new Error("Kiln 编译已取消"));
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => cancel(new Error("Kiln 编译超过 45 秒，请简化模型后重试")), deadlineMs);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (failure) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > maxResponseBytes) { cancel(new Error("Kiln 返回内容超过上限")); return; }
      response += chunk;
    });
    child.stdout.on("error", cancel);
    child.stdin.on("error", cancel);
    child.on("error", error => { failure ??= error; });
    child.on("close", exitCode => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (failure) return reject(failure);
      if (exitCode !== 0) return reject(new Error("Kiln 执行进程未正常完成"));
      resolve(response);
    });
    child.stdin.end(request);
    if (signal?.aborted) abort();
  });
}

export async function evaluateKiln(code: string, options: Record<string, unknown> = {}, controls: KilnControls = {}): Promise<KilnRenderResult> {
  controls.signal?.throwIfAborted();
  const loaded = await getKilnRuntime();
  validateSourcePolicy(code, loaded.helperNames, loaded.evaluator.MAX_EVALUATOR_CODE_BYTES);
  const turn = waitCompileTurn(controls.signal);
  try {
    await turn.ready;
    // 官方端口严格校验输入、超时、取消、响应大小、GLB 哈希、材质和 QA 绑定，不在宿主进程执行模型源码。
    const port = loaded.evaluator.createEvaluatorPortV2((request, limits) => runEvaluator(loaded, request, limits));
    return await port.render(code, { ...options, instance: "off", geometryPolicy: "strict" }, {
      signal: controls.signal,
      deadlineMs: Math.min(45000, controls.deadlineMs ?? Infinity),
      maxGlbBytes: Math.min(kilnGlbBytes, controls.maxGlbBytes ?? Infinity),
      maxResponseBytes: Math.min(kilnResponseBytes, controls.maxResponseBytes ?? Infinity),
    });
  } finally { turn.release(); }
}
