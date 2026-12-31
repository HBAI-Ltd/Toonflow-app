import { getAssetItemType } from "./assetMetadata";
import { refineFacility } from "./facilityDetails";
import { refineFurniture } from "./furnitureDetails";
import type { ModelDefinition } from "./modelGeometry";
import { refineNature } from "./natureDetails";
import type { SceneAsset } from "./sceneDocument";
import { refineVehicles } from "./vehicleDetails";

// 手写素材、蓝图和派生款式在生成原型时只加工一次，导入的 GLB 和用户编辑过的模型不经过此入口。
export function refineObject(asset: SceneAsset, model: ModelDefinition) {
  const type = getAssetItemType(asset);
  switch (type) {
    case "交通": return refineVehicles(model, asset.id);
    case "家具": return refineFurniture(model, asset.id);
    case "设施": return refineFacility(model);
    case "植物":
    case "动物": return refineNature(model, asset.id, type);
    default: return model;
  }
}
