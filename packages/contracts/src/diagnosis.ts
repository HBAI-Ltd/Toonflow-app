export interface Diagnosis {
  code: string;
  cause: string;
  suggestion: string;
}

export const errorCodes = [
  "PIPELINE_STEP_FAILED",
  "PIPELINE_WRITE_CONFLICT",
  "BUDGET_EXCEEDED",
  "STORYBOARD_SCHEMA_INVALID",
  "FILE_PARSE_TIMEOUT",
  "EPISODE_COUNT_MISMATCH",
  "BIBLE_SCHEMA_INVALID",
  "FORESHADOW_CONFLICT",
  "REVIEW_ALL_FAILED",
  "OVERRIDE_REASON_REQUIRED",
  "PUBLISH_BLOCKED",
  "PUBLISH_STATUS_UNKNOWN",
  "COLLISION_SERVICE_UNAVAILABLE",
  "COLLISION_PENDING_REVIEW",
  "AUDIO_PERSIST_PARTIAL",
  "AUDIO_STATUS_LOCKED",
  "SAVE_FAILED",
  "MEMORY_PROJECT_MISSING",
  "EXPORT_TRACE_FAILED",
  "ROUTING_EXHAUSTED",
  "REVENUE_PARAM_OUT_OF_RANGE",
  "DISPATCH_PARTIAL",
] as const;

export type ErrorCode = typeof errorCodes[number];

const diagnostics: Record<ErrorCode, Omit<Diagnosis, "code">> = {
  PIPELINE_STEP_FAILED: {
    cause: "该步骤生成失败或返回内容为空",
    suggestion: "保留已生成片段后重试；若连续失败，请检查模型配置与网络。",
  },
  PIPELINE_WRITE_CONFLICT: {
    cause: "下游产物已被人工修改，重新生成会覆盖现有内容",
    suggestion: "选择覆盖或并列保存，确认后再继续。",
  },
  BUDGET_EXCEEDED: {
    cause: "本次预计消耗超过已设置的预算上限",
    suggestion: "确认预算或调整上限后再继续执行。",
  },
  STORYBOARD_SCHEMA_INVALID: {
    cause: "镜头表列数不足或列名无法识别",
    suggestion: "补全八列后重试；也可使用本地规则草稿并查看来源标注。",
  },
  FILE_PARSE_TIMEOUT: {
    cause: "文件解析轮询次数用尽，尚未返回成功结果",
    suggestion: "保留原正文，确认文件格式与大小后重新导入。",
  },
  EPISODE_COUNT_MISMATCH: {
    cause: "生成的集数与大纲登记不一致",
    suggestion: "以大纲集数为准，删除多余集或补充缺失集后重试。",
  },
  BIBLE_SCHEMA_INVALID: {
    cause: "叙事 bible 缺少必填字段或结构不合法",
    suggestion: "修正后才能写入；未写入前不会覆盖原世界状态。",
  },
  FORESHADOW_CONFLICT: {
    cause: "伏笔回收计划与现有叙事时间线冲突",
    suggestion: "调整回收计划或补充弧光后再生成分镜。",
  },
  REVIEW_ALL_FAILED: {
    cause: "全部审查视角均失败，没有可用审查结果",
    suggestion: "查看历史报告并重试；为避免误导不会生成假结论。",
  },
  OVERRIDE_REASON_REQUIRED: {
    cause: "覆盖评审结论时必须填写理由",
    suggestion: "填写理由后重新提交，原分与原结论仍会保留。",
  },
  PUBLISH_BLOCKED: {
    cause: "发布闸门存在未通过项，发布被阻断",
    suggestion: "按阻断清单逐项补齐后重新提交，闸门不可跳过。",
  },
  PUBLISH_STATUS_UNKNOWN: {
    cause: "平台返回了无法识别的状态",
    suggestion: "记录按草稿保留，请核对原始响应后手动推进。",
  },
  COLLISION_SERVICE_UNAVAILABLE: {
    cause: "防撞筛查服务当前不可用",
    suggestion: "标记为未完成并待审，不能视为通过。",
  },
  COLLISION_PENDING_REVIEW: {
    cause: "防撞筛查等级未知或命中未确认",
    suggestion: "进入待审状态，人工确认后才可继续。",
  },
  AUDIO_PERSIST_PARTIAL: {
    cause: "音频规划有一部分条目写入失败",
    suggestion: "本地视图不更新，按失败条目重试写入。",
  },
  AUDIO_STATUS_LOCKED: {
    cause: "配音状态不允许跨级或回退",
    suggestion: "按待生成→已对位→已混音→已交付的顺序推进。",
  },
  SAVE_FAILED: {
    cause: "工作区文件写入失败",
    suggestion: "保留当前编辑态并重试；不要关闭页面前重复提交。",
  },
  MEMORY_PROJECT_MISSING: {
    cause: "助手引用的项目已不存在",
    suggestion: "已自动移除该记忆项，请重新选择项目。",
  },
  EXPORT_TRACE_FAILED: {
    cause: "导出留痕记录失败",
    suggestion: "导出预览仍可用；请在留痕恢复后重新导出以记录。",
  },
  ROUTING_EXHAUSTED: {
    cause: "同一镜头连续失败后已升至最高路由档位",
    suggestion: "转人工处理或调整镜头描述后重试。",
  },
  REVENUE_PARAM_OUT_OF_RANGE: {
    cause: "收益或成本参数超出允许范围",
    suggestion: "检查预算、万播收益、收入与成本是否为有效数值。",
  },
  DISPATCH_PARTIAL: {
    cause: "分发目标中有部分写入失败",
    suggestion: "失败目标可单独重试，已成功目标不会重复写入。",
  },
};

export function diagnose(code: string): Diagnosis {
  const entry = diagnostics[code as ErrorCode];
  if (!entry) {
    return { code, cause: "发生未登记的错误", suggestion: "请重试；持续失败请查看运行日志。" };
  }
  return { code, ...entry };
}

export const errorStatuses: Partial<Record<ErrorCode, number>> = {
  PIPELINE_STEP_FAILED: 500,
  PIPELINE_WRITE_CONFLICT: 409,
  BUDGET_EXCEEDED: 402,
  STORYBOARD_SCHEMA_INVALID: 422,
  FILE_PARSE_TIMEOUT: 504,
  EPISODE_COUNT_MISMATCH: 200,
  BIBLE_SCHEMA_INVALID: 422,
  FORESHADOW_CONFLICT: 422,
  REVIEW_ALL_FAILED: 502,
  OVERRIDE_REASON_REQUIRED: 400,
  PUBLISH_BLOCKED: 409,
  PUBLISH_STATUS_UNKNOWN: 200,
  COLLISION_SERVICE_UNAVAILABLE: 200,
  COLLISION_PENDING_REVIEW: 202,
  AUDIO_PERSIST_PARTIAL: 200,
  AUDIO_STATUS_LOCKED: 409,
  SAVE_FAILED: 500,
  MEMORY_PROJECT_MISSING: 410,
  EXPORT_TRACE_FAILED: 200,
  ROUTING_EXHAUSTED: 409,
  REVENUE_PARAM_OUT_OF_RANGE: 400,
  DISPATCH_PARTIAL: 200,
};

export function errorStatus(code: string): number {
  return errorStatuses[code as ErrorCode] ?? 500;
}