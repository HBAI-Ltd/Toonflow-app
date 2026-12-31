/** 以当前登录管理员的身份调用已配置的文本模型。仅返回完整正文，不提供工具或附件。 */
export function askAdminModel(providerId: string, modelId: string, systemPrompt: string, prompt: string, signal: AbortSignal, maxOutputTokens?: 4096 | 16384): Promise<string>;
