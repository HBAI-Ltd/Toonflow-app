import type { FfprobeData } from "./types";

export function videoFrameRate(stream?: { avg_frame_rate?: string; r_frame_rate?: string }) {
  for (const value of [stream?.avg_frame_rate, stream?.r_frame_rate]) {
    if (!value || !/^\d+(?:\/\d+|\.\d+)?$/.test(value)) continue;
    const [frames, seconds = 1] = value.split("/").map(Number);
    if (frames !== undefined && Number.isFinite(frames) && frames > 0 && Number.isSafeInteger(seconds) && seconds > 0) {
      return { expression: value, fps: frames / seconds };
    }
  }
}

export function videoTiming(media: FfprobeData) {
  const video = media.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
  const offset = Number(video?.start_time ?? 0) - Number(media.format.start_time ?? 0);
  const average = videoFrameRate({ avg_frame_rate: video?.avg_frame_rate })?.fps;
  const nominal = videoFrameRate({ r_frame_rate: video?.r_frame_rate })?.fps;
  return {
    offset: Number.isFinite(offset) ? Math.max(0, offset) : 0, duration: Number(video?.duration),
    fps: average === nominal ? average : undefined, frames: Number(video?.nb_frames),
  };
}

type Timing = ReturnType<typeof videoTiming>;

// 选取时间戳在 [start, end) 内的帧。变帧率不能用平均帧率推断空区间，交给解码器按实际时间戳筛选。
export function videoRangeFrames({ offset, duration, fps, frames }: Timing, start: number, end: number) {
  if (end <= offset || duration > 0 && start >= offset + duration) return 0;
  if (!fps) return;
  const index = (time: number) => Math.max(0, Math.ceil((time - offset) * fps - 1e-7));
  return Math.max(0, Math.min(index(end), frames > 0 ? frames : Infinity) - index(start));
}

export function videoTrimFilters(timing: Timing, start: number, end: number, speed = 1) {
  // 输入定位会保留首帧相对选区起点的零头。先按原始时间截断，再消去零头，保留原有的音画起始偏移。
  const delay = Math.max(0, timing.offset - start);
  const pts = "PTS-STARTPTS" + (delay ? "+" + delay + "/TB" : "");
  return [`trim=end=${(end - start).toFixed(6)}`, `setpts=${speed === 1 ? pts : `(${pts})/${speed}`}`];
}
