import { homedir } from "node:os";
import { join } from "node:path";
import { t } from "@/lib/i18n";
import type { CliAdapter } from "@/utils/ai/cli/adapters";

// Claude Code 给 MCP 工具加“mcp__服务名__”前缀；通用层注册的 MCP 服务名是 toonflow。
const toolPrefix = "mcp__toonflow__";
// 表示使用 Claude Code 自己的默认模型，不向会话指定模型。
const defaultModel = "default";
// 变量名带 Prompt 的文本是发给模型的提示词，多语言抽取会跳过。真正的系统指令由通用层拼在用户输入里。
const systemPrompt = "按照用户消息中的系统指令与对话记录继续完成对话。";

// Claude Code 经 ACP 适配器 claude-agent-acp 接入，使用命令行已登录的账号。
const claudeCode: CliAdapter = {
  id: "claudeCode",
  label: "Claude Code",
  modelHint: "模型 ID 填 Claude Code 的模型名或别名，例如 sonnet、opus；填 default 使用 Claude Code 的默认模型。",
  command: "claude-agent-acp",
  // ACT: 补上 Homebrew、npm、Bun 的常见安装目录；只在 Windows 上实测过。适配器是 Node 脚本，同目录下的 node 也要能找到。
  extraPaths: ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".bun/bin"), join(homedir(), ".npm-global/bin"), join(homedir(), ".local/bin")],
  // 关闭自带工具依赖会话参数的写法，只针对 0.115.x 核对过，其他版本可能让自带工具重新出现，因此拒绝启动。
  checkVersion(version) {
    if (!/^0\.115\./.test(version)) throw new Error(t`暂不支持 claude-agent-acp ${version}，目前只适配 0.115.x 版本`);
  },
  // 自带工具、用户设置与身份提示词都在会话参数里处理：tools 为空关闭全部自带工具，settingSources 为空不读取用户与项目设置（插件、钩子、技能），
  // strictMcpConfig 只使用本次会话传入的 MCP 服务，systemPrompt 以覆盖模式替换自带的身份提示词。
  async prepare({ model }) {
    return {
      args: [],
      session: {
        systemPrompt: { mode: "override", content: [{ type: "text", text: systemPrompt }] },
        _meta: { claudeCode: { options: { tools: [], settingSources: [], strictMcpConfig: true, ...(model === defaultModel ? {} : { model }) } } },
      },
    };
  },
  // ACT: Claude Code 没有可在启动前读取的合成配置，完整的工具清单要到会话建立后才有；这里不做启动前核查，
  // 靠上面的会话参数关闭，运行中由通用层拦截非 Toonflow 的工具调用并按工具名对照 MCP 桥。适配器升级后重新核对会话参数是否仍然生效。
  async audit() {},
  catalogModel: defaultModel,
  // 模型配置项的选项值就是模型名或别名。
  modelId: value => value,
  modelValue: id => id,
  loginHint: "在终端运行 claude auth login",
  toolName: name => toolPrefix + name,
  // tool_call 的标题是“toonflow: 工具名”这样给人看的写法，真实工具名在 _meta.claudeCode.toolName。
  toonflowTool(update) {
    const meta = update._meta as { claudeCode?: { toolName?: unknown } } | undefined;
    const name = meta?.claudeCode?.toolName;
    return typeof name === "string" && name.startsWith(toolPrefix) ? name.slice(toolPrefix.length) : undefined;
  },
  // 标准错误输出主要是运行日志，只把最后一条带 error 的行当作退出原因。
  exitReason: stderr => stderr.split("\n").filter(line => /error/i.test(line)).pop()?.trim(),
};

export default claudeCode;
