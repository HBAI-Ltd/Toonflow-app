import { resolve } from "node:path";
import { buildPayload } from "../../apps/mobile/scripts/payload";

const staging = resolve(import.meta.dir, "../../build/ios/one");
// One 的 embed.sh 只编译 main.jsbundle，网页和插件随包单独分发。
await buildPayload(staging, { platform: "ios", bundleName: "main.jsbundle" });
console.log(`iOS One 入口及随包资源已生成到 ${staging}`);
