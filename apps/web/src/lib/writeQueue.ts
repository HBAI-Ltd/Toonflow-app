const queues = new Map<string, Promise<void>>();

/**
 * 同一键（目录 + 文件名）的写任务串行执行，其余排队。
 * 前一个任务失败不会阻断后续任务，但错误会抛给本次提交者。
 */
export function enqueueWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.then(() => undefined, () => undefined);
  queues.set(key, tail);
  void tail.finally(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

export function writeQueueKey(directory: string, fileName: string) {
  return `${directory}::${fileName}`;
}