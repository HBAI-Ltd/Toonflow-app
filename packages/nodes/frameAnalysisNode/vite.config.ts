import { createNodeConfig } from "@toonflow/nodes-scaffold";

export default createNodeConfig({
  name: "frameAnalysisNode",
  displayName: "逐帧拉片",
  slotButtons: [{ id: "frameAnalysis", targets: ["videoNode", "videoGenerationNode"], slot: "top", index: 4 }],
  author: "Toonflow",
  github: "https://github.com/HBAI-Ltd/Toonflow-app",
}, import.meta.url);
