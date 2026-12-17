import { AnimationClip, NormalAnimationBlendMode } from "three";
import data from "./characterAnimationData.json";

const mirroredAnimations = [
  { sourceId: "cc0PickUp", id: "cc0PickUpRight", name: "右手台面拾取" },
  { sourceId: "cc0Interact", id: "cc0InteractRight", name: "右手伸手交互" },
];
const sourceCatalog = data.animations.map(entry => ({
  id: entry.id,
  name: entry.name,
  category: entry.category,
  duration: entry.clip.duration,
  sourceName: entry.sourceName,
  sourceUrl: entry.sourceUrl,
  license: entry.license,
  author: entry.author,
  contactHints: entry.contactHints,
}));
function mirrorBounds(bounds: { min: number[]; max: number[] }) {
  return { min: [-bounds.max[0]!, bounds.min[1]!, bounds.min[2]!], max: [-bounds.min[0]!, bounds.max[1]!, bounds.max[2]!] };
}
export const characterAnimationCatalog = Object.freeze([
  ...sourceCatalog,
  { ...sourceCatalog.find(entry => entry.id === "cc0Walk")!, id: "cc0WalkBack", name: "后退" },
  ...mirroredAnimations.map(mirror => {
    const source = sourceCatalog.find(entry => entry.id === mirror.sourceId)!;
    return { ...source, id: mirror.id, name: mirror.name, sourceName: source.sourceName + " (mirrored)", contactHints: { ...source.contactHints, leftHand: mirrorBounds(source.contactHints.rightHand), rightHand: mirrorBounds(source.contactHints.leftHand) } };
  }),
].map(entry => Object.freeze(entry)));

export function getCharacterAnimation(id: string) { return characterAnimationCatalog.find(entry => entry.id === id); }

// 导演编排和实时导航共用步态与原速（米/秒）。
export const gaitSpeeds: Readonly<Record<string, number>> = { cc0Walk: 1.35, cc0WalkBack: 1.35, cc0Run: 3.5, cc0Sprint: 5.5, cc0CrouchWalk: 0.9 };
export function walkAnimation(speed: number, crouch = false) {
  return crouch ? "cc0CrouchWalk" : speed > 4.5 ? "cc0Sprint" : speed > 2.2 ? "cc0Run" : "cc0Walk";
}

let clips: AnimationClip[] | undefined;
export function createCharacterAnimationClips(): readonly AnimationClip[] {
  if (!clips) {
    clips = data.animations.map(entry => AnimationClip.parse({ ...entry.clip, blendMode: NormalAnimationBlendMode }));
    // 后退沿原步态反向采样，保留每个骨骼键之间的时间差和支撑脚相位。
    const backward = clips.find(clip => clip.name === "cc0Walk")!.clone();
    backward.name = "cc0WalkBack";
    for (const track of backward.tracks) {
      const times = track.times.slice(), values = track.values.slice(), size = track.getValueSize();
      for (let i = 0; i < times.length; i++) {
        const source = times.length - 1 - i;
        track.times[i] = Math.max(0, backward.duration - times[source]!);
        track.values.set(values.subarray(source * size, (source + 1) * size), i * size);
      }
    }
    clips.push(backward);
    for (const mirror of mirroredAnimations) {
      const clip = clips.find(clip => clip.name === mirror.sourceId)!.clone();
      clip.name = mirror.id;
      for (const track of clip.tracks) {
        track.name = track.name.replace(/^(left|right)/, side => side === "left" ? "right" : "left");
        const stride = track.getValueSize();
        for (let index = 0; index < track.values.length; index += stride) {
          if (track.name.endsWith(".quaternion")) { track.values[index + 1] *= -1; track.values[index + 2] *= -1; }
          else if (track.name.endsWith(".position")) track.values[index] *= -1;
        }
      }
      clips.push(clip);
    }
  }
  return clips;
}
