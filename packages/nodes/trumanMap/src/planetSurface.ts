import { BackSide, Mesh, MeshStandardMaterial, SphereGeometry, type Group } from "three";

// 直接在单位球面取样，绕拍时陆地与云带跟随球体，没有经纬接缝或极点拉伸。
const terrain = /* glsl */ `
  float planetHash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float planetNoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    vec3 dx = vec3(1,0,0), dy = vec3(0,1,0), dz = vec3(0,0,1);
    return mix(
      mix(mix(planetHash(i), planetHash(i+dx), f.x), mix(planetHash(i+dy), planetHash(i+dy+dx), f.x), f.y),
      mix(mix(planetHash(i+dz), planetHash(i+dz+dx), f.x), mix(planetHash(i+dz+dy), planetHash(i+dz+dy+dx), f.x), f.y),
      f.z) - 0.5;
  }
  float planetField(vec3 p) {
    float amplitude = 0.63, value = 0.0;
    float footprint = length(fwidth(p));
    for (int i = 0; i < 7; ++i) {
      value += amplitude * planetNoise(p) * (1.0 - smoothstep(0.55, 1.8, footprint));
      p = mat3(0.0,0.8,0.6, -0.8,0.36,-0.48, -0.6,-0.48,0.64) * p * 2.07 + vec3(4.2,7.8,1.9);
      amplitude *= 0.58;
      footprint *= 2.07;
    }
    return value;
  }
`;

const surface = /* glsl */ `
  float relief = planetField(p * 4.8 + 15.6);
  float rock = planetField(p * 34.0 - 9.7);
  float elevation = relief + 0.22 * rock;
  float land = smoothstep(0.014, 0.048, elevation);
  vec3 water = mix(diffuse * 0.4, vec3(0.035,0.18,0.27), smoothstep(-0.13, 0.04, elevation));
  vec3 ground = mix(vec3(0.13,0.095,0.068), vec3(0.6,0.42,0.26), smoothstep(-0.2, 0.27, rock + 0.43 * relief));
  vec3 albedo = mix(water, ground, land);
  float polar = smoothstep(0.83, 0.985, abs(dot(p, normalize(vec3(0.6, 0.65, -0.48)))) + 0.16 * rock);
  albedo = mix(albedo, vec3(0.78,0.87,0.94), polar);

  float drift = planetField(p * 3.3 - 2.1);
  vec3 wind = p + vec3(p.z, 0.31, -p.x) * (drift * 0.48 + p.y * 0.57);
  float vapour = planetField(wind * vec3(12.0,25.0,12.0) + 7.3) + drift * 0.36;
  float cloud = smoothstep(-0.01, 0.32, vapour);
  albedo = mix(albedo, vec3(0.91,0.95,1.0), cloud * 0.9);

  float daylight = pow(max(sun, 0.0), 0.64);
  float rim = pow(1.0 - facing, 3.1);
  vec3 sky = mix(vec3(0.065,0.25,0.55), vec3(0.52,0.76,1.0), daylight);
  outgoingLight = albedo * (vec3(0.044,0.071,0.13) + daylight * 1.56);
  outgoingLight += sky * (0.065 * daylight + rim * (0.13 + daylight * 1.5));
  float glint = max(dot(reflect(-sunDir, normal), normalize(vViewPosition)), 0.0);
  outgoingLight += vec3(0.72,0.82,1.0) * pow(glint, 25.0) * (1.0-land) * (1.0-cloud) * daylight;
`;

const halo = /* glsl */ `
  outgoingLight = vec3(0.27,0.62,1.0) * (0.39 + 2.7 * max(sun, 0.0));
  diffuseColor.a = smoothstep(0.0, 0.16, facing) * (0.21 + 0.73 * smoothstep(-0.28, 0.52, sun));
`;

export function applyPlanetSurface(model: Group) {
  const body = model.getObjectByName("行星表面");
  const air = model.getObjectByName("大气辉光");
  if (!(body instanceof Mesh) || !(air instanceof Mesh)) return;
  // createModelGroup 为两个球共享同一份几何。保持半径与包围盒，细分轮廓，继续由 disposeObject 统一释放。
  const geometry = new SphereGeometry(0.5, 224, 128);
  for (const original of new Set([body.geometry, air.geometry])) original.dispose();
  body.geometry = air.geometry = geometry;
  for (const mesh of [body, air]) {
    const material = mesh.material;
    if (!(material instanceof MeshStandardMaterial)) continue;
    const atmosphere = mesh === air;
    if (atmosphere) material.side = BackSide;
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + (atmosphere ? "|planetAir" : "|planetSurface");
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      shader.vertexShader = "varying vec3 planetPoint;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\n planetPoint = position;"
      );
      shader.fragmentShader = "varying vec3 planetPoint;\n" + (atmosphere ? "" : terrain) + shader.fragmentShader.replace(
        "#include <opaque_fragment>", `
          vec3 p = normalize(planetPoint);
          vec3 sunDir = mat3(viewMatrix) * normalize(vec3(0.48,0.47,0.86));
          float sun = dot(${atmosphere ? "-normal" : "normal"}, sunDir);
          float facing = clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);
          ${atmosphere ? halo : surface}
          #include <opaque_fragment>
        `
      );
    };
    material.needsUpdate = true;
  }
}
