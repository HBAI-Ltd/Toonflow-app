import { z } from "zod";
import type { StorageDriver } from "@toonflow/file";
import { createWebdavStorage } from "@toonflow/file/webdav";

const required = (message: string) => [{ required: true, message, trigger: "blur" }];
const filled = (message: string, max: number) => z.string({ error: message }).trim().min(1, message).max(max);
const configSchema = z.strictObject({
  address: z.string({ error: "请填写 WebDAV 地址" }).trim().max(2048).refine(value => {
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  }, "WebDAV 地址须以 http:// 或 https:// 开头，不带账号和参数").transform(value => value.replace(/\/+$/, "")),
  // 飞牛的 WebDAV 根下面只有选定的那些文件夹，不能在根下新建，所以必须放进其中一个文件夹里。
  directory: z.string({ error: "请填写存放目录" }).trim().max(1024).transform(value => value.split(/[\\/]+/).filter(Boolean).join("/"))
    .refine(value => value.length > 0 && !value.split("/").some(part => part === "." || part === ".."), "请填写存放目录"),
  username: filled("请填写用户名", 255),
  password: z.string({ error: "请填写密码" }).min(1, "请填写密码").max(512),
});

// 内置驱动：飞牛私有云（fnOS）。飞牛没有对象存储接口，走它自带的 WebDAV 服务（系统设置 → 文件共享协议，默认端口 5005 / 5006）。
const driver: StorageDriver = {
  name: "fnos",
  displayName: "飞牛 NAS",
  version: "1.0.0",
  description: "飞牛私有云 fnOS。先在飞牛的文件共享协议里开启 WebDAV，并把存放文件的文件夹加入可见范围。",
  configRules: [
    { type: "input", field: "address", title: "WebDAV 地址", value: "", props: { placeholder: "http://192.168.1.10:5005", maxlength: 2048 }, validate: required("请填写 WebDAV 地址") },
    { type: "input", field: "directory", title: "存放目录", value: "", props: { placeholder: "已加入 WebDAV 可见范围的文件夹，例如 toonflow", maxlength: 1024 }, validate: required("请填写存放目录") },
    { type: "input", field: "username", title: "用户名", value: "", props: { maxlength: 255, autocomplete: "off" }, validate: required("请填写用户名") },
    { type: "input", field: "password", title: "密码", value: "", props: { type: "password", showPassword: true, maxlength: 512, autocomplete: "new-password" }, validate: required("请填写密码") },
  ],
  validateConfig(config) {
    const checked = configSchema.safeParse(config);
    if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? "文件存储配置无效");
    return checked.data;
  },
  createStorage(config) {
    const { address, directory, username, password } = configSchema.parse(config);
    return createWebdavStorage({ url: `${address}/${directory.split("/").map(encodeURIComponent).join("/")}`, username, password });
  },
  migrationRoot(config) {
    const address = new URL(String(config.address));
    return `${address.host}${decodeURIComponent(address.pathname)}/${String(config.directory)}`;
  },
  describe(config) { return `${String(config.address)}/${String(config.directory)}`; },
};

export default driver;
