// ACT: 导出用的渲染：按成片逐帧渲染，取首帧、尾帧和精灵图，编码每镜和整场的视频（成片画面、NormWire、线稿、深度几路同一遍渲染）。只读场景，画面都按成片画幅出。
import type { createSceneViewport } from "./sceneViewport";
import { getCameraShotAt, getFilmSize, type SceneCamera } from "./cameraDocument";
import { createPrevisRecorder, type PrevisRecorder, type PrevisVideo } from "./previsVideo";
import { encodeCanvas, type CaptureLayer, type SpriteGrid } from "./exportBundle";

type Viewport = ReturnType<typeof createSceneViewport>;
export type ProgramSegment = { start: number; end: number; cameraId: string };
export type ProgramPlan = { cameras: SceneCamera[]; range: { start: number; end: number }; segments: ProgramSegment[] };
export type ProgramTimeline = ReturnType<typeof programTimeline>;
/** 要渲染什么：stills 要留成图片的帧号（首帧、尾帧）；sprites 每张精灵图按格子顺序排的帧号；shot、scene 是每镜、整场各要哪几路视频。 */
export type ProgramRequest = { stills: number[]; sprites: number[][]; spriteGrid: SpriteGrid; shot: CaptureLayer[]; scene: CaptureLayer[] };
type Recorders = (readonly [CaptureLayer, PrevisRecorder])[];
export const previsFps = 24;

/** 成片逐帧：shots 是每帧属于第几镜（-1 没有镜头），bounds 是每镜的首尾帧号（这一镜不到一帧时为 -1）。 */
export function programTimeline({ range, segments }: ProgramPlan) {
  const total = Math.max(1, Math.ceil((range.end - range.start) * previsFps));
  const shots: number[] = [];
  const bounds = segments.map(() => ({ first: -1, last: -1 }));
  for (let index = 0; index < total; index++) {
    const time = index / previsFps;
    const shot = segments.findIndex(segment => time >= segment.start && time < segment.end);
    shots.push(shot);
    if (shot < 0) continue;
    const bound = bounds[shot]!;
    if (bound.first < 0) bound.first = index;
    bound.last = index;
  }
  return { shots, bounds };
}

/** 从 frames 里均匀取 count 帧，含第一帧和最后一帧（只取一帧时取中间）；帧比格子少时重复取。 */
export function sampleFrames(frames: number[], count: number) {
  if (!frames.length) return [];
  return Array.from({ length: count }, (_, index) => frames[count === 1 ? Math.floor((frames.length - 1) / 2) : Math.round(index * (frames.length - 1) / (count - 1))]!);
}

/** 要渲染的帧号：有整场视频时整片每一帧（没有镜头的时段也要），只有每镜视频时只要镜头段里的帧，只要图片时只要取图的那几帧。 */
export function programFrames({ shots }: ProgramTimeline, request: ProgramRequest) {
  if (request.scene.length) return shots.map((_, index) => index);
  if (request.shot.length) return shots.flatMap((shot, index) => shot < 0 ? [] : [index]);
  return [...new Set([...request.stills, ...request.sprites.flat()])].sort((a, b) => a - b);
}

/**
 * ACT: 每帧渲染一次，几路画面分别交给这一镜和整场的编码器：每镜的视频只收这一镜的帧，整场的收整片，没有镜头的时段补纯色（线稿补白，其余补黑）。
 * 首帧、尾帧和精灵图从同一遍渲染里取成片画面；精灵图边渲染边往格子里画，一张画满就编码，不攒整帧。帧时间按帧号给，渲染慢不会变成慢动作。
 * 已知上限：每镜、整场四路视频全勾时同时开8个编码器、内存里攒8份视频；成片时长由调用方限制。
 */
export async function renderProgram(viewport: Viewport, plan: ProgramPlan, timeline: ProgramTimeline, request: ProgramRequest, options: { longEdge: number; aspect: number; signal: AbortSignal; step: (frame: HTMLCanvasElement, shotIndex: number) => Promise<void> }) {
  const { cameras, range, segments } = plan;
  const { width, height } = getFilmSize(options.longEdge, options.aspect);
  const frames = programFrames(timeline, request);
  const videoLayers = new Set([...request.shot, ...request.scene]);
  const layers = [...new Set<CaptureLayer>([...(request.stills.length || request.sprites.length ? ["color" as const] : []), ...videoLayers])];
  const canvases = Object.fromEntries(layers.map(layer => [layer, document.createElement("canvas")])) as Partial<Record<CaptureLayer, HTMLCanvasElement>>;
  const stillFrames = new Set(request.stills), stills = new Map<number, Blob>();
  // 精灵图：帧号 → 它要画进的[第几张, 第几格]；一格的大小让整张长边不超过4096、每格不超过成片的一半。
  const { columns, rows } = request.spriteGrid;
  const scale = Math.min(0.5, 4096 / Math.max(columns * width, rows * height));
  const cell = { width: Math.round(width * scale), height: Math.round(height * scale) };
  const cells = new Map<number, [number, number][]>();
  request.sprites.forEach((list, sheet) => list.forEach((frame, at) => cells.set(frame, [...cells.get(frame) ?? [], [sheet, at]])));
  const sheets = request.sprites.map(list => ({ left: list.length, canvas: undefined as HTMLCanvasElement | undefined }));
  const sprites: (Blob | undefined)[] = request.sprites.map(() => undefined);
  const shotVideos = segments.map(() => ({} as Partial<Record<CaptureLayer, PrevisVideo>>));
  const sceneVideos: Partial<Record<CaptureLayer, PrevisVideo>> = {};
  const open = async (list: CaptureLayer[]) => { const recorders: Recorders = []; for (const layer of list) recorders.push([layer, await createPrevisRecorder(width, height, previsFps)]); return recorders; };
  const fill = (layer: CaptureLayer) => {
    const canvas = canvases[layer]!;
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const context = canvas.getContext("2d")!;
    context.fillStyle = layer === "lineArt" ? "#fff" : "#000"; context.fillRect(0, 0, width, height);
    return canvas;
  };
  let scene: Recorders = [];
  let clip: { index: number; recorders: Recorders; frames: number } | undefined;
  const finishClip = async () => {
    if (!clip) return;
    const done = clip; clip = undefined;
    try { for (const [layer, recorder] of done.recorders) shotVideos[done.index]![layer] = await recorder.finish(); }
    finally { for (const [, recorder] of done.recorders) recorder.close(); }
  };
  try {
    scene = await open(request.scene);
    const animationBase = performance.now() / 1000;
    for (const index of frames) {
      options.signal.throwIfAborted();
      const time = index / previsFps, shotIndex = timeline.shots[index]!;
      const segment = segments[shotIndex];
      const camera = segment && cameras.find(item => item.id === segment.cameraId);
      if (!camera && !request.scene.length) continue;
      let preview: HTMLCanvasElement;
      if (camera) {
        const still = stillFrames.has(index), targets = cells.get(index);
        // 只定位一次（"end"）：先 start 再 end 两次重算演绎，结果一样，白花一倍时间。
        viewport.seekPerformance(range.start + time, "end");
        const pose = viewport.getCameraPose(camera.id) ?? getCameraShotAt(camera, time)?.frame ?? camera.frame;
        // 不要成片视频时，只有取图的那几帧画成片画面。
        const wanted = layers.filter(layer => layer !== "color" || still || !!targets || videoLayers.has("color"));
        await viewport.captureLayers(pose, options.longEdge, Object.fromEntries(wanted.map(layer => [layer, canvases[layer]!])), animationBase + time);
        preview = canvases[wanted.includes("color") ? "color" : wanted[0]!]!;
        if (still) stills.set(index, encodeCanvas(canvases.color!, "image/jpeg", 0.92));
        for (const [sheet, at] of targets ?? []) {
          const state = sheets[sheet]!;
          state.canvas ??= Object.assign(document.createElement("canvas"), { width: cell.width * columns, height: cell.height * rows });
          state.canvas.getContext("2d")!.drawImage(canvases.color!, (at % columns) * cell.width, Math.floor(at / columns) * cell.height, cell.width, cell.height);
          if (--state.left > 0) continue;
          sprites[sheet] = encodeCanvas(state.canvas, "image/jpeg", 0.88);
          state.canvas = undefined;
        }
        if (request.shot.length) {
          if (clip?.index !== shotIndex) { await finishClip(); clip = { index: shotIndex, recorders: await open(request.shot), frames: 0 }; }
          for (const [layer, recorder] of clip.recorders) await recorder.add(canvases[layer]!, clip.frames);
          clip.frames++;
        }
      } else preview = request.scene.map(fill)[0]!;
      for (const [layer, recorder] of scene) await recorder.add(canvases[layer]!, index);
      // 每帧报一次进度（调用方按时间片让出主线程、刷新进度和预览）。
      await options.step(preview, shotIndex);
    }
    await finishClip();
    for (const [layer, recorder] of scene) sceneVideos[layer] = await recorder.finish();
    return { stills, sprites, shotVideos, sceneVideos };
  } finally {
    for (const [, recorder] of [...scene, ...clip?.recorders ?? []]) recorder.close();
  }
}
