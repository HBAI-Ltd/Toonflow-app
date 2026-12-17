// 各端共享的最小模型描述。配置草稿、能力字段、校验规则由各自的调用场景补充。
export type ProviderModelFields = {
  id: string;
  label: string;
  type: "text" | "image" | "video" | "audio";
};
