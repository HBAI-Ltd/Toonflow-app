import {
  AnimationClip, Bone, Box3, BufferAttribute, BufferGeometry, Euler, Group,
  MathUtils, MeshStandardMaterial, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh,
  Sphere, Vector3, VectorKeyframeTrack,
} from "three";
import { createCharacterAnimationClips } from "./characterAnimations";
import { mannequinColors, type SceneObject } from "./sceneDocument";

let personClips: AnimationClip[] | undefined;

// 所有尺寸以米为单位，正面 +Z；脚底绑定在 Y=0，骨骼随网格一起克隆和释放。
export function createRiggedPerson(color: string, look?: SceneObject["scriptLook"]): Group {
  const group = new Group();
  group.name = "riggedPerson";
  const child = look === "child" || look === "girl" || look === "boy";
  // 保留标准肩宽和臂长的绑定关系，合掌等需要双手接触的动作在蒙皮后随整体收窄。
  if (child) group.scale.x = 0.83;
  if (look === "mother" || look === "woman") group.scale.x = 0.87;
  const bones: Bone[] = [];
  const boneIndices = new Map<string, number>();
  function addBone(name: string, parent: Bone | undefined, x: number, y: number, z = 0) {
    const bone = new Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    parent?.add(bone);
    boneIndices.set(name, bones.length);
    bones.push(bone);
    return bone;
  }
  const hips = addBone("hips", undefined, 0, 0.9);
  const spine = addBone("spine", hips, 0, 0.13);
  const chest = addBone("chest", spine, 0, 0.22);
  const neck = addBone("neck", chest, 0, 0.215);
  const head = addBone("head", neck, 0, 0.14);
  addBone("headTip", head, 0, 0.145);
  for (const [side, sign] of [["left", 1], ["right", -1]] as const) {
    const clavicle = addBone(`${side}Clavicle`, chest, sign * 0.15, 0.13);
    const upperArm = addBone(`${side}UpperArm`, clavicle, sign * 0.105, 0);
    const foreArm = addBone(`${side}ForeArm`, upperArm, sign * 0.035, -0.255, 0.005);
    const hand = addBone(`${side}Hand`, foreArm, sign * 0.012, -0.22, 0.005);
    addBone(`${side}Fingers`, hand, 0, -0.085, 0.02);
    const thigh = addBone(`${side}Thigh`, hips, sign * 0.105, -0.025);
    const shin = addBone(`${side}Shin`, thigh, 0, -0.41);
    const foot = addBone(`${side}Foot`, shin, 0, -0.375);
    addBone(`${side}Toe`, foot, 0, -0.035, 0.12);
  }

  // 每个外壳只绑定一根骨骼，关节球心与旋转轴重合。屈肘、屈膝时外壳互相让位，避免软蒙皮被挤扁。
  // 按毫米定义截面，所有部件合到同一张蒙皮，只有壳体、关节和标记三组材质。
  const positions: number[] = [], indices: number[] = [], weights: number[] = [];
  const shell: number[] = [], joints: number[] = [], ink: number[] = [];
  function vertex(bone: string, x: number, y: number, z: number) {
    if (bone === "head") {
      const scale = child ? 1.18 : 1;
      x *= scale / group.scale.x;
      y = 1510 + (y - 1510) * scale;
      z *= scale;
    }
    positions.push(x / 1000, y / 1000, z / 1000);
    indices.push(boneIndices.get(bone)!, 0, 0, 0);
    weights.push(1, 0, 0, 0);
    return positions.length / 3 - 1;
  }
  type Section = [y: number, width: number, depth: number, x?: number, z?: number];
  function part(bone: string, rings: Section[], surface = shell, count = 52) {
    const first = positions.length / 3;
    for (const [level, [y, w, d, x = 0, z = 0]] of rings.entries()) {
      for (let i = 0; i < count; i++) {
        const angle = i * 2 * Math.PI / count;
        const c = vertex(bone, x + Math.sin(angle) * w, y, z + Math.cos(angle) * d);
        if (!level) continue;
        const a = c - count, b = i + 1 === count ? a + 1 - count : a + 1;
        surface.push(a, b, c, b, b + count, c);
      }
    }
    for (const end of [false, true]) {
      const [y, , , x = 0, z = 0] = rings[end ? rings.length - 1 : 0]!;
      const center = vertex(bone, x, y, z);
      const base = first + (end ? rings.length - 1 : 0) * count;
      for (let i = 0; i < count; i++) {
        const a = base + i, b = base + (i + 1) % count;
        if (end) surface.push(center, a, b);
        else surface.push(center, b, a);
      }
    }
  }
  function joint(bone: string, x: number, y: number, z: number, radius: number) {
    const segments = 18;
    part(bone, Array.from({ length: segments + 1 }, (_, i): Section => {
      const angle = (2 * i / segments - 1) * Math.PI * 10 / 21;
      const width = radius * Math.cos(angle);
      return [y + radius * Math.sin(angle), width, width, x, z];
    }), joints, 32);
  }
  part("hips", [[806, 76, 73, 0, -3], [822, 124, 99, 0, -5], [875, 161, 109, 0, -6], [939, 163, 113], [972, 145, 102], [982, 132, 94]]);
  part("spine", [[938, 108, 77], [1014, 123, 90], [1110, 126, 93], [1180, 138, 96], [1240, 121, 86]], joints);
  part("spine", [[990, 126, 93], [1000, 139, 100], [1045, 141, 102], [1112, 149, 107], [1126, 142, 102]]);
  part("chest", [[1135, 135, 95], [1148, 152, 105], [1208, 181, 120], [1240, 192, 130], [1352, 199, 130],
    [1375, 196, 124], [1397, 189, 112], [1420, 172, 99], [1438, 147, 88], [1448, 116, 78], [1454, 85, 69]], shell, 76);
  part("neck", [[1416, 61, 60], [1486, 54, 55], [1552, 51, 53]], joints);
  part("head", [[1503, 35, 46, 0, 21], [1507, 49, 62, 0, 20], [1512, 60, 74, 0, 18], [1524, 71, 85, 0, 15],
    [1540, 82, 95, 0, 12], [1560, 92, 104, 0, 8], [1579, 99, 109, 0, 6], [1594, 102.5, 112.5, 0, 4],
    [1610, 104, 114, 0, 3], [1641, 104, 114, 0, 3], [1660, 102.5, 112.5, 0, 2], [1678, 98, 108, 0, 1],
    [1692, 92, 102], [1705, 83, 94], [1718, 73, 83], [1729, 61, 71], [1738, 48, 56], [1744, 35, 41],
    [1748, 23, 27], [1750, 11, 13]], shell, 96);

  // 标记沿头、胸的弧面铺设，低头和转身时不漂移。眼线只在正面可见。
  function mark(bone: string, y: number, halfWidth: number, halfHeight: number, w: number, d: number, offset: number) {
    const halfAngle = Math.asin(halfWidth / w);
    const segments = 72;
    for (let i = 0; i <= segments; i++) {
      const angle = (2 * i / segments - 1) * halfAngle;
      const x = w * Math.sin(angle);
      const z = offset + d * Math.cos(angle);
      const a = vertex(bone, x, y - halfHeight, z);
      vertex(bone, x, y + halfHeight, z);
      if (i) ink.push(a - 2, a, a - 1, a - 1, a, a + 1);
    }
  }
  mark("head", 1626, 92, 10, 104, 114, 4.5);
  mark("chest", 1296, 53 / group.scale.x, 53, 199, 130, 1.75);

  for (const [side, sign] of [["left", 1], ["right", -1]] as const) {
    joint(side + "UpperArm", sign * 255, 1380, 0, 68);
    part(side + "Clavicle", [[1332, 35, 30, sign * 199], [1377, 53, 54, sign * 199], [1412, 34, 27, sign * 196]], joints, 32);
    part(side + "UpperArm", [[1158, 39, 41, 286 * sign, 5], [1170, 48, 48, 285 * sign, 5],
      [1240, 56, 60, 275 * sign, 4], [1324, 66, 68, 263 * sign], [1342, 60, 61, 260 * sign]]);
    joint(side + "ForeArm", sign * 290, 1125, 5, 46);
    part(side + "ForeArm", [[927, 28, 32, 301 * sign, 10], [939, 34, 36, 300 * sign, 10],
      [1048, 47, 51, 294 * sign, 7], [1089, 48, 49, 292 * sign, 5], [1096, 42, 43, 291 * sign, 5]]);
    joint(side + "Hand", 302 * sign, 905, 10, 31);
    part(side + "Hand", [[810, 23, 43, 300 * sign, 27], [833, 28, 51, 301 * sign, 24], [868, 29, 47, 302 * sign, 17], [887, 22, 31, 302 * sign, 11]], shell, 36);
    part(side + "Hand", [[801, 6, 7, 269 * sign, 72], [809, 13, 13, 270 * sign, 70], [845, 15, 18, 281 * sign, 57], [866, 13, 15, 292 * sign, 44]], shell, 28);
    for (const [z, tip] of [[-7, 766], [15, 754], [37, 749], [59, 759]] as const) {
      part(side + "Fingers", [[tip, 6, 6, 285 * sign, z], [tip + 6, 10, 9, 286 * sign, z],
        [790, 12, 10, 296 * sign, z], [822, 12, 11, 300 * sign, z]], shell, 28);
    }

    const x = sign * 105;
    joint(side + "Thigh", x, 875, 0, 78);
    part(side + "Thigh", [[509, 49, 51, x], [522, 58, 61, x], [622, 70, 76, x, 7],
      [746, 83, 93, x, 2], [806, 83, 87, x, -3], [823, 71, 71, x, -4]]);
    joint(side + "Shin", x, 465, 0, 59);
    part(side + "Shin", [[122, 35, 36, x], [135, 39, 42, x, -2], [237, 46, 52, x, -12],
      [336, 61, 65, x, -16], [404, 58, 60, x, -5], [421, 50, 50, x, -1]]);
    joint(side + "Foot", x, 90, 0, 42);
    part(side + "Foot", [[0, 49, 121, x, 55], [9, 56, 133, x, 57], [30, 57, 133, x, 57],
      [46, 54, 120, x, 48], [65, 49, 81, x, 14], [74, 37, 51, x, 1]]);
  }

  const material = new MeshStandardMaterial({ color, roughness: 0.65 });
  material.userData.sceneObjectColor = true;
  const materials = [material, new MeshStandardMaterial({ color: mannequinColors.joint, roughness: 0.52 }),
    new MeshStandardMaterial({ color: mannequinColors.mark, roughness: 0.9 })];
  const geometry = new BufferGeometry();
  try {
    geometry.addGroup(0, shell.length, 0);
    geometry.addGroup(shell.length, joints.length, 1);
    geometry.addGroup(shell.length + joints.length, ink.length, 2);
    geometry.setIndex([...shell, ...joints, ...ink]);
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(indices), 4));
    geometry.setAttribute("skinWeight", new BufferAttribute(new Float32Array(weights), 4));
    geometry.computeVertexNormals();
    const mesh = new SkinnedMesh(geometry, materials);
    mesh.name = "riggedPersonBody";
    mesh.add(hips);
    mesh.bind(new Skeleton(bones));
    mesh.normalizeSkinWeights();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 包含手势、抬腿及蹲身范围；SkinnedMesh 射线检测也使用这些动态保守边界。
    mesh.boundingBox = new Box3(new Vector3(-1, -0.05, -0.85), new Vector3(1, 1.9, 0.95));
    mesh.boundingSphere = new Sphere(new Vector3(0, 0.9, 0.05), 1.55);
    mesh.frustumCulled = false;
    group.add(mesh);
    personClips ??= createPersonClips(bones.map(bone => bone.name));
    group.animations = [...personClips, ...createCharacterAnimationClips()];
    return group;
  } catch (error) {
    geometry.dispose();
    for (const current of materials) current.dispose();
    throw error;
  }
}

function createPersonClips(boneNames: string[]): AnimationClip[] {
  const durations = { Idle: 3.2, Walk: 1.08, Run: 0.68, Interact: 2.4, Work: 1.6, Rest: 3.6, Alert: 2.8, Graze: 2.8 };
  const clips: AnimationClip[] = [];
  const quaternion = new Quaternion();
  const euler = new Euler();
  for (const [name, duration] of Object.entries(durations)) {
    const rotations = new Map(boneNames.map(bone => [bone, [] as number[]]));
    const times: number[] = [];
    const hipPositions: number[] = [];
    const frames = 64;
    for (let frame = 0; frame <= frames; frame++) {
      const phase = frame === frames ? 0 : frame / frames;
      const angle = phase * Math.PI * 2;
      const pose = new Map<string, [number, number, number]>();
      let hipsY = 0.9;
      function rotate(bone: string, x = 0, y = 0, z = 0) { pose.set(bone, [x, y, z]); }
      // 两段腿的原地解算只用于生成关键帧；运行时继续由现有 AnimationMixer 驱动。
      function leg(side: string, z: number, ankleY: number, footPitch = 0, toePitch = 0) {
        const upper = 0.41;
        const lower = 0.375;
        const vertical = hipsY - 0.025 - ankleY;
        const distance = MathUtils.clamp(Math.hypot(vertical, z), Math.abs(upper - lower) + 0.0001, upper + lower - 0.0001);
        const thigh = -Math.atan2(z, vertical) - Math.acos(MathUtils.clamp((upper * upper + distance * distance - lower * lower) / (2 * upper * distance), -1, 1));
        const knee = Math.PI - Math.acos(MathUtils.clamp((upper * upper + lower * lower - distance * distance) / (2 * upper * lower), -1, 1));
        rotate(`${side}Thigh`, thigh);
        rotate(`${side}Shin`, knee);
        rotate(`${side}Foot`, footPitch - thigh - knee);
        rotate(`${side}Toe`, toePitch);
      }
      if (name === "Walk" || name === "Run") {
        const running = name === "Run";
        const stance = running ? 0.35 : 0.62;
        const stride = running ? 0.3 : 0.16;
        hipsY = running ? 0.82 - 0.025 * Math.cos(2 * angle - Math.PI * 0.7) : 0.87 + 0.01 * Math.cos(2 * angle);
        for (const [side, offset] of [["left", 0], ["right", 0.5]] as const) {
          const step = (phase + offset) % 1;
          const swinging = step >= stance;
          const progress = swinging ? (step - stance) / (1 - stance) : step / stance;
          const lift = swinging ? Math.sin(progress * Math.PI) : 0;
          const z = swinging ? MathUtils.lerp(-stride, stride, MathUtils.smoothstep(progress, 0, 1)) : MathUtils.lerp(stride, -stride, progress);
          // 为关键帧之间的骨骼插值预留 2mm 脚底余量。
          leg(side, z, 0.092 + lift * (running ? 0.17 : 0.08), lift * -0.12, lift * 0.12);
          rotate(`${side}UpperArm`, Math.sin(angle + offset * Math.PI * 2) * (running ? 0.7 : 0.32), 0, side === "left" ? 0.045 : -0.045);
          rotate(`${side}ForeArm`, running ? -0.95 + Math.cos(angle + offset * Math.PI * 2) * 0.12 : -0.16);
        }
        rotate("chest", running ? 0.14 : 0.025, Math.sin(angle) * 0.045);
        rotate("head", running ? -0.1 : -0.02);
      } else {
        hipsY = name === "Rest" ? 0.845 + Math.sin(angle) * 0.003 : name === "Work" ? 0.875 : 0.898;
        leg("left", 0, 0.09);
        leg("right", 0, 0.09);
        rotate("chest", Math.sin(angle) * 0.008);
        rotate("leftUpperArm", 0.025 + Math.sin(angle) * 0.012, 0, 0.035);
        rotate("rightUpperArm", 0.025 - Math.sin(angle) * 0.012, 0, -0.035);
        rotate("leftForeArm", -0.07);
        rotate("rightForeArm", -0.07);
        rotate("head", Math.sin(angle) * 0.014, Math.sin(angle) * 0.025);
        if (name === "Interact") {
          rotate("rightUpperArm", -0.6 + Math.sin(angle) * 0.12, 0.1, -0.16);
          rotate("rightForeArm", -0.85 + Math.sin(2 * angle) * 0.2);
          rotate("rightHand", 0, Math.sin(angle) * 0.2, Math.sin(2 * angle) * 0.12);
          rotate("head", Math.sin(2 * angle) * 0.055, -0.12 + Math.sin(angle) * 0.08);
        } else if (name === "Work") {
          rotate("chest", 0.07);
          for (const side of ["left", "right"]) {
            rotate(`${side}UpperArm`, -0.55 + Math.sin(angle) * 0.12, 0, side === "left" ? -0.1 : 0.1);
            rotate(`${side}ForeArm`, -0.8 - Math.sin(angle) * 0.22);
            rotate(`${side}Hand`, Math.sin(angle) * 0.12);
          }
          rotate("head", 0.16);
        } else if (name === "Rest") {
          rotate("chest", 0.04);
          rotate("head", 0.1 + Math.sin(angle) * 0.025);
          rotate("leftForeArm", -0.18);
          rotate("rightForeArm", -0.18);
        } else if (name === "Alert") {
          rotate("head", -0.04, Math.sin(angle) * 0.55);
          rotate("rightUpperArm", -0.45, 0.1, -0.45);
          rotate("rightForeArm", -1.55, 0, -0.18);
          rotate("rightHand", 0.08, 0.12);
        } else if (name === "Graze") {
          const eating = (1 - Math.cos(angle)) * 0.5;
          rotate("rightUpperArm", -0.4 - eating * 0.45, 0.25, 0.12);
          rotate("rightForeArm", -0.95 - eating * 0.9, -0.15);
          rotate("rightHand", -0.15, 0.15);
          rotate("rightFingers", -0.3);
          rotate("head", 0.03 + eating * 0.06);
        }
      }
      times.push(frame / frames * duration);
      hipPositions.push(0, hipsY, 0);
      for (const bone of boneNames) {
        const rotation = pose.get(bone) ?? [0, 0, 0];
        quaternion.setFromEuler(euler.set(...rotation));
        rotations.get(bone)!.push(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
      }
    }
    clips.push(new AnimationClip(name, duration, [
      new VectorKeyframeTrack("hips.position", times, hipPositions),
      ...boneNames.map(bone => new QuaternionKeyframeTrack(`${bone}.quaternion`, times, rotations.get(bone)!)),
    ]));
  }
  return clips;
}
