import type { Request, Response } from "express";

// 每个实例独立记录正在执行的写入。全站暂停后，所有实例都排空才可以复制。
const writes = new Set<Request>();
let background = 0;
let interrupted = false;

export function trackWrite(req: Request, res: Response) {
  if (res.destroyed) throw Object.assign(new Error("连接已断开"), { status: 409 });
  writes.add(req);
  res.once("close", () => {
    if (!writes.delete(req)) return;
    // Express 的 next 不返回路由的 Promise。已进入路由的请求异常断开后，不能把断线当作提交完成。
    if (req.route && !res.writableFinished && !res.writableEnded && !interrupted) {
      interrupted = true;
      console.warn("[多租户] 写请求中途断开，无法确认是否已完成，迁移前请重启本实例");
    }
  });
}

export function trackBackground<T>(job: Promise<T>): Promise<T> {
  background++;
  return job.finally(() => { background--; });
}

// 末端处理器覆盖接收请求体到写入收尾的全过程，迁移直接等它结束，不再凭连接断开推断写入状态。
export function trackRouteWrite(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    writes.delete(req);
    return trackBackground(handler(req, res));
  };
}

export function trackHandler<T>(req: Request, job: Promise<T>): Promise<T> {
  return writes.has(req) ? trackBackground(job) : job;
}

export function hasPendingWrites(except?: Request): boolean {
  return interrupted || background > 0 || writes.size > (except && writes.has(except) ? 1 : 0);
}

// 异步校验目标后同步检查并进入迁移，防止已经通过入口的写请求在复制中途提交。
export function assertNoOtherWrites(req: Request) {
  if (interrupted) throw Object.assign(new Error("有异常断开的写请求，请重启本实例后再迁移"), { status: 409 });
  if (!writes.has(req) || hasPendingWrites(req)) {
    throw Object.assign(new Error("还有其他写入请求，请等待结束后再迁移"), { status: 409 });
  }
}
