import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import * as databases from "@/utils/database";
import * as storages from "@/utils/storage";
import { secretFields, type ConfigurableDriver } from "@/utils/drivers";
import { driverSettingSchema } from "./startup";

type Ask = (prompt: string, hidden?: boolean) => Promise<string>;

async function readField(rule: Record<string, unknown>, hidden: boolean, ask: Ask) {
  const title = String(rule.title || rule.field);
  if (hidden) return ask(title + "（输入不显示） ", true);
  const props = rule.props as { type?: string; placeholder?: string } | undefined;
  if (props?.type === "textarea") {
    const lines: string[] = [];
    console.log(title, props.placeholder ?? "", "（空行结束）");
    while (true) {
      const line = await ask("");
      if (!line.trim()) return lines.join("\n");
      lines.push(line);
    }
  }
  const options = Array.isArray(rule.options) ? rule.options : [];
  options.forEach((item, index) => console.log(`  ${index + 1}. ${item.label}`));
  const hint = rule.type === "switch" ? (rule.value ? " [Y/n]" : " [y/N]") : rule.value ? ` [${rule.value}]` : "";
  while (true) {
    const input = (await ask(title + (options.length ? "（输入序号）" : "") + hint + " ")).trim();
    if (!input && rule.value !== undefined && (!options.length || rule.value !== "")) return rule.value;
    if (options.length) {
      const option = options[Number(input) - 1] ?? options.find(item => item.value === input);
      if (option) return option.value;
      console.log("请选择列表中的选项");
    } else if (rule.type === "switch") {
      if (/^(y|yes|true|1|是)$/i.test(input)) return true;
      if (/^(n|no|false|0|否)$/i.test(input)) return false;
      console.log("请输入 y 或 n");
    } else if (rule.type === "inputNumber") {
      if (input && Number.isFinite(Number(input))) return Number(input);
      console.log("请输入数字");
    } else return input;
  }
}

async function readConfig(driver: ConfigurableDriver) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) throw new Error("配置外部数据库或文件存储需要交互终端，请在目标主机的终端中运行");
  const secrets = secretFields(driver);
  let muted = false;
  // readline 负责终端编辑和恢复。输入密钥时屏蔽回显，关闭历史以免用方向键调出密码。
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) stdout.write(chunk);
      done();
    },
  });
  const reader = createInterface({ input: stdin, output, terminal: true, historySize: 0, crlfDelay: Infinity });
  // 一次粘贴多行时，下一行可能已是密码。等下个问题明确要求显示再恢复回显。
  reader.on("line", () => { muted = true; });
  reader.once("SIGINT", () => reader.close());
  const lines = reader[Symbol.asyncIterator]();
  const ask: Ask = async (prompt, hidden = false) => {
    muted = hidden;
    if (hidden) stdout.write(prompt);
    reader.setPrompt(hidden ? "" : prompt);
    reader.prompt();
    const line = await lines.next();
    if (hidden || line.done) stdout.write("\n");
    if (line.done) throw new Error("已取消部署");
    return line.value;
  };
  try {
    console.log(`\n配置 ${driver.displayName}`);
    const config: Record<string, unknown> = {};
    for (const rule of driver.configRules) {
      if (typeof rule.field === "string") config[rule.field] = await readField(rule, secrets.includes(rule.field), ask);
    }
    return config;
  } finally {
    reader.close();
  }
}

export async function readDeployConfig(databaseName: string, storageName: string) {
  const database = databases.getDriver(databaseName);
  const storage = storageName === "local" ? undefined : storages.getDriver(storageName);
  if (!database || !databases.listDrivers().some(item => item.builtin && item.driver === database)) throw new Error("请选择内置数据库驱动");
  if (storageName !== "local" && (!storage || !storages.listDrivers().some(item => item.builtin && item.driver === storage))) throw new Error("请选择内置存储驱动");
  const input = databaseName === databases.defaultDatabase.driver ? databases.defaultDatabase.config : await readConfig(database);
  const { config, target } = databases.resolveConnection(database, input);
  return {
    database: driverSettingSchema.parse({ driver: databaseName, config }),
    storage: storage && driverSettingSchema.parse({ driver: storageName, config: storage.validateConfig(await readConfig(storage)) }),
    target,
  };
}
