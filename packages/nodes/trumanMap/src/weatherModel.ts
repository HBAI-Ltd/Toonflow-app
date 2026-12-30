import { markMessages } from "@toonflow/i18n/vue";
import { cloudProfiles } from "./cloudProfiles";
import type { SceneWeather, SceneWeatherLayers } from "./sceneDocument";

export const weatherLayerOptions = markMessages([
  ...cloudProfiles.map(({ key, name }) => ({ key, name, condition: "cloudy", group: "clouds", strengthLabel: key === "clouds" ? "云量" : name } as const)),
  { key: "rain", condition: "rain", group: "precipitation", name: "降雨", strengthLabel: "雨量" },
  { key: "snow", condition: "snow", group: "precipitation", name: "降雪", strengthLabel: "雪量" },
  { key: "fog", condition: "fog", group: "precipitation", name: "浓雾", strengthLabel: "雾量" },
  { key: "hail", condition: "rain", group: "precipitation", name: "冰雹", strengthLabel: "冰雹" },
  { key: "thunder", condition: "cloudy", group: "precipitation", name: "雷电", strengthLabel: "雷电" },
  { key: "dust", condition: "fog", group: "extreme", name: "扬尘", strengthLabel: "扬尘" },
  { key: "sandstorm", condition: "fog", group: "extreme", name: "沙尘暴", strengthLabel: "沙尘暴" },
  { key: "haze", condition: "fog", group: "extreme", name: "霾", strengthLabel: "霾" },
  { key: "blizzard", condition: "snow", group: "extreme", name: "暴风雪", strengthLabel: "暴风雪" },
  { key: "aurora", condition: "clear", group: "sky", name: "极光", strengthLabel: "极光" },
  { key: "rainbow", condition: "clear", group: "sky", name: "彩虹", strengthLabel: "彩虹" },
  { key: "meteors", condition: "clear", group: "sky", name: "流星", strengthLabel: "流星" },
] as const);
export type WeatherLayerKey = typeof weatherLayerOptions[number]["key"];
export const weatherLayerKeys = weatherLayerOptions.map(layer => layer.key);
export const weatherLayerDescription = weatherLayerOptions.map(layer => layer.key + layer.name).join("、");

export function getWeatherCondition(layers: SceneWeatherLayers): SceneWeather["condition"] {
  return weatherLayerOptions.find(layer => (layers[layer.key] ?? 0) > 0)?.condition ?? "clear";
}

function unit(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

export function getWeatherLayers(weather?: SceneWeather): Record<WeatherLayerKey, number> {
  const layers: Partial<Record<WeatherLayerKey, number>> = weather?.layers ?? {
    clouds: Number(weather?.condition === "cloudy"), rain: Number(weather?.condition === "rain"),
    snow: Number(weather?.condition === "snow"), fog: Number(weather?.condition === "fog"),
  };
  return Object.fromEntries(weatherLayerKeys.map(key => [key, unit(layers[key])])) as Record<WeatherLayerKey, number>;
}

export function getWeatherStrengths(weather?: SceneWeather): Record<WeatherLayerKey, number> {
  const layers = getWeatherLayers(weather);
  const intensity = unit(weather?.intensity);
  for (const key of weatherLayerKeys) layers[key] *= intensity;
  return layers;
}
