import { Router } from "express";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().get("/", async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  res.set("Cache-Control", "no-store");
  try {
    const diagnostics = await u.runtimeDiagnostics.readRuntimeDiagnostics({
      port: req.socket.localPort ?? null,
      address: req.socket.localAddress ?? null,
      refresh: req.query.refresh === "1",
    });
    res.json(success(diagnostics));
  } catch (error) {
    throw Object.assign(error instanceof Error ? error : new Error("运行诊断读取失败"), { status: 503, errorId: "runtime.diagnosticUnavailable" });
  }
});