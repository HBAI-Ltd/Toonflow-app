import type { InjectionKey, Ref } from "vue";

export type ReferenceSnapshot = {
  key: string;
  label: string;
  value: string | number | boolean | undefined;
};

export const referenceChangesKey: InjectionKey<{
  active: Ref<boolean>;
  changes: Readonly<Ref<ReturnType<typeof compareReferences>>>;
}> = Symbol("referenceChanges");

export const generationNoticeKey: InjectionKey<{
  failures: Ref<{ taskId: string; message: string }[]>;
  stopped: Readonly<Ref<boolean>>;
  charge: Ref<string>;
  checking: Ref<boolean>;
  review(): Promise<void>;
}> = Symbol("generationNotice");

export function compareReferences(previous: ReferenceSnapshot[], current: ReferenceSnapshot[]) {
  const before = new Map(previous.map(item => [item.key, item]));
  const after = new Set(current.map(item => item.key));
  // 先排除新增和移除的引用，避免插入一张图就把后面的所有图都标成换序。
  const kept = previous.filter(item => after.has(item.key));
  const keys = new Set<string>();
  const lines: string[] = [];
  let index = 0;
  for (const item of current) {
    const original = before.get(item.key);
    const moved = original && kept[index++]?.key !== item.key;
    if (!original) lines.push(`${item.label} 已添加`);
    else if (original.value !== item.value) lines.push(`${item.label} 内容已更新`);
    else if (moved) lines.push(`${item.label} 顺序已调整`);
    else continue;
    keys.add(item.key);
  }
  for (const item of previous) {
    if (!after.has(item.key)) lines.push(`原${item.label} 已移除`);
  }
  if (lines.length) return { keys, message: ["当前结果仍使用之前的参考素材", ...lines].join("\n") };
}
