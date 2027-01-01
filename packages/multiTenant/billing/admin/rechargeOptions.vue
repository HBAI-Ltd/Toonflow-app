<template>
  <section class="settingSection rechargeOptions" :class="{ guided }" :aria-labelledby="titleId">
    <div class="settingHeader">
      <div class="settingInfo">
        <h3 :id="titleId">{{ translate("充值面额") }}</h3>
        <p v-if="rateConfigured" class="description">
          {{ guided ? t`1 元 = ${unitsPerYuan} ${billingUnit}，到账金额可修改。` : t`新面额按 1 元 = ${unitsPerYuan} ${billingUnit} 自动填写到账金额，可手动修改。已有面额保持不变。` }}
        </p>
      </div>
      <el-button size="small" :icon="IconPlus" :disabled="options.length >= 12" @click="addOption">{{ translate("添加面额") }}</el-button>
    </div>
    <div v-if="options.length" class="settingCard">
      <div v-for="(option, index) in options" :key="option.id" class="settingRow optionRow">
        <div class="optionFields">
          <el-input v-model="option.pay" :aria-label="translate('支付金额')" inputmode="decimal" autocomplete="off" :maxlength="20" @input="fillCredit(option, $event)">
            <template #prepend>{{ guided ? translate("支付") : translate("支付金额") }}</template>
          </el-input>
          <el-input v-model="option.credit" :aria-label="translate('到账金额')" inputmode="decimal" autocomplete="off" :maxlength="20" @input="automaticCredits.delete(option.id)">
            <template #prepend>{{ guided ? translate("到账") : translate("到账金额") }}</template>
            <template #append><span class="unit" :title="billingUnit">{{ billingUnit }}</span></template>
          </el-input>
        </div>
        <el-button v-if="!guided || options.length > 1" text type="danger" :icon="IconTrash" :aria-label="translate('移除')" @click="removeOption(index)">
          <template v-if="!guided">{{ translate("移除") }}</template>
        </el-button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useId, watch } from "vue";
import { IconPlus, IconTrash } from "@tabler/icons-vue";
import { ElButton, ElInput } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { rechargeCredit, type RechargeSettings } from "../config";
import { billingUnit, unitsPerYuan } from "../unit";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/input/style/css";

const { rateConfigured, guided } = defineProps<{ rateConfigured: boolean; guided?: boolean }>();
const options = defineModel<RechargeSettings["options"]>({ required: true });
const titleId = useId();
const automaticCredits = new Set<string>();

function addOption() {
  if (options.value.length >= 12) return;
  const id = crypto.randomUUID();
  if (rateConfigured) automaticCredits.add(id);
  options.value.push({ id, pay: "", credit: "" });
}

function removeOption(index: number) {
  const [removed] = options.value.splice(index, 1);
  if (removed) automaticCredits.delete(removed.id);
}

function fillCredit(option: RechargeSettings["options"][number], pay: string) {
  if (automaticCredits.has(option.id)) option.credit = rechargeCredit(pay.trim(), unitsPerYuan.value);
}

// 保存或重新读取后，已有面额不再跟随比例自动变动。
watch(options, list => {
  automaticCredits.clear();
  if (guided && !list.length) addOption();
}, { immediate: true });
</script>

<style scoped lang="scss">
.rechargeOptions {
  container: rechargeOptions / inline-size;
  .optionRow {
    .optionFields {
      display: grid; flex: 1; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; min-width: 0;
      .unit { max-width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      @container rechargeOptions (max-width: 550px) { grid-template-columns: minmax(0, 1fr); }
    }
    .el-button { flex-shrink: 0; margin: 0; }
  }
  &.guided {
    display: grid; gap: 12px; min-width: 0;
    .settingHeader {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      .settingInfo {
        min-width: 0;
        h3 { font-size: 14px; font-weight: 600; line-height: 1.5; margin: 0; }
        .description { color: var(--el-text-color-regular); font-size: 13px; margin: 4px 0 0; }
      }
      .el-button { min-height: 32px; }
    }
    .settingCard {
      display: grid; gap: 10px;
      .optionRow {
        display: flex; gap: 8px; align-items: center;
        .optionFields {
          :deep(.el-input-group__prepend), :deep(.el-input-group__append) { padding-inline: 10px; }
          .unit { max-width: min(70px, 19cqi); }
        }
        .el-button { width: 34px; height: 34px; padding: 0; }
      }
    }
  }
}
</style>
