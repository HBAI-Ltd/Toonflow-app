export interface AgentWorkflowStep {
  id: string;
  title: string;
  instruction: string;
}

export interface AgentWorkflow {
  key: string;
  title: string;
  description: string;
  steps: AgentWorkflowStep[];
}

export const agentCommandWorkflows: AgentWorkflow[] = [
  {
    key: "storyboardDirector",
    title: "分镜导演",
    description: "从剧本节拍到 8 列分镜表，再检查镜头衔接与节奏。",
    steps: [
      { id: "beat", title: "拆解剧本节拍", instruction: "把输入剧本拆解为场次、节拍、情绪转折和关键动作，标出适合做钩子的位置。" },
      { id: "table", title: "生成分镜表", instruction: "基于上一步节拍生成 8 列分镜表：镜号、景别、运镜、画面内容、角色、台词、时长、情绪。" },
      { id: "check", title: "检查镜头衔接", instruction: "检查分镜表的轴线、视线、景别变化、时长节奏和情绪连续性，列出需要调整的镜头与修改建议。" },
    ],
  },
  {
    key: "hitRemake",
    title: "爆款改造",
    description: "拆解对标作品结构，再迁移成可执行的改造方案。",
    steps: [
      { id: "analyze", title: "拆解对标爆款", instruction: "拆解输入的对标作品：开场钩子、人物关系、冲突升级、反转节奏、情绪爽点与结尾留钩。" },
      { id: "remake", title: "迁移改造方案", instruction: "把上一步拆解出的结构迁移到当前项目，给出新的开场、人物关系、三处反转和结尾钩子，避免直接照搬。" },
    ],
  },
  {
    key: "consistencyCheck",
    title: "一致性审查",
    description: "抽取设定与时间线，定位冲突并给出修正方案。",
    steps: [
      { id: "extract", title: "抽取设定与时间线", instruction: "从输入内容中抽取角色设定、空间位置、道具归属、时间线与伏笔状态，整理为事实清单。" },
      { id: "conflict", title: "定位冲突并修正", instruction: "对照上一步事实清单，定位设定漂移、空间矛盾、时间线冲突和悬置伏笔，按严重度输出修正建议。" },
    ],
  },
  {
    key: "businessAdvisor",
    title: "经营参谋",
    description: "读取当前工作区业务快照与红灯预警，给出经营建议。",
    steps: [
      { id: "snapshot", title: "解读经营快照", instruction: "基于附带的业务模块计数与红灯预警，判断当前项目卡点、风险与可复用资产。" },
      { id: "action", title: "给出下一步动作", instruction: "基于上一步判断，给出 3-5 条按优先级排序的下一步动作，每条说明负责人、产出物与验证方式。" },
    ],
  },
  {
    key: "scriptDoctor",
    title: "剧本医生",
    description: "诊断剧本问题，并重写关键段落。",
    steps: [
      { id: "diagnose", title: "诊断剧本问题", instruction: "从人物动机、冲突强度、节奏、对白、信息差和结尾钩子六个维度诊断输入剧本，指出最关键的三个问题。" },
      { id: "rewrite", title: "重写关键段落", instruction: "针对上一步最关键的问题，重写对应段落，保留原有人物关系与主线，并说明重写前后的差异。" },
    ],
  },
  {
    key: "promotionOps",
    title: "宣发操盘",
    description: "制定宣发节奏，并生成投放与话题清单。",
    steps: [
      { id: "plan", title: "制定宣发节奏", instruction: "为输入项目制定上线前、上线首周、上线后两周的宣发节奏，说明每个节点的目标、平台与素材类型。" },
      { id: "assets", title: "生成投放与话题清单", instruction: "基于上一步节奏，输出投流素材开头钩子、封面文案方向和 5 个评论区话题，标注适合的平台。" },
    ],
  },
  {
    key: "freeTask",
    title: "自由任务",
    description: "两步完成任意任务：先理解并给方案，再细化执行清单。",
    steps: [
      { id: "understand", title: "理解任务并给方案", instruction: "复述并澄清用户任务的目标、约束和验收标准，给出可执行的整体方案。" },
      { id: "execute", title: "细化执行清单", instruction: "把上一步方案拆解为按顺序执行的清单，每项包含输入、动作、输出和检查标准。" },
    ],
  },
];

export function workflowByKey(key: string) {
  return agentCommandWorkflows.find(item => item.key === key);
}

export function buildStepPrompt(workflow: AgentWorkflow, stepIndex: number, previousOutputs: string, snapshot: string) {
  const step = workflow.steps[stepIndex];
  return [
    `你是漫剧制片工作台的「${workflow.title}」Agent。`,
    `当前任务：${step?.title ?? ""}`,
    `执行要求：${step?.instruction ?? ""}`,
    snapshot ? `当前工作区业务快照：\n${snapshot}` : "",
    previousOutputs ? `前置步骤输出：\n${previousOutputs}` : "前置步骤输出：暂无，请直接基于用户任务执行。",
    "输出要求：使用清晰的中文分点或 Markdown 表达，直接给出结果，不要重复任务说明，不要编造未提供的业务数字。",
  ].filter(Boolean).join("\n\n");
}

export function buildOptimizePrompt(workflow: AgentWorkflow, stepTitle: string, output: string) {
  return [
    `你是漫剧制片工作台的「${workflow.title}」Agent。`,
    `请优化下面「${stepTitle}」步骤的输出：保留有效信息与结论，删除重复和空话，补充可执行细节，保持原有结构清晰。`,
    `待优化内容：\n${output}`,
    "只输出优化后的内容，不要解释修改过程。",
  ].join("\n\n");
}
