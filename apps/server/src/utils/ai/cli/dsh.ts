import { homedir } from "node:os";
import { join } from "node:path";
import { rm, writeAtomic } from "@toonflow/file";
import { t } from "@/lib/i18n";
import type { CliAdapter } from "@/utils/ai/cli/adapters";

// dsh 给 MCP 工具加“mcp__服务名__”前缀；通用层注册的 MCP 服务名是 toonflow。
const toolPrefix = "mcp__toonflow__";
// ACT: 针对 dsh 0.2.x 的 acp 组合关闭自带工具与提示词贡献，让它只充当模型通道；dsh 调整内置条目时同步此表。
const disabledEntries = [
  "tool-plugin-manager", "tool-working-directory", "tool-bash", "tool-pwsh", "tool-jobs", "tool-fs", "tool-fs-search", "tool-skill",
  "tool-agent-team", "tool-subagent-control", "tool-subagent", "tool-subagent-fork", "tool-workflow", "tool-todo", "tool-goal", "tool-web",
  "mcp-resources", "agent-instructions", "session-title-llm",
];
// ACT: 关闭名单之外，dsh 0.2.x 的 acp 组合在覆盖层生效后仍启用的条目（都是不提供工具的服务）。
// 启动前对照合成后的完整配置，出现表外条目（新版本新增的条目、用户另装的插件）就拒绝启动；dsh 升级后按 --dump-config 的结果核对并同步。
const knownEntries = new Set(("plugin-manager timer llm deepseek-llm-api-extensions session session-log-deepseek typert typert-loader typert-gateway remote-access "
  + "session-title user-questions agent plugin-package-inventory-deepseek agent-default-model jobs llm-retry config-editor settings authorization "
  + "deepseek-account credentials llm-pi-ai session-persistence-jsonl attachment-local session-query-sqlite working-directory session-projection storage "
  + "storage-json storage-domain session-projection-cache otel session-telemetry-otel subprocess sandbox sandbox-policy bash-sandbox pwsh-sandbox approval "
  + "permission shell-env skill skill-filesystem commands command-feedback goal goal-round-driver command-goal plan-mode token-meter compaction-basic "
  + "command-compact subagent agent-team subagent-spawn-in-process subagent-fork-in-process ptc-runtime workflow-ptc timeout-policy spill-local spill-policy "
  + "session-checkpoint-policy tool-result-pruner image-offload repeat-tool-reminder web web-search-deepseek web-deepseek-api web-fetch-http tools "
  + "tool-executor-native system-prompt agent-loop fs-sandbox llm-deepseek llm-deepseek-account acp-app-startup acp").split(" "));

// 已登录的 DeepSeek 账号路由；模型 ID 省略路由时使用它。
const defaultRoute = "deepseek-account";

// 模型 ID 写成“dsh 路由/模型”，省略路由时使用已登录的账号；模型名本身可以带“/”。
function route(model: string) {
  const separator = model.indexOf("/");
  return separator > 0 ? [model.slice(0, separator), model.slice(separator + 1)] : [defaultRoute, model];
}

const dsh: CliAdapter = {
  id: "dsh",
  label: "DeepSeek Harness (dsh)",
  modelHint: "模型 ID 填 dsh 的模型名，例如 deepseek-flash，默认使用已登录账号的 deepseek-account 路由；使用其他路由时写成“路由/模型”。",
  command: "dsh",
  // ACT: 补上 Homebrew、npm、Bun 的常见安装目录；只在 Windows 上实测过。dsh 是 Node 脚本，同目录下的 node 也要能找到。
  extraPaths: ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".bun/bin"), join(homedir(), ".npm-global/bin"), join(homedir(), ".local/bin")],
  // 覆盖层里关闭的自带条目只针对 0.2.x 核对过，其他版本可能让自带工具重新出现，因此拒绝启动。
  checkVersion(version) {
    if (!/^0\.2\./.test(version)) throw new Error(t`暂不支持 dsh ${version}，目前只适配 0.2.x 版本`);
  },
  async prepare({ directory, key, model }) {
    const [provider, id] = route(model);
    // 会话记录写入数据目录，不进入用户的 dsh 目录。
    const sessions = join(directory, "sessions", key);
    await rm(sessions, { recursive: true, force: true });
    // 覆盖层是合法 YAML 的 JSON 数组。
    const patchPath = join(directory, `${key}.yml`);
    await writeAtomic(patchPath, JSON.stringify([
      { id: "acp", config: { provider, model: id } },
      { id: "system-prompt", config: { includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix: "" } },
      { id: "session-persistence-jsonl", config: { root: sessions } },
      ...disabledEntries.map(entry => ({ id: entry, disabled: true })),
    ]));
    return { args: ["acp", "--patch", patchPath] };
  },
  // 合成配置包含用户自己的 dsh 配置层，只保留已核对的条目，避免其中的插件或工具被模型调用。
  async audit(launch, run) {
    let entries: unknown;
    try { entries = Bun.YAML.parse(await run([...launch.args, "--dump-config"])); } catch { /* 下面统一报错 */ }
    if (!Array.isArray(entries)) throw new Error("无法读取 dsh 的配置，请确认 DeepSeek Harness 已正确安装");
    const unknownEntries = entries.filter(entry => entry?.disabled !== true && !knownEntries.has(entry?.id)).map(entry => String(entry?.id ?? entry?.name));
    if (unknownEntries.length) throw new Error(t`dsh 配置中启用了 Toonflow 未核对的条目：${unknownEntries.join(", ")}。请在 dsh 配置中关闭它们后重试`);
  },
  // ACT: dsh 0.2.x 在会话未选定模型时不公布配置项，这里用账号路由的 deepseek-flash 启动读取清单的进程；dsh 账号的默认模型变化时同步。
  catalogModel: "deepseek-flash",
  loginHint: "在 dsh 中登录 DeepSeek 账号，或配置 API 密钥",
  // dsh 未登录或没有配置密钥时不报错，只把会话当前的模型列进清单。
  signedOut: (values, current) => values.every(value => value === current),
  // dsh 的选项值是 JSON.stringify([路由, 模型])；账号路由下的模型名不带“/”时省略路由，与手动填写的写法一致。
  modelId(value) {
    let parsed: unknown;
    try { parsed = JSON.parse(value); } catch { return undefined; }
    if (!Array.isArray(parsed) || parsed.length !== 2 || !parsed.every(item => typeof item === "string" && item)) return undefined;
    const [provider, model] = parsed as [string, string];
    return provider === defaultRoute && !model.includes("/") ? model : `${provider}/${model}`;
  },
  modelValue: id => JSON.stringify(route(id)),
  toolName: name => toolPrefix + name,
  // dsh 的 tool_call 没有结构化的工具名，标题就是工具名，MCP 工具带服务前缀。
  toonflowTool: update => update.title?.startsWith(toolPrefix) ? update.title.slice(toolPrefix.length) : undefined,
  // dsh 的错误行以“dsh:”开头，其余标准错误输出是普通日志，不当作退出原因。
  exitReason: stderr => stderr.split("\n").filter(line => line.startsWith("dsh:")).pop()?.trim(),
};

export default dsh;
