import type { ThinkingLevel } from "@/lib/modelReasoning";
import claudeCode from "@/utils/ai/cli/claudeCode";
import codex, { type CodexSession, type Transport } from "@/utils/ai/cli/codex";
import dsh from "@/utils/ai/cli/dsh";

// 各 CLI 在 tool_call 中的标题写法不同，也可能带非标准字段，适配器按需读取。
export type PromptBlock = { type: "text"; text: string } | { type: "image"; mimeType: string; data: string };
export type SessionUpdate = {
  sessionUpdate?: string; content?: { type?: string; text?: string }; used?: number;
  toolCallId?: string; title?: string; kind?: string; status?: string; rawInput?: unknown; [field: string]: unknown;
};
/** args、env 用于启动进程；session 并入每次 session/new 的参数（有的 CLI 在这里关闭自带工具或替换系统提示词）。 */
export type CliLaunch = { args: string[]; env?: Record<string, string>; session?: Record<string, unknown> };

/** 一个命令行工具的接入方式；通用层只经此接口与具体 CLI 打交道。 */
type CliBase = {
  id: string;
  /** 设置弹窗与报错里的名称。 */
  label: string;
  /** 设置弹窗里手动添加模型时的模型 ID 写法提示，返回前按请求语言翻译。 */
  modelHint: string;
  /** 可执行文件名。 */
  command: string;
  npmEntry?: string;
  /** 非 Windows 下从图形界面启动时 PATH 很短，需要补上的安装目录。 */
  extraPaths?: string[];
  /** 版本不在已核对的范围内时抛错，拒绝启动。version 是 `命令 --version` 的输出。 */
  checkVersion(version: string): void;
  /** 模型看到的 Toonflow 工具名，提示词和历史记录用同一写法。MCP 服务名固定为 toonflow。 */
  toolName(name: string): string;
  /** 读取模型清单时启动所用的模型 ID；CLI 只有在会话已选定模型时才公布模型与推理强度配置项。 */
  catalogModel: string;
  /** 登录方式的一句话说明，附在“请先登录”的提示后，显示前按请求语言翻译。 */
  loginHint?: string;
  /** 从标准错误输出中提取退出原因。 */
  exitReason(stderr: string): string | undefined;
};

export type AcpAdapter = CliBase & {
  connect?: never;
  /**
   * 生成以 ACP 方式启动的参数与配置：指定模型、去掉自带身份提示词、关闭全部自带工具。directory 是此适配器独占的数据目录，key 区分模型。
   * CLI 的工具开关是白名单时只放行 Toonflow 的 MCP 工具（服务名 toonflow），不要整体关闭：有的白名单连 MCP 工具一起管，全关后模型只能把调用写成文字。
   */
  prepare(options: { directory: string; key: string; model: string }): Promise<CliLaunch>;
  /**
   * 启动前核查自带工具、用户另装的插件与 MCP 都已关闭，核查不过抛错。run 以启动时的命令、目录与环境执行并返回标准输出。
   * 用白名单或会话参数只放行 Toonflow 工具、且不读取用户配置的 CLI 没有可核查的合成配置，可以留空；做不到关闭自带工具的 CLI 不接入。
   */
  audit(launch: CliLaunch, run: (args: string[]) => Promise<string>): Promise<void>;
  /**
   * session/update 中的 tool_call 若是 Toonflow 经 MCP 桥提供的工具，返回不带前缀的工具名，否则返回 undefined。
   * CLI 提供结构化字段（如 _meta 里的真实工具名、MCP 服务名）时优先使用，标题是给人看的，只在没有结构化字段时才按标题判断。
   * 通用层另外按工具名对照桥实际收到的调用。
   */
  toonflowTool(update: SessionUpdate): string | undefined;
  /** CLI 模型配置项的选项值转成 Toonflow 的模型 ID（即 prepare 收到的写法），无法识别时返回 undefined。 */
  modelId(value: string): string | undefined;
  /** modelId 的反向转换，用于读取手动添加的模型的推理档位。 */
  modelValue(id: string): string;
  /** CLI 推理强度选项值对应的 Toonflow 档位，对应不上返回 undefined；不提供时只认与档位同名的选项值。 */
  thinkingLevel?(value: string): ThinkingLevel | undefined;
  /** CLI 未登录时不报鉴权错误、仍返回清单的，在这里根据清单判断是否未登录。values 是清单里的选项值，current 是会话当前的模型。 */
  signedOut?(values: string[], current: string): boolean;
};

export type CliAdapter = AcpAdapter | (CliBase & {
  args: string[];
  connect(transport: Transport, cwd: string, model: string): CodexSession;
});

export const cliAdapters = { dsh, claudeCode, codex } satisfies Record<string, CliAdapter>;
export type CliAdapterId = keyof typeof cliAdapters;
export const cliAdapterIds = Object.keys(cliAdapters) as [CliAdapterId, ...CliAdapterId[]];
