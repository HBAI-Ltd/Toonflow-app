import { decodeXml } from "./objectStore.ts";
import { objectError, objectSize, storageStream, type StorageBackend, type StorageObject } from "./storage.ts";

export type WebdavStorageOptions = {
  /** 存放文件的目录地址，例如 http://192.168.1.10:5005/toonflow；路径里的中文和空格须已按网址编码。 */
  url: string;
  username: string;
  password: string;
};

type Entry = { path: string; name: string; directory: boolean; size: number; sizeUnknown?: boolean; modifiedAt: number; etag?: string };
type ByteRange = { start: number; end?: number };

const propfindBody = `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getetag/></D:prop></D:propfind>`;
// 各家服务用的命名空间前缀不一样（D:、d:、lp1:，或者没有），按元素名匹配。
const element = (name: string, flags = "i") => new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, flags);
const responsePattern = element("response", "gi");
const hrefPattern = element("href");
const lengthPattern = element("getcontentlength");
const modifiedPattern = element("getlastmodified");
const etagPattern = element("getetag");
const collectionPattern = /<(?:[\w.-]+:)?collection[\s/>]/i;
const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&apos;": "'" };
const decodeEntities = (value: string) => value.replace(/&(?:amp|lt|gt|quot|apos);/g, entity => entities[entity]!);
const decoded = (path: string) => { try { return decodeURIComponent(path); } catch { return path; } };
const trimmed = (path: string) => path.replace(/\/+$/, "");
const parent = (key: string) => key.includes("/") ? key.slice(0, key.lastIndexOf("/")) : "";

/** WebDAV 后端：NAS、网盘常见的文件协议。那边的目录是真实存在的，这里按“以 / 分隔的键”读写，用到的目录在写入时建好。 */
export function createWebdavStorage(options: WebdavStorageOptions): StorageBackend {
  const root = trimmed(options.url);
  const headers = { Authorization: `Basic ${Buffer.from(`${options.username}:${options.password}`).toString("base64")}` };
  // 键为空是存放文件的目录本身；以 / 结尾的是它下面的目录。
  const address = (key: string) => `${root}/${key.split("/").map(encodeURIComponent).join("/")}`;

  async function failed(response: Response): Promise<never> {
    const reason = response.status === 401 ? "用户名或密码不正确" : response.status === 403 ? "没有访问权限"
      : (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    throw new Error(`WebDAV 请求失败：${response.status} ${reason}`.trim());
  }

  // 查询一个资源（depth 0），或一个目录连同它的直接成员（depth 1）；不存在时返回空数组。
  async function propfind(key: string, depth: 0 | 1): Promise<Entry[]> {
    const response = await fetch(address(key), {
      method: "PROPFIND", headers: { ...headers, Depth: String(depth), "Content-Type": "application/xml; charset=utf-8" }, body: propfindBody,
    });
    if (response.status === 404) return [];
    if (response.status !== 207) return failed(response);
    return [...(await response.text()).matchAll(responsePattern)].flatMap(([, body = ""]) => {
      const href = decodeEntities(hrefPattern.exec(body)?.[1]?.trim() ?? "");
      if (!href) return [];
      const path = trimmed(decoded(new URL(href, `${root}/`).pathname));
      const etag = decodeXml(etagPattern.exec(body)?.[1]?.trim() ?? "") || undefined;
      return [{
        path, name: path.slice(path.lastIndexOf("/") + 1), directory: collectionPattern.test(body),
        ...objectSize(lengthPattern.exec(body)?.[1]), modifiedAt: Date.parse(modifiedPattern.exec(body)?.[1] ?? "") || 0,
        ...(etag ? { etag } : {}),
      }];
    });
  }

  async function head(key: string) {
    const [entry] = await propfind(key, 0);
    return entry && !entry.directory ? { key, size: entry.size, sizeUnknown: entry.sizeUnknown, modifiedAt: entry.modifiedAt, ...(entry.etag ? { etag: entry.etag } : {}) } : undefined;
  }

  // 目录（空，或以 / 结尾）的直接成员，文件排在前面；目录不存在时是空的。
  async function children(directory: string) {
    const self = trimmed(decoded(new URL(address(directory)).pathname));
    return (await propfind(directory, 1)).filter(entry => entry.path !== self).sort((left, right) => Number(left.directory) - Number(right.directory));
  }

  // 建目录：上一级还没有（409，有的服务返回 404）就先建上一级。存放文件的目录本身也在这里建，它的上一级须已经存在。
  async function makeDirectory(path: string): Promise<void> {
    const create = () => fetch(address(path && `${path}/`), { method: "MKCOL", headers });
    let response = await create();
    if ((response.status === 409 || response.status === 404) && path) {
      await makeDirectory(parent(path));
      response = await create();
    }
    // 201 是建好了，405 是已经存在。
    if (!response.ok && response.status !== 405) return failed(response);
  }

  async function open(key: string, range?: ByteRange, signal?: AbortSignal) {
    const response = await fetch(address(key), {
      headers: { ...headers, "Accept-Encoding": "identity", ...(range ? { Range: `bytes=${range.start}-${range.end === undefined ? "" : range.end - 1}` } : {}) },
      signal,
    });
    if (signal?.aborted) {
      await response.body?.cancel().catch(() => {});
      throw signal.reason ?? new DOMException("请求已中止", "AbortError");
    }
    // 405：这个地址是目录，不是文件。
    if (response.status === 404 || response.status === 405) { await response.body?.cancel().catch(() => {}); throw objectError("ENOENT", key); }
    if (!response.ok) return failed(response);
    return response;
  }

  // ACT: 服务不支持范围读取时会把整个文件发回来（200 而不是 206），这里读完再截取；文件越大越占内存，这种服务不适合放大视频。
  async function ranged(response: Response, range?: ByteRange) {
    return range && response.status !== 206 ? new Uint8Array(await response.arrayBuffer()).subarray(range.start, range.end) : undefined;
  }

  return {
    async probe(key) {
      // WebDAV 的挂载根必须实际可见。只取目录自身，避免下钻到账号和项目。
      if (!(await propfind("", 0))[0]?.directory) return false;
      return !key || ((await propfind(key, 0))[0]?.directory ?? true);
    },
    head,
    openResponse: open,
    async read(key, range) {
      const response = await open(key, range);
      return await ranged(response, range) ?? new Uint8Array(await response.arrayBuffer());
    },
    stream(key, range) {
      return storageStream(signal => open(key, range, signal), response => ranged(response, range));
    },
    async write(key, content, settings) {
      // ACT: 只允许新建靠条件写入（If-None-Match: *）实现；不认这个请求头的服务会直接覆盖，所以先查一次是否存在来缩小窗口。
      if (settings?.exclusive && await head(key)) throw objectError("EEXIST", key);
      const put = () => fetch(address(key), {
        method: "PUT", headers: { ...headers, ...(settings?.exclusive ? { "If-None-Match": "*" } : {}) }, body: content as unknown as RequestInit["body"],
      });
      let response = await put();
      // 所在的目录还没有（409，有的服务返回 404）：逐级建好再写一次。
      if (response.status === 409 || response.status === 404) {
        await makeDirectory(parent(key));
        response = await put();
      }
      if (response.status === 412) throw objectError("EEXIST", key);
      if (!response.ok) return failed(response);
    },
    async list(prefix, delimited, limit) {
      const objects: StorageObject[] = [];
      const prefixes: string[] = [];
      const enough = () => limit !== undefined && objects.length + prefixes.length >= limit;
      // 走一遍 directory：collect 为真时把文件收进结果，为假时只看下面有没有文件，找到一个就返回。
      // 只有下面有文件的目录才算存在：删光文件后留下的空目录不列出来，和对象存储一致（这些空目录不会被删掉，留在服务上）。
      // ACT: 一个目录一次请求，逐个目录串行地走；目录很多的项目会慢，需要时改成并发。
      async function walk(directory: string, collect: boolean): Promise<boolean> {
        let found = false;
        for (const entry of await children(directory)) {
          if (collect && enough()) break;
          const key = directory + entry.name;
          if (!entry.directory) {
            if (!collect) return true;
            objects.push({ key, size: entry.size, sizeUnknown: entry.sizeUnknown, modifiedAt: entry.modifiedAt });
            found = true;
          } else if (collect && delimited) {
            if (await walk(`${key}/`, false)) { prefixes.push(`${key}/`); found = true; }
          } else if (await walk(`${key}/`, collect)) {
            if (!collect) return true;
            found = true;
          }
        }
        return found;
      }
      await walk(prefix, true);
      return { objects, prefixes };
    },
    async remove(key) {
      // WebDAV 删目录会连里面的内容一起删：先确认它是文件，是目录或不存在时什么都不做。
      if (!await head(key)) return;
      const response = await fetch(address(key), { method: "DELETE", headers });
      if (!response.ok && response.status !== 404) return failed(response);
    },
  };
}
