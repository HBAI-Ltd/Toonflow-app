import { markMessages } from "@toonflow/i18n";
import { choice, field, fitSize, imageAttachment, numeric, tool, videoAttachment, videoFrameRate, type VideoJob } from "./videoToolJob";
import { cropSize, maskRegion } from "./videoRegion";
import { overlayPosition, subtitleFileName } from "./videoOverlay";

const placement = [
  choice("position", "位置", { bottomRight: "右下", bottomLeft: "左下", topRight: "右上", topLeft: "左上", center: "居中", custom: "自由位置" }),
  numeric("positionX", "水平位置（%）", 50, 0, 100, 0.01), numeric("positionY", "垂直位置（%）", 50, 0, 100, 0.01),
];
const scale = numeric("scale", "叠加宽度（画面占比 %）", 25, 5, 100);
const region = [numeric("x", "左边距（%）", 10, 0, 99, 0.01), numeric("y", "上边距（%）", 10, 0, 99, 0.01),
  numeric("width", "区域宽度（%）", 25, 1, 100, 0.01), numeric("height", "区域高度（%）", 20, 1, 100, 0.01)];
const ratios = markMessages({ "16/9": "16:9 横屏", "9/16": "9:16 竖屏", "1/1": "1:1 方形", "4/3": "4:3 标准" });

export const pictureTools = markMessages([
  tool("打码与修复", "pixelate-video", "局部打码", [choice("effect", "遮挡方式", { mosaic: "马赛克", blur: "模糊" }), ...region, numeric("strength", "遮挡强度（像素）", 12, 2, 96)], { menuField: "effect" }),
  tool("画质与调色", "video-stabilizer", "视频防抖", [choice("range", "抖动幅度", { normal: "标准", large: "较大" })], { menuField: "range" }),
  tool("裁剪与尺寸", "rotate-video", "旋转与翻转", [choice("angle", "旋转角度", { right: "顺时针 90°", none: "保持原角度", left: "逆时针 90°", half: "180°" }),
    choice("axis", "旋转后翻转", { none: "不翻转", h: "水平", v: "垂直", both: "水平和垂直" })], { menuPresets: [
    { label: "顺时针 90°", values: { angle: "right", axis: "none" } },
    { label: "逆时针 90°", values: { angle: "left", axis: "none" } },
    { label: "旋转 180°", values: { angle: "half", axis: "none" } },
    { label: "水平翻转", values: { angle: "none", axis: "h" } },
    { label: "垂直翻转", values: { angle: "none", axis: "v" } },
    { label: "手动调整", values: {} },
  ] }),
  tool("裁剪与尺寸", "resize-video", "调整画面尺寸", [numeric("width", "输出宽度（像素）", 1280, 2, 8192), numeric("height", "输出高度（像素）", 720, 2, 8192)]),
  tool("画质与调色", "adjust-video", "画面调色", [numeric("brightness", "亮度", 0, -1, 1, 0.05), numeric("contrast", "对比度", 1, 0, 3, 0.05),
    numeric("saturation", "饱和度", 1, 0, 3, 0.05), numeric("temperature", "冷暖", 0, -1, 1, 0.05), numeric("sharpness", "锐化", 0, 0, 3, 0.1)]),
  tool("裁剪与尺寸", "crop-video", "裁剪画面", [choice("ratio", "裁剪比例", ratios), numeric("x", "水平对齐（%）", 50, 0, 100, 0.01), numeric("y", "垂直对齐（%）", 50, 0, 100, 0.01),
    numeric("scale", "裁剪范围（%）", 100, 1, 100, 0.01)], { menuField: "ratio" }),
  tool("人物与背景", "green-screen-editor", "绿幕换背景", [field("key", "要去掉的颜色", "#00ff00", "color"), numeric("similarity", "去除相近颜色的范围", 0.16, 0.01, 1, 0.01),
    field("background", "背景颜色", "#222222", "color"), numeric("despill", "减轻边缘绿光", 0, 0, 1, .01)], { ...imageAttachment, attachmentsRequired: false, attachmentLabel: "选择背景图（可选）" }),
  tool("打码与修复", "remove-video-watermark", "擦除固定水印", region),
  tool("文字与画面叠加", "split-screen-video", "两个视频同屏播放", [choice("layout", "排列方向", { horizontal: "左右", vertical: "上下" })], { ...videoAttachment, menuField: "layout" }),
  tool("字幕", "add-subtitles", "添加字幕", [], { accept: ".srt,.vtt,.ass,.ssa", attachmentLabel: "选择字幕文件" }),
  tool("文字与画面叠加", "add-text-to-video", "添加文字", [field("text", "文字内容", "", "textarea"), numeric("size", "字号（像素）", 48, 8, 300),
    field("color", "文字颜色", "#ffffff", "color"), ...placement]),
  tool("文字与画面叠加", "add-photo-to-video", "添加图片", [scale, ...placement], { ...imageAttachment }),
  tool("文字与画面叠加", "picture-in-picture", "制作画中画", [scale, ...placement, choice("audio", "声音", { source: "原视频", mix: "混合两路声音" })], { ...videoAttachment }),
]);

async function combine(id: string, job: VideoJob) {
  const { command, attachments, n, s, width, height, audio } = job;
  const pip = id === "picture-in-picture", split = id === "split-screen-video", text = id === "add-text-to-video";
  const path = attachments[0];
  const cmd = command().input(path);
  let duration = job.duration;
  let audioMap = "0:a:0?";
  let graph: string[];
  if (split) {
    const other = await job.probe(path);
    const otherVideo = other.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
    const otherAudio = other.streams.some(stream => stream.codec_type === "audio");
    // 混合帧率时按较短画面限时，不能拿较长音轨的时长补帧。
    for (const length of [Number(job.video?.duration), Number(otherVideo?.duration) || Number(other.format.duration)]) {
      if (length > 0) duration = Math.min(duration, length);
    }
    const fit = fitSize(Math.max(2, width - width % 2), Math.max(2, height - height % 2));
    graph = [`[0:v:0]${fit},setpts=PTS-STARTPTS[left]`, `[1:v:0]${fit},setpts=PTS-STARTPTS[right]`,
      `[left][right]${s("layout") === "horizontal" ? "hstack" : "vstack"}=shortest=1[v]`];
    // FFmpeg 7 的堆叠滤镜可能丢失末帧时长，按主视频帧率输出完整帧。
    cmd.outputOptions("-shortest", "-fps_mode", "cfr", "-r", videoFrameRate(job.video)?.expression ?? "30");
    if (audio || otherAudio) {
      // 音轨提前结束时补静音，避免 -shortest 截掉尾帧。
      const sound = audio && otherAudio ? "[0:a:0][1:a:0]amix=inputs=2:duration=longest," : `[${audio ? 0 : 1}:a:0]`;
      graph.push(`${sound}apad[sound]`);
      audioMap = "[sound]";
    }
  } else {
    const scale = text ? "" : `scale=${Math.max(2, 2 * Math.floor(width * n("scale") / 200))}:-2,`;
    graph = [`[1:v:0]${scale}format=rgba[layer]`,
      `[0:v:0][layer]overlay=${overlayPosition(s("position"), n("positionX"), n("positionY"))}:eof_action=${pip ? "pass" : "repeat"}[v]`];
  }
  if (pip && s("audio") === "mix" && (await job.probe(path)).streams.some(stream => stream.codec_type === "audio")) {
    if (audio) {
      graph.push("[0:a:0][1:a:0]amix=inputs=2:duration=first[sound]");
      audioMap = "[sound]";
    } else audioMap = "1:a:0";
  }
  cmd.duration(duration);
  const result = await job.mp4(cmd, graph, audioMap);
  if (text && job.workspace) await job.workspace.remove(path);
  return result;
}

export async function runPicture(id: string, job: VideoJob) {
  const { s, n, width, height, filter, command, mp4 } = job;
  switch (id) {
    case "pixelate-video":
    case "remove-video-watermark": {
      const { x, y, w, h } = maskRegion(width, height, { x: n("x"), y: n("y"), width: n("width"), height: n("height") }, id === "remove-video-watermark" ? 2 : 0);
      if (w < 2 || h < 2) throw new Error("所选区域太小，请调整位置或大小");
      if (id === "remove-video-watermark") return filter(`delogo=x=${x}:y=${y}:w=${w}:h=${h}`);
      const strength = n("strength");
      const effect = s("effect") === "blur" ? `gblur=sigma=${strength}`
        : `scale=${Math.max(1, Math.floor(w / strength))}:${Math.max(1, Math.floor(h / strength))}:flags=area,scale=${w}:${h}:flags=neighbor`;
      return mp4(command(), ["[0:v:0]split[base][region]", `[region]crop=${w}:${h}:${x}:${y},${effect}[patch]`, `[base][patch]overlay=${x}:${y}[v]`]);
    }
    case "video-stabilizer": {
      const range = Math.min(s("range") === "large" ? 32 : 16, 16 * Math.floor(Math.min(width, height) / 64));
      if (!range) throw new Error("视频边长过小，无法进行防抖分析");
      return filter(`deshake=rx=${range}:ry=${range}:edge=mirror`);
    }
    case "rotate-video": {
      const angle = s("angle"), axis = s("axis");
      const transforms: string[] = [];
      if (angle === "half") transforms.push("hflip", "vflip");
      if (angle === "right" || angle === "left") transforms.push(`transpose=${angle === "right" ? "clock" : "cclock"}`);
      if (axis === "h" || axis === "both") transforms.push("hflip");
      if (axis === "v" || axis === "both") transforms.push("vflip");
      if (!transforms.length) throw new Error("请选择旋转角度或翻转方向");
      return filter(transforms.join(","));
    }
    case "resize-video": return filter(fitSize(n("width") - n("width") % 2, n("height") - n("height") % 2));
    case "adjust-video": return filter(`eq=brightness=${n("brightness")}:contrast=${n("contrast")}:saturation=${n("saturation")},colorbalance=rs=${0.25*n("temperature")}:bs=${-0.25*n("temperature")},unsharp=5:5:${n("sharpness")}`);
    case "crop-video": {
      const { w, h } = cropSize(width, height, s("ratio"), n("scale"));
      return filter(`crop=${w}:${h}:(iw-ow)*${n("x")/100}:(ih-oh)*${n("y")/100}`);
    }
    case "green-screen-editor": {
      const cmd = command();
      const w = width - width % 2, h = height - height % 2;
      const bg = job.attachments[0];
      const backgroundColor = bg ? "black" : "0x" + s("background").slice(1);
      const graph = ["[0:v:0]split[base][subject]",
        `[base]format=yuv420p,drawbox=c=${backgroundColor}:t=fill[${bg ? "solid" : "bg"}]`];
      if (bg) {
        cmd.input(bg);
        graph.push(`[1:v:0]${fitSize(w, h)}[still]`, "[solid][still]overlay=eof_action=repeat[bg]");
      }
      const spill = n("despill") > 0 ? `,despill=type=green:mix=0.5:green=-${n("despill")}:alpha=0` : "";
      graph.push(`[subject]chromakey=0x${s("key").slice(1)}:${n("similarity")}:0.06${spill}[fg]`, "[bg][fg]overlay[v]");
      return mp4(cmd.duration(job.duration), graph);
    }
    case "add-subtitles": {
      const path = job.attachments[0], name = subtitleFileName(path);
      if (!job.workspace) return filter(`subtitles=${name}`);
      await job.workspace.write(job.file(name), await job.workspace.read(path), true);
      const result = await filter(`subtitles=${name}`);
      await job.workspace.remove(job.file(name));
      return result;
    }
    case "split-screen-video":
    case "add-text-to-video":
    case "add-photo-to-video":
    case "picture-in-picture": return combine(id, job);
    default: throw new Error("未知的视频画面操作");
  }
}
