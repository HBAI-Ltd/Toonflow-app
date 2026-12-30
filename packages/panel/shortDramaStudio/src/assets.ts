import type { PanelAi } from "@toonflow/panel-scaffold/runtime";
import { hasMention } from "./mentions";
import { imageModelHint, modelTool, type Episode, type ImageSlot, type StudioContext } from "./studioTypes";
import type { Screenshot } from "./video";

export type AssetTab = "characters" | "scenes" | "props";
export type AssetImage = { path: string; mimeType: string };
type Voice = { voice?: string; audioPath?: string; audioMimeType?: string };
export type Asset = Voice & Partial<AssetImage> & {
  id: number;
  kind: "outfit" | "scene" | "prop";
  name: string;
  description: string;
  appearances?: string[];
  prompt?: string;
  reference?: AssetImage;
  imageTaskId?: string;
  imageError?: string;
};
export type Character = Voice & { name: string; description: string; outfits: Asset[]; rootId?: number };
export const assetFolders = { outfit: "characters", scene: "scenes", prop: "props" } as const;
export type AssetPool = {
  toonflowShortDramaAssets: true;
  version: 1;
  projectId: string;
  characters: Character[];
  scenes: Asset[];
  props: Asset[];
  screenshots: Screenshot[];
  imageHistory: (AssetImage & { assetId: number; createdAt: number; prompt?: string })[];
  maxAssetId?: number;
  extraction?: { episodeId: string; hash: string; done: AssetTab[] }[];
};

const tabs: AssetTab[] = ["characters", "scenes", "props"];
const labels = { characters: "人物", scenes: "场景", props: "道具" };

function validText(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

function validPath(value: unknown) {
  return validText(value) && value.startsWith("assets/") && !/[\\:\u0000-\u001f]/.test(value)
    && value.split("/").every(part => part && part !== "." && part !== "..");
}

export function isAssetImage(image?: Partial<AssetImage>): image is AssetImage {
  return !!image && validPath(image.path) && validText(image.mimeType) && /^image\/[\w.+-]+$/.test(image.mimeType);
}

function validId(id: number) {
  return Number.isSafeInteger(id) && id > 0;
}

export function validateAssets(pool: AssetPool) {
  const ids = new Set<number>();
  const tasks = new Set<string>();
  function checkGroup(group: Asset[], kind: Asset["kind"]) {
    const names = new Set<string>();
    for (const asset of group) {
      if (!asset || !validId(asset.id) || ids.has(asset.id) || asset.kind !== kind
        || !validText(asset.name) || names.has(asset.name.trim()) || typeof asset.description !== "string"
        || (asset.appearances !== undefined && (!Array.isArray(asset.appearances) || !asset.appearances.every(validText)))
        || (asset.prompt !== undefined && typeof asset.prompt !== "string")
        || (asset.imageError !== undefined && typeof asset.imageError !== "string")
        || (asset.imageTaskId !== undefined && (!validText(asset.imageTaskId) || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(asset.imageTaskId) || tasks.has(asset.imageTaskId)))
        || (asset.reference !== undefined && !isAssetImage(asset.reference))
        || ((asset.path !== undefined || asset.mimeType !== undefined) && !isAssetImage(asset))) {
        throw new Error("资产池中存在无效或重复的资产，请检查 assetPool.json");
      }
      ids.add(asset.id);
      names.add(asset.name.trim());
      if (asset.imageTaskId) tasks.add(asset.imageTaskId);
    }
  }
  const roles = new Set<string>();
  for (const role of pool.characters) {
    if (!role || !validText(role.name) || roles.has(role.name.trim()) || typeof role.description !== "string"
      || !Array.isArray(role.outfits) || (role.voice !== undefined && typeof role.voice !== "string")
      || ((role.audioPath !== undefined || role.audioMimeType !== undefined)
        && (!validPath(role.audioPath) || !validText(role.audioMimeType) || !role.audioMimeType.startsWith("audio/")))) {
      throw new Error("资产池中存在无效或重复的人物");
    }
    roles.add(role.name.trim());
    checkGroup(role.outfits, "outfit");
    if (role.outfits.length ? !role.outfits.some(item => item.id === role.rootId) : role.rootId !== undefined) {
      throw new Error(`人物“${role.name}”的主造型不存在`);
    }
  }
  checkGroup(pool.scenes, "scene");
  checkGroup(pool.props, "prop");
  for (const image of pool.imageHistory) {
    if (!isAssetImage(image) || !validId(image.assetId) || !Number.isSafeInteger(image.createdAt)
      || (image.prompt !== undefined && typeof image.prompt !== "string")) throw new Error("资产图片历史记录无效");
  }
  if (pool.maxAssetId !== undefined && !validId(pool.maxAssetId)) throw new Error("资产编号无效");
  if (pool.extraction !== undefined && (!Array.isArray(pool.extraction) || pool.extraction.some(progress =>
    !progress || !validText(progress.episodeId) || !validText(progress.hash)
    || !Array.isArray(progress.done) || !progress.done.every(tab => tabs.includes(tab))))) throw new Error("资产提取进度无效");
}

// 内部编辑操作持有原始造型，给分镜、视频提供的视图则带上角色卡和所有造型共用的声音。
export function assetEntries(pool: AssetPool) {
  return [
    ...pool.characters.flatMap(role => role.outfits.map(asset => ({ asset, role }))),
    ...[...pool.scenes, ...pool.props].map(asset => ({ asset, role: undefined })),
  ];
}

export function allAssets(pool: AssetPool): Asset[] {
  return assetEntries(pool).map(({ asset, role }) => role ? {
    ...asset,
    name: `${role.name}-${asset.name}`,
    description: [role.description, asset.description].filter(Boolean).join("\n"),
    voice: role.voice,
    audioPath: role.audioPath,
    audioMimeType: role.audioMimeType,
  } : asset);
}

export function episodeAssets(pool: AssetPool, episode: Episode) {
  const byId = new Map(allAssets(pool).map(asset => [asset.id, asset]));
  return episode.assetIds.flatMap(id => byId.get(id) ?? []);
}

export function nextAssetId(pool: AssetPool) {
  let id = pool.maxAssetId ?? 0;
  for (const { asset } of assetEntries(pool)) id = Math.max(id, asset.id);
  for (const image of pool.imageHistory) id = Math.max(id, image.assetId);
  if (!validId(id + 1)) throw new Error("资产编号已超出范围");
  return id + 1;
}

const textField = { type: "string", minLength: 1 };
const nameField = { ...textField, pattern: "^[^\\r\\n]+$" };

function readField(value: unknown) {
  if (!validText(value)) throw new Error("资产名称或描述不能为空");
  return value.trim();
}

function collectRoles(ctx: StudioContext, draft: AssetPool, script: string, order: Episode[], episode: Episode) {
  const roles = draft.characters;
  const index = roles.map(role => `${role.name}：\n${role.outfits.map(item => `  - ${item.name}：${item.description}`).join("\n")}`).join("\n");
  const getRole = (name: unknown) => roles.find(role => role.name === readField(name));
  return ctx.generate("extractRole", `【已登记角色】\n${index || "无"}\n\n【本集剧本】\n${script}`, [
    modelTool("getRole", "取回人物原卡和已登记造型", { name: nameField }, ({ name }) => {
      const role = getRole(name);
      if (!role) return "人物尚未登记";
      return { name: role.name, description: role.description, variants: role.outfits.map(item => ({
        outfitName: item.name, outfit: item.description,
        bindEpisodes: order.flatMap((ep, index) => item.appearances?.includes(ep.id) || ep.assetIds.includes(item.id) ? [index + 1] : []),
      })) };
    }),
    modelTool("upsertRole", "登记或完整更新人物的身份、个性、简介", { name: nameField, description: textField }, args => {
      const name = readField(args.name);
      const description = readField(args.description);
      const role = getRole(name);
      if (role) role.description = description;
      else roles.push({ name, description, outfits: [] });
      return `已保存人物“${name}”`;
    }),
    modelTool("addOutfit", "为已登记人物添加造型，同名造型只追加出现集号", {
      name: nameField, outfitName: nameField, outfit: textField,
      bindEpisodes: { type: "array", items: { type: "integer", minimum: 1, maximum: order.length }, minItems: 1 },
    }, args => {
      const role = getRole(args.name);
      if (!role) throw new Error("请先调用 upsertRole 登记人物");
      const name = readField(args.outfitName);
      const description = readField(args.outfit);
      const numbers = args.bindEpisodes;
      if (!Array.isArray(numbers) || !numbers.some(num => order[num - 1]?.id === episode.id)) throw new Error("出现集数必须包含当前集");
      const existing = role.outfits.find(item => item.name === name);
      if (existing) existing.appearances = [...new Set([...(existing.appearances ?? []), episode.id])];
      else {
        const id = nextAssetId(draft);
        role.outfits.push({ kind: "outfit", id, name, description, appearances: [episode.id] });
        role.rootId ??= id;
      }
      return `已登记“${role.name}-${name}”`;
    }),
  ]);
}

function collectObjects(ctx: StudioContext, draft: AssetPool, script: string, tab: "scenes" | "props") {
  const list = draft[tab];
  const label = labels[tab];
  const suffix = tab === "scenes" ? "Scene" : "Tool";
  const index = list.map(item => `${item.name}：${item.description}`).join("\n");
  return ctx.generate(tab === "scenes" ? "extractScene" : "extractProp", `【已登记${label}】\n${index || "无"}\n\n【本集剧本】\n${script}`, [
    modelTool(`get${suffix}`, `取回已登记的${label}卡`, { name: nameField }, args => {
      const item = list.find(asset => asset.name === readField(args.name));
      return item ? { name: item.name, description: item.description } : `${label}尚未登记`;
    }),
    modelTool(`upsert${suffix}`, `登记或完整更新${label}卡`, { name: nameField, description: textField }, args => {
      const name = readField(args.name);
      const description = readField(args.description);
      const item = list.find(asset => asset.name === name);
      if (item) item.description = description;
      else list.push({ id: nextAssetId(draft), kind: tab === "scenes" ? "scene" : "prop", name, description });
      return `已保存${label}“${name}”`;
    }),
  ]);
}

function mergeExtraction(pool: AssetPool, base: AssetPool, draft: AssetPool, tabs: AssetTab[]) {
  const patch: Partial<AssetPool> = {};
  let nextId = nextAssetId(pool);
  // 工具只会修改描述、追加出场集号或在末尾新增。按原编号找回最新资产，已删除的条目不复活。
  function mergeAssets(current: Asset[], before: Asset[], changes: Asset[]) {
    const merged = [...current];
    changes.forEach((item, index) => {
      const original = before[index];
      if (original && item.description === original.description && item.appearances === original.appearances) return;
      const at = merged.findIndex(asset => original ? asset.id === original.id : asset.name === item.name);
      if (at < 0) {
        if (!original) merged.push({ ...item, id: nextId++ });
        return;
      }
      const latest = merged[at];
      const updated = { ...latest };
      if (original && latest.description === original.description) updated.description = item.description;
      if (item.appearances) updated.appearances = [...new Set([...(latest.appearances ?? []), ...item.appearances])];
      merged[at] = updated;
    });
    return merged;
  }
  for (const tab of tabs) {
    if (tab !== "characters") {
      patch[tab] = mergeAssets(pool[tab], base[tab], draft[tab]);
      continue;
    }
    const characters = [...pool.characters];
    draft.characters.forEach((role, index) => {
      const original = base.characters[index];
      let at = original?.rootId ? characters.findIndex(item => item.outfits.some(asset => asset.id === original.rootId)) : -1;
      if (at < 0) at = characters.findIndex(item => item.name === role.name);
      const latest = characters[at];
      if (original && !latest) return;
      const outfits = mergeAssets(latest?.outfits ?? [], original?.outfits ?? [], role.outfits);
      const description = !latest || latest.description === original?.description ? role.description : latest.description;
      const updated = { ...(latest ?? role), description, outfits, rootId: latest?.rootId ?? outfits[0]?.id };
      if (latest) characters[at] = updated;
      else characters.push(updated);
    });
    patch.characters = characters;
  }
  return patch;
}

async function collect(ctx: StudioContext, order: Episode[], episode: Episode, force: boolean) {
  const pool = ctx.pool;
  const script = `第${order.indexOf(episode) + 1}集\n${episode.content}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
  const progress = pool.extraction?.find(item => item.episodeId === episode.id && item.hash === hash);
  const done = !force && progress ? progress.done : [];
  const pending = tabs.filter(tab => !done.includes(tab));
  if (!pending.length) return;
  // 三种工具只改各自的草稿。整类成功才写入，某类失败时重试只补未完成的部分。
  // 保存操作整体替换分组，因此保留初始数组即可识别提取期间的手工修改和新资产。
  const base = { ...pool };
  const draft: AssetPool = {
    ...base,
    characters: base.characters.map(role => ({ ...role, outfits: role.outfits.map(item => ({ ...item })) })),
    scenes: base.scenes.map(item => ({ ...item })),
    props: base.props.map(item => ({ ...item })),
  };
  const results = await Promise.allSettled(pending.map(async tab => {
    if (tab !== "characters") return collectObjects(ctx, draft, script, tab);
    await collectRoles(ctx, draft, script, order, episode);
    // 用户可以先建空文件夹，只有本轮模型新增的人物必须同时提交造型。
    const missing = draft.characters.slice(base.characters.length).find(role => !role.outfits.length);
    if (missing) throw new Error(`人物“${missing.name}”缺少造型`);
  }));
  ctx.signal.throwIfAborted();
  const failures: string[] = [];
  const completed: AssetTab[] = [];
  results.forEach((result, index) => {
    const tab = pending[index];
    if (result.status === "rejected") {
      failures.push(`${labels[tab]}提取失败：${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
      return;
    }
    completed.push(tab);
  });
  await ctx.savePool(() => {
    ctx.signal.throwIfAborted();
    const extraction = pool.extraction?.filter(item => item.episodeId !== episode.id) ?? [];
    extraction.push({ episodeId: episode.id, hash, done: [...done, ...completed] });
    return { ...mergeExtraction(pool, base, draft, completed), extraction };
  });
  if (failures.length) throw new Error(failures.join("\n"));
}

function assetInventory(pool: AssetPool, order: Episode[]) {
  const describe = (item: Asset) => `ID:${item.id} 名称:${item.name} 描述:${item.description}`;
  const roles = pool.characters.map(role => {
    const outfits = role.outfits.map(item => {
      const appearances = order.flatMap((ep, i) => ep.assetIds.includes(item.id) || item.appearances?.includes(ep.id) ? [i + 1] : []);
      return `  - ${describe(item)} 出现集数:${appearances.join("、") || "首次出现"}`;
    });
    return `名称:${role.name} 描述:${role.description}\n  服装列表:\n${outfits.join("\n")}`;
  });
  return `人物：\n---\n${roles.join("\n")}\n---\n场景：\n---\n${pool.scenes.map(describe).join("\n")}\n---\n道具：\n---\n${pool.props.map(describe).join("\n")}`;
}

// 同一分镜多次引用只计一次。预览只统计原资产，提交时再按最新内容生成替换后的分镜。
export function planAssetReplacement(ctx: StudioContext, episode: Episode, from: number, to?: number) {
  const template = document.createElement("template");
  let count = 0;
  let busy = 0;
  let needsAudio = false;
  const clips = episode.clips.map((clip, index) => {
    if (!clip.prompt) return clip;
    template.innerHTML = clip.prompt;
    const mentions = template.content.querySelectorAll(`m[id="A${from}"], m[id="T${from}"]`);
    if (!mentions.length) return clip;
    count++;
    if (clip.media?.pending || ctx.jobs.video.has(clip) || ctx.jobs.prompt.has(clip) || ctx.jobs.edit.has(clip)) busy ||= index + 1;
    for (const item of mentions) {
      if (item.id[0] === "T") needsAudio = true;
      if (to !== undefined) item.id = item.id[0] + to;
    }
    if (to === undefined) return clip;
    const promptHistory = [clip.prompt, ...clip.promptHistory.filter(value => value !== clip.prompt)];
    return { ...clip, prompt: template.innerHTML, promptHistory };
  });
  function conflict(target: Voice) {
    if (episode.clips.some(clip => ctx.unsavedPrompts.has(clip))) return "本集有尚未保存的提示词，请先保存再替换资产";
    if (busy) return "片段 " + busy + " 的任务尚未完成，请稍后替换";
    if (needsAudio && !target.audioPath) return "分镜引用了原人物的音频，请先为目标人物绑定音频";
    return "";
  }
  return { count, clips, conflict };
}

async function saveBindings(ctx: StudioContext, episode: Episode, ids: number[], clips = episode.clips) {
  const patch = { assetIds: [...new Set(ids)], assetsReady: !!ids.length, clips };
  await ctx.saveEpisode({ ...episode, ...patch });
  Object.assign(episode, patch);
}

export function bindAssets(ctx: StudioContext, episode: Episode, ids: number[]) {
  return ctx.commitClip(async () => {
    const valid = new Set(assetEntries(ctx.pool).map(({ asset }) => asset.id));
    if (ids.some(id => !valid.has(id))) throw new Error("资产已不存在，请重新选择");
    await saveBindings(ctx, episode, ids);
  });
}

// 同一人物在本集只能有一个造型。添加另一个造型也属于替换，界面和保存必须作出相同判断。
export function episodeAssetChoices(ctx: StudioContext, episode: Episode, selectedId?: number) {
  const entries = new Map(assetEntries(ctx.pool).map(item => [item.asset.id, item]));
  const used = new Set(episode.assetIds);
  const outfits = new Map<Character, number>();
  for (const id of used) {
    const role = entries.get(id)?.role;
    if (role) outfits.set(role, id);
  }
  function label(id?: number) {
    const item = id === undefined ? undefined : entries.get(id);
    return item?.role ? item.role.name + " · " + item.asset.name : item?.asset.name;
  }
  function choice(id: number) {
    const entry = entries.get(id);
    const outfit = entry?.role && outfits.get(entry.role);
    const from = selectedId ?? outfit;
    const asset = entry?.asset;
    let error = "";
    if (from !== undefined && (!used.has(from) || entries.get(from)?.asset.kind !== asset?.kind)) error = "本集资产已变更";
    else if (used.has(id)) error = id === selectedId ? "当前资产" : "本集已用";
    else if (outfit !== undefined && outfit !== from) error = "本集已用该人物";
    else if (!asset) error = "资产已不存在";
    else if (asset.imageError && !asset.path && !ctx.imageJobs.has(id)) error = asset.imageTaskId ? "请先恢复查询" : "生成失败，暂无图片";
    return { entry, from, error };
  }
  return { entries, label, choice };
}

export function selectEpisodeAsset(ctx: StudioContext, episode: Episode, id: number, from: number | undefined) {
  return ctx.commitClip(async () => {
    // 排队期间若新增了同人物的造型，不能把已确认的添加改成替换。
    const { choice, entries } = episodeAssetChoices(ctx, episode, from);
    const result = choice(id);
    if (result.error || !result.entry) throw new Error(result.error || "资产不可用，请重新选择");
    const ids = episode.assetIds;
    if (result.from !== from || ctx.running.has(episode) || ids.some(value => !entries.has(value))) {
      throw new Error("本集资产已变更，请重新选择");
    }
    if (from === undefined) return saveBindings(ctx, episode, [...ids, id]);
    const { asset, role } = result.entry;
    const plan = planAssetReplacement(ctx, episode, from, id);
    const error = plan.conflict(role ?? asset);
    if (error) throw new Error(error);
    await saveBindings(ctx, episode, ids.map(value => value === from ? id : value), plan.clips);
  });
}

async function matchAssets(ctx: StudioContext, episode: Episode, order: Episode[]) {
  const valid = new Map(assetEntries(ctx.pool).map(item => [item.asset.id, item.role]));
  if (!valid.size) throw new Error("未提取到资产，请核对剧本或手动添加");
  const chosen = new Set<number>();
  let confirmed = false;
  const params = { assetId: { type: "integer", minimum: 1 } };
  const index = assetInventory(ctx.pool, order);
  const prompt = `【第${order.indexOf(episode) + 1}集 剧本内容】\n${episode.content}`;
  await ctx.generate("extractAssetIds", prompt, [
    modelTool("addAsset", "添加一个匹配到的合法场景、道具或服装编号", params, ({ assetId }) => {
      if (typeof assetId !== "number" || !valid.has(assetId)) throw new Error("资产编号不存在");
      const role = valid.get(assetId);
      if (role?.outfits.some(item => item.id !== assetId && chosen.has(item.id))) throw new Error("该人物已有造型，请先移除原造型");
      confirmed = false;
      chosen.add(assetId);
      return [...chosen];
    }),
    modelTool("removeAsset", "移除误选的资产编号", params, ({ assetId }) => {
      if (typeof assetId !== "number" || !chosen.delete(assetId)) throw new Error("该资产未选中");
      confirmed = false;
      return [...chosen];
    }),
    modelTool("confirmAssets", "核对并提交本集资产", {}, () => {
      if (!chosen.size) throw new Error("未选择任何资产");
      confirmed = true;
      return [...chosen];
    }),
  ], { assetsBlock: index });
  ctx.signal.throwIfAborted();
  if (!confirmed) throw new Error("模型未确认本集资产，请重新匹配或手动选择");
  await bindAssets(ctx, episode, [...chosen]);
}

export async function extractAssets(ctx: StudioContext, episodes: Episode[], force = false) {
  const order = [...ctx.episodes].sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  for (const episode of order) {
    if (!episodes.some(item => item.id === episode.id) || (!force && episode.assetsReady)) continue;
    ctx.signal.throwIfAborted();
    if (!episode.content.trim()) throw new Error(`“${episode.name}”没有剧本内容`);
    await collect(ctx, order, episode, force);
    await matchAssets(ctx, episode, order);
    await ctx.savePool(() => ({ extraction: ctx.pool.extraction?.filter(progress => progress.episodeId !== episode.id) }));
  }
}

export function characterOf(pool: AssetPool, id: number) {
  return pool.characters.find(role => role.outfits.some(item => item.id === id));
}

export function audioRemovalWarning(ctx: StudioContext, role: Character) {
  const references = new Set(role.outfits.map(asset => "T" + asset.id));
  if (!references.size) return "";
  for (const episode of ctx.episodes) {
    const index = episode.clips.findIndex(clip => clip.prompt.includes("T") && hasMention(clip.prompt, id => references.has(id)));
    if (index !== -1) return `「${episode.name}」片段 ${index + 1} 仍在使用「${role.name}」的音频，请先移除分镜引用或直接更换音频。`;
  }
  return "";
}

export function saveCharacter(ctx: StudioContext, draft: Character, original?: Character) {
  const role = { ...draft, name: draft.name.trim(), description: draft.description.trim(), voice: draft.voice?.trim() };
  if (!role.name) throw new Error("请填写文件夹名称");
  return ctx.savePool(() => {
    const list = ctx.pool.characters;
    const current = original && list.find(item => item.name === original.name);
    if (original && !current) throw new Error("人物文件夹已变更，请重新打开");
    if (current?.audioPath && !role.audioPath) {
      const warning = audioRemovalWarning(ctx, current);
      if (warning) throw new Error(warning);
    }
    if (list.some(item => item !== current && item.name === role.name)) throw new Error("已有同名人物文件夹");
    const characters = current ? list.map(item => item === current
      ? { ...role, rootId: role.rootId ?? current.rootId, outfits: current.outfits } : item) : [...list, role];
    return { characters };
  });
}

export function copyOutfit(ctx: StudioContext, id: number, targetName: string, name: string) {
  return ctx.savePool(() => {
    const source = characterOf(ctx.pool, id);
    const asset = source?.outfits.find(item => item.id === id);
    const target = ctx.pool.characters.find(item => item.name === targetName);
    if (!source || !asset || !target) throw new Error("资产或目标文件夹已变更，请重新选择");
    if (source === target) throw new Error("请选择其他人物文件夹");
    if (asset.imageTaskId || ctx.imageJobs.has(id)) throw new Error("请先完成绘图任务");
    const copy = { ...asset, name, id: nextAssetId(ctx.pool), appearances: undefined, imageError: undefined };
    return assetPatch(ctx.pool, copy, target);
  });
}

// 保存前构建替换后的分组，避免表单编辑和取消影响已生效的跨集资料。
export function saveAsset(ctx: StudioContext, draft: Asset, character?: Omit<Character, "outfits">) {
  return ctx.savePool(() => {
    // 新建时只在轮到本次提交时分配编号，保存后调用方用它发起生图。
    if (draft.id === 0) draft.id = nextAssetId(ctx.pool);
    else {
      const current = assetEntries(ctx.pool).find(item => item.asset.id === draft.id)?.asset;
      if (!current || current.kind !== draft.kind) throw new Error("资产已变更，请重新打开");
      if (ctx.imageJobs.has(draft.id) || current.imageTaskId || draft.imageTaskId) throw new Error("请先完成绘图任务");
      draft.appearances = current.appearances;
    }
    const role = character && ctx.pool.characters.find(item => item.name === character.name);
    if (character && !role) throw new Error("人物文件夹已变更，请重新打开");
    return assetPatch(ctx.pool, draft, role);
  });
}

function assetPatch(pool: AssetPool, draft: Asset, character?: Omit<Character, "outfits">, images?: AssetImage[]): Partial<AssetPool> {
  const asset = { ...draft, name: draft.name.trim(), description: draft.description.trim() };
  if (!asset.name) throw new Error("请填写资产名称");
  function replace(list: Asset[]) {
    if (list.some(item => item.id !== asset.id && item.name.trim() === asset.name)) throw new Error("该名称已存在");
    return list.some(item => item.id === asset.id) ? list.map(item => item.id === asset.id ? asset : item) : [...list, asset];
  }
  const additions = (images ?? (isAssetImage(asset) ? [asset] : [])).filter(image =>
    !pool.imageHistory.some(item => item.assetId === asset.id && item.path === image.path));
  const imageHistory = additions.length ? [
    ...additions.map(({ path, mimeType }) => ({ assetId: asset.id, createdAt: Date.now(), prompt: asset.prompt, path, mimeType })),
    ...pool.imageHistory,
  ] : pool.imageHistory;
  if (asset.kind !== "outfit") {
    const tab = asset.kind === "scene" ? "scenes" : "props";
    return { [tab]: replace(pool[tab]), imageHistory };
  }
  if (!character?.name.trim()) throw new Error("请填写人物名称");
  const name = character.name.trim();
  const existing = characterOf(pool, asset.id);
  const sameName = pool.characters.find(item => item.name === name);
  if (existing && sameName && existing !== sameName) throw new Error("已有同名人物");
  const role = existing ?? sameName;
  const next = { ...character, name, description: character.description.trim(), rootId: character.rootId ?? role?.rootId ?? asset.id, outfits: replace(role?.outfits ?? []) };
  const characters = role ? pool.characters.map(item => item === role ? next : item) : [...pool.characters, next];
  return { characters, imageHistory };
}

function removalMaxId(ctx: StudioContext, assets: Asset[]) {
  const ids = new Set(assets.map(item => item.id));
  const linked = ctx.episodes.find(episode => episode.assetIds.some(id => ids.has(id)));
  if (linked) throw new Error(`“${linked.name}”仍在使用此资产，请先解除关联`);
  if (assets.some(item => item.imageTaskId || ctx.imageJobs.has(item.id))) throw new Error("请先完成绘图任务");
  // 历史分镜仍可能包含该编号，移出资产池后也不分配给其他资产。
  return assets.reduce((max, item) => Math.max(max, item.id), ctx.pool.maxAssetId ?? 0) || undefined;
}

export function removeCharacter(ctx: StudioContext, role: Character) {
  return ctx.savePool(() => {
    const current = ctx.pool.characters.find(item => item.name === role.name);
    if (!current) throw new Error("人物文件夹已变更，请重新打开");
    const maxAssetId = removalMaxId(ctx, current.outfits);
    return { characters: ctx.pool.characters.filter(item => item !== current), maxAssetId };
  });
}

export function removeAsset(ctx: StudioContext, asset: Asset) {
  return ctx.savePool(() => {
    const maxAssetId = removalMaxId(ctx, [asset]);
    if (asset.kind !== "outfit") {
      const tab = asset.kind === "scene" ? "scenes" : "props";
      return { [tab]: ctx.pool[tab].filter(item => item.id !== asset.id), maxAssetId };
    }
    const owner = characterOf(ctx.pool, asset.id);
    const characters = ctx.pool.characters.map(role => {
      if (role !== owner) return role;
      const outfits = role.outfits.filter(item => item.id !== asset.id);
      return { ...role, outfits, rootId: role.rootId === asset.id ? outfits[0]?.id : role.rootId };
    });
    return { characters, maxAssetId };
  });
}

type ImageRequest = Parameters<PanelAi["generateImage"]>[0];

export async function drawPrompt(ctx: StudioContext, asset: Asset, role?: Omit<Character, "outfits">, reference = !!asset.reference) {
  const type = { outfit: "role", prop: "tool", scene: "scene" }[asset.kind];
  return ctx.generate("assetImage", JSON.stringify({
    type, name: role ? `${role.name}-${asset.name}` : asset.name,
    description: [role?.description, asset.description].filter(Boolean).join("\n"),
    hasReferenceImage: reference,
  }));
}

type ImageEntry = { asset: Asset; role?: Character };

async function confirmImages(ctx: StudioContext, entries: ImageEntry[], inSlot: ImageSlot,
  savePrompt: (asset: Asset, prompt: string) => Promise<void>) {
  const { image, imageRatio, imageSize } = ctx.models;
  if (!image) throw new Error(imageModelHint);
  const models = await ctx.ai.getMediaModels(ctx.signal);
  const model = models.find(item => item.type === "image" && item.providerId === image.providerId &&
    (item.providerId === "multiTenant" ? item.routeId ?? item.modelId : item.modelId) === image.modelId);
  if (!model) throw new Error("图片模型不可用，请重新选择");
  const ratios = model.imageRatios?.length ? model.imageRatios : ["16:9"];
  const sizes = model.imageSizes?.length ? model.imageSizes : ["2K"];
  const ratio = imageRatio || (ratios.includes("16:9") ? "16:9" : ratios[0]);
  const size = imageSize || sizes[0];
  if (!ratios.includes(ratio) || !sizes.includes(size)) throw new Error("图片比例或分辨率不可用，请在顶栏重新选择");
  const plans = new Map<number, ImageRequest>();
  for (const { asset } of entries) {
    const reference = asset.reference;
    if (model.mode?.length) {
      if (reference && !model.mode.some(mode => mode === "singleImage" || mode === "multiReference")) throw new Error("当前图片模型不支持参考图");
      if (!reference && !model.mode.includes("text")) throw new Error("当前图片模型需要参考图");
    }
    const folder = assetFolders[asset.kind];
    plans.set(asset.id, {
      ...image, prompt: asset.prompt?.trim() || "", ratio, size, directory: ctx.directory,
      outputDirectory: `assets/${folder}`, images: reference ? [{ path: reference.path, mimeType: reference.mimeType }] : [],
    });
  }
  const missing = entries.filter(({ asset }) => !plans.get(asset.id)!.prompt);
  if (missing.length) {
    // 提示词也可能影响供应商报价。先单独确认文本费用，保留结果，随后用真实提示词询价。
    if (!await ctx.confirmText("生成图片提示词", missing.length + " 条提示词",
      "本次只调用文本模型。完成后将单独确认 " + (model.label || model.modelId) + " 生成 " + entries.length + " 张 " + size + " 图片的费用。")) return;
    const results = await Promise.allSettled(missing.map(({ asset, role }) => inSlot(async () => {
      if (ctx.imageJobs.has(asset.id)) ctx.imageJobs.set(asset.id, "prompt");
      const prompt = await drawPrompt(ctx, asset, role);
      await savePrompt(asset, prompt);
      plans.get(asset.id)!.prompt = prompt;
      if (ctx.imageJobs.has(asset.id)) ctx.imageJobs.set(asset.id, "queued");
    })));
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
  }
  const items = entries.map(({ asset, role }) => ({
    name: role ? role.name + " · " + asset.name : asset.name,
    input: { ...plans.get(asset.id)!, mediaType: "image" as const },
  }));
  const target = [items.length === 1 ? items[0]!.name : "", items.length + " 张图片", size, ratio].filter(Boolean).join(" · ");
  const warning = entries.some(({ asset }) => asset.path) ? "已有图片会保留在历史记录中，重新生成会再次计费。" : undefined;
  if (await ctx.confirmMedia({ title: items.length > 1 ? "批量生成图片" : "生成图片", model, items, target, warning })) return plans;
}

async function drawAsset(ctx: StudioContext, id: number, request?: ImageRequest) {
  const { ai, directory, signal } = ctx;
  signal.throwIfAborted();
  const entry = assetEntries(ctx.pool).find(item => item.asset.id === id);
  if (!entry) throw new Error("资产已不存在");
  const { asset } = entry;
  function update(expected: string | undefined, changes: Partial<Asset>, images?: AssetImage[]) {
    return ctx.savePool(() => {
      const current = assetEntries(ctx.pool).find(item => item.asset.id === id);
      if (!current || current.asset.imageTaskId !== expected) throw new Error("图片任务已变更，请重新查看资产");
      return assetPatch(ctx.pool, { ...current.asset, ...changes }, current.role, images);
    });
  }
  if (asset.imageTaskId && request) throw new Error("已有图片任务，请先恢复查询");
  const taskId = asset.imageTaskId || crypto.randomUUID();
  if (!asset.imageTaskId) {
    if (!request) throw new Error("图片任务已变更，请重新确认费用");
    signal.throwIfAborted();
    await update(undefined, { imageTaskId: taskId, prompt: request.prompt, imageError: undefined });
    // 排队写入期间可能已停止，此时还没有发单，不能留下无法恢复的任务号。
    if (signal.aborted) {
      await update(taskId, { imageTaskId: undefined });
      signal.throwIfAborted();
    }
  }
  // 先保存任务号和本次提示词。失败保留原图，关闭项目或连接中断后仅按任务号续查。
  let settled = false;
  let cancelled = false;
  const options: NonNullable<Parameters<PanelAi["generateImage"]>[2]> = {
    taskId, isCancelled: () => signal.reason === "stop",
    onStatus(status) {
      settled = !!status.result && !(status.state === "interrupted" && status.resumable);
      cancelled = status.state === "cancelled";
    },
  };
  let images: AssetImage[];
  try {
    signal.throwIfAborted();
    const result = request ? await ai.generateImage(request, signal, options) : await ai.resumeMedia(directory, taskId, signal, options);
    settled = true;
    if (!result.length || !result.every(item => item.mediaType === "image" && isAssetImage(item))) throw new Error("图片模型没有返回有效的图片");
    images = result.map(({ path, mimeType }) => ({ path, mimeType }));
  } catch (cause) {
    if (cancelled && settled) {
      await update(taskId, { imageTaskId: undefined, imageError: undefined });
      return;
    }
    if (signal.aborted && signal.reason !== "stop") throw cause;
    let imageError = cause instanceof Error ? cause.message : String(cause);
    if (signal.reason === "stop" && !settled) {
      try {
        await ai.cancelMedia(directory, taskId);
        imageError = "已请求停止，请恢复查询确认最终结果";
      } catch (error) {
        imageError = "未能确认停止，请核对任务状态。" + (error instanceof Error ? error.message : String(error));
      }
    }
    if ((cause as { mediaTaskRejected?: boolean })?.mediaTaskRejected) settled = true;
    await update(taskId, { imageTaskId: settled ? undefined : taskId, imageError });
    throw cause;
  }
  await update(taskId, { ...images[0], imageTaskId: undefined, imageError: undefined }, images);
}

export function drawBatch(ctx: StudioContext, assets: Asset[]) {
  return ctx.runImages(assets, async (job, batch, inSlot) => {
    const byId = new Map(assetEntries(job.pool).map(entry => [entry.asset.id, entry]));
    const entries = batch.map(item => {
      const entry = byId.get(item.id);
      if (!entry || entry.asset.path || entry.asset.imageTaskId) throw new Error("资产已变更，请重新选择");
      return entry;
    });
    const plans = await confirmImages(job, entries, inSlot, (asset, prompt) => job.savePool(() => {
      const entry = assetEntries(job.pool).find(item => item.asset.id === asset.id);
      if (!entry || entry.asset.imageTaskId) throw new Error("资产已变更，请重新选择");
      return assetPatch(job.pool, { ...entry.asset, prompt }, entry.role);
    }));
    if (plans) return asset => drawAsset(job, asset.id, plans.get(asset.id));
  });
}

export async function confirmAssetImage(ctx: StudioContext, asset: Asset, role: Character | undefined, onPrompt: (prompt: string) => void) {
  const plans = await confirmImages(ctx, [{ asset, role }], work => work(), async (_, prompt) => {
    asset.prompt = prompt;
    onPrompt(prompt);
  });
  // 新资产保存后才分配编号，保留本次已确认的请求，不按新编号重新准备。
  const request = plans?.get(asset.id);
  if (request) return () => ctx.runImages([asset], async job => item => drawAsset(job, item.id, request));
}

export function resumeImages(ctx: StudioContext) {
  return ctx.runImages(allAssets(ctx.pool).filter(item => item.imageTaskId), async job => asset => drawAsset(job, asset.id));
}
