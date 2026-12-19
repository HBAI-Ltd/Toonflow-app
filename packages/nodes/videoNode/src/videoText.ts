import type { VideoJob } from "./videoToolJob";

export function drawOverlayText(canvas: HTMLCanvasElement, text: string, size: number, color: string, width: number, height: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器无法绘制文字");
  const lines = text.trim().split(/\r?\n/);
  const font = `600 ${size}px sans-serif`;
  ctx.font = font;
  canvas.width = Math.max(2, Math.min(width, Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width)) + 12)));
  canvas.height = Math.max(2, Math.min(height, Math.ceil(lines.length * size * 1.4 + 12)));
  ctx.font = font;
  ctx.textBaseline = "top";
  ctx.fillStyle = color;
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, size / 16);
  ctx.strokeStyle = "rgba(0,0,0,.65)";
  for (const [i, line] of lines.entries()) {
    ctx.strokeText(line, 6, 6 + i * size * 1.4, canvas.width - 10);
    ctx.fillText(line, 6, 6 + i * size * 1.4, canvas.width - 10);
  }
}

export async function renderText(job: VideoJob) {
  if (!job.workspace) throw new Error("请在画布上绘制文字图层");
  const text = job.s("text");
  if (!text) throw new Error("请输入要叠加的文字");
  const canvas = document.createElement("canvas");
  drawOverlayText(canvas, text, job.n("size"), job.s("color"), job.width, job.height);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("无法生成文字图层"))));
  const path = job.file("text.png");
  await job.workspace.write(path, blob, true);
  return path;
}
