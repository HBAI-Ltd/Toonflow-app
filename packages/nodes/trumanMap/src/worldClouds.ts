import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping, Vector2, Vector4 } from "three";
import { cloudProfiles, type CloudLayerKey } from "./cloudProfiles";

const layersByHeight = [...cloudProfiles].sort((a, b) => a.altitude - b.altitude);
type CloudStrengths = Record<CloudLayerKey, number>;

export function getCloudLighting(strengths: CloudStrengths) {
  let transmission = 1, darkness = 0, fairClouds = 0;
  for (const profile of cloudProfiles) {
    const amount = strengths[profile.key];
    const cover = profile.cover * Math.min(1, profile.opacity / 5);
    transmission *= 1 - amount * cover;
    darkness = Math.max(darkness, amount * profile.darkness);
    fairClouds = Math.max(fairClouds, amount * (1 - profile.darkness) * Math.min(1, 2 * (1 - cover)));
  }
  return { overcast: 1 - transmission, darkness, fairClouds };
}

export function createCloudUniforms() {
  // 固定噪声格点，WebGL 2 在相邻体素间插值。所有机位和天空图层共用这一份 32 KiB 纹理。
  const size = 32;
  const data = new Uint8Array(size ** 3);
  let seed = 1973;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const cloudField = new Data3DTexture(data, size, size, size);
  cloudField.format = RedFormat;
  cloudField.wrapS = cloudField.wrapT = cloudField.wrapR = RepeatWrapping;
  cloudField.minFilter = cloudField.magFilter = LinearFilter;
  cloudField.needsUpdate = true;
  return {
    cloudField: { value: cloudField }, windTravel: { value: new Vector2() },
    coverage: { value: 0 }, skyContrast: { value: 0 },
    cloudCount: { value: 0 }, cloudRevision: { value: 0 },
    cloudLayers: { value: cloudProfiles.map(() => ({
      key: "", shape: new Vector4(), pattern: new Vector4(), optics: new Vector4(),
    })) },
  };
}

export type CloudUniforms = ReturnType<typeof createCloudUniforms>;

// 着色器只遍历启用的层。每层至少一次采样，厚云按厚度和频率分配剩余步数。
export function updateCloudLayers(uniforms: CloudUniforms, strengths: CloudStrengths) {
  const layers = uniforms.cloudLayers.value;
  let count = 0, extraSteps = 0;
  for (const profile of layersByHeight) {
    const amount = strengths[profile.key];
    if (amount <= 0) continue;
    const layer = layers[count++]!;
    if (layer.key !== profile.key || layer.optics.x !== amount) uniforms.cloudRevision.value++;
    layer.key = profile.key;
    const steps = Math.min(12, Math.max(1, Math.round(profile.depth * profile.frequency * 10)));
    extraSteps += steps - 1;
    layer.shape.set(profile.altitude, profile.depth, profile.frequency, profile.stretch);
    layer.pattern.set(profile.cells, profile.waves, profile.anvil, steps);
    layer.optics.set(amount, 0.59 - amount * profile.cover * 0.33, profile.opacity, profile.darkness);
  }
  if (uniforms.cloudCount.value !== count) uniforms.cloudRevision.value++;
  uniforms.cloudCount.value = count;
  // ACT: 多层叠加共用 20 步预算。超过 20 层时仍为每层保留一步，优先保留全部云型。
  if (count + extraSteps > 20 && extraSteps) {
    const budget = Math.max(0, 20 - count);
    let requested = 0, allocated = 0;
    for (let i = 0; i < count; i++) {
      const pattern = layers[i]!.pattern;
      requested += pattern.w - 1;
      const cumulative = Math.round(requested * budget / extraSteps);
      pattern.w = 1 + cumulative - allocated;
      allocated = cumulative;
    }
  }
}

export const cloudShader = /* glsl */ `
  uniform sampler3D cloudField;
  uniform vec2 windTravel;
  uniform float coverage;
  struct CloudLayer {
    vec4 shape;   // 云底、厚度、频率、拉伸
    vec4 pattern; // 成团、波列、云顶铺展、采样步数
    vec4 optics;  // 强度、密度阈值、光学厚度、暗度
  };
  uniform CloudLayer cloudLayers[${cloudProfiles.length}];
  uniform int cloudCount;
  uniform float skyContrast;

  float hash(vec2 point) { return fract(sin(dot(point, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 point) {
    vec2 cell = floor(point), part = fract(point);
    part = part * part * (3.0 - 2.0 * part);
    return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), part.x), mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), part.x), part.y);
  }
  float cloudNoise(vec2 point) {
    float value = 0.0, weight = 0.54;
    for (int octave = 0; octave < 4; octave++) {
      value += noise(point) * weight;
      point = mat2(1.6, 1.2, -1.2, 1.6) * point + 7.3;
      weight *= 0.5;
    }
    return value;
  }
  float clearSkyContrast() {
    return skyContrast * (1.0 - smoothstep(0.24, 0.9, coverage));
  }
  float volumeNoise(vec3 point) {
    vec3 f = fract(point);
    vec3 uv = floor(point) + f * f * (3.0 - 2.0 * f) + 0.5;
    return textureLod(cloudField, uv / float(textureSize(cloudField, 0).x), 0.0).r;
  }
  float cloudMass(vec3 point, float detailWeight) {
    // 细节和主体错开格点方向，避免仰视时云缘呈方格状。
    vec3 fine = mat3(0.8, 0.0, -0.6, 0.36, 0.8, 0.48, 0.48, -0.6, 0.64) * point;
    float detail = volumeNoise(fine.yzx * 5.37 + 9.7) * 0.14 + 0.04;
    if (detailWeight > 0.0) detail += (volumeNoise(fine * 18.2) - 0.5) * 0.08 * detailWeight;
    point += (detail - 0.11) * vec3(2.4, -1.6, 1.5) * detailWeight;
    return volumeNoise(point) * 0.53 + volumeNoise(point.zxy * 2.13 + 5.1) * 0.25 + detail;
  }

  // 波列和团块共享同一片大尺度扰动，留出连片空隙。高频细节在地平线处淡出。
  float cloudStructure(vec3 point, vec4 pattern, float footprint) {
    if (pattern.x + pattern.y <= 0.0) return 0.0;
    float bank = volumeNoise(point * 0.116 + 7.0) - 0.5;
    float warp = volumeNoise(point * 0.53) - 0.5;
    vec2 phase = (point.xz + vec2(bank * 2.4 + warp * 0.46, bank * 1.75 + warp * 0.26)) * 6.2831853;
    float row = cos(phase.y);
    float beads = cos(phase.x + sin(phase.y * 0.5) * 1.4);
    float detail = 1.0 - smoothstep(33.0, 87.0, footprint);
    float cells = (row * 0.46 + beads * 0.54) * pattern.x + row * pattern.y * 0.44;
    return bank * (pattern.x * 0.68 + pattern.y * 0.22) + cells * detail * 0.18;
  }

  struct CloudSample { float opacity; float light; float height; };
  CloudSample sampleClouds(vec3 direction, vec3 lightDir, bool shade) {
    CloudSample cloud = CloudSample(0.0, 0.0, 0.0);
    if (direction.y <= 0.0 || cloudCount == 0) return cloud;
    float slope = inversesqrt(direction.y * direction.y + 0.032);
    // ACT: 用天空远景近似云层，限制地平线附近的采样距离。日月和天空现象只取相同路径上的遮挡。
    float pathScale = inversesqrt(0.48 + 0.52 * direction.y * direction.y);
    for (int layerIndex = 0; layerIndex < cloudCount; layerIndex++) {
      CloudLayer layer = cloudLayers[layerIndex];
      float altitude = layer.shape.x, depth = layer.shape.y, frequency = layer.shape.z;
      vec2 scale = vec2(frequency / layer.shape.w, frequency);
      vec2 drift = windTravel * (0.00082 + altitude * 0.00016);
      float path = depth * pathScale;
      float steps = layer.pattern.w;
      float extinction = layer.optics.x * layer.optics.z * pathScale / steps;
      float threshold = layer.optics.y;
      float footprint = frequency * altitude * slope;
      float detailWeight = 1.0 - smoothstep(5.0, 22.0, footprint);
      float thin = 1.0 - smoothstep(0.03, 0.4, depth);
      for (int i = 0; i < int(steps); i++) {
        float h = (float(i) + 0.5) / steps;
        vec2 xz = (direction.xz * (altitude * slope + path * h) - drift) * scale;
        if (layer.shape.w > 1.0) {
          float curl = volumeNoise(vec3(xz * vec2(0.26, 0.065), altitude)) - 0.5;
          xz.y += curl * (layer.shape.w - 1.0) * 0.85;
        }
        vec3 point = vec3(xz.x, 1.95 + altitude + depth * frequency * h, xz.y);
        float profile = smoothstep(0.0, 0.19, h) * (1.0 - smoothstep(0.38, 1.0, h));
        float crown = layer.pattern.z * smoothstep(0.58, 0.84, h) * (1.0 - smoothstep(0.87, 1.0, h));
        float structure = cloudStructure(point, layer.pattern, footprint);
        float mass = cloudMass(point, detailWeight) + structure + crown * 0.18;
        float excess = mass - threshold - (1.0 - profile) * 0.21;
        float density = mix(clamp(excess * 5.0, 0.0, 1.0), smoothstep(-0.04, 0.33, excess), thin);
        if (density <= 0.0) continue;
        float weight = (1.0 - cloud.opacity) * (1.0 - exp(-density * extinction));
        if (shade) {
          vec3 towardLight = point + lightDir * vec3(1.0 / layer.shape.w, 1.0, 1.0) * 0.32;
          float blocker = volumeNoise(towardLight) * 0.68 + volumeNoise(towardLight.zxy * 2.13 + 5.1) * 0.32;
          float shadow = max(0.0, blocker - threshold) * (1.0 - smoothstep(0.52, 1.0, h + lightDir.y * 0.32 / (depth * frequency)));
          float opticalDepth = min(1.0, layer.optics.z / 12.0);
          float lit = exp(-(shadow * 7.5 + density * 0.54) * opticalDepth);
          cloud.light += weight * lit * (1.0 - layer.optics.w * 0.22);
          cloud.height += weight * mix(h, 0.86, smoothstep(2.5, 6.0, altitude));
        }
        cloud.opacity += weight;
        if (cloud.opacity > 0.99) break;
      }
      if (cloud.opacity > 0.99) break;
    }
    if (shade && cloud.opacity > 0.0) {
      cloud.light /= cloud.opacity;
      cloud.height /= cloud.opacity;
    }
    cloud.opacity *= smoothstep(0.0, 0.095, direction.y);
    return cloud;
  }
`;
