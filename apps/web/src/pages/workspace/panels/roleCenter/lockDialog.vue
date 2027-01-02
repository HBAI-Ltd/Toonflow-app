<template>
  <el-dialog :model-value="modelValue" :title="translate('角色资产锁定')" width="560px" @update:model-value="emit('update:modelValue', $event)">
    <div v-if="loading" class="ldLoading">{{ translate("正在校验资产…") }}</div>
    <template v-else>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <div class="ldSummary">
        <span>{{ translate("角色") }}：{{ characterName }}</span>
        <span>{{ translate("当前状态") }}：{{ stateText }} · v{{ currentVersion }}</span>
      </div>
      <div v-if="gate" class="ldVerdict" :class="gate.decision">
        {{ gate.decision === "allow" ? translate(currentState === "locked" ? "资产齐全，当前已锁定" : "资产齐全，可确认锁定") : translate("资产未齐，无法锁定") }}
      </div>
      <ul v-if="gate && gate.decision === 'block'" class="ldMissing">
        <li v-for="(item, index) in gate.missingItems" :key="index">
          <strong>{{ item.label }}</strong>
          <span class="ldAction">{{ item.action }}</span>
        </li>
      </ul>
      <el-input v-if="unlocking" v-model="reason" type="textarea" :rows="3" :placeholder="translate('解锁原因（必填）')" />
    </template>
    <template #footer>
      <el-button @click="close">{{ translate("取消") }}</el-button>
      <el-button v-if="!unlocking" type="danger" plain @click="startUnlock">{{ translate("解锁") }}</el-button>
      <el-button v-if="unlocking" type="danger" :loading="busy" @click="submitUnlock">{{ translate("确认解锁") }}</el-button>
      <el-button v-else-if="gate && gate.decision === 'allow' && currentState !== 'locked'" type="primary" :loading="busy" @click="confirm">{{ translate("确认锁定") }}</el-button>
      <el-button v-else type="primary" :loading="busy" @click="evaluate">{{ translate("重新校验") }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { GateResult } from "@toonflow/world-state";
import { useWorldStateStore } from "@/stores/worldState";

const props = defineProps<{ modelValue: boolean; characterId: string; characterName: string }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();
const worldState = useWorldStateStore();
const loading = ref(false);
const busy = ref(false);
const error = ref("");
const gate = ref<GateResult | null>(null);
const unlocking = ref(false);
const reason = ref("");

const currentVersion = computed(() => worldState.state?.visual.characters[props.characterId]?.assetLock?.version ?? 0);
const currentState = computed(() => worldState.state?.visual.characters[props.characterId]?.assetLock?.state ?? "unlocked");
const stateText = computed(() => {
  const labels: Record<string, string> = { unlocked: "未锁定", pending: "待确认", locked: "已锁定", stale: "已过期" };
  return translate(labels[currentState.value] ?? currentState.value);
});

async function evaluate() {
  loading.value = true;
  error.value = "";
  try {
    const result = await worldState.requestLock(props.characterId);
    gate.value = result.gate;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : translate("资产校验失败");
  } finally {
    loading.value = false;
  }
}

function confirm() {
  busy.value = true;
  error.value = "";
  try {
    worldState.confirmLock(props.characterId);
    ElMessage.success(translate("角色资产已锁定"));
    close();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : translate("锁定失败");
  } finally {
    busy.value = false;
  }
}

function startUnlock() {
  unlocking.value = true;
}

function submitUnlock() {
  if (!reason.value.trim()) {
    error.value = translate("解锁必须填写原因");
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    worldState.unlockCharacter(props.characterId, reason.value);
    ElMessage.success(translate("已解锁"));
    close();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : translate("解锁失败");
  } finally {
    busy.value = false;
  }
}

function close() {
  emit("update:modelValue", false);
}

watch(() => props.modelValue, visible => {
  if (!visible) return;
  gate.value = null;
  unlocking.value = false;
  reason.value = "";
  void evaluate();
});
</script>

<style scoped lang="scss">
.ldLoading { padding: 16px 0; color: var(--el-text-color-secondary); font-size: 13px; }
.ldSummary { display: flex; justify-content: space-between; font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 8px; }
.ldVerdict {
  padding: 8px 10px;
  border-radius: 6px;
  font-size: 13px;
  margin-bottom: 8px;
  &.allow { color: var(--el-color-success); background: var(--el-color-success-light-9); }
  &.block { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
}
.ldMissing {
  margin: 0 0 10px;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.8;
  .ldAction { margin-left: 8px; color: var(--el-text-color-secondary); }
}
</style>