import { $ } from "bun";
import { writeAtomicSync } from "@toonflow/file";
import { file } from "@toonflow/file/bun";
import { resolve } from "node:path";

export default async function buildStartupLauncher(output: string) {
  const native = resolve(import.meta.dir, "../native");
  const csc = resolve(process.env.WINDIR!, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  const inputs = [resolve(output, "assemblyInfo.cs"), resolve(native, "startupLauncher.cs")];
  const options = ["/reference:System.Windows.Forms.dll", process.arch === "x64" ? "/platform:x64" : "/platform:anycpu"];
  if (process.arch === "x64") {
    // 与开发版播放器共用原始动画。编译时提取段落，启动器首帧不再反序列化整份 Lottie。
    const { fr, markers } = await file(resolve(native, "../../../packages/startup/assets/startup.json")).json();
    if (!Number.isFinite(fr) || fr <= 0 || !Array.isArray(markers)) throw new Error("启动动画帧率或标记无效");
    const fields = [`public const double fps = ${fr};`];
    for (const name of ["intro", "loading", "introLight", "loadingLight"]) {
      const marker = markers.find(item => item.cm === name);
      if (!marker || !Number.isFinite(marker.tm) || marker.tm < 0 || !Number.isFinite(marker.dr) || marker.dr <= 0) {
        throw new Error(`启动动画缺少有效的 ${name} 阶段`);
      }
      fields.push(`public const double ${name} = ${marker.tm}, ${name}Duration = ${marker.dr};`);
    }
    const frames = resolve(output, "startupFrames.cs");
    writeAtomicSync(frames, `internal static class startupFrames {\n${fields.join("\n")}\n}\n`);
    inputs.push(frames, resolve(native, "startupWindow.cs"), resolve(native, "startupPlayer.cs"));
    options.push("/define:startupAnimation", "/reference:System.Drawing.dll", "/reference:System.Runtime.Serialization.dll");
  }
  await $`${csc} /nologo /target:winexe ${options} /optimize+ /out:${resolve(output, "startupLauncher.exe")} ${inputs}`;
}
