import { filmAspect, getFilmFrameHeight, type CameraShot, type SceneCamera } from "./cameraDocument";
import { estimateLineSeconds, scriptHeading } from "./shotCoverage";

/** ACT: 台词说不完：这镜的台词按语速估的时长比镜头长0.3秒以上（手动剪短镜头后常见），返回估计秒数。 */
export function lineOverrun(row: { start: number; end: number; shot?: CameraShot }) {
  const note = row.shot?.note;
  if (!note || /^[△▲]/.test(note) || scriptHeading(note)) return;
  const match = note.match(/^[^：:]{1,20}[：:](.+)$/);
  if (!match) return undefined;
  const seconds = estimateLineSeconds(match[1]!.trim());
  return seconds > row.end - row.start + 0.3 ? seconds : undefined;
}

// ACT: 成片镜头的一行：镜号、机位、起止、焦段、入画人物等（导出、总Agent截图共用）。
export type ShotListRow = {
  index: number;
  camera: SceneCamera;
  shot?: CameraShot;
  start: number;
  end: number;
  focalLength: number;
  subject?: string;
  /** 入画人物：主演（骨骼人物、跟拍主体）的名字，以及其余群演人数；排通告用。 */
  cast?: { names: string[]; extras: number };
  /** 机位角度：平视、俯拍、仰拍、顶拍（·荷兰角），按截图时这台机位的真实画面算。 */
  angle?: string;
  /** 机位离地高度、到主体（跟拍的人，没有就是注视点）的水平距离，米：现场架机用。 */
  cameraHeight?: number;
  subjectDistance?: number;
};

type Point = { x: number; y: number; z: number };
/**
 * 机位画面里有哪些人：按机位位置、看向和焦段算16:9视锥，人物脸部高度那一点落在画面内、离机位60米以内就算入画（不算遮挡）。
 * leads里的人（主演、跟拍主体）列名字，其余人物计为群演。
 */
export function castInFrame(pose: { position: Point; target: Point; focalLength: number }, people: { id: string; name: string; at: Point }[], leads: ReadonlySet<string>) {
  const forward = normalize(sub(pose.target, pose.position));
  const right = normalize(cross(forward, { x: 0, y: 1, z: 0 }));
  const up = cross(right, forward);
  const halfV = Math.atan(getFilmFrameHeight() / 2 / pose.focalLength), halfH = Math.atan(Math.tan(halfV) * filmAspect);
  const names: string[] = [];
  let extras = 0;
  for (const person of people) {
    const v = sub(person.at, pose.position);
    const depth = dot(v, forward);
    if (depth < 0.3 || depth > 60) continue;
    if (Math.abs(Math.atan2(dot(v, right), depth)) > halfH || Math.abs(Math.atan2(dot(v, up), depth)) > halfV) continue;
    if (leads.has(person.id)) names.push(person.name); else extras++;
  }
  return { names, extras };
}
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Point, b: Point) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const normalize = (a: Point) => { const length = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / length, y: a.y / length, z: a.z / length }; };

export function describeShotSize(camera: SceneCamera, focalLength: number) {
  const named = camera.name.match(/大全景|全景|中景|中近景|近景|特写|过肩/)?.[0];
  if (named === "过肩") return "过肩中近景";
  if (named) return named;
  return focalLength <= 20 ? "大全景" : focalLength <= 30 ? "全景" : focalLength <= 45 ? "中景" : focalLength <= 75 ? "近景" : "特写";
}
