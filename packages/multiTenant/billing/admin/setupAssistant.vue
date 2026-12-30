<template>
  <el-dialog :modelValue="true" :title="translate('AI 帮我定价')" width="min(560px, calc(100% - 24px))" appendToBody alignCenter
    :closeOnClickModal="false" @close="close">
    <div class="chatPanel">
      <el-select v-if="loading || models.length" v-model="selected" filterable :loading="loading" :disabled="pending"
        :aria-label="translate('对话使用的文本模型')" :placeholder="translate('选择文本模型')" @change="reset">
        <template v-if="model" #prefix><modelIcon :model="model.modelId" :size="20" aria-hidden="true" /></template>
        <el-option v-for="(option, index) in models" :key="index" :value="index" :label="option.label + ' · ' + option.providerLabel">
          <modelIcon :model="option.modelId" :size="18" aria-hidden="true" /> {{ option.label }} · {{ option.providerLabel }}
        </el-option>
      </el-select>
      <p v-if="!loading && !models.length && !error" class="hint">{{ translate("先在供应商里接入一个文本模型，就可以和 AI 对话定价。") }}</p>
      <template v-if="model">
        <p class="hint">{{ t`对话和已选 ${rows.length} 个模型的名称、规格、报价与售价将发送给该模型。调用费由站点承担。` }}</p>
        <div v-if="turns.length || pending || proposal.length" ref="log" class="messages" role="log" :aria-label="translate('定价对话')">
          <template v-for="(turn, index) in turns" :key="index">
            <p class="question">{{ turn.question }}</p>
            <p>{{ turn.reply }}</p>
          </template>
          <template v-if="pending">
            <p class="question">{{ question }}</p>
            <p class="hint" role="status">{{ translate("正在分析价格…") }}</p>
          </template>
          <div v-if="proposal.length" class="preview">
            <div v-for="rate in proposal" :key="rate.item.id">
              <strong><modelIcon :model="rate.item.modelId" :src="rate.item.icon" :size="18" aria-hidden="true" /> {{ rate.item.label }}</strong>
              <p><span>{{ rate.before }}</span> → {{ rate.after }}</p>
              <p v-if="rate.gain"><setupGain :value="rate.gain" /></p>
              <p v-if="rate.replacesRules" class="warning">{{ translate("将替换原有的全部计价规则") }}</p>
            </div>
          </div>
        </div>
        <el-input v-model="question" type="textarea" :autosize="{ minRows: 2, maxRows: 4 }" :maxlength="1200" :disabled="pending"
          :placeholder="translate('说说你想怎么收费')" :aria-label="translate('你的定价要求')" @keydown="onKey" />
        <p v-if="proposal.length" class="hint">{{ translate("采用建议后仍可调整，点击「一键开通」才会生效。") }}</p>
      </template>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="actions">
        <el-button v-if="!loading && !models.length" @click="emit('source')">{{ translate("返回选择供应商") }}</el-button>
        <el-button v-if="!loading && !models.length && error" @click="load">{{ translate("重新读取") }}</el-button>
        <el-button v-if="pending" @click="request?.abort()">{{ translate("停止") }}</el-button>
        <el-button v-else-if="model" :type="proposal.length ? 'default' : 'primary'" :disabled="!question.trim()" @click="send">
          {{ turns.length ? translate("继续对话") : translate("发送") }}
        </el-button>
        <el-button v-if="proposal.length" type="primary" @click="emit('apply', proposal)">{{ t`采用这 ${proposal.length} 个价格` }}</el-button>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from "vue";
import { ElButton, ElDialog, ElInput, ElOption, ElSelect } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { modelIcon } from "@toonflow/model-icons";
import type { AdminRequest, SetupCatalog } from "@toonflow/multi-tenant-scaffold/admin/types";
import { suggestionSchema } from "../priceAssistant";
import { billingUnit, unitsPerYuan } from "../unit";
import { canMarkUp, priceLabel, quoteLabel, type Sale } from "./setupRates";
import setupGain from "./setupGain.vue";
import { proposeRates, type ProposedRate } from "./priceSuggestion";
import "element-plus/es/components/dialog/style/css";

const props = defineProps<{ rows: Sale[]; input: SetupCatalog; request: AdminRequest; now: number }>();
const emit = defineEmits<{ apply: [proposal: ProposedRate[]]; close: []; source: []; sessionExpired: [] }>();
const models = shallowRef<Awaited<ReturnType<SetupCatalog["assistantModels"]>>>([]);
const selected = ref<number>();
const model = computed(() => selected.value == null ? undefined : models.value[selected.value]);
const loading = ref(false);
const pending = ref(false);
const error = ref("");
const question = ref("");
const turns = shallowRef<{ question: string; reply: string; proposal?: string }[]>([]);
const proposal = shallowRef<ProposedRate[]>([]);
const log = ref<HTMLElement>();
let request: AbortController | undefined;

function reset() {
  turns.value = [];
  proposal.value = [];
  error.value = "";
}
function close() {
  request?.abort();
  emit("close");
}
function showError(cause: unknown) {
  if (request?.signal.aborted) return;
  if ((cause as { status?: number })?.status === 401) { emit("sessionExpired"); return; }
  error.value = cause instanceof Error ? cause.message : translate("定价助手暂时无法使用，请稍后重试。");
}
async function load() {
  loading.value = true;
  error.value = "";
  request = new AbortController();
  try {
    models.value = await props.input.assistantModels(request.signal);
    if (models.value.length) selected.value = 0;
  } catch (cause) { showError(cause); }
  finally { loading.value = false; }
}
async function showLatest() {
  await nextTick();
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
}
function onKey(event: Event) {
  if (!(event instanceof KeyboardEvent) || event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void send();
}
async function send() {
  const text = question.value.trim();
  if (!text || !model.value || pending.value) return;
  const { providerId, modelId } = model.value;
  const rows = props.rows;
  const data = {
    providerId, modelId, unit: billingUnit.value, unitsPerYuan: unitsPerYuan.value,
    question: text, history: turns.value.slice(-5),
    models: rows.map(({ item, price }) => ({
      label: item.label, type: item.type, specs: item.type === "image" ? item.imageSizes : item.videoResolutions,
      videoSpecs: item.type === "video" ? item.videoSpecs : undefined,
      quote: canMarkUp(item, unitsPerYuan.value) ? quoteLabel(item) : null,
      sale: price ? priceLabel(price, props.now, billingUnit.value) : null,
    })),
  };
  error.value = "";
  pending.value = true;
  proposal.value = [];
  request = new AbortController();
  const { signal } = request;
  void showLatest();
  try {
    const raw = await props.request<unknown>({
      method: "POST", url: "/api/multiTenant/billing/prices/assistant", signal, timeout: 95000, data,
    });
    if (signal.aborted) return;
    if (rows !== props.rows) throw new Error(translate("模型或价格已变化，请重新发送。"));
    const result = suggestionSchema.safeParse(raw);
    if (!result.success) throw new Error(translate("AI 返回的建议格式无效，请重试。"));
    proposal.value = proposeRates(rows, result.data, props.now);
    const changes = JSON.stringify(result.data.changes);
    turns.value = [...turns.value, { question: text, reply: result.data.reply, proposal: changes.length <= 3500 ? changes : undefined }];
    question.value = "";
  } catch (cause) { showError(cause); }
  finally { pending.value = false; void showLatest(); }
}
void load();
onBeforeUnmount(() => request?.abort());
</script>

<style scoped lang="scss">
.chatPanel {
  display: grid; gap: 12px; overflow-wrap: anywhere;
  p { margin: 0; line-height: 1.6; white-space: pre-wrap; }
  .hint, .preview span { color: var(--el-text-color-regular); font-size: 13px; }
  .messages {
    display: grid; gap: 12px; max-height: min(38dvh, 400px); overflow-y: auto; padding-inline-end: 4px;
    .question { justify-self: end; max-width: 88%; padding: 8px 13px; background: var(--el-color-primary-light-9); border-radius: 12px; }
    .preview {
      padding: 4px 14px; background: var(--el-fill-color-light); border-radius: 12px;
      > div { padding: 10px 0; & + div { border-top: 1px solid var(--el-border-color-light); } }
      strong { display: flex; gap: 7px; align-items: center; margin-bottom: 5px; }
      .warning { color: var(--el-color-warning); }
    }
  }
  .error { color: var(--el-color-danger); }
  .actions { display: flex; flex-wrap: wrap; justify-content: end; gap: 8px; .el-button { margin: 0; } }
}
</style>
