// 发送前提示管理员移除疑似凭据，服务端在消息和工具结果进入模型前独立复核。
function containsCredentials(text: string) {
  return /-----BEGIN [A-Z ]*(?:PRIVATE KEY|CERTIFICATE)-----(?:\s|\\[rn])*[a-z0-9+/=]{16,}|\b(?:Bearer\s+|sk-|sk_(?:live|test)_|whsec_)[\w.-]{12,}/i.test(text)
    || /(?:api[_-]?(?:v3)?key|private[_-]?key|secret|password|access[_-]?token|merchant[_-]?id|mch[_-]?id|app[_-]?id|商户号|密钥|私钥)["']?\s*[:：=]\s*["'`][^\s"'`]{6,}["'`]/i.test(text)
    || /field["']?\s*:\s*["'][\w-]*(?:key|secret|password|token|merchantId|mchId|appId)["'][^{}]{0,256}\bvalue["']?\s*:\s*["'`][^"'\s`]{6,}/i.test(text)
    || /(?:商户号|密钥|私钥|api[ _-]?(?:v3[ _-]?)?key|merchant[_-]?id|mch[_-]?id|app[_-]?id|private[_-]?key|secret|password|access[_-]?token)["']?\s*(?:是|为|[:：=])\s*(?:\d{6,}|[a-z0-9+/_=-]{16,})(?=$|[\s,;}&，。；])/i.test(text);
}

export function validatePaymentAssistantText(text: string) {
  // 读源码工具返回 JSON，字符串里的引号会被转义。
  if (containsCredentials(text.replace(/\\"/g, '"'))) {
    throw Object.assign(new Error("源码或对话中疑似包含商户资料或密钥。请移除敏感信息后重试。"), { status: 400 });
  }
}
