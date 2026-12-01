export const regenerationMap: Record<string, readonly string[]> = {
  "1": ["2"],
  "2": ["3"],
  "3": ["4"],
  "4": ["6"],
  "6": ["7"],
};

export function markDependentsStale(
  stepKey: string,
  map: Record<string, readonly string[]> = regenerationMap,
): string[] {
  const stale: string[] = [];
  const seen = new Set<string>();
  const queue = [...(map[stepKey] ?? [])];

  while (queue.length > 0) {
    const key = queue.shift()!;
    if (seen.has(key)) continue;
    seen.add(key);
    stale.push(key);
    queue.push(...(map[key] ?? []));
  }

  return stale;
}