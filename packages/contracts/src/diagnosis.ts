export interface RecoveryAction {
  id: string;
  label: string;
}

export interface Diagnosis {
  code: string;
  cause: string;
  suggestion: string;
  /** 发生了什么：面向用户的事实描述 */
  whatHappened?: string;
  /** 为什么：可直接归因的原因 */
  how?: string;
  /** 下一步：用户可执行的动作 */
  nextAction?: string;
  /** 诊断位置：错误码、traceId 或日志入口 */
  diagnosticHint?: string;
  /** 可点击的恢复动作；无实现时不下发 */
  recoveryActions?: RecoveryAction[];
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
  "MANUSCRIPT_TOO_SHORT",
  "TTS_UNAVAILABLE",
  "METRIC_OUT_OF_RANGE",
  "REVENUE_PARAM_MISSING",
  "AI_PARSE_FAILED",
  "AGENT_TEXT_FAILED",
  "MODE_MISMATCH",
  "SCAN_PARTIAL",
  "EXPORT_ASSET_MISSING",
  "EXPORT_DISK_FULL",
  "EXPORT_ENCODE_FAILED",
  "EXPORT_UNSUPPORTED",
  "RSI_DRIFT_DETECTED",
  "RSI_LOOP_LIMIT",
  "RSI_CONVERGED",
  "RSI_LINEAGE_BROKEN",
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
  MANUSCRIPT_TOO_SHORT: {
    cause: "导入文稿过短，无法拆分集数与场景",
    suggestion: "补充正文或调整分集粒度后重试。",
  },
  TTS_UNAVAILABLE: {
    cause: "语音合成服务不可用",
    suggestion: "检查语音供应商配置与网络；可先导出无配音版本。",
  },
  METRIC_OUT_OF_RANGE: {
    cause: "指标输入超出允许范围",
    suggestion: "按 0–100 等约束修正输入后重试，越界值不会被静默改写。",
  },
  REVENUE_PARAM_MISSING: {
    cause: "收益测算缺少必需参数",
    suggestion: "补充播放量、万播收益、收入与成本后重新测算。",
  },
  AI_PARSE_FAILED: {
    cause: "AI 输出无法解析为所需结构",
    suggestion: "保留原文片段，重试生成或手工修正后导入。",
  },
  AGENT_TEXT_FAILED: {
    cause: "Agent 文本生成失败",
    suggestion: "检查模型与网络后重试；取消操作不会记录失败。",
  },
  MODE_MISMATCH: {
    cause: "当前操作与双轨模式不匹配",
    suggestion: "切换到对应模式后重试。",
  },
  SCAN_PARTIAL: {
    cause: "扫描部分完成，存在未覆盖项",
    suggestion: "查看未完成项并重新扫描，已完成结果已保留。",
  },
  EXPORT_ASSET_MISSING: {
    cause: "物料包所需素材缺失或路径不可访问",
    suggestion: "补齐素材后重新导出，不生成缺素材的清单。",
    whatHappened: "导出时没有找到完整素材",
    how: "素材引用指向的文件不存在或不可读",
    nextAction: "回到对应步骤补齐素材后重新生成物料包",
    diagnosticHint: "错误码 EXPORT_ASSET_MISSING",
    recoveryActions: [{ id: "retry", label: "重新导出" }],
  },
  EXPORT_DISK_FULL: {
    cause: "目标磁盘空间不足，物料包未写入",
    suggestion: "清理磁盘空间或更换目录后重试。",
    whatHappened: "导出文件写入失败",
    how: "磁盘配额不足或目录只读",
    nextAction: "释放磁盘空间后重新导出",
    diagnosticHint: "错误码 EXPORT_DISK_FULL",
    recoveryActions: [{ id: "retry", label: "重新导出" }],
  },
  EXPORT_ENCODE_FAILED: {
    cause: "成片编码失败",
    suggestion: "检查素材格式与编码环境后重试；本轮默认只交付 A 档物料包。",
    whatHappened: "视频编码没有完成",
    how: "素材格式不受支持或编码进程异常退出",
    nextAction: "改为导出物料包或修复素材后重试",
    diagnosticHint: "错误码 EXPORT_ENCODE_FAILED",
  },
  EXPORT_UNSUPPORTED: {
    cause: "当前导出格式或规模不受支持",
    suggestion: "改用物料包导出，或先减少导出文件数量。",
    whatHappened: "导出请求被拒绝",
    how: "请求了未启用的成片合成，或文件数超过上限",
    nextAction: "选择「生成成片物料包」后再下载项目包",
    diagnosticHint: "错误码 EXPORT_UNSUPPORTED",
  },
  RSI_DRIFT_DETECTED: {
    cause: "回放集或指标口径相对基线发生漂移",
    suggestion: "重新建立基线后再比较，旧结论不直接复用。",
    whatHappened: "检测到评估数据发生漂移",
    how: "项目数、镜头数、指标口径或档案完整率变化超过阈值",
    nextAction: "确认回放集后重新跑一轮基线评估",
    diagnosticHint: "错误码 RSI_DRIFT_DETECTED",
  },
  RSI_LOOP_LIMIT: {
    cause: "递归轮次达到上限",
    suggestion: "停止自动生成，人工审阅现有候选后再决定是否继续。",
    whatHappened: "递归生成被轮次上限中止",
    how: "已达到配置的最大轮次",
    nextAction: "人工采纳或拒绝候选，再开启新一轮",
    diagnosticHint: "错误码 RSI_LOOP_LIMIT",
  },
  RSI_CONVERGED: {
    cause: "连续多轮没有主指标提升，收益已收敛",
    suggestion: "停止继续生成，保留现有候选。",
    whatHappened: "递归生成已收敛",
    how: "连续两轮主指标没有提升",
    nextAction: "审阅并人工采纳当前候选",
    diagnosticHint: "错误码 RSI_CONVERGED",
  },
  RSI_LINEAGE_BROKEN: {
    cause: "候选谱系缺失父版本或版本不连续",
    suggestion: "停止采纳该候选，先修复谱系记录。",
    whatHappened: "谱系完整性校验失败",
    how: "父版本不存在或版本号不连续",
    nextAction: "回滚到已验证版本或补齐谱系记录",
    diagnosticHint: "错误码 RSI_LINEAGE_BROKEN",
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
  MANUSCRIPT_TOO_SHORT: 400,
  TTS_UNAVAILABLE: 503,
  METRIC_OUT_OF_RANGE: 400,
  REVENUE_PARAM_MISSING: 400,
  AI_PARSE_FAILED: 422,
  AGENT_TEXT_FAILED: 500,
  MODE_MISMATCH: 200,
  SCAN_PARTIAL: 200,
  EXPORT_ASSET_MISSING: 400,
  EXPORT_DISK_FULL: 507,
  EXPORT_ENCODE_FAILED: 500,
  EXPORT_UNSUPPORTED: 400,
  RSI_DRIFT_DETECTED: 409,
  RSI_LOOP_LIMIT: 409,
  RSI_CONVERGED: 409,
  RSI_LINEAGE_BROKEN: 409,
};

export function errorStatus(code: string): number {
  return errorStatuses[code as ErrorCode] ?? 500;
}