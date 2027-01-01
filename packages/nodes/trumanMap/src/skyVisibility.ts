import {
  Color, DoubleSide, HalfFloatType, Mesh, MeshDepthMaterial, OrthographicCamera, RedFormat, Vector3, WebGLRenderTarget,
  type Material, type Object3D, type Scene, type Texture, type WebGLProgramParametersWithUniforms, type WebGLRenderer,
} from "three";
import { untexturedPeople } from "./surfaceKinds";

const span = 96;
const depth = 192;

function occluder(material: Material) {
  return material.visible && material.depthWrite && material.allowOverride && !material.transparent
    && !material.alphaTest && !untexturedPeople.has(material);
}

// ACT: 用最高层实体近似周围天际线。半径 48 米，边缘过渡回天空探针。桥下和多层室内无法区分每一层净高。
export function createSkyVisibility(renderer: WebGLRenderer) {
  const camera = new OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0, depth);
  camera.rotation.x = -Math.PI / 2;
  const material = new MeshDepthMaterial({ side: DoubleSide });
  const color = new Color();
  const excluded = new Map<Object3D, number>();
  const skyHeight = { value: null as Texture | null };
  const skyOrigin = { value: new Vector3() };
  const skyAmount = { value: 0 };
  let target: WebGLRenderTarget | undefined;

  function update(scene: Scene, focus: Vector3, amount: number) {
    const refresh = !skyAmount.value || renderer.shadowMap.needsUpdate;
    skyAmount.value = amount;
    if (!amount || !refresh) return;
    // 跟随太阳阴影更新，不随观察角度旋转。固定世界网格，避免平移时遮蔽抖动。
    const center = skyOrigin.value.copy(focus).multiplyScalar(1 / 6).round().multiplyScalar(6);
    camera.position.copy(center);
    camera.position.y += depth / 2;
    target ??= new WebGLRenderTarget(512, 512, { type: HalfFloatType, format: RedFormat });
    const previous = renderer.getRenderTarget(), alpha = renderer.getClearAlpha();
    const autoClear = renderer.autoClear, shadows = renderer.shadowMap.enabled;
    const background = scene.background, override = scene.overrideMaterial;
    renderer.getClearColor(color);
    try {
      scene.traverseVisible(object => {
        if (object instanceof Mesh && object.castShadow && (Array.isArray(object.material)
          ? object.material.every(occluder) : occluder(object.material))) return;
        // 层掩码只影响本对象，组内的可投影子件仍能参与绘制。
        excluded.set(object, object.layers.mask);
        object.layers.mask = 0;
      });
      scene.overrideMaterial = material;
      scene.background = null;
      renderer.autoClear = true;
      renderer.shadowMap.enabled = false;
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      skyHeight.value = target.texture;
    } finally {
      renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear;
      renderer.shadowMap.enabled = shadows;
      renderer.setClearColor(color, alpha);
      scene.overrideMaterial = override;
      scene.background = background;
      for (const [object, mask] of excluded) object.layers.mask = mask;
      excluded.clear();
    }
  }

  function attach(shader: WebGLProgramParametersWithUniforms) {
    Object.assign(shader.uniforms, { skyHeight, skyOrigin, skyAmount });
    shader.fragmentShader = /* glsl */ `
      uniform sampler2D skyHeight;
      uniform vec3 skyOrigin;
      uniform float skyAmount;
      float coveredSky(vec2 uv, float y, vec2 offset, vec3 n) {
        vec2 delta = offset + n.xz * 0.22;
        float height = (texture2D(skyHeight, uv + delta * vec2(1.0, -1.0) / ${span}.0).r - 0.5) * ${depth}.0 - y;
        // 排除背面方向和地面自身的坡度。
        float facing = dot(n, vec3(delta.x, height, delta.y));
        return smoothstep(0.1, 0.65, facing) * smoothstep(0.18, 0.6 + 1.35 * length(delta), height);
      }
    ` + shader.fragmentShader.replace("#include <aomap_fragment>", /* glsl */ `
      #include <aomap_fragment>
      if (skyAmount > 0.0) {
        mat3 toWorld = transpose(mat3(viewMatrix));
        vec3 p = cameraPosition - toWorld * vViewPosition - skyOrigin;
        vec2 uv = p.xz * vec2(1.0, -1.0) / ${span}.0 + 0.5;
        float fade = 1.0 - smoothstep(0.35, 0.48, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
        if (fade > 0.0) {
          vec3 n = toWorld * nonPerturbedNormal;
          float shelter = coveredSky(uv, p.y, vec2(0.0), n) * 2.0;
          vec2 ray = vec2(0.91, 0.41);
          for (int i = 0; i < 8; i++) {
            shelter += coveredSky(uv, p.y, ray * (0.55 + float(i) * 0.46), n);
            ray = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * ray;
          }
          float visibility = 1.0 - shelter * 0.065 * fade * skyAmount;
          reflectedLight.indirectDiffuse *= visibility;
          reflectedLight.indirectSpecular *= visibility;
        }
      }
    `);
  }

  function dispose() {
    material.dispose();
    target?.dispose();
  }
  return { update, attach, dispose };
}
