import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

// 页面登记 MCP 控制连接；控制命令从页面的公共事件流下发（频道 mcp），事件流断开时连接随之注销。
export default Router().post("/", validateFields({ connectionId: z.uuid(), stream: z.uuid() }), (req, res) => {
  u.mcpControl.assertControlRequest(req);
  u.mcpControl.connectControl(req.body.connectionId, req.body.stream, u.workspace.isLocalWorkspaceRequest(req));
  res.json(success());
});
