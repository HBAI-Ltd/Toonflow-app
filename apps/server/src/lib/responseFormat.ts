import { msg, translateError, translateMessage } from "./i18n";
import type { MessageDescriptor } from "@toonflow/i18n";
import { isEnabled } from "@/utils/multiTenant/mode";
import { sep } from "node:path";
import { z } from "zod";
export interface ApiResponse<T = unknown> {
  code: number;
  data: T | null;
  message: string;
}

// 成功回调
export function success<T = unknown>(data: T | null = null, message: string | MessageDescriptor = "成功"): ApiResponse<T> {
  return {
    code: 200,
    data,
    message: translateMessage(message),
  };
}

// 错误响应，默认客户端错误
export function error<T = unknown>(message: string | MessageDescriptor = "", data: T | null = null, code: number = 400): ApiResponse<T> {
  return {
    code,
    data,
    message: translateMessage(message),
  };
}

// 请求体解析（express.json、express.raw 等）出错时的原文是英文，按错误的 type 换成中文说明；状态码沿用解析器给的。
const bodyErrors = new Map([
  ["entity.parse.failed", "请求内容的格式不正确，无法解析。"],
  ["parameters.too.many", "请求参数太多，无法处理。"],
  ["querystring.parse.rangeError", "请求参数的层级太深，无法处理。"],
  ["request.aborted", "请求在发送过程中中断了，请重试。"],
  ["request.size.invalid", "收到的请求内容不完整，请重试。"],
  ["charset.unsupported", "不支持请求内容的字符编码。"],
  ["encoding.unsupported", "不支持请求内容的压缩方式。"],
]);

function bodyErrorMessage(failure: { type?: unknown; limit?: unknown }) {
  // 上限取解析器报出的实际配置（字节数），各接口的上限不同。
  if (failure.type === "entity.too.large" && typeof failure.limit === "number") {
    const size = failure.limit >= 1048576 ? `${+(failure.limit / 1048576).toFixed(1)} MB` : `${Math.ceil(failure.limit / 1024)} KB`;
    return msg`上传的内容太大，单次不能超过 ${size}。`;
  }
  return typeof failure.type === "string" ? bodyErrors.get(failure.type) : undefined;
}

// 文件系统错误码对应的状态码与说明：系统报错的原文是英文，还带着服务端路径，一律换成这里的说明。
const fileErrors: Record<string, [number, string]> = {
  ENOENT: [404, "找不到这个文件或文件夹，可能已被移动、删除，或者位置选错了。"],
  ENOTDIR: [404, "你选中的是文件，但这里需要选择文件夹。请重新选择。"],
  EEXIST: [409, "这个名称已经被占用了，请换一个名称。原来的内容不会被覆盖。"],
  ENOTEMPTY: [409, "这个文件夹里还有内容，不能直接删除。请先清空或移走里面的文件。"],
  EACCES: [403, "没有权限访问这个文件或文件夹。请检查权限，或换一个位置重试。"],
  EPERM: [403, "系统不允许这次操作。文件可能正在被其他程序使用，请关闭后重试。"],
  EISDIR: [400, "你选中的是文件夹，但这里需要的是文件。请重新选择具体文件。"],
  EBUSY: [409, "文件正在使用，请稍后重试。"],
  ENAMETOOLONG: [400, "文件名或路径太长，请缩短后重试。"],
  ELOOP: [400, "路径里的链接形成了循环或层数太多，无法访问。"],
  EXDEV: [400, "不能在不同的磁盘或存储位置之间直接移动。"],
  EROFS: [403, "文件所在的位置是只读的，不能修改。"],
  ENOSPC: [507, "磁盘空间不足，内容没有写入。请清理空间或联系管理员后重试。"],
  EDQUOT: [507, "磁盘空间不足，内容没有写入。请清理空间或联系管理员后重试。"],
  EMFILE: [503, "同时打开的文件太多，请稍后重试。"],
  ENFILE: [503, "同时打开的文件太多，请稍后重试。"],
  EIO: [500, "读写磁盘时出错，请检查磁盘后重试。"],
  // 与存储路径上暂不支持的能力同一口径（501）；本机磁盘个别文件系统也会报这个码，所以不说成云端。
  ENOTSUP: [501, "当前的文件存储暂不支持这个操作。"],
};

// ACT: 兜底的原文可能带服务端路径（系统报错、第三方库）。按路径的样子粗略识别：盘符、UNC，以及前面不是网址的 / 开头的多级路径；
// 正文里写了接口路径（如 “POST /v1/images”）的也会被当成路径。要更准时，改为只比对数据目录、安装目录和临时目录。
const serverPath = /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?![\\/])|\\\\[\w.$-]+\\|(?<![\w.:/-])\/[\w.-]+\//;

function fallbackMessage(cause: unknown) {
  const message = translateError(cause);
  // 多租户下页面是成员在看，看不到服务端路径；单机是本机用户自己的路径，照常显示原文。
  return isEnabled() && serverPath.test(message) ? translateMessage("服务端处理这个请求时出错了，请稍后重试。") : message;
}

export function errorFromCause(cause: unknown): ApiResponse {
  if (cause instanceof z.ZodError) {
    return error("参数错误", cause.issues.map(issue => ({ ...issue, message: translateMessage(issue.message) })), 400);
  }
  const failure = cause as { status?: number; code?: string; syscall?: unknown; expose?: unknown; type?: unknown; limit?: unknown } | null;
  const code = failure?.code;
  // 自己带了状态码的是接口按情况抛出、写好说明的错误（如“对话正在运行”的 EBUSY），沿用它的说明；没带的才按错误码换。
  // 原始系统错误例外：send（res.sendFile、express.static）等会在原错误上直接补状态码，它带着 syscall 或 expose: false，
  // 原文仍是英文和服务端路径，照样按错误码换说明，状态码沿用它带的。接口要改写系统错误的说明时新建错误，不要改原错误的 message。
  const raw = !failure?.status || typeof failure.syscall === "string" || failure.expose === false;
  const known = raw && typeof code === "string" && Object.hasOwn(fileErrors, code) ? fileErrors[code] : undefined;
  const status = failure?.status || known?.[0] || 500;
  const message = (failure && bodyErrorMessage(failure)) ?? known?.[1] ?? fallbackMessage(cause);
  return error(message, code ? { code } : null, status);
}

// 工具报错会显示在工具卡片上，也会进模型上下文。单机照常用原文。多租户下先把工作区里的绝对路径换成相对路径，模型和成员仍知道是哪个文件；
// 再按 errorFromCause 同一套规则换掉系统原文和其余服务端路径。只换说明、保留 code、status 等字段，校验错误不换成“参数错误”，模型要靠原文改正下一步。
export function toolErrorMessage(cause: unknown, cwd: string) {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (!isEnabled()) return message;
  return errorFromCause(Object.assign(new Error(message.replaceAll(cwd + sep, "")), cause instanceof Error ? cause : null)).message;
}
