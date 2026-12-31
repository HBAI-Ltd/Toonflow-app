type Directory = FileSystemDirectoryHandle & { queryPermission(options: { mode: "readwrite" }): Promise<PermissionState> };
type DirectoryEntry = { root: string; directory: Directory };
const databaseName = "toonflow.workspaceDirectories";
// 浏览器数据目录约定为 /data。保留目录名供项目列表显示，同名目录由编号区分。
export const workspaceRoot = "/data/workspaces";
export const browserRoot = "/data/browser";
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deviceName = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i;

function directoryError(code: string, path: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, { cause }), { code, path });
}

function mapError(cause: unknown, path: string) {
  if (cause instanceof Error && "code" in cause && typeof cause.code === "string") return cause;
  const name = cause instanceof Error ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return directoryError("EACCES", path, "无法访问工作目录，请重新授权", cause);
  if (name === "NotSupportedError" || name === "DataCloneError") return directoryError("ENOTSUP", path, "浏览器不支持保存工作目录授权", cause);
  return directoryError("EIO", path, "无法读写工作目录授权记录", cause);
}

async function accessDirectories<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("directories", { keyPath: "root" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction("directories", mode);
      const request = operation(transaction.objectStore("directories"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function checkPermission(directory: Directory, path: string) {
  if (!directory.queryPermission) throw directoryError("ENOTSUP", path, "浏览器不支持查询工作目录权限");
  if (await directory.queryPermission({ mode: "readwrite" }) !== "granted") {
    throw directoryError("EACCES", path, "工作目录未授权，请重新选择文件夹");
  }
}

/** 只能从用户点击事件调用。页面与同源 Worker 共用目录编号，读取目录时不请求授权。 */
export async function selectDirectory(): Promise<string | null> {
  const browser = globalThis as typeof globalThis & { showDirectoryPicker?(options: { mode: "readwrite" }): Promise<Directory> };
  const path = workspaceRoot;
  try {
    if (!browser.showDirectoryPicker) {
      throw directoryError("ENOTSUP", path, "浏览器不支持选择本机工作目录");
    }
    const directory = await browser.showDirectoryPicker({ mode: "readwrite" });
    return bindDirectory(directory);
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") return null;
    throw mapError(cause, path);
  }
}

/** 已经由页面取得的目录句柄也走同一套权限校验和路径分配。 */
export async function bindDirectory(handle: FileSystemDirectoryHandle): Promise<string> {
  const path = workspaceRoot;
  try {
    if (!globalThis.navigator?.locks || !globalThis.crypto?.randomUUID || !globalThis.indexedDB) {
      throw directoryError("ENOTSUP", path, "浏览器不支持保存工作目录授权");
    }
    if (!(handle instanceof FileSystemDirectoryHandle)) throw directoryError("EINVAL", path, "工作目录无效");
    const directory = handle as Directory;
    await checkPermission(directory, path);
    // isSameEntry 是异步操作，不能在 IndexedDB 事务内等待，用同源锁避免两个窗口给同一目录分配不同编号。
    return await navigator.locks.request(databaseName, async () => {
      const entries: DirectoryEntry[] = await accessDirectories("readonly", store => store.getAll());
      for (const entry of entries) {
        if (await directory.isSameEntry(entry.directory)) {
          await accessDirectories("readwrite", store => store.put({ root: entry.root, directory }));
          return entry.root;
        }
      }
      const root = `${workspaceRoot}/${crypto.randomUUID()}/${directory.name || "工作区"}`;
      await accessDirectories("readwrite", store => store.add({ root, directory }));
      return root;
    });
  } catch (cause) {
    throw mapError(cause, path);
  }
}

export async function getDirectoryRoot(path: string): Promise<{ directory: FileSystemDirectoryHandle; root: string; parts: string[] }> {
  // 站点资料与授权目录分开。工作区接口只接受 workspaceRoot 下的路径。
  if (path.startsWith(browserRoot + "/")) {
    const parts = path.slice(browserRoot.length + 1).split("/");
    if (parts.some(part => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) {
      throw directoryError("EINVAL", path, "站点存储路径无效");
    }
    if (!navigator.storage?.getDirectory) throw directoryError("ENOTSUP", path, "浏览器不支持站点文件存储");
    return { directory: await navigator.storage.getDirectory(), root: browserRoot, parts };
  }
  if (typeof path !== "string" || !path.startsWith(workspaceRoot + "/")) throw directoryError("EINVAL", path, "工作目录路径无效");
  const [id, name, ...parts] = path.slice(workspaceRoot.length + 1).split("/");
  if (!idPattern.test(id) || !name || name === "." || name === ".." || /[\\\0]/.test(name)) throw directoryError("EINVAL", path, "工作目录路径无效");
  const root = `${workspaceRoot}/${id}/${name}`;
  if (parts.at(-1) === "") parts.pop();
  if (parts.some(part => !part || /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) || deviceName.test(part))) {
    throw directoryError("EINVAL", path, "工作区内的相对路径无效");
  }
  try {
    if (!globalThis.indexedDB || !globalThis.FileSystemDirectoryHandle) throw directoryError("ENOTSUP", path, "浏览器不支持访问本机工作目录");
    const entry: DirectoryEntry | undefined = await accessDirectories("readonly", store => store.get(root));
    if (!entry) throw directoryError("EACCES", path, "工作目录未授权，请重新选择文件夹");
    await checkPermission(entry.directory, path);
    return { directory: entry.directory, root, parts };
  } catch (cause) {
    throw mapError(cause, path);
  }
}
