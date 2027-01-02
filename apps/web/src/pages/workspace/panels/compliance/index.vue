<template>
  <div class="compliancePanel">
    <header class="cpHeader">
      <div>
        <h2 class="cpTitle">合规收益</h2>
        <p class="cpSubtitle">合规自检 · 相似作品筛查 · 四路径收益测算</p>
      </div>
      <el-button size="small" type="primary" :icon="FolderOpened" @click="saveReport">保存合规报告</el-button>
    </header>

    <section class="cpSection">
      <div class="sectionHeader">
        <h3>合规自检（依据《人工智能生成合成内容标识办法》）</h3>
        <div class="checkStats">
          <el-tag size="small" type="success">已完成 {{ doneChecks }}</el-tag>
          <el-tag size="small" type="info">待确认 {{ pendingChecks }}</el-tag>
        </div>
      </div>
      <div class="checkList">
        <div v-for="item in checklist" :key="item.key" class="checkItem" :class="item.status">
          <div class="checkInfo">
            <div class="checkTitle">
              <strong>{{ item.title }}</strong>
              <el-tag size="small" :type="item.required ? 'danger' : 'info'" effect="plain">{{ item.required ? "强制" : "建议" }}</el-tag>
            </div>
            <p class="checkDesc">{{ item.description }}</p>
          </div>
          <el-radio-group :model-value="item.status" size="small" @change="setCheckStatus(item.key, $event)">
            <el-radio-button value="pending">待确认</el-radio-button>
            <el-radio-button value="done">已完成</el-radio-button>
            <el-radio-button value="skipped">不适用</el-radio-button>
          </el-radio-group>
        </div>
      </div>
    </section>

    <section class="cpSection">
      <div class="sectionHeader">
        <h3>AI 标识与备案校验</h3>
        <el-button size="small" :icon="CircleCheck" :loading="verifying" @click="runComplianceChecks">运行校验</el-button>
      </div>
      <div class="verifyGrid">
        <div class="verifyBlock">
          <h4>显式标识五项</h4>
          <el-checkbox v-model="aigcForm.headerFirstFiveSeconds">片头前 5 秒出现</el-checkbox>
          <el-checkbox v-model="aigcForm.lastingAtLeastThreeSeconds">持续不少于 3 秒</el-checkbox>
          <el-checkbox v-model="aigcForm.centered">居中展示</el-checkbox>
          <el-checkbox v-model="aigcForm.unobstructed">不被遮挡</el-checkbox>
          <el-checkbox v-model="aigcForm.preservedInClips">切片保留</el-checkbox>
          <el-tag v-if="aigcResult" size="small" :type="aigcResult.pass ? 'success' : 'danger'">
            {{ aigcResult.pass ? "五项齐全" : `未满足 ${aigcResult.unmet.length} 项` }}
          </el-tag>
        </div>
        <div class="verifyBlock">
          <h4>C2PA 隐式标识</h4>
          <el-input v-model="c2paForm.modelId" size="small" placeholder="生成模型 ID" />
          <el-input v-model="c2paForm.trainingDataCutoff" size="small" placeholder="训练数据截止时间，如 2025-12" />
          <el-input v-model="c2paForm.tags" size="small" placeholder="画面语义标签，用逗号分隔" />
          <el-tag v-if="c2paResult" size="small" :type="c2paResult.pass ? 'success' : 'danger'">
            {{ c2paResult.pass ? "三断言齐全" : `缺少 ${c2paResult.missing.length} 项` }}
          </el-tag>
        </div>
        <div class="verifyBlock">
          <h4>备案材料</h4>
          <el-input v-model="filingForm.licenseDoc" size="small" placeholder="授权书编号或摘要" />
          <el-input v-model="filingForm.filingNo" size="small" placeholder="备案号" />
          <el-date-picker v-model="filingForm.plannedOnlineAt" size="small" type="date" value-format="YYYY-MM-DD" placeholder="计划上线日期" class="filingDate" />
          <el-tag v-if="filingResult" size="small" :type="filingResult.pass ? 'success' : 'danger'">
            {{ filingResult.pass ? "材料可上线" : `阻断 ${filingResult.blocks.length} 项` }}
          </el-tag>
          <ul v-if="filingResult && !filingResult.pass" class="verifyFailures">
            <li v-for="block in filingResult.blocks" :key="block">{{ block }}</li>
          </ul>
        </div>
      </div>
      <el-alert v-if="selfCheckResult" :type="selfCheckResult.pass ? 'success' : 'warning'" :closable="false" show-icon
        :title="selfCheckResult.pass ? '服务端自检：七项检查均已确认' : `服务端自检：仍有 ${selfCheckResult.todo.length} 项待确认`" />
      <ul v-if="verifyFailures.length" class="verifyFailures">
        <li v-for="item in verifyFailures" :key="item">{{ item }}</li>
      </ul>
    </section>

    <section class="cpSection">
      <div class="sectionHeader">
        <h3>相似作品筛查</h3>
        <el-button size="small" :icon="Search" :loading="screening" @click="runScreening">开始筛查</el-button>
      </div>
      <el-input v-model="screenInput" type="textarea" :rows="3" resize="vertical" placeholder="输入项目简介或生成提示词，用于防撞与相似作品筛查" />
      <el-alert type="info" :closable="false" show-icon title="相似作品为 AI 推测的参考线索，不构成真实版权检索结论，商用前请人工核实。" />
      <div v-if="ipHits.length" class="ipHits">
        <el-alert v-for="hit in ipHits" :key="hit" type="warning" :closable="false" show-icon :title="hit" class="ipHit" />
      </div>
      <ul v-if="similarWorks.length" class="similarList">
        <li v-for="work in similarWorks" :key="work" class="similarItem">{{ work }}</li>
      </ul>
      <p v-else-if="screened" class="emptyNote">未发现明显相似作品线索。</p>
    </section>

    <section class="cpSection">
      <div class="sectionHeader">
        <h3>四路径收益测算</h3>
        <el-button size="small" :icon="Calculator" :loading="estimating" @click="runEstimate">生成测算</el-button>
      </div>
      <div class="estimateForm">
        <el-input v-model="estimateName" size="small" placeholder="项目名称" class="estimateName" />
        <el-input-number v-model="estimateEpisodes" size="small" :min="1" :max="999" aria-label="集数" />
        <el-input-number v-model="estimateViews" size="small" :min="1" :max="10000" aria-label="预期单集播放（万）" />
      </div>
      <el-table v-if="estimates.length" :data="estimates" size="small" border>
        <el-table-column prop="outlet" label="出口" width="110" />
        <el-table-column prop="expectedPerWan" label="每万收益(元)" width="110" align="right" />
        <el-table-column prop="expectedCost" label="预期成本(元)" width="110" align="right" />
        <el-table-column label="回收周期" width="100" align="right">
          <template #default="{ row }">{{ row.paybackPeriodDays < 0 ? "—" : row.paybackPeriodDays + " 天" }}</template>
        </el-table-column>
        <el-table-column prop="basis" label="收益口径" min-width="200" show-overflow-tooltip />
      </el-table>
      <p class="estimateNote">国内分账 / 出海 / IP 合作 / 配方交易四路径对比，仅供决策参照，不构成收益承诺。</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconSearch as Search, IconFolderOpen as FolderOpened, IconCalculator as Calculator, IconCircleCheck as CircleCheck } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText } from "@/lib/agentText";
import { addBusinessRecord } from "@/lib/businessRecords";
import {
  checkAigcMark,
  validateC2pa,
  validateFiling,
  runSelfCheck,
  type AigcFiveResult,
  type C2paResult,
  type FilingResult,
  type SelfCheckResult,
  type SelfCheckItem,
} from "@/lib/complianceCheck";
import http from "@/lib/http";

type CheckStatus = "pending" | "done" | "skipped";

interface CheckItem {
  key: string;
  title: string;
  description: string;
  required: boolean;
  status: CheckStatus;
}

interface RevenueEstimate {
  outlet: string;
  expectedPerWan: number;
  expectedCost: number;
  paybackPeriodDays: number;
  basis: string;
  note: string;
}

const checklist = ref<CheckItem[]>([
  { key: "explicitMark", title: "显式标识", description: "片头/画面添加「AI生成」可见标识，不被遮挡", required: true, status: "pending" },
  { key: "implicitMark", title: "隐式标识", description: "文件元数据或 C2PA manifest 中包含 AI 生成声明", required: true, status: "pending" },
  { key: "truthfulness", title: "内容真实性", description: "不含虚假新闻、误导性信息或伪造事实", required: true, status: "pending" },
  { key: "portrait", title: "肖像权", description: "真人形象、声音均已取得授权，未冒用他人形象", required: true, status: "pending" },
  { key: "copyright", title: "著作权", description: "素材、音乐、字体、参考图均已获授权或属可商用范围", required: true, status: "pending" },
  { key: "minors", title: "未成年人保护", description: "不含危害未成年人身心健康的内容", required: false, status: "pending" },
  { key: "platformRules", title: "平台规则", description: "符合目标平台的 AI 内容发布政策与备案要求", required: false, status: "pending" },
]);

const workspace = useWorkspaceStore();
const screenInput = ref("");
const screening = ref(false);
const screened = ref(false);
const similarWorks = ref<string[]>([]);
const ipHits = ref<string[]>([]);
const estimateName = ref("");
const estimateEpisodes = ref(10);
const estimateViews = ref(5);
const estimating = ref(false);
const estimates = ref<RevenueEstimate[]>([]);

const aigcForm = reactive({
  headerFirstFiveSeconds: false,
  lastingAtLeastThreeSeconds: false,
  centered: false,
  unobstructed: false,
  preservedInClips: false,
});
const aigcResult = ref<AigcFiveResult | null>(null);
const c2paForm = reactive({ modelId: "", trainingDataCutoff: "", tags: "" });
const c2paResult = ref<C2paResult | null>(null);
const filingForm = reactive({ licenseDoc: "", filingNo: "", plannedOnlineAt: "" });
const filingResult = ref<FilingResult | null>(null);
const selfCheckResult = ref<SelfCheckResult | null>(null);
const verifyFailures = ref<string[]>([]);
const verifying = ref(false);

const doneChecks = computed(() => checklist.value.filter(item => item.status === "done").length);
const pendingChecks = computed(() => checklist.value.filter(item => item.status === "pending").length);

const ipRules: { regex: RegExp; reason: string }[] = [
  { regex: /复刻|临摹|仿造.*?(米老鼠|唐老鸭|白雪公主|哈利波特|蜘蛛侠|蝙蝠侠|龙珠|海贼王|火影|死神)/i, reason: "内容包含明确复刻知名有版权 IP 的描述" },
  { regex: /(模仿|仿照|风格像).*(梵高|毕加索|达芬奇|宫崎骏|新海诚|今敏|细田守|金敏|大友克洋)/i, reason: "内容要求模仿知名艺术家风格" },
];

function setCheckStatus(key: string, status: string | number | boolean | undefined) {
  const item = checklist.value.find(entry => entry.key === key);
  if (item && status !== undefined) item.status = status as CheckStatus;
}

async function runScreening() {
  const content = screenInput.value.trim();
  if (!content) { ElMessage.warning("请先输入项目简介或提示词"); return; }
  screening.value = true;
  screened.value = false;
  similarWorks.value = [];
  ipHits.value = ipRules.filter(rule => rule.regex.test(content)).map(rule => rule.reason);
  try {
    const answer = await requestAgentText([
      "请根据以下项目简介，列出可能相似的已知影视/短剧/动漫作品（最多 5 部），并简述相似点。",
      "要求：每行一部，格式「作品名：相似点」。不确定就回答「无明显相似作品」。不要编造不存在的作品。",
      `项目简介：${content.slice(0, 2000)}`,
    ].join("\n"));
    similarWorks.value = answer.split(/\r?\n/).map(line => line.trim()).filter(line => line && !/无明显相似作品/.test(line)).slice(0, 5);
  } catch (error) {
    ElMessage.warning(`AI 筛查不可用：${error instanceof Error ? error.message : String(error)}，已保留本地 IP 规则结果`);
  } finally {
    screened.value = true;
    screening.value = false;
  }
}

async function runEstimate() {
  if (!estimateName.value.trim()) { ElMessage.warning("请输入项目名称"); return; }
  estimating.value = true;
  try {
    const result = await http<{ estimates: RevenueEstimate[] }>({
      method: "POST",
      url: "/api/revenue/estimate",
      data: { projectName: estimateName.value.trim(), plan: { episodes: estimateEpisodes.value, expectedViewsPerEpisode: estimateViews.value } },
    });
    estimates.value = result.estimates;
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    estimating.value = false;
  }
}

function currentSelfCheckItems(): SelfCheckItem[] {
  return checklist.value.map(item => ({
    key: item.key,
    label: item.title,
    state: item.status === "done" ? "done" : item.status === "skipped" ? "na" : "todo",
  }));
}

async function runComplianceChecks() {
  verifying.value = true;
  verifyFailures.value = [];
  const tags = c2paForm.tags.split(/[,，、\s]+/).map(tag => tag.trim()).filter(Boolean);
  const [self, aigc, c2pa, filing] = await Promise.allSettled([
    runSelfCheck(currentSelfCheckItems()),
    checkAigcMark({ ...aigcForm }),
    validateC2pa({ modelId: c2paForm.modelId.trim(), trainingDataCutoff: c2paForm.trainingDataCutoff.trim(), frameSemanticTags: tags }),
    filingForm.plannedOnlineAt
      ? validateFiling({ licenseDoc: filingForm.licenseDoc.trim(), filingNo: filingForm.filingNo.trim(), plannedOnlineAt: filingForm.plannedOnlineAt })
      : Promise.reject(new Error("请填写计划上线日期")),
  ]);
  selfCheckResult.value = self.status === "fulfilled" ? self.value : null;
  aigcResult.value = aigc.status === "fulfilled" ? aigc.value : null;
  c2paResult.value = c2pa.status === "fulfilled" ? c2pa.value : null;
  filingResult.value = filing.status === "fulfilled" ? filing.value : null;
  for (const [label, result] of [["自检七项", self], ["显式标识", aigc], ["C2PA 断言", c2pa], ["备案材料", filing]] as const) {
    if (result.status === "rejected") verifyFailures.value.push(`${label}校验失败：${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
  }
  if (!verifyFailures.value.length) ElMessage.success("合规校验已完成");
  verifying.value = false;
}

async function saveReport() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  const requiredPending = checklist.value.filter(item => item.required && item.status === "pending");
  let serverCheck: SelfCheckResult | null = null;
  try {
    serverCheck = await runSelfCheck(currentSelfCheckItems());
    selfCheckResult.value = serverCheck;
  } catch {
    // ACT: 服务端不可用时保留本地强制项判断，不阻塞报告保存，但报告不写入服务端结论。
  }
  const pendingCount = serverCheck ? serverCheck.todo.length : requiredPending.length;
  try {
    await addBusinessRecord(directory, "compliance", {
      title: `合规报告 ${new Date().toLocaleString()}`,
      status: pendingCount ? "pending" : "done",
      fields: {
        checklist: checklist.value.map(item => ({ key: item.key, title: item.title, required: item.required, status: item.status })),
        selfCheck: serverCheck,
        aigc: aigcResult.value,
        c2pa: c2paResult.value,
        filing: filingResult.value,
        ipHits: ipHits.value,
        similarWorks: similarWorks.value,
        estimates: estimates.value,
        estimateInput: { projectName: estimateName.value, episodes: estimateEpisodes.value, expectedViewsPerEpisode: estimateViews.value },
      },
    });
    if (pendingCount) ElMessage.warning(`报告已保存，但仍有 ${pendingCount} 项检查未确认`);
    else ElMessage.success("合规报告已保存到 business/compliance.json");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
</script>

<style scoped lang="scss">
.compliancePanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cpHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  .cpTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .cpSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.cpSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;

  .sectionHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    h3 { margin: 0; font-size: 14px; }
  }
}

.checkStats { display: flex; gap: 8px; }

.checkList {
  display: flex;
  flex-direction: column;
  gap: 8px;

  .checkItem {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--el-border-color-lighter);
    flex-wrap: wrap;

    &.done { background: var(--el-color-success-light-9); }
    &.skipped { opacity: 0.6; }

    .checkInfo { flex: 1; min-width: 240px; }
    .checkTitle { display: flex; align-items: center; gap: 8px; font-size: 13px; }
    .checkDesc { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.verifyGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}

.verifyBlock {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;

  h4 { margin: 0 0 2px; font-size: 13px; }
  .filingDate { width: 100%; }
}

.verifyFailures {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  color: var(--el-color-danger);
}

.ipHits { display: flex; flex-direction: column; gap: 6px; }
.ipHit { margin: 0; }

.similarList {
  margin: 0;
  padding: 0 0 0 18px;
  font-size: 13px;
  line-height: 1.8;
}

.emptyNote { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }

.estimateForm {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  .estimateName { width: 200px; }
}

.estimateNote { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
</style>
