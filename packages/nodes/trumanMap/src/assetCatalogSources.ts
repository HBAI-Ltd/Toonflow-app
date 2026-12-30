import { themedAssets } from "./themedAssets";
import { industrialStyleAssets } from "./industrialStyleAssets";
import { wastelandAssets } from "./wastelandAssets";
import { getAssetItemType } from "./assetMetadata";
import { refineSourceModel } from "./masterArchitecture/legacyBuildings";
import { refineObject } from "./objectDetails";
import type { SceneAsset } from "./sceneDocument";

// 新题材在独立模块定义，仅在此注册；目录构建不创建 Three.js 几何。
export const assetPacks = [themedAssets, industrialStyleAssets, wastelandAssets];
// 手写原型在登记时细化，所有状态和款式从同一份原型派生。
function refined(asset: SceneAsset): SceneAsset {
  if (!asset.model) return asset;
  const model = getAssetItemType(asset) === "建筑" ? refineSourceModel(asset.model, asset.theme, asset.name) : refineObject(asset, asset.model);
  return model === asset.model ? asset : { ...asset, model };
}
export const sourceAssets = assetPacks.flat().map(refined);
export const sourceAssetsById = new Map(sourceAssets.map(asset => [asset.id, asset]));
if (sourceAssetsById.size !== sourceAssets.length || sourceAssets.some(asset => !asset.model)) throw new Error("内置素材源须有独立 ID 和模型定义");
