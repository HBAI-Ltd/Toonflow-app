import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { currentUser } from "@/stores/multiTenant";
import { settingsStorage } from "@/stores/settings";

export interface SuggestionFeedback {
  signature: string;
  at: number;
}

export interface SuggestionPreference {
  dismissed: Record<string, SuggestionFeedback>;
  accepted: Record<string, SuggestionFeedback>;
  lastPanel?: string;
  lastPanelAt?: number;
}

const storagePrefix = "toonflow.suggestions.";

// ACT: 偏好按账号与项目目录隔离并复用现有设置持久化；只保存忽略/采纳/最近面板，不记录行为流水。
export const useSuggestionStore = defineStore("suggestions", () => {
  const accountKey = computed(() => currentUser.value?.id ? `user:${currentUser.value.id}` : "local");
  const storageKey = computed(() => `${storagePrefix}${accountKey.value}`);
  const preferences = ref<Record<string, SuggestionPreference>>({});

  function load() {
    try {
      const raw = settingsStorage.getItem(storageKey.value);
      const parsed = raw ? JSON.parse(raw) : {};
      preferences.value = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, SuggestionPreference>
        : {};
    } catch {
      preferences.value = {};
    }
  }

  function persist() {
    try {
      settingsStorage.setItem(storageKey.value, JSON.stringify(preferences.value));
    } catch {
      /* 存储不可用时忽略，不影响本地建议展示 */
    }
  }

  watch(storageKey, load, { immediate: true });

  function preferenceOf(directory: string): SuggestionPreference {
    return preferences.value[directory] ?? { dismissed: {}, accepted: {} };
  }

  function ensurePreference(directory: string) {
    if (!preferences.value[directory]) preferences.value[directory] = { dismissed: {}, accepted: {} };
    return preferences.value[directory];
  }

  function isSuppressed(directory: string, id: string, signature: string) {
    const pref = preferences.value[directory];
    if (!pref) return false;
    return pref.dismissed[id]?.signature === signature || pref.accepted[id]?.signature === signature;
  }

  function dismiss(directory: string, id: string, signature: string) {
    const pref = ensurePreference(directory);
    pref.dismissed = { ...pref.dismissed, [id]: { signature, at: Date.now() } };
    persist();
  }

  function accept(directory: string, id: string, signature: string) {
    const pref = ensurePreference(directory);
    pref.accepted = { ...pref.accepted, [id]: { signature, at: Date.now() } };
    persist();
  }

  function rememberPanel(directory: string, panel: string) {
    const pref = ensurePreference(directory);
    if (pref.lastPanel === panel) return;
    pref.lastPanel = panel;
    pref.lastPanelAt = Date.now();
    persist();
  }

  function clearPreference(directory: string) {
    if (!(directory in preferences.value)) return;
    const next = { ...preferences.value };
    delete next[directory];
    preferences.value = next;
    persist();
  }

  function hasFeedback(directory: string) {
    const pref = preferences.value[directory];
    return !!pref && (Object.keys(pref.dismissed).length > 0 || Object.keys(pref.accepted).length > 0);
  }

  return { preferences, accountKey, load, preferenceOf, isSuppressed, dismiss, accept, rememberPanel, clearPreference, hasFeedback };
});
