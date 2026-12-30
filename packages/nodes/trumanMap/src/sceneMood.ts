import { markMessages } from "@toonflow/i18n/vue";
import type { SceneDocument, SceneLighting, SceneObject, SceneTime, SceneWeather } from "./sceneDocument";
import { getWeatherCondition, type WeatherLayerKey, weatherLayerKeys } from "./weatherModel";
import { coveragePrefix, scriptHeading } from "./shotCoverage";
import { getSunTimes } from "./worldTime";

export const defaultWeather: SceneWeather = { condition: "clear", timeOfDay: "day", intensity: 0.6, wind: 0.25, windDirection: 45 };

// ACT: 光线氛围一键设好时间、天气和光照，一次提交可撤销，之后仍可在滑杆上细调。
// 夜戏按影视“月光夜景”布光：冷蓝主光当月光、提高环境补光和曝光，暗而看得清，不是一片黑。
export type MoodPreset = { name: string; title: string; hour: number; hoursBeforeSunset?: number; layers: Partial<Record<WeatherLayerKey, number>>; intensity?: number; lighting?: SceneLighting; indoor?: boolean };
const moonlight: SceneLighting = { sunIntensity: 1.4, sunAzimuth: 200, sunElevation: 35, sunColor: "#a9bdf0", ambientIntensity: 0.9, ambientColor: "#7f93c9", skyIntensity: 0.6, exposure: 1.5, weatherInfluence: 1 };
export const moodPresets: MoodPreset[] = markMessages([
  { name: "日戏", title: "上午10点、晴、自然光", hour: 10, layers: {} },
  { name: "黄昏", title: "日落前的暖光", hour: 18.17, hoursBeforeSunset: 0.48, layers: {} },
  { name: "火烧云", title: "日落前十分钟，霞光照亮体积云", hour: 18.17, hoursBeforeSunset: 10 / 60, layers: { clouds: 0.5, volumetricClouds: 1 }, intensity: 0.7 },
  { name: "夜戏", title: "晚上21点月光夜景：冷蓝月光加补光，暗而看得清", hour: 21, layers: {}, lighting: moonlight },
  { name: "阴天", title: "午后13点浓云、柔光", hour: 13, layers: { clouds: 0.85 }, lighting: { sunIntensity: 1.85, sunAzimuth: 145, sunElevation: 48, sunColor: "#fff3e8", ambientColor: "#d6dfea", ambientIntensity: 0.55, skyIntensity: 1.65, exposure: 1.12, weatherInfluence: 0.7 } },
  { name: "雨夜", title: "晚上21点下雨、云层，月光补光", hour: 21, layers: { clouds: 0.8, rain: 0.7 }, lighting: moonlight },
]);
// ACT: 三面景片常为运镜敞开顶面，只认明确标记的内景、独立屋顶，或同时具备地板和三面高墙的模型。
export function isIndoorSet({ asset }: SceneObject) {
  if (asset.tags?.includes("内景") || (asset.tags?.[0] === "referenceRoom" && asset.tags[1] === "roof")) return true;
  const parts = asset.model?.parts;
  return !!parts?.some(p => /地坪|地板|地面|楼板|水泥地|floor/i.test(p.name) && Math.min(p.scale.x, p.scale.z) >= 2)
    && parts.filter(p => /墙|wall/i.test(p.name) && p.scale.y >= 2).length >= 3;
}

/** 套用氛围预设后的时间和天气（界面氛围按钮、按场次标题自动切换共用）。 */
export function moodPatch(document: SceneDocument, mood: MoodPreset, clock: SceneTime, paused = clock.paused) {
  const layers = Object.fromEntries(weatherLayerKeys.map(key => [key, mood.layers[key] ?? 0])) as NonNullable<SceneWeather["layers"]>;
  if (mood.indoor && layers.rain && !document.objects.some(object => object.visible && isIndoorSet(object))) layers.rain = 0;
  const condition = layers.rain ? "rain" : getWeatherCondition(layers);
  const { lighting: _lighting, ...current } = { ...defaultWeather, ...document.weather };
  if (mood.intensity !== undefined) current.intensity = mood.intensity;
  // 用场景日期和经纬度计算当地日落，极昼极夜沿用预设时刻。
  const time = { ...clock, hour: mood.hour, paused };
  if (mood.hoursBeforeSunset !== undefined) {
    const { sunset } = getSunTimes(clock);
    if (sunset !== null) time.hour = (sunset + 24 - mood.hoursBeforeSunset) % 24;
  }
  return { time, weather: { ...current, layers, condition, ...(mood.lighting ? { lighting: { ...mood.lighting } } : {}) } };
}

/**
 * ACT: 剧本场次标题里的日夜（“第3场 客厅 夜 内”“EXT. STREET - NIGHT”）：和场景当前时间对不上时换成对应氛围（夜/雨夜/黄昏/日戏）；
 * 只看前三行里不带冒号的标题行，没写就不动。
 */
export function moodFromHeading(script: string, hour?: number): MoodPreset | undefined {
  const heading = script.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 3).find(line => (!/[：:]/.test(line) || /^(场景|场次)/.test(line)) && /场景|场次|第.{1,4}[场幕集]|内景|外景|INT\.|EXT\.|(^|[\s·\-—])(日|夜|晨|昏|黄昏|傍晚|清晨|凌晨|深夜|白天|DAY|NIGHT|DUSK)([\s·\-—]|$)/i.test(line));
  if (!heading) return;
  const indoor = /(?:^INT\.|内景|(?:^|[\s·\-—/／])内(?:$|[\s·\-—/／]))/i.test(heading);
  if (indoor && /夜|凌晨|NIGHT/i.test(heading)) {
    if (/正房|农舍|堂屋/.test(heading)) return { name: "灯下", title: "夜间暖灯", hour: 20, indoor: true, layers: {},
      lighting: { ...moonlight, ambientIntensity: 1.26, ambientColor: "#ffdcad", exposure: 1.28, sunColor: "#ffd398", weatherInfluence: 0.25 } };
    const rain = /雨|RAIN/i.test(heading);
    return { name: rain ? "室内雨夜" : "室内夜戏", title: "夜间室内补光", hour: 21, indoor: true, layers: rain ? { clouds: 0.75, rain: 0.65 } : {},
      lighting: { ...moonlight, ambientIntensity: 1.25, ambientColor: "#a8bbe0", exposure: 1.48, weatherInfluence: 0.32 } };
  }
  const now = hour === undefined ? undefined : hour < 5 || hour >= 19.5 ? "night" : hour >= 17.5 ? "dusk" : "day";
  const named = (name: string) => moodPresets.find(mood => mood.name === name);
  if (/夜|凌晨|NIGHT/i.test(heading)) return /雨/.test(heading) ? named("雨夜") : now === "night" ? undefined : named("夜戏");
  if (/黄昏|傍晚|日落|昏|DUSK/i.test(heading)) return named("黄昏");
  if (/雨/.test(heading)) return indoor ? named("阴天") : {
    name: "雨天", title: "白天下雨", hour: 13, layers: { clouds: 0.92, rain: 0.95 },
    lighting: { sunIntensity: 1.7, sunAzimuth: 145, sunElevation: 40, sunColor: "#d4deee", ambientColor: "#98b0c8", ambientIntensity: 0.52, skyIntensity: 1.65, exposure: 1.03, weatherInfluence: 1 },
  };
  if (/阴/.test(heading)) return named("阴天");
  if (/日|白天|上午|下午|清晨|晨|DAY/i.test(heading)) return now === "day" ? undefined : named("日戏");
}

// 成片拖动、回放、导出共用场标的绝对切点。开场使用编辑器当前设置，后续只在氛围变化时切换。
export function filmMoods(document: SceneDocument) {
  const headings = (document.cameras ?? []).filter(camera => camera.name.startsWith(coveragePrefix))
    .flatMap(camera => camera.shots ?? []).map(shot => ({ start: shot.start, note: shot.sceneHeading ?? shot.note }))
    .filter(shot => shot.note && scriptHeading(shot.note)).sort((a, b) => a.start - b.start);
  const changes: { start: number; mood: MoodPreset }[] = [];
  let previous = headings[0]?.note ? moodFromHeading(headings[0].note) : undefined;
  for (const heading of headings.slice(1)) {
    const mood = moodFromHeading(heading.note!);
    if (!mood || mood.name === previous?.name) continue;
    changes.push({ start: heading.start, mood });
    previous = mood;
  }
  return changes;
}
