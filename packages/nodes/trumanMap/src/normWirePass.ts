import { Color, EdgesGeometry, InstancedMesh, LineBasicMaterial, LineSegments, Material, Mesh, MeshNormalMaterial, MeshPhysicalMaterial, NoToneMapping, SkinnedMesh } from "three";
import type { BufferGeometry, Camera, Object3D, Scene, Side, WebGLRenderer } from "three";

export type CaptureOptions = {
  renderMode?: "clay" | "normwire";
  whiteWireTargets?: string[];
  exactSize?: { width: number; height: number };
};

/** 只在同步绘制期间改场景。缓存的几何和线段归一次截图或一批截图所有。 */
export class NormWireController {
  private readonly background = new Color("#000000");
  private readonly normalMaterials = new Map<Side, MeshNormalMaterial>();
  private readonly invisibleMaterial = Object.assign(new Material(), { visible: false });
  private readonly blackWire = new LineBasicMaterial({ color: 0x000000 });
  private readonly whiteWire = new LineBasicMaterial({ color: 0xffffff, depthTest: true });
  private readonly edges = new WeakMap<BufferGeometry, EdgesGeometry>();
  private readonly geometries = new Set<EdgesGeometry>();
  private readonly lines = new WeakMap<Mesh, LineSegments>();

  constructor(
    private readonly renderer: Pick<WebGLRenderer, "toneMapping" | "shadowMap" | "render">,
    private readonly scene: Scene,
    private readonly objectRoot: Object3D,
    private readonly hidden: readonly Object3D[],
  ) {}

  private getNormalMaterial(source: Material) {
    if (!source.visible || source.transparent || source.opacity < 1 || (source instanceof MeshPhysicalMaterial && source.transmission > 0)) return this.invisibleMaterial;
    let material = this.normalMaterials.get(source.side);
    if (!material) {
      material = new MeshNormalMaterial({ side: source.side, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      this.normalMaterials.set(source.side, material);
    }
    return material;
  }

  private getWire(mesh: Mesh, white: boolean) {
    let geometry = this.edges.get(mesh.geometry);
    if (!geometry) {
      geometry = new EdgesGeometry(mesh.geometry, 35);
      this.edges.set(mesh.geometry, geometry);
      this.geometries.add(geometry);
    }
    const material = white ? this.whiteWire : this.blackWire;
    let line = this.lines.get(mesh);
    if (!line || line.geometry !== geometry) {
      line = new LineSegments(geometry, material);
      this.lines.set(mesh, line);
    }
    line.material = material;
    line.layers.mask = mesh.layers.mask;
    line.renderOrder = Math.max(2, mesh.renderOrder);
    return line;
  }

  render(camera: Camera, surfaces: readonly Object3D[] = [], whiteWireTargets: readonly string[] = []) {
    const { renderer, scene } = this;
    const { toneMapping } = renderer;
    const shadows = renderer.shadowMap.enabled;
    const { fog, background } = scene;
    const visibility = this.hidden.map(object => object.visible);
    const materials: { mesh: Mesh; original: Mesh["material"]; wire?: LineSegments }[] = [];
    const targets = new Set(whiteWireTargets);
    const visit = (object: Object3D, outlines: boolean, white = false) => {
      if (!object.visible) return;
      let change: (typeof materials)[number] | undefined;
      if (object instanceof Mesh) {
        const original = object.material;
        object.material = Array.isArray(original) ? original.map(material => this.getNormalMaterial(material)) : this.getNormalMaterial(original);
        change = { mesh: object, original };
        materials.push(change);
      }
      for (const child of object.children) visit(child, outlines, white);
      // ACT: 整网格描边无法跟随骨骼、实例变换或透明面分组。这些网格只画法线，支持描边时需按渲染后的几何或材质分组提取边。
      if (change && outlines && !(object instanceof InstancedMesh) && !(object instanceof SkinnedMesh)
        && (Array.isArray(change.mesh.material) ? change.mesh.material.every(material => material.visible) : change.mesh.material.visible)) {
        change.wire = this.getWire(change.mesh, white);
        change.mesh.add(change.wire);
      }
    };

    try {
      renderer.toneMapping = NoToneMapping;
      renderer.shadowMap.enabled = false;
      scene.fog = null;
      scene.background = this.background;
      for (const object of this.hidden) object.visible = false;
      if (this.objectRoot.visible) {
        for (const object of this.objectRoot.children) {
          const white = targets.has(object.userData.sceneObjectId) || targets.has(object.userData.sceneObjectName ?? object.name);
          visit(object, true, white);
        }
      }
      for (const surface of surfaces) visit(surface, false);
      renderer.render(scene, camera);
    } finally {
      for (const { mesh, original, wire } of materials) {
        mesh.material = original;
        if (wire) mesh.remove(wire);
      }
      this.hidden.forEach((object, index) => { object.visible = visibility[index]!; });
      scene.fog = fog;
      scene.background = background;
      renderer.shadowMap.enabled = shadows;
      renderer.toneMapping = toneMapping;
    }
  }

  dispose() {
    for (const geometry of this.geometries) geometry.dispose();
    this.geometries.clear();
    for (const material of this.normalMaterials.values()) material.dispose();
    this.invisibleMaterial.dispose();
    this.blackWire.dispose();
    this.whiteWire.dispose();
  }
}
