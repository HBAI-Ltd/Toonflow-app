# 文件基础能力

`@toonflow/file` 是 Node/Bun 共用的文件操作入口，管理原子提交、进程内文件队列，以及文件存储的挂载（见文末“文件存储”）。全局文件由所属模块决定路径；工作区文件仍先经过 server 的 `resolveWorkspacePath`、业务锁和接口权限校验。模块保留安装事务、回滚、数据格式及错误提示。

```ts
import { readFile, writeAtomic } from "@toonflow/file";

await writeAtomic(absolutePath, JSON.stringify(snapshot));
const content = await readFile(absolutePath, "utf8");
```

- `writeAtomic` / `writeAtomicSync` 用 `wx` 在同目录创建随机临时文件，完整写入后再提交。设置 `exclusive: true` 时，Windows Bun 和 Android 使用系统独占重命名，鸿蒙 Bun 等其他环境用硬链接提交。文件系统不支持硬链接时原样报告错误。目标已存在时报 `EEXIST`，不覆盖已有文件、目录或符号链接。默认权限 `0o600`，不自动创建父目录，不合并快照，不保证断电持久性。
- 普通 `writeFile`、`appendFile`、`copyFile` 保留标准库语义并参与队列。需要完整覆盖的业务快照显式选择原子接口；追加、开发热更新复制和安装 staging 不改成另一种操作。
- `async-mutex` 负责 FIFO 队列：同文件最多 64 个并发读，写入独占，不同文件并行。Windows 路径忽略大小写；多路径按固定顺序获取，避免互相等待。调用模块负责 realpath、链接和目录层级的事务边界。
- 读写流、`open` 返回的句柄、`opendir` 返回的目录持有访问许可直到关闭；调用方必须结束、取消或关闭它们。排队最多等待 30 秒，支持 `withFileAccess` 的 AbortSignal；同步调用碰到本进程未结束的冲突操作立即报 `EBUSY`。
- 路径读写流支持 AbortSignal 和 `destroy()`，等待许可时取消不会在稍后打开或截断文件；底层关闭失败且句柄仍可能有效时保留许可。不接受外部 `fd` 或自定义 `fs` 绕过队列，已有文件句柄使用 `open` 返回对象的流方法。第三方 Semaphore 的已取消等待项会排到原位置后释放许可，不会执行业务操作，期间仍保留原有先后顺序。
- `rename` 和原子提交使用 `stubborn-fs` 有限重试，最多约 5 秒；持续占用仍抛出原始错误。不要重试整个多步安装事务，也不要重试已经消费的输入流。原子写入只清理本次创建的临时文件，关闭或清理失败不能掩盖原始写入错误；提交成功后的临时文件清理失败仅记录警告，不将已保存内容报告为失败。
- `withFileAccess(paths, kind, action, signal?)` 供 HTTP/SDK 等模块适配原生 I/O；回调必须等操作真正完成。它不是可重入锁，不在相同路径的回调里再次调用本包的受管 I/O；需要组合操作时由业务模块决定事务范围。

Bun 文件方法从 `@toonflow/file/bun` 导入 `file`、`write`。返回值保持真实 Blob 身份，`text/json/arrayBuffer/bytes/formData/stream/write/delete/unlink` 接入队列；字符串、URL 和字节路径共用同一文件队列。`file` 不接受外部 fd；同步 `FileSink.writer` 不暴露，流式写入使用 `createWriteStream`。把 Blob 交给 `Response` 等原生消费者后，消费生命周期由调用模块负责；需要与修改协调时在模块中使用 `withFileAccess`。

`write` 和 `file(...).write` 只接受非流数据；`Response`、`Request`、`ReadableStream` 使用标准 `pipeline` 配合 `createWriteStream`，并向流和 `pipeline` 同时传入取消信号。Bun 1.3.14 的部分异常输入流会使原生 `Bun.write` 永不结束，本包直接拒绝这些输入，避免占住文件队列。

本包不接管第三方库内部文件系统、外部进程、C#/NSIS 或操作系统的文件锁；SDK 持久化、配置、HTTP、FFmpeg 和安装器保持各自模块边界。不在这里引入业务 SDK，也不全局修改 `node:fs`。

## 文件存储

`mountStorage(root, backend)` 把 `root` 下面的路径交给存储后端，其余路径仍是本机磁盘；进程内只挂载一次，没有挂载时所有接口的行为与以前完全一样。调用方的写法不变，仍然是 `readFile`、`writeAtomic`、`readdir` 等，由路径决定去向；`isStoragePath(path)` 可以判断一个路径是否在存储里。

```ts
import { mountStorage, readFile, writeAtomic } from "@toonflow/file";
import { createS3Storage } from "@toonflow/file/s3";

mountStorage(storageRoot, createS3Storage({ endpoint, region, bucket, accessKeyId, secretAccessKey }));
await writeAtomic(join(storageRoot, "projects", id, "画布1.json"), content, { exclusive: true });
```

- 后端只需实现对象级的六个操作（`head`、`read`、`stream`、`write`、`list`、`remove`），目录、改名、复制等文件语义由 `storage.ts` 在其上实现。现成的后端：`@toonflow/file/objectStore` 是对象存储的六个操作，只认 HTTP 语义，签名和列举接口由调用方按那家服务的文档提供（`createObjectStore({ label, prefix, send, listPage, exclusiveHeaders })`，另导出 `percentEncode`、`xmlElements`、`decodeXml`、`objectStoreError`）；`@toonflow/file/s3` 在它之上实现 S3 协议，自己在请求头里签第 4 版签名；`@toonflow/file/webdav` 是 WebDAV 后端，给 NAS 用。后端报告“对象不存在”“对象已存在”用 `storage.ts` 的 `objectError`，其余错误直接抛出。
- `readFilePrefix(path, length, signal?)` 最多读取开头指定字节。HTTP 响应必须符合请求的范围，允许分块传输和未知总长。范围不符或数据不完整时返回 `undefined`。`readFilePrefixWithSize` 另附本次分段响应声明的总长度 `totalSize`，未知时为 `undefined`。响应中的修改时间和标签由 `modified`、`etag` 返回。
- 驱动未取得文件大小时用 `size: 0, sizeUnknown: true` 表示。`storageSize(info)` 对这类 stat 结果返回 `undefined`，实际空文件返回 `0`。
- 支持 HTTP 的后端还可提供 `openResponse(key, range, signal)`，返回实际读取的响应，范围结束位置不含在内。宿主用响应的强 ETag 校验本次内容，取消请求时中止读取。缺少这个方法的后端沿用流式读取。
- 宿主不直接认识某一家云，而是通过驱动（`StorageDriver`）取得后端。驱动是一个独立模块，写法与工具插件一致：声明配置项（form-create 规则，密码输入项视为密钥）、校验配置、创建后端。接入一家新的云只需要写一个驱动：

```ts
import type { StorageDriver } from "@toonflow/file";

const driver: StorageDriver = {
  name: "exampleCloud",                       // 小驼峰；外部驱动的文件名须为 exampleCloud.storage.ts
  displayName: "示例云",
  configRules: [
    { type: "input", field: "endpoint", title: "服务地址", value: "" },
    { type: "input", field: "secret", title: "密钥", value: "", props: { type: "password", showPassword: true } },
  ],
  validateConfig(config) {                    // 不合法时抛出带说明的错误；返回规整后的配置
    if (typeof config.endpoint !== "string" || !config.endpoint) throw new Error("请填写服务地址");
    return { endpoint: config.endpoint, secret: config.secret };
  },
  createStorage(config) { return createExampleBackend(config); },   // 返回实现六个操作的 StorageBackend
  describe(config) { return String(config.endpoint); },            // 可选：给界面看的一行摘要，不含密钥
};
export default driver;
```

- 驱动放在哪里、怎么选用由宿主决定：server 的内置驱动在 `apps/server/src/utils/storage/drivers/`（一家服务一个文件），外部驱动放在数据目录的 `storageDrivers/` 下，启动时加载，也可以在设置的“文件存储”面板里安装和卸载。外部驱动是单个 `.storage.ts` 文件，只能引用运行环境自带的模块（`node:`、`bun`），不能依赖宿主的 `node_modules`，需要的类型在文件里自己声明。
- S3 协议后端的选项：`endpoint`（只有协议和主机）、`region`、桶和密钥都由驱动给出，不读进程的 `AWS_*` 环境变量；`virtualHostedStyle` 为真时桶名放进域名。不用预签名链接（AWS 中国区没有 ICP 备案的账号不能用）。只允许新建用 `If-None-Match: *`。
- WebDAV 后端：目录在服务上是真实存在的，写入时逐级建好；删光文件后留下的空目录不算存在（列举时跳过，也不会被删掉）；删除前先确认是文件，不会对目录发删除请求；服务不支持范围读取时整份读出再截取。
- 存储路径上可用：`access`、`stat`、`lstat`、`realpath`、`readFile`、`writeFile`、`appendFile`、`writeAtomic`、`readdir`、`mkdir`、`rmdir`、`unlink`、`rm`、`rename`、`copyFile`、`cp`、只读的 `open`、`createReadStream`。`copyFile` 可以在本机磁盘与存储之间互相复制；`rename` 和 `cp` 要求两边都在存储里。
- 存储路径上不可用，会报 `ENOTSUP`：全部同步接口、`symlink`、`link`、`opendir`、可写的 `open`、`createWriteStream`，以及 `@toonflow/file/bun` 的 `file` 和 `write`。
- 与本机磁盘不同的地方：没有符号链接，`lstat` 等同 `stat`，`realpath` 只核对存在并返回原路径；空目录靠目录内的 `.toonflowDirectory` 标记对象存在；写文件不要求父目录先存在；`appendFile` 是读出、接上、整份写回；改名是复制后删除，目录改名和递归复制逐个对象处理，都不是原子的；只允许新建靠条件写入实现，不认该请求头的服务上是先查再写：同一进程里对同一路径的写入是排队的，多个进程同时新建同一个文件时有很小的并发窗口。
