import {
  Box3, Frustum, Group, LinearMipmapLinearFilter, Matrix4, ShaderMaterial, Vector3,
  type Mesh, type Object3D, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer,
} from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

export type WaterReflectionUniforms = {
  waterMirror: { value: Texture | null };
  waterProjection: { value: Matrix4 };
  waterHeight: { value: number };
  waterMirrorStrength: { value: number };
  waterRipples: { value: number };
};

export function createWaterReflection(renderer: WebGLRenderer, overlays: Object3D[]) {
  const uniforms: WaterReflectionUniforms = {
    waterMirror: { value: null }, waterProjection: { value: new Matrix4() },
    waterHeight: { value: 0 }, waterMirrorStrength: { value: 0 }, waterRipples: { value: 0 },
  };
  const bounds = new Box3(), size = new Vector3(), frustum = new Frustum();
  const matrix = new Matrix4(), group = new Group();
  let mirror: Reflector | undefined;

  // ACT: 每个视角只为占画面较大的主水位多画一次。异高水面、斜坡和出屏边缘由材质回落到环境反射。
  function mainLevel(water: Mesh[], camera: PerspectiveCamera) {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let best = 0, height: number | undefined;
    for (const mesh of water) {
      mesh.updateWorldMatrix(true, false);
      bounds.setFromObject(mesh);
      if (bounds.isEmpty() || !frustum.intersectsBox(bounds)) continue;
      const y = mesh.name === "terrainWater" ? (bounds.min.y + bounds.max.y) / 2 : bounds.max.y;
      if (camera.position.y <= y + 0.015) continue;
      bounds.getSize(size);
      const score = size.x * size.z / (1 + bounds.distanceToPoint(camera.position) ** 2);
      if (score > best) { best = score; height = y; }
    }
    return height;
  }

  function render(scene: Scene, camera: PerspectiveCamera, water: Mesh[], strength: number, width: number, height: number) {
    uniforms.waterMirrorStrength.value = 0;
    uniforms.waterMirror.value = null;
    if (!strength || !water.length) return;
    const level = mainLevel(water, camera);
    if (level === undefined) return;
    if (!mirror) {
      mirror = new Reflector(undefined, { multisample: 0, clipBias: 0.0001 });
      mirror.rotation.x = -Math.PI / 2;
      const texture = mirror.getRenderTarget().texture;
      texture.generateMipmaps = true;
      texture.minFilter = LinearMipmapLinearFilter;
    }
    if (!(mirror.material instanceof ShaderMaterial)) return;
    const target = mirror.getRenderTarget();
    const scale = Math.min(0.75, 1280 / Math.max(width, height));
    target.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    mirror.position.y = level;
    mirror.updateMatrixWorld();
    const hidden = [...water, ...overlays, ...scene.children.filter(child => child instanceof Reflector)].filter(item => item.visible);
    const previous = renderer.getRenderTarget(), xr = renderer.xr.enabled, autoUpdate = renderer.shadowMap.autoUpdate;
    try {
      for (const mesh of hidden) mesh.visible = false;
      // 只复用 Three 的镜像相机与斜裁剪，不往场景添加平面。由原水体的真实岸线和波纹采样倒影。
      mirror.onBeforeRender(renderer, scene, camera, mirror.geometry, mirror.material, group);
      uniforms.waterProjection.value.copy(mirror.material.uniforms.textureMatrix.value).multiply(matrix.copy(mirror.matrixWorld).invert());
      uniforms.waterMirror.value = target.texture;
      uniforms.waterHeight.value = level;
      uniforms.waterMirrorStrength.value = strength / 100;
    } finally {
      for (const mesh of hidden) mesh.visible = true;
      renderer.xr.enabled = xr;
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.setRenderTarget(previous);
    }
  }

  function dispose() {
    mirror?.geometry.dispose();
    mirror?.dispose();
    mirror = undefined;
    uniforms.waterMirror.value = null;
    uniforms.waterMirrorStrength.value = 0;
  }
  return { uniforms, render, dispose };
}
