import { markMessages } from "@toonflow/i18n/vue";

type CloudProfile = {
  name: string;
  // 云底高度和厚度用天空的相对单位。厚度、频率和拉伸倍数取正数，频率越高，单个云块越小。
  altitude: number;
  depth: number;
  frequency: number;
  stretch: number;
  // 成团、波列和云顶铺展的权重。0 表示关闭对应形态。
  cells: number;
  waves: number;
  anvil: number;
  // 覆盖率控制空隙，光学厚度控制透光，暗度控制云底和场景的衰减。
  cover: number;
  opacity: number;
  darkness: number;
};

// 声明顺序用于面板。渲染按云底由低到高合成，存档和工具调用只使用稳定的 key。
const profiles = markMessages({
  clouds: { name: "多云", altitude: 3.3, depth: 0.12, frequency: 0.86, stretch: 1.3, cells: 0, waves: 0, anvil: 0, cover: 0.76, opacity: 5, darkness: 0 },
  volumetricClouds: { name: "体积云", altitude: 2.35, depth: 1.18, frequency: 1, stretch: 1, cells: 0, waves: 0, anvil: 0, cover: 0.5, opacity: 15, darkness: 0 },
  stormClouds: { name: "乌云", altitude: 1.65, depth: 0.76, frequency: 1, stretch: 1.1, cells: 0, waves: 0, anvil: 0, cover: 1, opacity: 17, darkness: 1 },
  cirrus: { name: "卷云", altitude: 6.4, depth: 0.04, frequency: 1.76, stretch: 4.85, cells: 0, waves: 0.12, anvil: 0, cover: 0.43, opacity: 1.68, darkness: 0 },
  cirrocumulus: { name: "卷积云", altitude: 6, depth: 0.02, frequency: 2.65, stretch: 1.24, cells: 0.94, waves: 0.68, anvil: 0, cover: 0.53, opacity: 4.2, darkness: 0 },
  cirrostratus: { name: "卷层云", altitude: 5.65, depth: 0.08, frequency: 0.8, stretch: 3.8, cells: 0, waves: 0.1, anvil: 0, cover: 1, opacity: 1.25, darkness: 0 },
  altocumulus: { name: "高积云", altitude: 4.25, depth: 0.21, frequency: 1.64, stretch: 1.1, cells: 0.78, waves: 0.28, anvil: 0, cover: 0.64, opacity: 6.2, darkness: 0.1 },
  altostratus: { name: "高层云", altitude: 3.9, depth: 0.35, frequency: 0.61, stretch: 2, cells: 0, waves: 0.06, anvil: 0, cover: 1, opacity: 5.8, darkness: 0.28 },
  nimbostratus: { name: "雨层云", altitude: 1.32, depth: 1.26, frequency: 0.55, stretch: 1.6, cells: 0, waves: 0, anvil: 0, cover: 1, opacity: 22, darkness: 0.84 },
  stratus: { name: "层云", altitude: 1.1, depth: 0.25, frequency: 0.86, stretch: 2.8, cells: 0, waves: 0.15, anvil: 0, cover: 1, opacity: 8, darkness: 0.22 },
  stratocumulus: { name: "层积云", altitude: 1.85, depth: 0.48, frequency: 1.45, stretch: 1.6, cells: 0.6, waves: 0.45, anvil: 0, cover: 0.85, opacity: 12, darkness: 0.31 },
  cumulus: { name: "积云", altitude: 1.95, depth: 1.62, frequency: 0.83, stretch: 1, cells: 0.34, waves: 0, anvil: 0, cover: 0.36, opacity: 20, darkness: 0.03 },
  cumulonimbus: { name: "积雨云", altitude: 1.52, depth: 3.2, frequency: 0.53, stretch: 1, cells: 0.26, waves: 0, anvil: 1, cover: 0.43, opacity: 29, darkness: 0.68 },
} as const satisfies Record<string, CloudProfile>);

export type CloudLayerKey = keyof typeof profiles;
export const cloudLayerKeys = Object.keys(profiles) as CloudLayerKey[];
export const cloudProfiles = cloudLayerKeys.map(key => ({ key, ...profiles[key] }));
