import { currentUser } from "@/stores/multiTenant";

// 同一窗口后台画布仍会保存，锁跟随画布实例，切换标签不释放。团队成员各自占用自己的窗口。
const held = new Map<string, { name: string; release: () => void }>();

function lockName(directory: string, path: string) {
  const fullPath = `${directory.replace(/[\\/]+$/, "")}/${path}`.replaceAll("\\", "/");
  const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(directory);
  return `toonflow.canvas:${JSON.stringify(currentUser.value?.id ?? null)}:${windows ? fullPath.toLowerCase() : fullPath}`;
}

async function acquire(name: string) {
  const busy = new Error("该画布已在另一个窗口打开，请先在原窗口关闭项目，或选择其他画布");
  if (navigator.locks) {
    const acquired = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    void navigator.locks.request(name, { ifAvailable: true }, lock => {
      if (!lock) throw busy;
      acquired.resolve();
      return released.promise;
    }).catch(acquired.reject);
    await acquired.promise;
    return released.resolve;
  }

  // ACT: 局域网 HTTP 下没有 Web Locks，向同源窗口询问占用；同时打开时按随机编号仲裁。
  // 后台窗口被浏览器冻结时可能无法及时响应，保存仍由磁盘版本校验兜底。
  const channel = new BroadcastChannel(name);
  const id = crypto.randomUUID();
  let opening = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 150);
      channel.onmessage = ({ data }) => {
        if (data.request && (!opening || id < data.request)) channel.postMessage({ denied: data.request });
        else if (opening && (data.denied === id || data.request < id)) {
          clearTimeout(timer);
          reject(busy);
        }
      };
      channel.postMessage({ request: id });
    });
    opening = false;
    return () => channel.close();
  } catch (error) {
    channel.close();
    throw error;
  }
}

export async function lockCanvas(directory: string, path: string) {
  const name = lockName(directory, path);
  const lock = { name, release: await acquire(name) };
  held.set(name, lock);
  return () => {
    if (held.get(lock.name) !== lock) return;
    held.delete(lock.name);
    lock.release();
  };
}

// 文件或上级文件夹改名时先占住新路径，移动成功再交还原路径。失败时原窗口仍持有旧锁。
export async function renameWithCanvasLocks(directory: string, path: string, target: string, rename: () => Promise<void>) {
  const source = lockName(directory, path);
  const destination = lockName(directory, target);
  const affected = (name: string) => name === source || name.startsWith(`${source}/`);
  if (navigator.locks) {
    const locks = await navigator.locks.query();
    if (locks.held?.some(({ name }) => name && affected(name) && !held.has(name))) {
      throw new Error("另一个窗口正在使用该画布或文件夹，请先在原窗口关闭项目");
    }
  }
  const reserved = new Map<string, () => void>();
  const releaseSource = !held.has(source) && /\.json$/i.test(path) ? await acquire(source) : undefined;
  try {
    for (const name of held.keys()) {
      if (affected(name) && source !== destination) reserved.set(name, await acquire(destination + name.slice(source.length)));
    }
    await rename();
    for (const [name, release] of reserved) {
      const lock = held.get(name);
      if (!lock) continue;
      held.delete(name);
      lock.release();
      lock.name = destination + name.slice(source.length);
      lock.release = release;
      held.set(lock.name, lock);
      reserved.delete(name);
    }
  } finally {
    releaseSource?.();
    for (const release of reserved.values()) release();
  }
}
