import {
  Color, DataTexture, FloatType, HalfFloatType, InstancedMesh, Matrix3, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, NearestFilter, NoBlending, RGBAFormat, ShaderMaterial, SkinnedMesh, Vector2, Vector4, WebGLRenderTarget,
  type BufferGeometry, type Material, type Object3D, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer,
} from "three";
import { surfaceRoughnessScales } from "./surfaceKinds";

// 两帧都用未抖动的投影。先插值齐次坐标，到片元再做透视除法，避免大三角形上的速度失真。
const vertexShader = /* glsl */ `
  #include <common>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  uniform mat4 lastProjection, lastModelView;
  uniform bool hasHistory;
  #ifndef USE_UV1
    attribute vec2 uv1;
  #endif
  uniform vec4 channels, factors;
  uniform mat3 colorTransform, alphaTransform, roughnessTransform, metalnessTransform;
  uniform bool vertexAlpha;
  varying vec4 maskUvs, surfaceUvs;
  varying float maskOpacity;
  varying vec4 lastClip;
  #if defined(USE_MORPHTARGETS) && !defined(USE_INSTANCING_MORPH)
    uniform float lastWeights[MORPHTARGETS_COUNT], lastBase;
  #endif
  #if defined(USE_SKINNING) || defined(USE_INSTANCING)
    uniform highp sampler2D lastMatrices;
    uniform bool instancesMoved;
    mat4 matrixAt(int index) {
      int width = textureSize(lastMatrices, 0).x;
      ivec2 p = ivec2((index * 4) % width, (index * 4) / width);
      return mat4(texelFetch(lastMatrices, p, 0), texelFetchOffset(lastMatrices, p, 0, ivec2(1, 0)),
        texelFetchOffset(lastMatrices, p, 0, ivec2(2, 0)), texelFetchOffset(lastMatrices, p, 0, ivec2(3, 0)));
    }
  #endif
  vec2 mapUv(mat3 transform, float channel) {
    return (transform * vec3(channel == 1.0 ? uv1 : uv, 1.0)).xy;
  }
  void main() {
    #include <morphinstance_vertex>
    maskOpacity = factors.x;
    #ifdef USE_COLOR_ALPHA
      if (vertexAlpha) {
        vec4 vColor = color;
        #include <morphcolor_vertex>
        maskOpacity *= vColor.a;
      }
    #endif
    maskUvs = surfaceUvs = vec4(0.0);
    if (channels.x >= 0.0) maskUvs.xy = mapUv(colorTransform, channels.x);
    if (channels.y >= 0.0) maskUvs.zw = mapUv(alphaTransform, channels.y);
    if (channels.z >= 0.0) surfaceUvs.xy = mapUv(roughnessTransform, channels.z);
    if (channels.w >= 0.0) surfaceUvs.zw = mapUv(metalnessTransform, channels.w);
    #include <begin_vertex>
    #include <morphtarget_vertex>
    vec3 prior = transformed;
    #include <skinbase_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    lastClip = vec4(0.0);
    if (!hasHistory) return;
    #if defined(USE_MORPHTARGETS) && !defined(USE_INSTANCING_MORPH)
      prior = position * lastBase;
      for (int i = 0; i < MORPHTARGETS_COUNT; ++i) {
        if (lastWeights[i] != 0.0) prior += getMorph(gl_VertexID, i, 0).xyz * lastWeights[i];
      }
    #endif
    vec4 local = vec4(prior, 1.0);
    #ifdef USE_SKINNING
      mat4 bones = matrixAt(int(skinIndex.x)) * skinWeight.x + matrixAt(int(skinIndex.y)) * skinWeight.y
        + matrixAt(int(skinIndex.z)) * skinWeight.z + matrixAt(int(skinIndex.w)) * skinWeight.w;
      local = bones * (bindMatrix * local);
    #endif
    #ifdef USE_INSTANCING
      local = instancesMoved ? matrixAt(gl_InstanceID) * local : instanceMatrix * local;
    #endif
    lastClip = lastProjection * (lastModelView * local);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec2 pixel;
  uniform vec4 channels, factors;
  uniform bool sharedMetallicRoughness;
  uniform sampler2D baseColorMap, maskMap, roughnessMap, metalnessMap;
  varying vec4 maskUvs, surfaceUvs;
  varying float maskOpacity;
  varying vec4 lastClip;
  void main() {
    if (factors.y > 0.0) {
      float alpha = maskOpacity;
      if (channels.x >= 0.0) alpha *= texture2D(baseColorMap, maskUvs.xy).a;
      if (channels.y >= 0.0) alpha *= texture2D(maskMap, maskUvs.zw).g;
      if (alpha < factors.y) discard;
    }
    vec2 pbr = factors.zw;
    if (channels.z >= 0.0) {
      vec2 gb = texture2D(roughnessMap, surfaceUvs.xy).gb;
      pbr.x *= gb.x;
      if (sharedMetallicRoughness) pbr.y *= gb.y;
    }
    if (channels.w >= 0.0) pbr.y *= texture2D(metalnessMap, surfaceUvs.zw).b;
    pbr = clamp(pbr, 0.0, 1.0);
    float surface = 1.0 + pbr.x + 2.0 * floor(pbr.y * 15.0 + 0.5);
    gl_FragColor = vec4(0.0, 0.0, 0.0, surface);
    if (lastClip.w > 0.0001) {
      vec2 velocity = gl_FragCoord.xy * pixel - (lastClip.xy / lastClip.w * 0.5 + 0.5);
      gl_FragColor.rgb = vec3(clamp(velocity, -1.0, 1.0), min(lastClip.w, 65504.0));
    }
  }
`;

type Pose = {
  seen: boolean;
  geometry?: BufferGeometry;
  modelView: Matrix4;
  weights?: number[];
  count?: number;
  version?: number;
  data?: Float32Array;
  matrices?: DataTexture;
};

function savePose(mesh: Mesh, pose: Pose) {
  pose.seen = false;
  pose.geometry = mesh.geometry;
  pose.modelView.copy(mesh.modelViewMatrix);
  if (mesh.morphTargetInfluences) {
    const weights = pose.weights ??= [];
    mesh.morphTargetInfluences.forEach((weight, index) => { weights[index] = weight; });
    weights.length = mesh.morphTargetInfluences.length;
  }
  // 骨骼矩阵在世界空间，绑定逆矩阵也会随角色移动，必须用上一帧的值。
  let matrices;
  if (mesh instanceof SkinnedMesh) {
    pose.modelView.multiply(mesh.bindMatrixInverse);
    matrices = mesh.skeleton.boneMatrices;
  } else if (mesh instanceof InstancedMesh) {
    if (pose.version === mesh.instanceMatrix.version && pose.count === mesh.count) return;
    pose.count = mesh.count;
    pose.version = mesh.instanceMatrix.version;
    matrices = mesh.instanceMatrix.array.subarray(0, mesh.count * 16);
  } else return;
  if (!matrices?.length) return;
  // 4 个 RGBA 像素存一份矩阵，行宽对齐。静态批次只留 CPU 快照，实例变动时才创建纹理。
  if (!pose.data || pose.data.length < matrices.length) {
    pose.matrices?.dispose();
    pose.matrices = undefined;
    const size = Math.ceil(Math.sqrt(matrices.length / 4) / 4) * 4;
    pose.data = new Float32Array(size * size * 4);
  }
  pose.data.set(matrices);
  if (pose.matrices) pose.matrices.needsUpdate = true;
}

function matrixTexture(pose: Pose) {
  if (!pose.data) return null;
  if (!pose.matrices) {
    const size = Math.sqrt(pose.data.length / 4);
    pose.matrices = new DataTexture(pose.data, size, size, RGBAFormat, FloatType);
    pose.matrices.needsUpdate = true;
  }
  return pose.matrices;
}

function writesSurface(material: Material) {
  return material.visible && material.depthWrite && material.depthTest && material.toneMapped && material.allowOverride;
}

// ACT: 只占用 UV0 和 UV1 两个属性。缺失的 UV、额外通道及地形着色器内的混合值沿用材质标量。
function bindMap(geometry: BufferGeometry, texture: Texture | null, sampler: { value: Texture | null }, transform: Matrix3) {
  if (!texture || !(texture.channel === 0 ? geometry.hasAttribute("uv") : texture.channel === 1 && geometry.hasAttribute("uv1"))) {
    sampler.value = null;
    return -1;
  }
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  sampler.value = texture;
  transform.copy(texture.matrix);
  return texture.channel;
}

// ACT: 追踪可见表面的网格、实例、骨骼及模型变形。风摆和水波等只在自定义顶点着色器中产生的偏移按基准网格估算。
export function createMotionVectors(renderer: WebGLRenderer) {
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter });
  const poses = new Map<Mesh, Pose>();
  const uniforms = {
    pixel: { value: new Vector2() }, lastProjection: { value: new Matrix4() }, lastModelView: { value: new Matrix4() },
    hasHistory: { value: false }, lastMatrices: { value: null as Texture | null }, instancesMoved: { value: false },
    lastWeights: { value: [] as number[] }, lastBase: { value: 1 },
    factors: { value: new Vector4() }, channels: { value: new Vector4() },
    vertexAlpha: { value: false }, sharedMetallicRoughness: { value: false },
    colorTransform: { value: new Matrix3() }, alphaTransform: { value: new Matrix3() },
    roughnessTransform: { value: new Matrix3() }, metalnessTransform: { value: new Matrix3() },
    baseColorMap: { value: null as Texture | null }, maskMap: { value: null as Texture | null },
    roughnessMap: { value: null as Texture | null }, metalnessMap: { value: null as Texture | null },
  };
  const pass = new ShaderMaterial({ uniforms, vertexShader, fragmentShader, vertexColors: true, toneMapped: false, blending: NoBlending });
  let resetFrame = true;
  pass.onBeforeRender = (_renderer, _scene, _camera, geometry, object, group) => {
    const mesh = object as Mesh;
    const source: Material = Array.isArray(mesh.material) ? mesh.material[(group as { materialIndex?: number })?.materialIndex ?? 0] : mesh.material;
    pass.depthWrite = pass.colorWrite = !!source && writesSurface(source);
    if (!pass.depthWrite) return;
    pass.side = source.side;
    let pose = poses.get(mesh);
    if (!pose) {
      pose = { seen: false, modelView: new Matrix4() };
      poses.set(mesh, pose);
    }
    pose.seen = true;
    const instanced = mesh instanceof InstancedMesh;
    const moved = instanced && pose.version !== mesh.instanceMatrix.version;
    uniforms.hasHistory.value = !resetFrame && pose.geometry === geometry && (!instanced || pose.count === mesh.count);
    uniforms.instancesMoved.value = moved;
    uniforms.lastMatrices.value = uniforms.hasHistory.value && (moved || mesh instanceof SkinnedMesh) ? matrixTexture(pose) : null;
    uniforms.lastModelView.value = pose.modelView;
    if (mesh.morphTargetInfluences) {
      const weights = uniforms.hasHistory.value && pose.weights ? pose.weights : mesh.morphTargetInfluences;
      uniforms.lastWeights.value = weights;
      uniforms.lastBase.value = geometry.morphTargetsRelative ? 1 : 1 - weights.reduce((sum, weight) => sum + weight, 0);
    }
    // A 同时编码粗糙度与 4 位金属度，供反射读取。无历史时 B 为 0，首帧仍有表面信息。
    const pbr = source instanceof MeshStandardMaterial ? source : null;
    const cutout = source.alphaTest > 0 && (source instanceof MeshStandardMaterial || source instanceof MeshBasicMaterial) ? source : null;
    const shared = !!pbr?.roughnessMap && pbr.roughnessMap === pbr.metalnessMap;
    // 屏幕反射沿用彩色着色器的平均粗糙度比例，保留风摆批次在绘制前同步的雨天值。
    const roughness = pbr ? pbr.roughness * (surfaceRoughnessScales.get(pbr) ?? 1) : 1;
    uniforms.factors.value.set(source.opacity, cutout?.alphaTest ?? 0, roughness, pbr?.metalness ?? 0);
    uniforms.vertexAlpha.value = !!cutout?.vertexColors;
    uniforms.sharedMetallicRoughness.value = shared;
    uniforms.channels.value.set(
      bindMap(geometry, cutout?.map ?? null, uniforms.baseColorMap, uniforms.colorTransform.value),
      bindMap(geometry, cutout?.alphaMap ?? null, uniforms.maskMap, uniforms.alphaTransform.value),
      bindMap(geometry, pbr?.roughnessMap ?? null, uniforms.roughnessMap, uniforms.roughnessTransform.value),
      bindMap(geometry, shared ? null : pbr?.metalnessMap ?? null, uniforms.metalnessMap, uniforms.metalnessTransform.value),
    );
    pass.uniformsNeedUpdate = true;
  };

  const clearColor = new Color();
  const hidden: Object3D[] = [];
  function render(scene: Scene, camera: PerspectiveCamera, width: number, height: number, reset: boolean) {
    resetFrame = reset || target.width !== width || target.height !== height;
    target.setSize(width, height);
    uniforms.pixel.value.set(1 / width, 1 / height);
    const previous = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), level = renderer.getActiveMipmapLevel();
    const { background, overrideMaterial } = scene;
    const shadows = renderer.shadowMap.enabled, alpha = renderer.getClearAlpha(), autoClear = renderer.autoClear;
    renderer.getClearColor(clearColor);
    try {
      scene.traverseVisible(object => {
        if (object instanceof Mesh) {
          if (Array.isArray(object.material) ? object.material.some(writesSurface) : writesSurface(object.material)) return;
        } else if (!("isPoints" in object || "isLine" in object || "isSprite" in object)) return;
        hidden.push(object);
        object.visible = false;
      });
      scene.background = null;
      scene.overrideMaterial = pass;
      renderer.shadowMap.enabled = false;
      renderer.autoClear = true;
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    } finally {
      uniforms.baseColorMap.value = uniforms.maskMap.value = uniforms.roughnessMap.value = uniforms.metalnessMap.value = null;
      for (const object of hidden) object.visible = true;
      hidden.length = 0;
      scene.background = background;
      scene.overrideMaterial = overrideMaterial;
      renderer.shadowMap.enabled = shadows;
      renderer.autoClear = autoClear;
      renderer.setClearColor(clearColor, alpha);
      renderer.setRenderTarget(previous, face, level);
    }
    // 同一网格的多个材质分组共用前帧姿态，等所有组提交完才更新。
    uniforms.lastProjection.value.copy(camera.projectionMatrix);
    for (const [mesh, pose] of poses) {
      if (pose.seen) savePose(mesh, pose);
      else { pose.matrices?.dispose(); poses.delete(mesh); }
    }
    return target.texture;
  }

  function dispose() {
    for (const pose of poses.values()) pose.matrices?.dispose();
    poses.clear();
    target.dispose();
    pass.dispose();
  }
  return { render, dispose };
}
