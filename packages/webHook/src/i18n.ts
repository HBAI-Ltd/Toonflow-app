// 渠道请求在浏览器和 Worker 共用，保留中文源文案，不依赖服务端请求上下文。
export const t = String.raw;
export const translateMessage = (message: string) => message;
