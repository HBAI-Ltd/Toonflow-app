// ACT: 面板白名单单一来源，工作台宿主与模块映射共用，新增面板时只改这里与宿主异步组件。
export const workspacePanels = [
  "canvas", "document", "harness", "pipeline", "worldState", "roleCenter", "assetLibrary", "revenue",
  "workbench", "inspect", "guide", "templateLibrary", "dataViz", "agentCommand", "director", "audio", "editing", "aesthetic",
  "storyboard", "storyboardScript", "novel", "prompt", "complianceHub", "growthHub", "businessHub", "ecoHub",
] as const;

export type WorkspacePanelKey = (typeof workspacePanels)[number];

export function isWorkspacePanel(value: unknown): value is WorkspacePanelKey {
  return typeof value === "string" && (workspacePanels as readonly string[]).includes(value);
}