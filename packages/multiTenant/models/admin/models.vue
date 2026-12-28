<template>
  <article class="adminPage modelsPage" :class="{ setupRoutes: !!setupStep }">
    <div class="pageActions">
      <el-button size="small" text :icon="IconRefresh" :disabled="busy" :loading="loading" @click="reload">{{ translate("重新加载") }}</el-button>
      <el-button v-if="!batchMode" size="small" :disabled="busy || !loaded || !rows.some(row => !row.configured)" @click="startBatch">{{ translate("批量配置") }}</el-button>
      <el-button v-if="!batchMode" size="small" type="primary" :icon="IconPlus" :disabled="busy || !loaded || (!!setupStep && !availableModels.length)" @click="openRoute()">{{ translate("新增模型路由") }}</el-button>
    </div>
    <p v-if="!setupStep || batchMode" class="pageDescription">{{ batchMode ? translate("仅列出未配置的模型。每个模型将启用一条独立路由，转发到原供应商的原模型，不添加备用目标。") : translate("选择模型卡片配置转发目标。需要自定义名称或合并多个上游模型时，可新增路由。") }}</p>
    <el-alert v-if="requestError" :title="requestError" type="error" :closable="false" showIcon />
    <el-alert v-if="availableError" :title="availableError" type="warning" :closable="false" showIcon />
    <el-alert v-if="loaded && !availability" type="warning" :closable="false" showIcon :title="translate('无法读取模型开放状态，请重新加载。')" />
    <el-alert v-else-if="unpricedCount" type="warning" :closable="false" showIcon>
      <template #title>
        {{ t`有 ${unpricedCount} 个已启用的模型尚未设置售价，创作端暂不可用。` }}
        <routeLink v-if="!setupStep && canOpenPricing" class="priceLink" :to="pricingTarget">{{ translate("前往定价") }}</routeLink>
      </template>
    </el-alert>
    <div v-if="rows.length" class="catalogToolbar">
      <el-segmented v-model="selectedType" class="typeSwitch" :options="typeOptions" :disabled="busy" :ariaLabel="translate('模型分类')" />
      <el-select v-if="batchMode" v-model="provider" class="providerSelect" :disabled="busy" :aria-label="translate('供应商')" :placeholder="translate('全部供应商')" clearable filterable>
        <el-option v-for="[key, label] in providers" :key="key" :value="key" :label="label" />
      </el-select>
      <el-select v-else v-model="selectedState" class="stateSelect" :aria-label="translate('状态')">
        <el-option value="all" :label="translate('全部状态')" />
        <el-option value="enabled" :label="translate('已启用')" />
        <el-option value="available" :label="translate('已开放')" />
        <el-option value="unpriced" :label="translate('未定价')" />
        <el-option value="unavailable" :label="translate('上游不可用')" />
        <el-option value="unconfigured" :label="translate('未配置路由')" />
        <el-option value="disabled" :label="translate('已禁用')" />
      </el-select>
      <el-input v-model="search" class="modelSearch" :disabled="busy" :prefixIcon="IconSearch" :placeholder="translate('搜索模型或供应商')" :aria-label="translate('搜索模型或供应商')" clearable />
      <el-button v-if="search || provider || selectedType !== 'all' || selectedState !== 'all'" :disabled="busy" @click="search = ''; provider = ''; selectedType = 'all'; selectedState = 'all'">{{ translate("重置") }}</el-button>
    </div>
    <div v-if="batchMode" class="batchToolbar">
      <el-checkbox :modelValue="!!visibleRows.length && selectedRows.length === visibleRows.length" :indeterminate="!!selectedRows.length && selectedRows.length < visibleRows.length"
        :disabled="busy || !visibleRows.length" @change="checked => selectedKeys = new Set(checked ? visibleRows.map(row => row.key) : [])">{{ translate("全选当前筛选结果") }}</el-checkbox>
      <span role="status">{{ t`已选择 ${selectedRows.length} 个模型` }}</span>
      <el-button :disabled="busy" @click="endBatch">{{ translate("取消") }}</el-button>
      <el-button type="primary" :disabled="busy || !selectedRows.length || !!batchError" :loading="formSaving" @click="saveBatch">{{ translate("确认默认路由") }}</el-button>
      <el-alert v-if="batchError" type="warning" :closable="false" :title="batchError" showIcon />
    </div>
    <div v-if="loading || visibleRows.length" v-loading="loading" class="catalogGrid" :aria-busy="loading">
      <article v-for="row in visibleRows" :key="row.key" class="modelCard" :class="{ unconfigured: !row.configured, selected: selectedKeys.has(row.key), disabled: row.configured && !row.route.enabled }" :aria-label="getPublicModelId(row.route)" @click="batchMode ? toggleRow(row) : openRoute(row.route, row.configured)">
        <div class="modelGlow" aria-hidden="true"><modelIcon :model="getPublicModelId(row.route)" :size="112" /></div>
        <header class="modelHeader">
          <div class="modelIconBox" aria-hidden="true"><modelIcon :model="getPublicModelId(row.route)" :size="24" /></div>
          <div class="modelHeading">
            <h3><span v-if="batchMode">{{ getPublicModelId(row.route) || row.route.label }}</span><button v-else class="cardOpen" type="button" :disabled="busy" :aria-label="`${row.configured ? translate('编辑') : configureLabel} ${getPublicModelId(row.route)}`">{{ getPublicModelId(row.route) || row.route.label }}</button></h3>
            <span class="modelType">{{ row.route.label !== getPublicModelId(row.route) ? `${row.route.label} · ` : "" }}{{ typeLabel(row.route.type) }}</span>
          </div>
          <span v-if="batchMode" @click.stop>
            <el-checkbox :modelValue="selectedKeys.has(row.key)" :disabled="busy" :aria-label="`${typeLabel(row.route.type)} ${providerLabel(row.route, row.route.targets[0]!)} ${row.route.label}`" @change="toggleRow(row)" />
          </span>
          <el-tag v-else-if="!row.configured" class="statusTag" type="info" size="small" effect="plain">{{ translate("未配置路由") }}</el-tag>
          <span v-else class="stateSwitch" @click.stop>
            <el-tag v-if="!row.route.enabled" type="info" size="small">{{ translate("已禁用") }}</el-tag>
            <el-tag v-else-if="availability?.[row.route.id] === 'unpriced'" type="warning" size="small">{{ translate("未定价") }}</el-tag>
            <el-tag v-else-if="availability?.[row.route.id] === 'unavailable'" type="danger" size="small">{{ translate("上游不可用") }}</el-tag>
            <el-tag v-else-if="availability?.[row.route.id] === 'available'" type="success" size="small">{{ translate("已开放") }}</el-tag>
            <el-switch :modelValue="row.route.enabled" size="small" :disabled="busy && stateTargetId !== row.route.id" :loading="stateTargetId === row.route.id"
              :title="row.route.enabled ? translate('点击停用路由') : translate('点击启用路由')" :aria-label="`${translate('启用路由')} ${getPublicModelId(row.route)}`" @change="changeState(row.route)" />
          </span>
        </header>
        <ul class="routeTargets" :aria-label="translate('转发到')">
          <li v-for="target in sortedTargets(row.route)" :key="targetKey(target)" :class="{ openTarget: circuitOf(row.route, target).open }">
            <span class="targetTier" :class="{ primaryTier: target.weight === sortedTargets(row.route)[0]!.weight }">{{ target.weight === sortedTargets(row.route)[0]!.weight ? translate("优先") : translate("备用") }}</span>
            <modelIcon :model="target.upstreamModelId" :size="16" />
            <span class="targetModel" :title="target.upstreamModelId">{{ target.upstreamModelId }}</span>
            <span class="targetProvider" :title="providerLabel(row.route, target)">{{ providerLabel(row.route, target) }}</span>
            <span v-if="circuitOf(row.route, target).open" class="targetWeight openWeight">{{ translate("熔断中") }}</span>
            <span v-else-if="row.route.targets.length > 1" class="targetWeight">{{ t`权重 ${target.weight}` }}</span>
          </li>
        </ul>
      </article>
    </div>
    <p v-else-if="rows.length" class="emptyText" role="status">{{ translate("没有符合筛选条件的模型") }}</p>
    <div v-else-if="!setupStep && !requestError && !availableError" class="infoCard noModels">
      <span>{{ translate("先在供应商管理中添加模型或同步云端模型。") }}</span>
      <routeLink :to="{ name: 'multiTenantProviders' }">{{ translate("前往供应商管理") }}</routeLink>
    </div>

    <el-dialog v-model="pricingPrompt" :title="translate('默认路由已保存')" width="min(440px, calc(100vw - 32px))" alignCenter appendToBody>
      {{ t`已配置 ${batchCount} 条模型路由，设置售价后才能向成员开放。` }}
      <template #footer>
        <el-button @click="pricingPrompt = false">{{ translate("稍后设置") }}</el-button>
        <routeLink v-if="canOpenPricing" class="priceLink" :to="pricingTarget">{{ translate("立即定价") }}</routeLink>
      </template>
    </el-dialog>

    <el-dialog v-model="formVisible" :title="dialogTitle" width="min(1120px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :closeOnPressEscape="!formSaving && !confirmingReload" :showClose="!formSaving && !confirmingReload" @closed="clearForm">
      <el-alert v-if="formError" class="routeFormError" :title="formError" type="error" :closable="false" showIcon />
      <div class="routeEditor">
        <el-form id="modelRouteForm" class="routeForm" labelPosition="top" :disabled="formSaving || confirmingReload" @submit.prevent="saveRoute">
          <section class="formSection" :aria-label="translate('对外模型')">
            <h4>{{ translate("对外模型") }}<span>{{ translate("成员在创作端看到并选择的名称") }}</span></h4>
            <div class="nameGrid">
              <el-form-item :label="translate('创作端模型 ID')" for="modelRoutePublicId" required><el-input id="modelRoutePublicId" v-model="form.publicId" dir="ltr" :maxlength="128" @input="namesTouched = true" /></el-form-item>
              <el-form-item :label="translate('创作端显示名称')" for="modelRouteLabel" required><el-input id="modelRouteLabel" v-model="form.label" :maxlength="128" @input="namesTouched = true" /></el-form-item>
              <div class="enableField"><label for="modelRouteEnabled">{{ translate("启用路由") }}</label><el-switch id="modelRouteEnabled" v-model="form.enabled" :aria-label="translate('启用路由')" /></div>
            </div>
          </section>

          <section class="formSection" :aria-label="translate('转发模型')">
            <h4>{{ translate("转发模型") }}<span>{{ translate("直接勾选供应商里已添加的模型，可多选。权重越小越先用，同权重随机分流") }}</span></h4>
            <div class="pickerToolbar">
              <el-segmented v-if="!form.targets.length && !editingId" v-model="form.type" :options="routeTypeOptions" size="small" :ariaLabel="translate('模型分类')" />
              <el-tag v-else type="info" size="small" effect="plain">{{ typeLabel(form.type) }}</el-tag>
              <el-input v-model="pickerSearch" class="pickerSearch" size="small" :prefixIcon="IconSearch" :placeholder="translate('搜索模型名称')" :aria-label="translate('搜索模型名称')" clearable />
            </div>
            <div class="modelPicker" role="list">
              <template v-for="group in pickerGroups" :key="group.key">
                <p class="pickerGroup">{{ group.label }}</p>
                <div v-for="item in group.items" :key="item.key" class="pickerRow" :class="{ selected: !!selectedTarget(item.key) }" role="listitem">
                  <el-checkbox :modelValue="!!selectedTarget(item.key)" :aria-label="item.label" @update:modelValue="toggleTarget(item, !!$event)">
                    <span class="pickerModel"><modelIcon :model="item.modelId" :size="16" /><strong>{{ item.label }}</strong><span>{{ item.modelId }}</span></span>
                  </el-checkbox>
                  <label v-if="selectedTarget(item.key)" class="weightField">
                    <span>{{ translate("权重") }}</span>
                    <el-input-number v-model="selectedTarget(item.key)!.weight" size="small" :min="0" :max="100" :precision="0" controlsPosition="right" :aria-label="translate('权重')" />
                  </label>
                </div>
              </template>
              <p v-if="!pickerGroups.length" class="pickerEmpty">{{ availableError || (pickerSearch.trim() ? translate("没有匹配的模型，请更换关键词。") : translate("此分类暂无可用模型，请切换分类或配置供应商。")) }}</p>
            </div>
            <ul v-if="missingTargets.length" class="missingTargets">
              <li v-for="target in missingTargets" :key="targetKey(target)">
                <span>{{ target.upstreamModelId }} · {{ translate("所选模型已不可用") }}</span>
                <el-button link type="danger" @click="form.targets = form.targets.filter(item => targetKey(item) !== targetKey(target))">{{ translate("移除") }}</el-button>
              </li>
            </ul>
          </section>
          <details class="circuitSettings">
            <summary>{{ translate("高级设置") }} · {{ translate("连续失败后暂停转发") }}</summary>
            <p>{{ translate("达到失败次数后暂时停用该目标，冷却结束后尝试一次，成功后恢复。") }}</p>
            <div class="circuitGrid">
              <el-form-item :label="translate('连续失败次数')" for="modelRouteFailures"><el-input-number id="modelRouteFailures" v-model="form.circuit.failures" :min="1" :max="100" :precision="0" controlsPosition="right" /></el-form-item>
              <el-form-item :label="translate('熔断时长（秒）')" for="modelRouteCooldown"><el-input-number id="modelRouteCooldown" v-model="form.circuit.cooldownSeconds" :min="5" :max="86400" :precision="0" controlsPosition="right" /></el-form-item>
            </div>
          </details>
        </el-form>
        <aside class="graphPanel">
          <h4>{{ translate("转发图谱") }}</h4>
          <routeGraph :publicId="form.publicId.trim()" :label="form.label.trim()" :targets="graphTargets" />
        </aside>
      </div>
      <template #footer><div class="dialogActions"><el-button :disabled="formSaving || confirmingReload" @click="reload">{{ translate("重新加载") }}</el-button><div><el-button :disabled="formSaving || confirmingReload" @click="formVisible = false">{{ translate("取消") }}</el-button><el-button type="primary" nativeType="submit" form="modelRouteForm" :loading="formSaving" :disabled="formSaving || confirmingReload">{{ translate("保存") }}</el-button></div></div></template>
    </el-dialog>
  </article>
</template>

<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { defaultModelCircuit, getPublicModelId, getTargetKey, modelRouteSchema, modelRoutesSchema, type AdminModelRouting, type ModelCircuit, type ModelRoute, type ModelRouteTarget, type RouteAvailability } from "../config";
import { modelIcon } from "@toonflow/model-icons";
import { IconPlus, IconRefresh, IconSearch } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElCheckbox, ElDialog, ElForm, ElFormItem, ElInput, ElInputNumber, ElMessage, ElMessageBox, ElOption, ElSegmented, ElSelect, ElSwitch, ElTag, vLoading } from "element-plus";
import routeGraph, { type GraphTarget } from "./routeGraph.vue";
import type { AvailableModel, ModelCircuitState } from "../types";
import type { AdminRequest, AdminSetupStatus } from "@toonflow/multi-tenant-scaffold/admin/types";
import { useAdminMenuAvailable } from "@toonflow/multi-tenant-scaffold/admin/routes";
import routeLink from "@toonflow/multi-tenant-scaffold/admin/routeLink";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/segmented/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/switch/style/css";
import "element-plus/es/components/tag/style/css";

type RouteRow = { key: string; route: ModelRoute; configured: boolean };
type RouteState = "all" | "enabled" | "disabled" | "unconfigured" | RouteAvailability;
type RouteForm = { publicId: string; label: string; type: ModelRoute["type"]; enabled: boolean; targets: ModelRouteTarget[]; circuit: ModelCircuit };
const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string; setupStep?: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const modelTypes = ["text", "image", "video", "audio"] as const;
const routes = ref<ModelRoute[]>([]);
const availability = ref<AdminModelRouting["availability"]>(null);
const unpricedCount = computed(() => routes.value.filter(route => route.enabled && availability.value?.[route.id] === "unpriced").length);
const pricingTarget = { name: "multiTenantPrices", query: { unpriced: "1" } };
const canOpenPricing = useAdminMenuAvailable(pricingTarget.name);
const pricingPrompt = ref(false);
const batchCount = ref(0);
const batchMode = ref(false);
const selectedKeys = ref(new Set<string>());
const provider = ref("");
const configureLabel = computed(() => translate("配置路由"));
const availableModels = ref<AvailableModel[]>([]);
const circuits = ref<ModelCircuitState[]>([]);
const revision = ref(0);
const loaded = ref(false);
const loading = ref(true);
const stateTargetId = ref("");
const formVisible = ref(false);
const formSaving = ref(false);
const confirmingReload = ref(false);
const editingId = ref("");
const dialogTitle = ref("");
const formId = ref("");
const form = ref<RouteForm>(blankForm());
// 新建时对外名称跟着第一个勾选的模型走，手动改过就不再自动填。
const namesTouched = ref(false);
const pickerSearch = ref("");
const requestError = ref("");
const availableError = ref("");
const formError = ref("");
const controller = new AbortController();
let closeReloadPrompt: (() => void) | undefined;
const busy = computed(() => loading.value || formSaving.value || !!stateTargetId.value || confirmingReload.value || props.saving);
// 模型分类、状态和关键字筛选，与单机“模型列表”的分类切换一致。
const selectedType = ref<ModelRoute["type"] | "all">("all");
const selectedState = ref<RouteState>("all");
const search = ref("");
const typeOptions = computed(() => [{ label: translate("全部"), value: "all" }, ...modelTypes.map(type => ({ label: typeLabel(type), value: type }))]);
const routeTypeOptions = computed(() => modelTypes.map(type => ({ label: typeLabel(type), value: type })));
// 同一路由内的目标共用分类，跨路由查目录时还要区分模型分类。
function catalogKey(type: ModelRoute["type"], target: ModelRouteTarget | AvailableModel) {
  return `${type}:${targetKey(target)}`;
}
const availableByKey = computed(() => new Map(availableModels.value.map(item => [catalogKey(item.type, item), item])));
const setupStatus = computed<AdminSetupStatus>(() => {
  if (busy.value) return { busy: true };
  if (formVisible.value) return { dirty: true, message: translate("请先保存或取消路由编辑。") };
  if (selectedKeys.value.size) return { dirty: true, message: translate("请先确认默认路由或取消批量配置。") };
  if (!loaded.value || !availability.value || availableError.value) return { message: translate("无法确认路由状态，请重新加载。") };
  if (!availableModels.value.length) return { message: translate("暂无可用模型。可先跳过，稍后在「供应商管理」接入模型，再到「模型路由」设置转发目标。") };
  // 网关先检查售价，再解析上游。未定价时仍要核对转发目标是否存在。
  const ready = routes.value.some(route => {
    if (!route.enabled) return false;
    const state = availability.value?.[route.id];
    return state === "available" || state === "unpriced" && route.targets.some(target => availableByKey.value.has(catalogKey(route.type, target)));
  });
  if (ready) return {};
  if (routes.value.some(route => route.enabled)) return { message: translate("已启用的路由没有可用目标，请打开路由卡片重新选择转发模型。") };
  return { message: translate("请至少选择一个模型，打开「启用路由」并保存。") };
});
defineExpose({ setupStatus });

// ACT: 已添加供应商的模型还没被任何路由用到时，按原名转发到原模型列出，保存后才成为真正的路由。
// 对外名称已被其他路由占用时不再列出，避免同名两行；同一个上游模型要换个名称再卖时手动新增路由。
const rows = computed<RouteRow[]>(() => {
  const routed = new Set(routes.value.flatMap(route => route.targets.map(target => catalogKey(route.type, target))));
  const taken = new Set(routes.value.map(getPublicModelId));
  const result: RouteRow[] = routes.value.map(route => ({ key: route.id, route, configured: true }));
  for (const item of availableModels.value) {
    const key = catalogKey(item.type, item);
    const publicId = defaultPublicId(item.modelId);
    if (routed.has(key) || taken.has(publicId)) continue;
    result.push({ key, configured: false, route: {
      id: "", publicId, label: item.label, type: item.type, enabled: true,
      targets: [{ target: item.target, providerId: item.providerId, upstreamModelId: item.modelId, weight: 0 }],
      circuit: { ...defaultModelCircuit },
    } });
  }
  return result;
});
function providerKey(route: ModelRoute) {
  const target = route.targets[0]!;
  return JSON.stringify([target.target, route.type === "text" ? "text" : "media", target.providerId]);
}
const providers = computed(() => new Map(rows.value.filter(row => !row.configured).map(({ route }) => [
  providerKey(route), `${providerLabel(route, route.targets[0]!)} · ${route.type === "text" ? translate("文本供应商") : translate("媒体供应商")}`,
])));
function matchesState({ configured, route }: RouteRow) {
  if (batchMode.value) return !configured && (!provider.value || providerKey(route) === provider.value);
  if (selectedState.value === "all") return true;
  if (!configured) return selectedState.value === "unconfigured";
  if (!route.enabled) return selectedState.value === "disabled";
  return selectedState.value === "enabled" || selectedState.value === availability.value?.[route.id];
}
const visibleRows = computed(() => {
  const keyword = search.value.trim().toLocaleLowerCase();
  return rows.value.filter(matchesState).filter(({ route }) => (selectedType.value === "all" || route.type === selectedType.value)
    && [getPublicModelId(route), route.label, ...route.targets.flatMap(target => [target.upstreamModelId, providerLabel(route, target)])]
      .some(text => text.toLocaleLowerCase().includes(keyword)));
});
const selectedRows = computed(() => visibleRows.value.filter(row => selectedKeys.value.has(row.key)));
const batchError = computed(() => {
  const ids = new Set(routes.value.flatMap(route => [route.id, getPublicModelId(route)]));
  for (const { route } of selectedRows.value) {
    const id = route.publicId;
    if (!id || route.label.trim().length > 128) return t`“${route.label}”需要单独设置对外模型 ID 或显示名称。`;
    if (ids.has(id)) return t`对外模型 ID“${id}”重复，请只保留一个来源，或单独配置不同的 ID。`;
    ids.add(id);
  }
  return "";
});
watch([selectedType, search, provider], () => selectedKeys.value.clear());

function startBatch() {
  selectedState.value = "all";
  batchMode.value = true;
}
function endBatch() {
  selectedKeys.value.clear();
  provider.value = "";
  batchMode.value = false;
}
function toggleRow(row: RouteRow) {
  if (busy.value || row.configured) return;
  if (!selectedKeys.value.delete(row.key)) selectedKeys.value.add(row.key);
}
async function saveBatch() {
  if (busy.value || !batchMode.value || !selectedRows.value.length || batchError.value) return;
  const added = selectedRows.value.map(({ route }) => ({ ...route, id: crypto.randomUUID() }));
  formSaving.value = true;
  requestError.value = "";
  try {
    await saveRoutes([...routes.value, ...added]);
    if (controller.signal.aborted) return;
    endBatch();
    batchCount.value = added.length;
    if (!props.setupStep && added.some(route => availability.value?.[route.id] === "unpriced")) pricingPrompt.value = true;
    else ElMessage.success(t`已配置 ${added.length} 条模型路由`);
  } catch (cause) { showError(cause, translate("保存模型路由失败")); }
  finally { formSaving.value = false; }
}
// 弹窗左侧的模型列表：只列与路由同一分类的模型，按供应商分组。
const pickerGroups = computed(() => {
  const keyword = pickerSearch.value.trim().toLocaleLowerCase();
  const groups = new Map<string, { key: string; label: string; items: (AvailableModel & { key: string })[] }>();
  for (const item of availableModels.value) {
    if (item.type !== form.value.type || keyword && ![item.label, item.modelId, item.providerLabel].some(text => text.toLocaleLowerCase().includes(keyword))) continue;
    const groupKey = JSON.stringify([item.target, item.providerId]);
    const group = groups.get(groupKey) ?? { key: groupKey, label: `${item.providerLabel} · ${targetLabel(item.target)}`, items: [] };
    group.items.push({ ...item, key: targetKey(item) });
    groups.set(groupKey, group);
  }
  return [...groups.values()];
});
// 可用模型没读到时无从判断，不把目标标成失效，保存时交给服务端检查。
const missingTargets = computed(() => availableError.value ? [] : form.value.targets.filter(target => !availableByKey.value.has(catalogKey(form.value.type, target))));
const graphTargets = computed<GraphTarget[]>(() => form.value.targets.map(target => {
  const state = editingId.value ? circuitOf({ id: editingId.value }, target) : { open: false, failures: 0 };
  return { key: targetKey(target), modelId: target.upstreamModelId, providerLabel: providerLabel(form.value, target),
    weight: target.weight, open: state.open, failures: state.failures };
}));

function blankForm(type: ModelRoute["type"] = "text"): RouteForm {
  return { publicId: "", label: "", type, enabled: true, targets: [], circuit: { ...defaultModelCircuit } };
}
function targetKey(target: ModelRouteTarget | AvailableModel) {
  return getTargetKey("modelId" in target ? { ...target, upstreamModelId: target.modelId } : target);
}
// 对外模型 ID 只允许字母、数字和 ._:-，上游 ID 里的其他字符（如 openai/gpt-4o 的斜线）换成短横线。
function defaultPublicId(modelId: string) { return modelId.replace(/[^a-zA-Z0-9._:-]+/g, "-").replace(/^[^a-zA-Z0-9]+/, "").slice(0, 128); }
function sortedTargets(route: ModelRoute) { return [...route.targets].sort((left, right) => left.weight - right.weight); }
function circuitOf(route: Pick<ModelRoute, "id">, target: ModelRouteTarget) {
  const state = circuits.value.find(item => item.routeId === route.id && targetKey(item.target) === targetKey(target));
  return { open: !!state && state.openUntil > Date.now(), failures: state?.failures ?? 0 };
}
function typeLabel(type: ModelRoute["type"]) { return translate({ text: "文本", image: "图片", video: "视频", audio: "音频" }[type]); }
function targetLabel(target: ModelRouteTarget["target"]) { return translate(target === "backend" ? "第三方模型" : "Toonflow 云端"); }
function providerLabel(route: Pick<ModelRoute, "type">, target: ModelRouteTarget) {
  return availableByKey.value.get(catalogKey(route.type, target))?.providerLabel ?? target.providerId;
}
function selectedTarget(key: string) { return form.value.targets.find(target => targetKey(target) === key); }
function toggleTarget(item: AvailableModel, checked: boolean) {
  const key = targetKey(item);
  if (!checked) { form.value.targets = form.value.targets.filter(target => targetKey(target) !== key); return; }
  if (selectedTarget(key)) return;
  // 第一个勾选的权重为 0（最先用），之后勾选的默认排到下一档作备用，需要同档分流时把权重改成一样。
  const weight = form.value.targets.length ? Math.min(100, Math.max(...form.value.targets.map(target => target.weight)) + 1) : 0;
  form.value.targets.push({ target: item.target, providerId: item.providerId, upstreamModelId: item.modelId, weight });
  if (!namesTouched.value && form.value.targets.length === 1) { form.value.publicId = defaultPublicId(item.modelId); form.value.label = item.label; }
}
function applySnapshot(snapshot: AdminModelRouting) {
  routes.value = modelRoutesSchema.parse(snapshot.routes);
  availability.value = snapshot.availability;
  revision.value = snapshot.revision;
  loaded.value = true;
}
async function saveRoutes(next: ModelRoute[]) {
  const checked = modelRoutesSchema.safeParse(next);
  if (!checked.success) throw new Error(checked.error.issues.map(issue => translate(issue.message)).join("；"));
  const result = await props.request<AdminModelRouting>({ method: "PUT", url: "/api/multiTenant/models/save", data: { routes: checked.data, expectedRevision: revision.value }, signal: controller.signal });
  if (!controller.signal.aborted) applySnapshot(result);
}
function showError(cause: unknown, fallback: string, inForm = false) {
  if (controller.signal.aborted) return;
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  if (inForm) formError.value = cause instanceof Error ? cause.message : fallback;
  else requestError.value = cause instanceof Error ? cause.message : fallback;
}
async function load() {
  endBatch();
  loading.value = true;
  loaded.value = false;
  requestError.value = availableError.value = "";
  const [snapshot, available, states] = await Promise.allSettled([
    props.request<AdminModelRouting>({ method: "GET", url: "/api/multiTenant/models/get", signal: controller.signal }),
    props.request<AvailableModel[]>({ method: "GET", url: "/api/multiTenant/models/available", signal: controller.signal }),
    props.request<ModelCircuitState[]>({ method: "GET", url: "/api/multiTenant/models/circuits", signal: controller.signal }),
  ]);
  if (controller.signal.aborted) return;
  if (snapshot.status === "fulfilled") {
    try { applySnapshot(snapshot.value); } catch (cause) { showError(cause, translate("读取模型路由失败")); }
  } else showError(snapshot.reason, translate("读取模型路由失败"));
  if (available.status === "fulfilled") availableModels.value = available.value;
  else {
    availableModels.value = [];
    if (available.reason?.status === 401) emit("sessionExpired");
    availableError.value = available.reason instanceof Error ? available.reason.message : translate("读取可用模型失败");
  }
  circuits.value = states.status === "fulfilled" ? states.value : [];
  loading.value = false;
}
async function reload() {
  if (busy.value) return;
  if (formVisible.value || (props.setupStep && selectedKeys.value.size)) {
    confirmingReload.value = true;
    try {
      await ElMessageBox.confirm(({ close }) => { closeReloadPrompt = close; return h("span", translate("重新加载会放弃当前编辑，是否继续？")); }, translate("重新加载"), {
        confirmButtonText: translate("重新加载"), cancelButtonText: translate("取消"), type: "warning",
      });
    } catch { return; }
    finally { confirmingReload.value = false; closeReloadPrompt = undefined; }
    formVisible.value = false;
  }
  if (!controller.signal.aborted) await load();
}
function clearForm() { if (!formVisible.value) { editingId.value = ""; formId.value = ""; formError.value = ""; pickerSearch.value = ""; } }
// 只有默认行没有路由编号。已存在的路由沿用原编号。
function openRoute(route?: ModelRoute, configured = true) {
  if (busy.value || !loaded.value) return;
  editingId.value = route?.id ?? "";
  formId.value = editingId.value || crypto.randomUUID();
  dialogTitle.value = !route ? translate("新增模型路由") : configured ? translate("编辑模型路由") : configureLabel.value;
  const type = route?.type ?? (selectedType.value === "all" ? availableModels.value[0]?.type ?? "text" : selectedType.value);
  form.value = route ? { publicId: getPublicModelId(route), label: route.label, type, enabled: route.enabled, targets: route.targets.map(target => ({ ...target })), circuit: { ...route.circuit } }
    : blankForm(type);
  namesTouched.value = !!route;
  formError.value = "";
  formVisible.value = true;
}
async function saveRoute() {
  if (busy.value || !formVisible.value) return;
  if (!form.value.targets.length) { formError.value = translate("请至少勾选一个转发模型"); return; }
  // 和服务端同一口径：新建、新启用或改了类型的路由检查全部目标，其余只检查新加的目标；原有目标失效只在列表下方提示，不挡改名或停用。
  const previous = routes.value.find(route => route.id === editingId.value);
  const known = new Set(previous?.enabled && previous.type === form.value.type ? previous.targets.map(targetKey) : []);
  if (form.value.enabled && missingTargets.value.some(target => !known.has(targetKey(target)))) { formError.value = translate("所选模型已不可用，请重新选择。"); return; }
  const parsed = modelRouteSchema.safeParse({ id: formId.value, ...form.value, publicId: form.value.publicId.trim(), label: form.value.label.trim() });
  if (!parsed.success) { formError.value = parsed.error.issues.map(issue => translate(issue.message)).join("；") || translate("请检查创作端模型 ID、显示名称和转发目标。"); return; }
  const next = editingId.value ? routes.value.map(route => route.id === editingId.value ? parsed.data : route) : [...routes.value, parsed.data];
  formSaving.value = true;
  formError.value = "";
  try {
    await saveRoutes(next);
    if (controller.signal.aborted) return;
    formVisible.value = false;
    ElMessage.success(translate("模型路由已保存"));
  } catch (cause) { showError(cause, translate("保存模型路由失败"), true); }
  finally { formSaving.value = false; }
}
async function changeState(route: ModelRoute) {
  if (busy.value || !loaded.value) return;
  stateTargetId.value = route.id;
  requestError.value = "";
  try {
    if (route.enabled) {
      try {
        await ElMessageBox.confirm(({ close }) => {
          closeReloadPrompt = close;
          return h("span", t`停用后，成员将无法再使用模型“${route.label}”发起新任务。`);
        }, translate("停用模型路由"), {
          type: "warning", confirmButtonText: translate("确认停用"), cancelButtonText: translate("取消"), closeOnClickModal: false,
        });
      } catch { return; }
      finally { closeReloadPrompt = undefined; }
      if (controller.signal.aborted) return;
    }
    await saveRoutes(routes.value.map(item => item.id === route.id ? { ...item, enabled: !item.enabled } : item));
    if (controller.signal.aborted) return;
    ElMessage.success(route.enabled ? translate("路由已停用") : translate("路由已启用"));
  } catch (cause) { showError(cause, translate("保存模型路由失败")); }
  finally { stateTargetId.value = ""; }
}

onMounted(load);
onBeforeUnmount(() => { controller.abort(); closeReloadPrompt?.(); });
</script>

<style lang="scss" scoped>
// 卡片照单机“模型列表”（modelCatalog）的样式。
.priceLink { color: var(--el-color-primary); margin-inline-start: 10px; &:hover { text-decoration: underline; } }
.modelsPage {
  .catalogToolbar, .batchToolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;

    .typeSwitch { max-width: 100%; overflow-x: auto; }
    .stateSelect { width: 135px; }
    .providerSelect { width: 180px; }
    .modelSearch { width: 220px; max-width: 100%; margin-inline-start: auto; }
  }
  &.setupRoutes .catalogToolbar {
    gap: 8px;
    .stateSelect, .providerSelect { flex: 1 1 120px; }
    .modelSearch { flex: 2 1 170px; min-width: 0; }
  }
  .batchToolbar {
    .el-checkbox { margin-inline-end: 0; }
    span { margin-inline-end: auto; color: var(--el-text-color-secondary); }
    .el-button { margin: 0; }
  }
  .catalogGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
    align-items: stretch;
    gap: 12px;
    min-width: 0;
    min-height: 60px;
    margin-top: -12px;

    .modelCard {
      position: relative;
      isolation: isolate;
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 0;
      padding: 18px;
      overflow: hidden;
      border: 1px solid var(--el-border-color-light);
      border-radius: var(--ui-radius-large, 12px);
      background: var(--el-bg-color-overlay);
      transition: border-color 150ms ease;

      cursor: pointer;

      &:hover, &:focus-within { border-color: var(--el-border-color-dark); }
      &.unconfigured { border-style: dashed; }
      &.selected { border: 1px solid var(--el-color-primary); background: var(--el-color-primary-light-9); }
      &.disabled { .modelHeader, .routeTargets { opacity: 0.6; } }

      .modelGlow { position: absolute; z-index: -1; top: -32px; inset-inline-start: -24px; width: 112px; height: 112px; opacity: 0.18; filter: blur(24px); pointer-events: none; }
      .modelHeader {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        min-width: 0;

        .modelIconBox { display: grid; place-items: center; flex-shrink: 0; width: 40px; height: 40px; border-radius: var(--ui-radius, 8px); background: var(--el-fill-color-light); }
        .modelHeading {
          flex: 1;
          min-width: 0;

          h3 {
            margin: 0 0 5px;
            font-size: 14px;
            line-height: 1.5;

            .cardOpen { padding: 0; border: 0; background: none; color: var(--el-text-color-primary); font: inherit; font-weight: 600; text-align: start; overflow-wrap: anywhere; cursor: pointer; &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; } }
          }
          .modelType { color: var(--el-text-color-secondary); font-size: 12px; overflow-wrap: anywhere; }
        }
        .statusTag, .stateSwitch { flex-shrink: 0; }
        .stateSwitch { display: flex; align-items: center; gap: 6px; height: 24px; cursor: default; }
      }
      .routeTargets {
        display: grid;
        gap: 6px;
        margin: 0;
        padding: 10px 12px;
        border-radius: var(--ui-radius, 8px);
        background: var(--el-fill-color-light);
        list-style: none;
        font-size: 12px;

        li {
          display: grid;
          grid-template-columns: auto 16px minmax(0, 1fr) auto;
          grid-template-areas: "tier icon model weight" ". . provider provider";
          align-items: center;
          gap: 2px 6px;

          .targetTier { grid-area: tier; padding: 0 5px; border-radius: 4px; background: var(--el-fill-color); color: var(--el-text-color-secondary); line-height: 18px; &.primaryTier { background: var(--el-color-primary-light-9); color: var(--el-color-primary); } }
          .modelIcon { grid-area: icon; }
          .targetModel { grid-area: model; overflow: hidden; color: var(--el-text-color-primary); font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
          .targetProvider { grid-area: provider; overflow: hidden; color: var(--el-text-color-secondary); text-overflow: ellipsis; white-space: nowrap; }
          .targetWeight { grid-area: weight; color: var(--el-text-color-secondary); &.openWeight { color: var(--el-color-danger); } }
          &.openTarget .targetModel { color: var(--el-color-danger); }
        }
      }
    }
  }
  .noModels {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    a { margin-inline-start: auto; color: var(--el-color-primary); text-decoration: none; &:hover { text-decoration: underline; } }
  }
  .emptyText { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
}
.routeFormError { margin-bottom: 12px; }
.routeEditor {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(320px, 1fr);
  gap: 20px;
  max-height: min(680px, calc(100dvh - 210px));
  overflow-y: auto;
  padding: 2px 4px 2px 0;

  h4 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    margin: 0 0 10px;
    font-size: 14px;
    font-weight: 600;

    span { color: var(--el-text-color-secondary); font-size: 12px; font-weight: 400; }
  }
  .routeForm {
    display: grid;
    gap: 22px;
    min-width: 0;

    .el-form-item { margin-bottom: 0; }
    .nameGrid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
      align-items: end;
      gap: 12px;

      .enableField { display: flex; align-items: center; gap: 8px; height: 32px; label { color: var(--el-text-color-regular); font-size: 13px; } }
    }
    .pickerToolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; .pickerSearch { width: 200px; margin-inline-start: auto; } }
    .modelPicker {
      max-height: 260px;
      overflow-y: auto;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: 8px;

      .pickerGroup { position: sticky; top: 0; z-index: 1; margin: 0; padding: 6px 12px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 12px; }
      .pickerRow {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        min-height: 40px;
        padding: 0 12px;
        border-top: 1px solid var(--el-border-color-extra-light);

        &.selected { background: var(--el-color-primary-light-9); }
        .el-checkbox { min-width: 0; height: auto; margin: 0; :deep(.el-checkbox__label) { min-width: 0; } }
        .pickerModel {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;

          strong { font-size: 13px; font-weight: 500; white-space: nowrap; }
          span { overflow: hidden; color: var(--el-text-color-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
        }
        .weightField { display: flex; flex-shrink: 0; align-items: center; gap: 6px; span { color: var(--el-text-color-secondary); font-size: 12px; } .el-input-number { width: 96px; } }
      }
      .pickerEmpty { margin: 0; padding: 20px; color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
    }
    .missingTargets {
      margin: 8px 0 0;
      padding: 0;
      list-style: none;
      font-size: 12px;

      li { display: flex; align-items: center; justify-content: space-between; color: var(--el-color-danger); }
    }
    .circuitSettings {
      summary { cursor: pointer; font-size: 13px; font-weight: 500; }
      p { font-size: 12px; color: var(--el-text-color-secondary); }
    }
    .circuitGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; .el-input-number { width: 100%; } }
  }
  .graphPanel { position: sticky; top: 0; align-self: start; min-width: 0; }
  @media (max-width: 860px) {
    grid-template-columns: minmax(0, 1fr);

    .graphPanel { position: static; order: -1; }
    .routeForm .nameGrid { grid-template-columns: minmax(0, 1fr); }
  }
}
.dialogActions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; }
</style>
