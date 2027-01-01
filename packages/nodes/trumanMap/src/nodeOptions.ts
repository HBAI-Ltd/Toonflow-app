import { IconCube3dSphere } from "@tabler/icons-vue";
import type { NodeHandle } from "@toonflow/nodes-scaffold/runtime";

// 宿主读取的节点静态选项：压缩包的外壳也引用这份，画布菜单、文件树不解包即可拿到图标与端口。
export default {
  icon: IconCube3dSphere,
  // ACT: 上游剧本接入：连上文本节点（剧本、分场、对白），Agent每轮都带上这份剧本，分镜对白框可一键带入。
  handles: [{ id: "in", type: "target", dataType: "STRING", label: "剧本、说明文字" }] satisfies NodeHandle[],
  // 宿主据此确认编辑器挂在所属标签内，切换时不会被全屏弹窗锁住。
  nodeProject: "tab",
};
