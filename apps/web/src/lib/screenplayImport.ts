import http from "@/lib/http";

// ACT: 小说/剧本文件导入。服务端解析 docx、pdf 等格式后返回纯文本，前端只负责排队与轮询。

export interface ImportTask {
  id: string;
  status: "parsing" | "parsed" | "failed";
  text?: string;
  error?: string;
}

export async function createImportTask(directory: string, path: string) {
  return http<{ id: string; status: ImportTask["status"] }>({
    method: "POST",
    url: "/api/screenplay/import",
    data: { directory, path },
  });
}

export async function getImportTask(id: string) {
  return http<ImportTask>({
    method: "GET",
    url: "/api/screenplay/importStatus",
    params: { id },
  });
}

export async function waitImportTask(id: string, signal?: AbortSignal): Promise<ImportTask> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    const task = await getImportTask(id);
    if (task.status !== "parsing") return task;
    await new Promise(resolve => setTimeout(resolve, 800));
  }
  throw new Error("文件解析超时，请重试");
}
