import { onBeforeUnmount, ref, shallowReactive, shallowRef, watch } from "vue";
import parse from "semver/functions/parse";
import type { Vendor, VendorKind } from "@toonflow/contracts/channel";
import http from "@/lib/http";
import type { CustomProvider } from "@/stores/settings";

export type BuiltinLanguageProvider = CustomProvider & {
  readme?: string;
  rules?: Record<string, unknown>[];
  maxRequestImageBytes?: number;
  maxRequestBytes?: number;
};

export async function getBuiltinSource<T extends { id: string }>(kind: VendorKind, id: string, signal?: AbortSignal) {
  const data = await http<{ source: string; provider: T }>({ method: "GET", url: "/api/providers/builtin/source", params: { kind, id }, signal });
  if (!data || typeof data.source !== "string" || !data.source.trim() || data.provider?.id !== id) throw new Error("供应商源码响应格式不正确");
  return data;
}

export function useBuiltinProviders<T extends { id: string; icon?: string }>(kind: VendorKind, enabled: () => boolean) {
  const vendors = shallowRef<ReturnType<typeof createVendor>[]>([]);
  const selectedProvider = ref("");
  const activeProvider = shallowRef<T>();
  const source = ref("");
  const listLoading = ref(false);
  const sourceLoading = ref(false);
  const listError = ref("");
  const sourceError = ref("");
  const listRefresh = ref(0);
  const sourceRefresh = ref(0);

  function createVendor(item: Vendor, listSignal: AbortSignal) {
    let request: ReturnType<typeof getBuiltinSource<T>> | undefined;
    const vendor = shallowReactive({
      ...item,
      icon: undefined as string | undefined,
      loadSource(signal: AbortSignal) {
        if (kind === "language") return getBuiltinSource<T>(kind, item.id, signal);
        // 媒体图标只在源码中提供。预取和选中共用本次列表的请求，切换选中项时仍可更新原行图标。
        return request ??= getBuiltinSource<T>(kind, item.id, listSignal).then(data => {
          vendor.icon = data.provider.icon?.trim() ?? "";
          return data;
        }, error => {
          vendor.icon = "";
          request = undefined;
          throw error;
        });
      },
    });
    return vendor;
  }

  async function loadIcons(pending: Iterable<ReturnType<typeof createVendor>>, signal: AbortSignal) {
    for (const vendor of pending) {
      if (signal.aborted) return;
      try { await vendor.loadSource(signal); }
      catch { /* 预取失败保留按 ID 匹配的图标，选中时重新读取并显示错误。 */ }
    }
  }

  watch([enabled, listRefresh], async ([active], _previous, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    vendors.value = [];
    selectedProvider.value = "";
    listError.value = "";
    listLoading.value = active;
    if (!active) return;
    try {
      const data = await http<Vendor[]>({ method: "GET", url: "/api/providers/builtin/list", params: { kind }, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!Array.isArray(data)) throw new Error("供应商列表格式不正确");
      vendors.value = data.map(item => createVendor(item, controller.signal));
      selectedProvider.value = data[0]?.id ?? "";
      if (kind === "media") {
        // 首项由选中逻辑加载，其余供应商共用一个迭代器，后台最多同时读取两家。
        const pending = vendors.value.slice(1).values();
        for (let i = 0; i < 2; i++) void loadIcons(pending, controller.signal);
      }
    } catch (error) {
      if (!controller.signal.aborted) listError.value = error instanceof Error ? error.message : "获取供应商列表失败";
    } finally {
      if (!controller.signal.aborted) listLoading.value = false;
    }
  }, { immediate: true, flush: "sync" });

  watch([enabled, selectedProvider, sourceRefresh], async ([active, id], _previous, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    activeProvider.value = undefined;
    source.value = "";
    sourceError.value = "";
    sourceLoading.value = !!active && !!id;
    if (!active || !id) return;
    try {
      const vendor = vendors.value.find(item => item.id === id);
      if (!vendor) return;
      const data = await vendor.loadSource(controller.signal);
      if (controller.signal.aborted) return;
      source.value = data.source;
      activeProvider.value = data.provider;
    } catch (error) {
      if (!controller.signal.aborted) sourceError.value = error instanceof Error ? error.message : "读取供应商代码失败";
    } finally {
      if (!controller.signal.aborted) sourceLoading.value = false;
    }
  }, { immediate: true, flush: "sync" });

  return { vendors, selectedProvider, activeProvider, source, listLoading, sourceLoading, listError, sourceError, listRefresh, sourceRefresh };
}

export function providerUpgradeVersion(version?: string, available?: string) {
  const current = parse(version ?? "");
  const latest = parse(available ?? "");
  return current && latest && latest.compare(current) > 0 ? latest.version : "";
}

export function useBuiltinUpgrades(kind: VendorKind) {
  const latestVersions = shallowRef(new Map<string, string>());
  const controller = new AbortController();
  onBeforeUnmount(() => controller.abort());
  // ACT: 升级只是附加提示，离线或列表读取失败时不提示也不打断供应商列表。
  http<Vendor[]>({ method: "GET", url: "/api/providers/builtin/list", params: { kind }, signal: controller.signal })
    .then(data => { if (Array.isArray(data)) latestVersions.value = new Map(data.map(item => [item.id, item.version ?? ""])); })
    .catch(() => {});
  return (provider: { id: string; version?: string }) => providerUpgradeVersion(provider.version, latestVersions.value.get(provider.id));
}
