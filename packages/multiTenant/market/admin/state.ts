import { ref } from "vue";
import type { SourceMapping } from "../config";

// 社区内容的来源：登录后台后从状态接口读到，数据来源页保存后更新。读到之前是 undefined。
export const sources = ref<SourceMapping>();
