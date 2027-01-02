<template>
  <el-dialog :model-value="modelValue" :title="translate('登记资产')" width="520px" @update:model-value="emit('update:modelValue', $event)">
    <el-form label-width="90px" label-position="right">
      <el-form-item :label="translate('资产类型')">
        <el-select v-model="form.kind" :aria-label="translate('资产类型')" @change="syncOwner">
          <el-option label="角色基图" value="characterBase" />
          <el-option label="三视图" value="threeView" />
          <el-option label="表情拆分图" value="expression" />
          <el-option label="场景图" value="sceneImage" />
        </el-select>
      </el-form-item>
      <el-form-item :label="translate('归属对象')">
        <el-select v-model="form.ownerId" filterable :aria-label="translate('归属对象')">
          <el-option v-for="item in ownerOptions" :key="item.id" :label="item.name" :value="item.id" />
        </el-select>
      </el-form-item>
      <el-form-item :label="translate('资产路径')">
        <el-input v-model="form.path" :aria-label="translate('资产路径')" placeholder="assets/character/c1-front.png" />
      </el-form-item>
      <el-form-item v-if="form.kind === 'threeView'" :label="translate('视图角度')">
        <el-select v-model="form.semantic" :aria-label="translate('视图角度')">
          <el-option label="正面" value="front" />
          <el-option label="侧面" value="side" />
          <el-option label="背面" value="back" />
        </el-select>
      </el-form-item>
      <el-form-item v-else-if="form.kind === 'expression'" :label="translate('表情语义')">
        <el-input v-model="form.semantic" :aria-label="translate('表情语义')" placeholder="happy / sad / angry / calm / shy / surprised" />
      </el-form-item>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    </el-form>
    <template #footer>
      <el-button @click="close">{{ translate("取消") }}</el-button>
      <el-button type="primary" :loading="saving" @click="submit">{{ translate("登记") }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import { useWorldStateStore } from "@/stores/worldState";

type RegistrableKind = "characterBase" | "threeView" | "expression" | "sceneImage";

const props = defineProps<{ modelValue: boolean; characterId?: string }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();
const worldState = useWorldStateStore();
const saving = ref(false);
const error = ref("");
const form = reactive({
  kind: "characterBase" as RegistrableKind,
  ownerId: "",
  path: "",
  semantic: "",
});

const ownerOptions = computed(() => form.kind === "sceneImage"
  ? Object.values(worldState.state?.space.scenes ?? {}).map(scene => ({ id: scene.id, name: scene.name }))
  : Object.values(worldState.state?.visual.characters ?? {}).map(character => ({ id: character.id, name: character.name })));

watch(() => props.modelValue, visible => {
  if (!visible) return;
  error.value = "";
  if (props.characterId) {
    form.kind = "characterBase";
    form.ownerId = props.characterId;
  }
});

function syncOwner() {
  form.ownerId = "";
  form.semantic = "";
}

function close() {
  emit("update:modelValue", false);
}

function submit() {
  error.value = "";
  const needsSemantic = form.kind === "threeView" || form.kind === "expression";
  if (!form.ownerId || !form.path.trim() || (needsSemantic && !form.semantic.trim())) {
    error.value = needsSemantic && !form.semantic.trim()
      ? translate("三视图请选择视图角度，表情图请填写表情语义")
      : translate("资产类型、归属与路径均为必填");
    return;
  }
  saving.value = true;
  try {
    worldState.registerAsset({
      kind: form.kind,
      ownerId: form.ownerId,
      path: form.path.trim(),
      ...(form.semantic.trim() ? { semantic: form.semantic.trim() } : {}),
    });
    ElMessage.success(translate("资产已登记"));
    form.path = "";
    form.semantic = "";
    close();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : translate("登记失败");
  } finally {
    saving.value = false;
  }
}
</script>