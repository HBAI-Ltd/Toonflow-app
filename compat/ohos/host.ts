import { Socket } from "node:net";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

// ACT: Bun 进程级初始化只能执行一次。专用线程常驻，每次启动都用新的 Worker 加载移动端服务。
const control = new Socket({ fd: Number(process.argv[2]), readable: true, writable: true });
let worker: Worker | undefined;
let stopping: ReturnType<typeof setTimeout> | undefined;

function reportError(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  const message = detail.replace(/[\r\n]/g, " ").replace(/token=[^\s&]+/g, "token=[redacted]");
  control.write(`!${message.slice(0, 1024)}\n`);
}

function start() {
  if (worker) return;
  try {
    const service = new Worker(join(import.meta.dir, "server.js"), { workerData: { toonflowOhos: true } });
    worker = service;
    service.once("message", url => {
      if (typeof url === "string" && !/[\r\n]/.test(url)) control.write(`+${url}\n`);
      else reportError(new Error("本地服务返回了无效的地址"));
    });
    service.on("error", reportError);
    service.once("exit", code => {
      clearTimeout(stopping);
      stopping = undefined;
      worker = undefined;
      control.write(`=${code}\n`);
    });
  } catch (error) {
    reportError(error);
    control.write("=1\n");
  }
}

function stop() {
  if (!worker || stopping) return;
  const service = worker;
  service.postMessage("stop");
  // ACT: 启动尚未完成或长连接未退出时，最多等待 10 秒，避免下一次启动与旧服务同时写入。
  stopping = setTimeout(() => void service.terminate(), 10000);
}

control.on("data", (bytes: Buffer) => {
  for (const command of bytes) {
    if (command === 1) start();
    else if (command === 0) stop();
  }
});
control.on("end", () => control.destroy());
control.on("close", stop);
