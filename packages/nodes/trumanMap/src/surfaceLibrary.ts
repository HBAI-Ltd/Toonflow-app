import type { DataTexture } from "three";
import type { SurfaceKind } from "./surfaceKinds";
import { createSurfaceMaps, createSurfaceTexture, type SurfaceKey } from "./surfaceTextures";

const detailedSurfaces = new Set<SurfaceKey>([
  "wood", "timber", "bark", "stone", "paving", "brick", "plaster", "concrete", "tile", "clay", "earth", "asphalt", "leather", "fabric",
]);

export type SurfaceMaps = {
  relief: { value: DataTexture };
  color: { value: DataTexture };
  ready: { value: boolean };
};

export function createSurfaceLibrary(onChange: () => void) {
  const library = new Map<SurfaceKey, SurfaceMaps>();
  const pending: { maps: SurfaceMaps; generate: ReturnType<typeof createSurfaceMaps> }[] = [];
  let generation: Promise<void> | undefined;

  // 先显示低分辨率材质，再按行分批生成。串行处理各类材质，避免同时持有多份高度场。
  async function generateMaps() {
    while (pending.length) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      const until = performance.now() + 4;
      while (pending.length && performance.now() < until) {
        const { maps, generate } = pending[0]!;
        let result;
        try {
          result = generate.next();
        } catch (error) {
          pending.shift();
          console.warn("精细纹理生成失败，保留基础材质", error);
          continue;
        }
        if (!result.done) continue;
        pending.shift();
        const preview = maps.relief.value;
        maps.relief.value = result.value.relief;
        maps.color.value = result.value.color;
        maps.ready.value = true;
        preview.dispose();
        onChange();
      }
    }
  }

  function get(kind: SurfaceKind, key: SurfaceKey) {
    const loaded = library.get(key);
    if (loaded) return loaded;
    const detailed = detailedSurfaces.has(key);
    const preview = createSurfaceTexture(kind, detailed);
    const maps: SurfaceMaps = { relief: { value: preview }, color: { value: preview }, ready: { value: false } };
    library.set(key, maps);
    if (detailed) {
      pending.push({ maps, generate: createSurfaceMaps(key) });
      if (pending.length === 1) generation = generateMaps();
    }
    return maps;
  }

  function dispose() {
    pending.length = 0;
    for (const { relief, color } of library.values()) {
      relief.value.dispose();
      if (color.value !== relief.value) color.value.dispose();
    }
    library.clear();
  }
  return { get, dispose, ready: () => generation, preparing: () => pending.length > 0 };
}
