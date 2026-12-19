import { dirname } from "node:path";

type SceneReader<T> = {
  processFrame(rgb: Uint8Array, time: number, duration: number): void;
  finish(): T;
};

// source 和输入限制由宿主在私有临时目录中准备。showinfo 在输出对应的 RGB 帧之前记录时间戳。
export async function decodeSceneFrames<T>(ffmpegPath: string, source: string, inputOptions: string[], reader: SceneReader<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  const child = Bun.spawn([ffmpegPath, "-nostdin", "-hide_banner", "-nostats", "-loglevel", "info",
    ...inputOptions, "-threads", "2", "-i", source, "-map", "0:V:0", "-an", "-filter_threads", "2",
    "-vf", "setpts=PTS-STARTPTS,scale=256:256:force_original_aspect_ratio=decrease:flags=bilinear,format=rgb24,sidedata=mode=delete,showinfo=checksum=0",
    "-c:v", "rawvideo", "-threads:v", "1", "-pix_fmt", "rgb24", "-fps_mode", "passthrough", "-flush_packets", "1", "-f", "rawvideo", "pipe:1",
  ], {
    cwd: dirname(source), stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true, signal,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "FFREPORT")),
  });
  const pixels = child.stdout.getReader();
  let chunk: Uint8Array = new Uint8Array();
  let frame: Uint8Array | undefined;
  let count = 0;

  async function readFrame(line: string) {
    const match = line.match(/^\[Parsed_showinfo_\d+ @ [\da-fx]+\]\s+n:\s*(\d+)/i);
    if (!match) return;
    const time = Number(line.match(/\bpts_time:\s*([-\d.e+]+)/)?.[1]);
    const duration = Number(line.match(/\bduration_time:\s*([-\d.e+]+)/)?.[1]);
    const size = line.match(/\bs:(\d+)x(\d+)/);
    const width = Number(size?.[1]);
    const height = Number(size?.[2]);
    const length = width * height * 3;
    if (Number(match[1]) !== count || !Number.isFinite(time) || time < 0 || !length || width > 256 || height > 256 || (frame && frame.length !== length)) {
      throw new Error("视频时间戳或画面尺寸发生异常，无法可靠切分");
    }
    frame ??= new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      if (!chunk.length) {
        const { value, done } = await pixels.read();
        if (done) throw new Error("视频帧与时间戳无法对应，已停止分析");
        chunk = value;
      }
      const size = Math.min(length - offset, chunk.length);
      frame.set(chunk.subarray(0, size), offset);
      offset += size;
      chunk = chunk.subarray(size);
    }
    reader.processFrame(frame, time, Number.isFinite(duration) && duration > 0 ? duration : 0);
    // ACT: 每 12 帧让出事件循环，避免本机管道连续有数据时延迟取消和其他请求。
    if (++count % 12 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    signal.throwIfAborted();
  }

  try {
    const decoder = new TextDecoder();
    let remaining = "";
    for await (const data of child.stderr) {
      const lines = (remaining + decoder.decode(data, { stream: true })).split(/\r?\n/);
      remaining = lines.pop()!;
      if (remaining.length > 65536) throw new Error("视频解码信息过长");
      for (const line of lines) await readFrame(line);
    }
    if (remaining) await readFrame(remaining);
    if (chunk.length || !(await pixels.read()).done) throw new Error("视频帧数与解码结果不一致，已停止分析");
    const code = await child.exited;
    signal.throwIfAborted();
    if (code !== 0) throw new Error("视频解码失败，请检查文件格式和编码是否受支持");
    return reader.finish();
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
    pixels.releaseLock();
  }
}
