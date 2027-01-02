import { describe, expect, test } from "bun:test";
import {
  clearExpiredGalleryCache,
  galleryCacheKey,
  galleryCacheTtlMs,
  isGalleryCacheFresh,
  readGalleryCache,
  writeGalleryCache,
  type GalleryCacheStorage,
} from "./roleGalleryExport";

function createMemoryStorage(): GalleryCacheStorage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    key(index: number) { return [...store.keys()][index] ?? null; },
    getItem(key: string) { return store.get(key) ?? null; },
    setItem(key: string, value: string) { store.set(key, value); },
    removeItem(key: string) { store.delete(key); },
  };
}

describe("roleGalleryExport 7 天缓存", () => {
  test("缓存有效期固定为 7 天", () => {
    expect(galleryCacheTtlMs).toBe(7 * 24 * 60 * 60 * 1000);
    const now = 1_800_000_000_000;
    expect(isGalleryCacheFresh(now - galleryCacheTtlMs + 1, now)).toBe(true);
    expect(isGalleryCacheFresh(now - galleryCacheTtlMs, now)).toBe(false);
    expect(isGalleryCacheFresh(now + 1, now)).toBe(false);
  });

  test("写入后可读取，过期后读取会清理并返回空", () => {
    const storage = createMemoryStorage();
    const key = galleryCacheKey("shenZhixia");
    const createdAt = 1_800_000_000_000;
    writeGalleryCache(storage, key, "data:image/png;base64,abc", createdAt);
    expect(readGalleryCache(storage, key, createdAt + 1000)).toBe("data:image/png;base64,abc");
    expect(readGalleryCache(storage, key, createdAt + galleryCacheTtlMs)).toBeUndefined();
    expect(storage.getItem(key)).toBe(null);
  });

  test("清理过期缓存时保留未过期条目", () => {
    const storage = createMemoryStorage();
    const now = 1_800_000_000_000;
    const freshKey = galleryCacheKey("freshRole");
    const expiredKey = galleryCacheKey("expiredRole");
    writeGalleryCache(storage, freshKey, "data:image/png;base64,fresh", now - 1000);
    writeGalleryCache(storage, expiredKey, "data:image/png;base64,expired", now - galleryCacheTtlMs - 1);
    storage.setItem("other:key", "keep");
    clearExpiredGalleryCache(storage, now);
    expect(storage.getItem(freshKey)).not.toBe(null);
    expect(storage.getItem(expiredKey)).toBe(null);
    expect(storage.getItem("other:key")).toBe("keep");
  });
});
