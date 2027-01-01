import { Box3, BufferAttribute, Material, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Vector3, Vector4, type BufferGeometry, type Scene } from "three";
import { addEdgeShading, prepareEdgeShading } from "./surfaceEdges";
import { applyWaterDetail, waterSurfaces } from "./waterDetail";
import { surfaceFinish, surfaceFinishes, surfaceResponse, surfaceRoughnessScales, surfaceSizes, surfaceTextureKind, untexturedPeople, type SurfaceKind } from "./surfaceKinds";
import { createSurfaceLibrary } from "./surfaceLibrary";
import { applyTerrainDetail, terrainMaterials } from "./terrainMaterial";
import type { createSkyVisibility } from "./skyVisibility";
import type { RenderOptions } from "./renderQuality";
import type { WaterReflectionUniforms } from "./waterReflection";

const broadSurfaces = new Set<SurfaceKind>(["concrete", "plaster", "clay", "asphalt", "stone", "earth", "foliage", "bark"]);
// 古建组装器把柱、梁和窗格合并成同色网格。硬边拆点后每根方材有六个四边面，按长轴及局部位置定向、错开木纹。
function woodMembers(geometry: BufferGeometry) {
  const position = geometry.getAttribute("previewLocal") ?? geometry.getAttribute("position");
  const data = new Uint8Array(position.count * 2);
  const boxes = position.count % 24 === 0 && geometry.index?.count === position.count / 24 * 36;
  const bounds = new Box3(), point = new Vector3();
  for (let start = 0; start < position.count; start += 24) {
    let axis = 1, phase = 0;
    if (boxes) {
      bounds.makeEmpty();
      // Soup.boxFaces 的首两面为底和顶，已包含所有角点。
      for (let i = start; i < start + 8; i++) bounds.expandByPoint(point.fromBufferAttribute(position, i));
      const { x, y, z } = bounds.getSize(point);
      if (x > y || z > y) axis = x > z ? 0 : 2;
      bounds.getCenter(point);
      phase = (Math.round(point.x * 20) * 37 + Math.round(point.y * 20) * 73 + Math.round(point.z * 20) * 107) & 255;
    }
    for (let i = start; i < Math.min(start + 24, position.count); i++) {
      data[i * 2] = axis;
      data[i * 2 + 1] = phase;
    }
  }
  return new BufferAttribute(data, 2);
}

// 内建模型和合批网格不一定有 UV。按变形前的局部坐标作米制三向投影，纹理跟随骨骼与实例移动。
const detailVertex = /* glsl */ `
  mat3 surfaceBasis = mat3(modelMatrix);
  #ifdef USE_INSTANCING
    surfaceBasis *= mat3(instanceMatrix);
  #endif
  surfacePoint = (previewLocal.w == 2.0 ? previewLocal.xyz : position)
    * vec3(length(surfaceBasis[0]), length(surfaceBasis[1]), length(surfaceBasis[2]));
  #ifdef SURFACE_JOINERY
    if (woodMember.x == 1.0) surfacePoint = surfacePoint.yxz;
    if (woodMember.x == 2.0) surfacePoint = surfacePoint.zyx;
    surfacePoint += woodMember.y * vec3(0.071, 0.139, 0.043);
  #else
    if (surfaceLayout.y > 0.0) surfacePoint = surfacePoint.yxz;
  #endif
`;

const detailUniforms = /* glsl */ `
  varying vec3 surfacePoint;
  uniform sampler2D surfaceDetailMap, surfaceColorMap;
  uniform bool surfaceMapsReady;
  uniform vec4 surfaceLayout;
  uniform vec3 detailStrength;
  uniform float surfaceRoughness;
`;

const detailFragment = /* glsl */ `
float surfaceOcclusion = 1.0;
{
  vec3 surfaceDx = dFdx(surfacePoint), surfaceDy = dFdy(surfacePoint);
  vec3 weights = cross(surfaceDx, surfaceDy);
  weights *= weights;
  weights /= max(dot(weights, vec3(1.0)), 1e-24);
  vec2 finish;
  vec4 grain = vec4(0.0);
  vec3 slope;
  if (surfaceLayout.z > 0.0) {
    // 路面既有局部 XZ 平面的带状网格，也有在 XY 平面挤出后旋转的地板。
    bool useXZ = weights.y >= max(weights.x, weights.z);
    bool useZY = weights.x > weights.z;
    vec2 p = useXZ ? surfacePoint.xz : useZY ? surfacePoint.zy : surfacePoint.xy;
    vec2 px = useXZ ? surfaceDx.xz : useZY ? surfaceDx.zy : surfaceDx.xy;
    vec2 py = useXZ ? surfaceDy.xz : useZY ? surfaceDy.zy : surfaceDy.xy;
    // 石板按行错缝，逐块翻转、旋转并错开石纹。显式梯度避免相邻石板的 UV 跳变干扰 mip 选择。
    float row = floor(p.y / 0.54);
    vec2 pitch = vec2(0.78 + 0.24 * fract(row * 0.4142), 0.54);
    vec2 grid = p / pitch + vec2(fract(row * 0.618), 0.0);
    vec3 seed = fract(floor(grid.xyx) * vec3(0.1031, 0.1030, 0.0973));
    seed += dot(seed, seed.yzx + 33.33);
    vec3 randomTile = fract((seed.xxy + seed.yzz) * seed.zyx);
    vec2 flips = step(vec2(0.5), randomTile.xy) * 2.0 - 1.0;
    float turn = step(0.5, randomTile.z);
    mat2 rotation = mat2((1.0 - turn) * flips.x, turn * flips.y, turn * flips.x, (1.0 - turn) * flips.y);
    vec2 uv = rotation * p * surfaceLayout.x + randomTile.yz;
    vec2 dx = rotation * px * surfaceLayout.x, dy = rotation * py * surfaceLayout.x;
    vec4 slab = textureGrad(surfaceDetailMap, uv, dx, dy);
    finish = slab.ba * (255.0 / 128.0) - 1.0;
    if (surfaceMapsReady) {
      grain = textureGrad(surfaceColorMap, uv, dx, dy);
      // 长期踩踏磨平板面，保留石质颗粒和擦亮的反光。
      grain.rgb = mix(vec3(128.0 / 255.0), grain.rgb, 0.53);
      finish.y = -0.09;
    }
    vec2 stoneNormal = transpose(rotation) * (slab.rg - 128.0 / 255.0);
    if (surfaceMapsReady) stoneNormal *= 0.55;

    // 毫米级暗缝与倒角共用一条边。按像素覆盖率衰减，避免斜视时缝隙变粗、闪烁。
    vec2 edge = (fract(grid + 0.5) - 0.5) * pitch;
    vec2 width = max(abs(px) + abs(py), vec2(0.0001));
    vec2 joint = max(vec2(0.0), min(edge + width * 0.5, vec2(0.005)) - max(edge - width * 0.5, vec2(-0.005))) / width;
    vec2 bevel = (1.0 - smoothstep(vec2(0.004), 0.017 + width * 0.5, abs(edge))) * min(vec2(1.0), 0.017 / width);
    float fade = 1.0 - smoothstep(0.04, 0.35, length(width));
    float dust = (1.0 - smoothstep(0.002, 0.038, min(abs(edge.x), abs(edge.y)))) * (0.13 - finish.x * 0.23);
    float seam = max(joint.x, joint.y);
    finish.y += ((randomTile.x - 0.5) * 0.32 - seam * 0.76 - dust) * fade;
    finish.x += ((randomTile.y - 0.5) * 0.23 + seam * 0.58 + dust) * fade;
    stoneNormal -= sign(edge) * bevel * 0.21 * fade;
    slope = useXZ ? vec3(stoneNormal.x, 0.0, stoneNormal.y)
      : useZY ? vec3(0.0, stoneNormal.yx) : vec3(stoneNormal, 0.0);
  } else {
    // 轴对齐的墙、门、箱体通常只需一次采样，曲面按需混合其他朝向。梯度在分支前已计算。
    vec3 pos = surfacePoint * surfaceLayout.x;
    vec3 dx = surfaceDx * surfaceLayout.x, dy = surfaceDy * surfaceLayout.x;
    vec4 texX = vec4(128.0 / 255.0), texY = texX, texZ = texX;
    if (weights.x > 0.001) texX = textureGrad(surfaceDetailMap, pos.zy, dx.zy, dy.zy);
    if (weights.y > 0.001) texY = textureGrad(surfaceDetailMap, pos.xz, dx.xz, dy.xz);
    if (weights.z > 0.001) texZ = textureGrad(surfaceDetailMap, pos.xy, dx.xy, dy.xy);
    finish = (texX.ba * weights.x + texY.ba * weights.y + texZ.ba * weights.z) * (255.0 / 128.0) - 1.0;
    if (surfaceMapsReady) {
      if (weights.x > 0.001) grain += textureGrad(surfaceColorMap, pos.zy, dx.zy, dy.zy) * weights.x;
      if (weights.y > 0.001) grain += textureGrad(surfaceColorMap, pos.xz, dx.xz, dy.xz) * weights.y;
      if (weights.z > 0.001) grain += textureGrad(surfaceColorMap, pos.xy, dx.xy, dy.xy) * weights.z;
      finish.y = 0.0;
    }
    // 大面积自然表面用同一张图叠加斜向低频色差，压低规则重复；砖缝和方向性强的纤维不参与。
    if (surfaceLayout.w > 0.0) {
      vec2 broad = vec2(dot(pos, vec3(0.157, -0.109, 0.063)), dot(pos, vec3(0.053, 0.129, 0.173)));
      if (surfaceMapsReady) finish.y += (texture2D(surfaceColorMap, broad).g * (255.0 / 128.0) - 1.0) * surfaceLayout.w;
      else finish += (texture2D(surfaceDetailMap, broad).ba * (255.0 / 128.0) - 1.0) * surfaceLayout.w;
    }
    vec2 nx = texX.rg - 128.0 / 255.0;
    vec2 ny = texY.rg - 128.0 / 255.0;
    vec2 nz = texZ.rg - 128.0 / 255.0;
    slope = vec3(0.0, nx.yx) * weights.x + vec3(ny.x, 0.0, ny.y) * weights.y + vec3(nz, 0.0) * weights.z;
  }
  #if !defined(USE_MAP) && !defined(USE_UV)
    vec3 variation = surfaceMapsReady ? grain.rgb * (255.0 / 128.0) - 1.0 : vec3(0.0);
    diffuseColor.rgb *= max(vec3(0.08), 1.0 + (variation + finish.y) * detailStrength.x);
    #ifndef USE_AOMAP
      if (surfaceMapsReady) surfaceOcclusion = mix(1.0, grain.a, detailStrength.x);
    #endif
  #endif
  #if !defined(USE_NORMALMAP) && !defined(USE_BUMPMAP)
    vec3 eyeDx = dFdx(-vViewPosition), eyeDy = dFdy(-vViewPosition);
    vec3 tangentX = cross(eyeDy, normal), tangentY = cross(normal, eyeDx);
    float area = dot(eyeDx, tangentX);
    vec3 relief = (dot(surfaceDx, slope) * tangentX + dot(surfaceDy, slope) * tangentY)
      * sign(area) / max(abs(area), 1e-12);
    float strength = mix(0.06, 1.7, roughnessFactor) * detailStrength.y;
    if (surfaceMapsReady) strength *= 1.85;
    normal = normalize(normal + relief * strength * faceDirection / max(1.0, length(relief) * 1.7));
  #endif
  #if !defined(USE_ROUGHNESSMAP) && !defined(USE_UV)
    // 风摆实例在绘制前同步雨天粗糙度，在此叠加材质的响应比例。
    roughnessFactor *= mix(1.0, surfaceRoughness, detailStrength.z);
    roughnessFactor = clamp(roughnessFactor * (1.0 + finish.x * detailStrength.z), 0.0, 1.0);
  #endif
}
`;

function createVariant(source: MeshStandardMaterial | MeshBasicMaterial, library: ReturnType<typeof createSurfaceLibrary>, sky: ReturnType<typeof createSkyVisibility>,
  kind: SurfaceKind, layout: Vector4, strength: Vector3, roughness: number,
  seconds: { value: number }, onWater: () => void, uniforms: WaterReflectionUniforms) {
  const material = source instanceof MeshStandardMaterial ? source.clone() : new MeshStandardMaterial();
  if (source instanceof MeshBasicMaterial) {
    // GLB 的无光照网格也参与环境光照，保留原贴图、顶点色和透明裁切。无光照网格可能没有法线。
    Material.prototype.copy.call(material, source);
    material.map = source.map;
    material.alphaMap = source.alphaMap;
    material.flatShading = true;
    material.roughness = 0.7;
  } else material.defines = { ...source.defines };
  const water = waterSurfaces.get(source);
  const joinery = layout.y === 2;
  if (terrainMaterials.has(source)) {
    const earth = library.get("earth", "earth"), stone = library.get("stone", "stone");
    material.customProgramCacheKey = () => source.customProgramCacheKey() + "|terrainSurfaceDetail";
    material.onBeforeCompile = (shader, renderer) => {
      source.onBeforeCompile(shader, renderer);
      applyTerrainDetail(shader, earth, stone, strength);
      sky.attach(shader);
    };
    return material;
  }
  const maps = library.get(kind, layout.z ? "paving" : kind === "wood" && layout.y ? "timber" : kind);
  if (water) material.onBeforeRender = onWater;
  material.customProgramCacheKey = () => source.customProgramCacheKey() + (water === "terrain" ? "|terrainMirror" : water ? "|waterMirror" : joinery ? "|woodMembers" : "|surfaceDetail");
  material.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile(shader, renderer);
    shader.uniforms.surfaceDetailMap = maps.relief;
    if (water) return applyWaterDetail(shader, water, seconds, uniforms);
    shader.uniforms.surfaceColorMap = maps.color;
    shader.uniforms.surfaceMapsReady = maps.ready;
    shader.uniforms.surfaceLayout = { value: layout };
    shader.uniforms.detailStrength = { value: strength };
    shader.uniforms.surfaceRoughness = { value: roughness };
    const attributes = joinery ? "#define SURFACE_JOINERY\nattribute vec2 woodMember;\n" : "";
    shader.vertexShader = attributes + "attribute vec4 previewLocal; varying vec3 surfacePoint; uniform vec4 surfaceLayout;\n" + shader.vertexShader.replace("#include <project_vertex>", detailVertex + "\n#include <project_vertex>");
    shader.fragmentShader = detailUniforms + shader.fragmentShader.replace(
      "#include <clearcoat_normal_fragment_begin>", detailFragment + "\n#include <clearcoat_normal_fragment_begin>",
    ).replace("#include <aomap_fragment>", `#include <aomap_fragment>
      reflectedLight.indirectDiffuse *= surfaceOcclusion;
      reflectedLight.indirectSpecular *= mix(1.0, surfaceOcclusion, roughnessFactor);
    `);
    addEdgeShading(shader);
    if (!(source instanceof MeshPhysicalMaterial)) sky.attach(shader);
  };
  return material;
}

export function createSurfaceDetail(uniforms: WaterReflectionUniforms, sky: ReturnType<typeof createSkyVisibility>, onChange: () => void) {
  const library = createSurfaceLibrary(onChange);
  const hiddenJoint = new MeshBasicMaterial({ visible: false });
  const joinery = new WeakSet<Material>();
  const strength = new Vector3();
  const seconds = { value: 0 };
  let movingWater = false;
  function onWater() { movingWater = uniforms.waterRipples.value > 0; }
  const cache = new Map<Material, { material: MeshStandardMaterial; version: number; metalness: number; roughness: number }>();
  const meshes: Mesh[] = [];
  const waterMeshes: Mesh[] = [];
  const originals: (Material | Material[])[] = [];

  function release({ target }: { target: Material }) {
    target.removeEventListener("dispose", release);
    cache.get(target)?.material.dispose();
    cache.delete(target);
  }

  function variant(source: Material) {
    if (untexturedPeople.has(source)) return source;
    if (source instanceof MeshStandardMaterial) {
      if (source.map && (source.normalMap || source.bumpMap) && source.roughnessMap && !waterSurfaces.has(source)) return source;
    } else if (!(source instanceof MeshBasicMaterial) || !source.toneMapped) return source;
    if (!source.map && surfaceFinishes.get(source) === "pavingJoint") return hiddenJoint;
    let entry = cache.get(source);
    if (!entry || entry.version !== source.version) {
      entry?.material.dispose();
      const water = waterSurfaces.has(source);
      const finish = water ? "plain" : surfaceFinishes.get(source)
        ?? surfaceFinish(source.name, "", source instanceof MeshStandardMaterial ? source.metalness : 0);
      // 房间等自定义材质通过 USE_UV 自行写入颜色和粗糙度，只补尚缺的法线和边缘。
      const mapped = !!source.map || (source instanceof MeshStandardMaterial && !!source.defines && "USE_UV" in source.defines);
      const bare = !water && source instanceof MeshStandardMaterial && !(source instanceof MeshPhysicalMaterial)
        && !mapped && !source.normalMap && !source.bumpMap && !source.roughnessMap && !source.metalnessMap && !source.alphaMap;
      const clear = bare && finish === "plain" && source.transparent && source.opacity < 0.95
        && source.roughness < 0.44 && source.metalness < 0.15 && source.alphaTest === 0;
      const kind = clear ? "glass" : surfaceTextureKind(finish, mapped);
      const axis = finish === "joinery" ? 2 : Number(finish === "timber" || kind === "bark");
      const broad = !mapped && broadSurfaces.has(kind) ? 0.36 : 0;
      const layout = new Vector4(1 / surfaceSizes[kind], axis, Number(finish === "paving" && !mapped), broad);
      const response = bare ? surfaceResponse[finish === "paving" ? finish : kind] : undefined;
      const material = createVariant(source, library, sky, kind, layout, strength, response?.roughness ?? 1, seconds, onWater, uniforms);
      entry = { material, version: source.version, metalness: response?.metalness ?? 0, roughness: response?.roughness ?? 1 };
      if (finish === "joinery") joinery.add(entry.material);
      cache.set(source, entry);
      source.addEventListener("dispose", release);
    }
    const material = entry.material;
    material.visible = source.visible;
    material.opacity = source.opacity;
    material.color.copy(source.color);
    if (source instanceof MeshStandardMaterial) {
      if (entry.roughness !== 1) surfaceRoughnessScales.set(material, 1 + (entry.roughness - 1) * strength.z);
      material.roughness = source.roughness;
      material.metalness = source.metalness || entry.metalness * strength.z;
      material.emissive.copy(source.emissive);
      material.emissiveIntensity = source.emissiveIntensity;
    }
    return material;
  }

  function isWater(source: Material) { return source.visible && waterSurfaces.has(source); }
  function waterVariant(source: Material) { return isWater(source) ? variant(source) : source; }
  function hasMembers(material: Material) { return joinery.has(material); }

  // 离屏导出可能没有预演首帧。提前解析材质，不在等待图片期间替换场景上的材质。
  function prepare(scene: Scene) {
    scene.traverseVisible(mesh => {
      if (!(mesh instanceof Mesh)) return;
      if (Array.isArray(mesh.material)) mesh.material.forEach(variant);
      else variant(mesh.material);
    });
    return library.ready();
  }

  // 仅在合批完成后的同步彩色绘制期间替换，避免原件、风摆批次和导出辅助层继承此次的编译钩子。
  function apply(scene: Scene, time: number, options: RenderOptions) {
    const { textureStrength, normalStrength, roughnessStrength } = options;
    const details = options.details && (textureStrength > 0 || normalStrength > 0 || roughnessStrength > 0);
    strength.set(textureStrength, normalStrength, roughnessStrength).multiplyScalar(0.01);
    seconds.value = time;
    movingWater = false;
    scene.traverseVisible(mesh => {
      if (!(mesh instanceof Mesh)) return;
      const source: Material | Material[] = mesh.material;
      if (!mesh.castShadow && !mesh.receiveShadow && !(Array.isArray(source)
        ? source.some(item => item instanceof MeshStandardMaterial) : source instanceof MeshStandardMaterial)) return;
      const water = Array.isArray(source) ? source.some(isWater) : isWater(source);
      if (water) waterMeshes.push(mesh);
      else if (!details) return;
      const next = Array.isArray(source) ? source.map(details ? variant : waterVariant) : variant(source);
      if (next === source || (Array.isArray(source) && Array.isArray(next) && next.every((item, index) => source[index] === item))) return;
      if (details && !water) prepareEdgeShading(mesh.geometry);
      if ((Array.isArray(next) ? next.some(hasMembers) : hasMembers(next)) && !mesh.geometry.hasAttribute("woodMember")) {
        mesh.geometry.setAttribute("woodMember", woodMembers(mesh.geometry));
      }
      meshes.push(mesh);
      originals.push(source);
      mesh.material = next;
    });
    return waterMeshes;
  }

  function restore() {
    for (let i = 0; i < meshes.length; i++) meshes[i]!.material = originals[i]!;
    meshes.length = originals.length = waterMeshes.length = 0;
  }

  function dispose() {
    restore();
    hiddenJoint.dispose();
    for (const target of cache.keys()) release({ target });
    library.dispose();
  }
  return { apply, restore, prepare, variant, dispose, preparingTextures: library.preparing, hasMovingWater: () => movingWater };
}
