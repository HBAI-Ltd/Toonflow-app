<template>
  <div class="overseasPanel">
    <header class="ovHeader">
      <div>
        <h2 class="ovTitle">出海工作流</h2>
        <p class="ovSubtitle">目标市场 × 内容 → 市场策略/改编/合规/风险/术语五块策划</p>
      </div>
      <el-button size="small" :icon="FolderOpened" :disabled="!result" @click="saveDraft">保存草稿</el-button>
    </header>

    <section class="ovSection">
      <div class="ovForm">
        <el-select v-model="market" size="small" class="marketSelect" aria-label="目标市场">
          <el-option v-for="item in markets" :key="item" :label="item" :value="item" />
        </el-select>
        <el-input v-model="content" type="textarea" :rows="4" resize="vertical" placeholder="粘贴要出海的内容简介或剧本" />
        <div class="formRow">
          <el-button type="primary" size="small" :loading="running" :icon="Wand" @click="generate">{{ result ? "再生成" : "生成出海策划" }}</el-button>
          <el-button v-if="running" size="small" type="danger" @click="stop">停止</el-button>
        </div>
      </div>
      <p class="fixedNote">发行渠道：DramaBox / DramaWave / NetShort / ReelShort / TikTok / YouTube；文化适配：台词、习俗与付费习惯本地化；合规声明：出海内容须符合目标市场法律与平台政策。</p>
    </section>

    <el-alert v-if="fallbackUsed" type="warning" :closable="false" show-icon title="AI 生成失败，已使用本地模板兜底，请人工补全后再发行。" />

    <section v-if="result" class="ovSection">
      <div class="resultGrid">
        <div v-for="block in resultBlocks" :key="block.label" class="resultCard">
          <h4>{{ block.label }}</h4>
          <pre>{{ block.text }}</pre>
        </div>
      </div>
    </section>

    <section class="ovSection">
      <h3>出海草稿</h3>
      <el-table :data="drafts" size="small" border empty-text="暂无草稿">
        <el-table-column prop="title" label="草稿" min-width="160" show-overflow-tooltip />
        <el-table-column label="市场" width="100"><template #default="{ row }">{{ row.fields.market }}</template></el-table-column>
        <el-table-column label="时间" width="160"><template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template></el-table-column>
        <el-table-column label="操作" width="140">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="loadDraft(row as BusinessRecord)">载入</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconWand as Wand, IconFolderOpen as FolderOpened } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText, extractJsonBlock } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

interface OverseasPlan {
  marketStrategy: string;
  adaptation: string;
  compliance: string;
  risks: string;
  glossary: string;
}

const markets = ["东南亚", "北美", "欧洲", "中东", "日韩", "拉美"];

const workspace = useWorkspaceStore();
const market = ref("东南亚");
const content = ref("");
const result = ref<OverseasPlan>();
const running = ref(false);
const fallbackUsed = ref(false);
const drafts = ref<BusinessRecord[]>([]);
let controller: AbortController | undefined;

const resultBlocks = computed(() => result.value ? [
  { label: "市场策略", text: result.value.marketStrategy },
  { label: "内容改编", text: result.value.adaptation },
  { label: "合规要点", text: result.value.compliance },
  { label: "风险提示", text: result.value.risks },
  { label: "术语表", text: result.value.glossary },
] : []);

function normalizePlan(input: Partial<OverseasPlan>): OverseasPlan {
  return {
    marketStrategy: input.marketStrategy?.trim() || "待补全",
    adaptation: input.adaptation?.trim() || "待补全",
    compliance: input.compliance?.trim() || "须符合目标市场法律与平台政策",
    risks: input.risks?.trim() || "待补全",
    glossary: input.glossary?.trim() || "待补全",
  };
}

function localPlan(): OverseasPlan {
  return normalizePlan({
    marketStrategy: `${market.value}：优先 DramaBox/ReelShort 分发，配合 TikTok 切片引流。`,
    adaptation: "台词口语化并本地化，人名与习俗按目标市场调整，单集保持 1-2 分钟。",
    risks: "注意宗教与文化的敏感点，付费点需按当地支付习惯重新设计。",
    glossary: "待人工补充术语对照。",
  });
}

async function generate() {
  if (!content.value.trim()) { ElMessage.warning("请先输入内容"); return; }
  running.value = true;
  fallbackUsed.value = false;
  controller = new AbortController();
  try {
    const answer = await requestAgentText([
      `你是短剧出海策划专家。针对目标市场「${market.value}」，为以下内容生成出海策划。`,
      `内容：${content.value.slice(0, 4000)}`,
      "输出单个 JSON 对象，不要 markdown 包裹，不要解释：",
      '{"marketStrategy":"市场策略","adaptation":"内容改编","compliance":"合规要点","risks":"风险提示","glossary":"术语表（源语言→目标语言）"}',
      "五项均为字符串，每项 2-4 句。",
    ].join("\n"), { signal: controller.signal });
    result.value = normalizePlan(extractJsonBlock(answer) as Partial<OverseasPlan>);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    result.value = localPlan();
    fallbackUsed.value = true;
  } finally {
    running.value = false;
    controller = undefined;
  }
}

function stop() {
  controller?.abort();
}

async function saveDraft() {
  const directory = workspace.project?.directory;
  if (!directory || !result.value) { ElMessage.warning("请先选择工作目录并生成策划"); return; }
  try {
    await addBusinessRecord(directory, "overseas", {
      title: `${market.value}出海 ${new Date().toLocaleString()}`,
      status: "draft",
      fields: { market: market.value, content: content.value, plan: result.value, fallback: fallbackUsed.value },
    });
    await reload();
    ElMessage.success("出海草稿已保存");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function loadDraft(record: BusinessRecord) {
  market.value = String(record.fields.market ?? "东南亚");
  content.value = String(record.fields.content ?? "");
  result.value = normalizePlan((record.fields.plan ?? {}) as Partial<OverseasPlan>);
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "overseas", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    drafts.value = (await readBusinessRecords(directory, "overseas")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.overseasPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ovHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .ovTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .ovSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.ovSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.ovForm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  .marketSelect { width: 160px; }
  .formRow { display: flex; gap: 8px; }
}

.fixedNote { margin: 10px 0 0; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.6; }

.resultGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 10px;

  .resultCard {
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    h4 { margin: 0 0 6px; font-size: 13px; color: var(--el-color-primary); }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: 12px; line-height: 1.6; }
  }
}
</style>
