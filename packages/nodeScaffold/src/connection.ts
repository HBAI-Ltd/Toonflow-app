import type { ValidConnectionFunc } from "@vue-flow/core";
import { isNodeOutput, type NodeOutputs } from "./values";

export type NodeDataType = "STRING" | "INT" | "FLOAT" | "BOOLEAN" | "IMAGE" | "MASK" | "LATENT"
  | "AUDIO" | "VIDEO" | "FILE" | "MODEL" | "CLIP" | "VAE" | "CONDITIONING" | "*" | (string & {});

export type NodeHandle = {
  id: string;
  type: "source" | "target";
  dataType: NodeDataType | NodeDataType[];
  label?: string;
};

export type NodeConnectionFeedback = {
  nodeId: string;
  handles: Pick<NodeHandle, "id" | "type">[];
  status: "valid" | "invalid";
};

export type NodeData = {
  label?: string;
  handles?: NodeHandle[];
  outputs?: NodeOutputs;
};

// 可保存到素材库的输出：有效且非空的输出端口，节点工具栏与画布多选共用。
export function getAssetOutputs(data: NodeData) {
  return (Array.isArray(data.handles) ? data.handles : []).flatMap(handle => {
    const output = data.outputs?.[handle?.id];
    if (handle?.type !== "source" || !isNodeOutput(output) || (output.dataType === "STRING" && !output.value.trim())) return [];
    return [{ label: handle.label ?? handle.id, output }];
  });
}

function getDataTypes(dataType: NodeHandle["dataType"]) {
  const types = Array.isArray(dataType) ? dataType : [dataType];
  return types.every(type => typeof type === "string")
    ? types.flatMap(type => type.split(",")).map(type => type.trim()).filter(Boolean)
    : [];
}

export function isTypeCompatible(sourceType: NodeHandle["dataType"], targetType: NodeHandle["dataType"]) {
  const sourceTypes = getDataTypes(sourceType);
  const targetTypes = getDataTypes(targetType);
  return sourceTypes.length > 0 && targetTypes.length > 0
    && (sourceTypes.includes("*") || targetTypes.includes("*") || sourceTypes.some(type => targetTypes.includes(type)));
}

const typeLabels = new Map(Object.entries({ IMAGE: "图片", VIDEO: "视频", AUDIO: "音频", STRING: "文本", FILE: "文件", MASK: "蒙版" }));

export function describePortTypes(handles: NodeHandle[]) {
  const types = new Set(handles.flatMap(handle => getDataTypes(handle.dataType)));
  return [...types].map(type => typeLabels.get(type) ?? type).join("、");
}

export function connectionError(...[connection, context]: Parameters<ValidConnectionFunc>) {
  if (connection.source === connection.target) return "节点不能连接到自身";
  const { sourceNode, targetNode } = context;
  const sourceHandles: NodeHandle[] = Array.isArray(sourceNode?.data.handles) ? sourceNode.data.handles : [];
  const targetHandles: NodeHandle[] = Array.isArray(targetNode?.data.handles) ? targetNode.data.handles : [];
  const source = sourceHandles.find(item => item?.id === connection.sourceHandle && item.type === "source");
  const target = targetHandles.find(item => item?.id === connection.targetHandle && item.type === "target");
  if (!source || !target) return "请将输出端口连接到输入端口";
  if (!isTypeCompatible(source.dataType, target.dataType)) return `当前输出为${describePortTypes([source])}，目标输入仅接受${describePortTypes([target])}`;

  try {
    // VueFlow 已统一正向和反向拖线的端点；基础校验通过后，仅执行接收端的附加规则。
    if (targetNode.isValidTargetPos && targetNode.isValidTargetPos(connection, context) !== true) {
      return `目标端口“${target.label || target.id}”无法接收这条连接`;
    }
  } catch (error) {
    console.error("节点连接校验失败", error);
    return "目标节点检查连接时出错，请重试";
  }
}

export const validateConnection: ValidConnectionFunc = (connection, context) => !connectionError(connection, context);
