<template>
  <div class="govPanel">
    <header class="govHeader">
      <div>
        <h2 class="govTitle">共创治理</h2>
        <p class="govSubtitle">贡献积分 · 合伙人阶梯 · 提案票决 · 可持续监测</p>
      </div>
      <div class="govActions">
        <el-button size="small" :icon="Plus" @click="openContribution">登记贡献</el-button>
        <el-button size="small" type="primary" :icon="Plus" @click="openProposal">发起提案</el-button>
      </div>
    </header>

    <div class="govStats">
      <div class="statCard"><span class="statValue">{{ totalScore }}</span><span class="statLabel">累计积分</span></div>
      <div class="statCard"><span class="statValue">{{ partnerCount }}</span><span class="statLabel">合伙人</span></div>
      <div class="statCard"><span class="statValue">{{ openProposals }}</span><span class="statLabel">进行中提案</span></div>
      <div class="statCard">
        <span class="statValue">{{ coverageDays === null ? "—" : `${coverageDays} 天` }}</span>
        <span class="statLabel">收益覆盖天数</span>
      </div>
    </div>

    <el-tabs v-model="activeTab" class="govTabs">
      <el-tab-pane label="贡献积分" name="contribution" />
      <el-tab-pane label="合伙人阶梯" name="partner" />
      <el-tab-pane label="提案票决" name="proposal" />
      <el-tab-pane label="AI 治理简报" name="brief" />
    </el-tabs>

    <section v-show="activeTab === 'contribution'" class="govSection">
      <el-table :data="contributions" size="small" border empty-text="暂无贡献记录">
        <el-table-column prop="title" label="事项" min-width="180" />
        <el-table-column label="成员" width="120"><template #default="{ row }">{{ row.fields.member }}</template></el-table-column>
        <el-table-column label="类别" width="100"><template #default="{ row }">{{ row.fields.category }}</template></el-table-column>
        <el-table-column label="规模" width="80" align="right"><template #default="{ row }">{{ row.fields.scale }}</template></el-table-column>
        <el-table-column label="质量" width="80" align="right"><template #default="{ row }">{{ row.fields.quality }}</template></el-table-column>
        <el-table-column label="成本" width="80" align="right"><template #default="{ row }">{{ row.fields.cost }}</template></el-table-column>
        <el-table-column label="积分" width="90" align="right">
          <template #default="{ row }"><strong class="score">{{ row.fields.score }}</strong></template>
        </el-table-column>
        <el-table-column label="操作" width="90"><template #default="{ row }"><el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button></template></el-table-column>
      </el-table>
    </section>

    <section v-show="activeTab === 'partner'" class="govSection">
      <el-table :data="partners" size="small" border empty-text="登记贡献后自动生成">
        <el-table-column prop="member" label="成员" min-width="140" />
        <el-table-column prop="score" label="累计积分" width="120" align="right" />
        <el-table-column label="合伙人等级" width="140">
          <template #default="{ row }"><el-tag size="small" :type="levelTag(row.level)">{{ row.level }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="levelName" label="权益" min-width="200" />
        <el-table-column label="距下一级" width="140" align="right">
          <template #default="{ row }">{{ row.nextGap === null ? "已达最高" : `还差 ${row.nextGap} 分` }}</template>
        </el-table-column>
      </el-table>
      <div class="ladderHint">L0 成员(0) · L1 协作者(100) · L2 合伙人(500) · L3 高级合伙人(2000) · L4 联合创始人(5000)</div>
    </section>

    <section v-show="activeTab === 'proposal'" class="govSection">
      <el-table :data="proposals" size="small" border empty-text="暂无提案">
        <el-table-column prop="title" label="提案" min-width="200" />
        <el-table-column label="类型" width="100"><template #default="{ row }">{{ row.fields.kind }}</template></el-table-column>
        <el-table-column label="赞成/反对" width="110" align="center">
          <template #default="{ row }">{{ votesOf(row as BusinessRecord).yes }} / {{ votesOf(row as BusinessRecord).no }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="proposalTag(row as BusinessRecord)">{{ proposalStatus(row as BusinessRecord) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="240">
          <template #default="{ row }">
            <template v-if="row.status === 'voting'">
              <el-button size="small" text type="success" @click="vote(row as BusinessRecord, 'yes')">赞成</el-button>
              <el-button size="small" text type="danger" @click="vote(row as BusinessRecord, 'no')">反对</el-button>
              <el-button size="small" text @click="closeProposal(row as BusinessRecord)">结票</el-button>
            </template>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-alert type="info" :closable="false" show-icon title="票决规则：一人一票（按成员名去重），结票时赞成票 > 反对票即通过；未投票成员视为反对。" />
    </section>

    <section v-show="activeTab === 'brief'" class="govSection">
      <div class="briefHeader">
        <el-button size="small" type="primary" :loading="briefLoading" @click="generateBrief">生成治理简报</el-button>
        <span class="muted">汇总积分分布、提案结果与收益覆盖天数</span>
      </div>
      <pre v-if="briefText" class="briefText">{{ briefText }}</pre>
      <el-empty v-else description="点击按钮生成 AI 治理简报" :image-size="60" />
    </section>

    <section class="govSection">
      <h3>操作时间线</h3>
      <div class="timeline">
        <div v-for="item in timeline" :key="item.id" class="timelineItem">
          <span class="timelineTime">{{ new Date(item.updatedAt).toLocaleString() }}</span>
          <span class="timelineTitle">{{ item.title }}</span>
          <el-tag size="small" effect="plain">{{ item.fields.type === "proposal" ? "提案" : "贡献" }}</el-tag>
        </div>
      </div>
    </section>

    <el-dialog v-model="contributionVisible" title="登记贡献" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <div class="formRow">
          <el-form-item label="成员" class="formCol"><el-input v-model="contributionForm.member" /></el-form-item>
          <el-form-item label="类别" class="formCol">
            <el-select v-model="contributionForm.category">
              <el-option v-for="item in categories" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="事项"><el-input v-model="contributionForm.title" placeholder="如：完成第 2 集分镜绘制" /></el-form-item>
        <div class="formRow">
          <el-form-item label="规模(1-5)" class="formCol"><el-input-number v-model="contributionForm.scale" :min="1" :max="5" /></el-form-item>
          <el-form-item label="质量(1-5)" class="formCol"><el-input-number v-model="contributionForm.quality" :min="1" :max="5" /></el-form-item>
          <el-form-item label="成本控制(1-5)" class="formCol"><el-input-number v-model="contributionForm.cost" :min="1" :max="5" /></el-form-item>
        </div>
        <el-alert type="info" :closable="false" title="积分 = 规模 × 质量 × 成本控制（1-125）" show-icon />
      </el-form>
      <template #footer>
        <el-button size="small" @click="contributionVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveContribution">登记</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="proposalVisible" title="发起提案" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="标题"><el-input v-model="proposalForm.title" /></el-form-item>
        <el-form-item label="类型">
          <el-radio-group v-model="proposalForm.kind">
            <el-radio-button v-for="item in proposalKinds" :key="item" :value="item">{{ item }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="说明"><el-input v-model="proposalForm.detail" type="textarea" :rows="3" resize="vertical" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="proposalVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveProposal">发起</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="voteVisible" :title="`投票 · ${voteTarget?.title ?? ''}`" width="min(420px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="成员（一人一票，按成员名去重）"><el-input v-model="voteMember" placeholder="输入你的成员名" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="voteVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="confirmVote">确认{{ voteChoice === "yes" ? "赞成" : "反对" }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { requestAgentText } from "@/lib/agentText";

// ACT: 票决为本地规则引擎 —— 一人一票按成员名去重，结票时未投票合伙人按反对计。
// 合伙人阶梯阈值硬编码（L0-L4），后续如支持自定义可挪到 settings。
const categories = ["内容", "美术", "技术", "运营", "审核"];
const proposalKinds = ["预算", "分红", "规则", "人事"];
const ladder = [
  { level: "L0", name: "成员", min: 0 },
  { level: "L1", name: "协作者", min: 100 },
  { level: "L2", name: "合伙人", min: 500 },
  { level: "L3", name: "高级合伙人", min: 2000 },
  { level: "L4", name: "联合创始人", min: 5000 },
];

const workspaceStore = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const activeTab = ref("contribution");
const saving = ref(false);
const contributionVisible = ref(false);
const proposalVisible = ref(false);
const voteVisible = ref(false);
const voteTarget = ref<BusinessRecord | null>(null);
const voteChoice = ref<"yes" | "no">("yes");
const voteMember = ref("");
const briefLoading = ref(false);
const briefText = ref("");
const bizNetProfit = ref<number | null>(null);
const bizDailyCost = ref<number | null>(null);

const contributionForm = reactive({ member: "", category: "内容", title: "", scale: 3, quality: 3, cost: 3 });
const proposalForm = reactive({ title: "", kind: "预算", detail: "" });

const contributions = computed(() => records.value.filter(item => item.fields.type === "contribution"));
const proposals = computed(() => records.value.filter(item => item.fields.type === "proposal"));
const totalScore = computed(() => contributions.value.reduce((sum, item) => sum + Number(item.fields.score ?? 0), 0));
const openProposals = computed(() => proposals.value.filter(item => item.status === "voting").length);
const timeline = computed(() => [...records.value].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10));

const partners = computed(() => {
  const byMember = new Map<string, number>();
  for (const item of contributions.value) {
    const member = String(item.fields.member ?? "").trim();
    if (!member) continue;
    byMember.set(member, (byMember.get(member) ?? 0) + Number(item.fields.score ?? 0));
  }
  return Array.from(byMember.entries()).map(([member, score]) => {
    let levelIndex = 0;
    for (let i = 0; i < ladder.length; i++) {
      if (score >= ladder[i]!.min) levelIndex = i;
    }
    const current = ladder[levelIndex]!;
    const next = ladder[levelIndex + 1];
    return {
      member,
      score,
      level: current.level,
      levelName: current.name,
      nextGap: next ? next.min - score : null,
    };
  }).sort((a, b) => b.score - a.score);
});
const partnerCount = computed(() => partners.value.length);
const coverageDays = computed(() => {
  if (bizNetProfit.value === null || bizDailyCost.value === null || bizDailyCost.value <= 0) return null;
  return Math.max(0, Math.floor(bizNetProfit.value / bizDailyCost.value));
});

function levelTag(level: string): "success" | "warning" | "danger" | "info" {
  if (level === "L4" || level === "L3") return "success";
  if (level === "L2") return "warning";
  return "info";
}

interface VoteRecord { member: string; choice: "yes" | "no"; at: number }

function votesOf(record: BusinessRecord) {
  const votes = (record.fields.votes as VoteRecord[] | undefined) ?? [];
  const byMember = new Map<string, VoteRecord>();
  for (const vote of votes) byMember.set(vote.member, vote);
  const list = Array.from(byMember.values());
  return { yes: list.filter(v => v.choice === "yes").length, no: list.filter(v => v.choice === "no").length, list };
}

function proposalStatus(record: BusinessRecord) {
  if (record.status === "voting") return "投票中";
  return record.status === "passed" ? "已通过" : "未通过";
}

function proposalTag(record: BusinessRecord): "success" | "warning" | "danger" {
  if (record.status === "passed") return "success";
  if (record.status === "voting") return "warning";
  return "danger";
}

function requireDirectory() {
  const directory = workspaceStore.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
}

async function reload() {
  try {
    const directory = requireDirectory();
    records.value = await readBusinessRecords(directory, "governance");
    const bizRecords = await readBusinessRecords(directory, "biz");
    // ACT: 取最近一条经营分析的净利润 / 日均成本作为可持续监测输入，缺省则不显示覆盖天数。
    const latest = bizRecords[bizRecords.length - 1];
    if (latest) {
      const net = Number(latest.fields.netProfit);
      const daily = Number(latest.fields.dailyCost);
      bizNetProfit.value = Number.isFinite(net) ? net : null;
      bizDailyCost.value = Number.isFinite(daily) ? daily : null;
    } else {
      bizNetProfit.value = null;
      bizDailyCost.value = null;
    }
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

function openContribution() {
  contributionVisible.value = true;
}

function openProposal() {
  proposalVisible.value = true;
}

async function saveContribution() {
  if (!contributionForm.member.trim() || !contributionForm.title.trim()) {
    ElMessage.warning("请填写成员与事项");
    return;
  }
  saving.value = true;
  try {
    const score = contributionForm.scale * contributionForm.quality * contributionForm.cost;
    await addBusinessRecord(requireDirectory(), "governance", {
      title: contributionForm.title,
      status: "done",
      fields: {
        type: "contribution",
        member: contributionForm.member.trim(),
        category: contributionForm.category,
        scale: contributionForm.scale,
        quality: contributionForm.quality,
        cost: contributionForm.cost,
        score,
      },
    });
    ElMessage.success(`已登记，积分 +${score}`);
    contributionVisible.value = false;
    contributionForm.title = "";
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function saveProposal() {
  if (!proposalForm.title.trim()) {
    ElMessage.warning("请填写标题");
    return;
  }
  saving.value = true;
  try {
    await addBusinessRecord(requireDirectory(), "governance", {
      title: proposalForm.title,
      status: "voting",
      fields: { type: "proposal", kind: proposalForm.kind, detail: proposalForm.detail, votes: [] },
    });
    ElMessage.success("提案已发起");
    proposalVisible.value = false;
    proposalForm.title = "";
    proposalForm.detail = "";
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

function vote(record: BusinessRecord, choice: "yes" | "no") {
  voteTarget.value = record;
  voteChoice.value = choice;
  voteMember.value = "";
  voteVisible.value = true;
}

async function confirmVote() {
  const target = voteTarget.value;
  if (!target) return;
  if (!voteMember.value.trim()) {
    ElMessage.warning("请输入成员名");
    return;
  }
  saving.value = true;
  try {
    const votes = ((target.fields.votes as VoteRecord[] | undefined) ?? []).filter(item => item.member !== voteMember.value.trim());
    votes.push({ member: voteMember.value.trim(), choice: voteChoice.value, at: Date.now() });
    await updateBusinessRecord(requireDirectory(), "governance", target.id, {
      fields: { ...target.fields, votes },
    });
    ElMessage.success("已投票");
    voteVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function closeProposal(record: BusinessRecord) {
  try {
    const { yes, list } = votesOf(record);
    const votedMembers = new Set(list.map(item => item.member));
    // 未投票的合伙人按反对计
    const abstain = partners.value.filter(partner => !votedMembers.has(partner.member)).length;
    const no = votesOf(record).no + abstain;
    const status = yes > no ? "passed" : "rejected";
    await updateBusinessRecord(requireDirectory(), "governance", record.id, {
      status,
      fields: { ...record.fields, closedAt: Date.now(), finalYes: yes, finalNo: no, abstain },
    });
    ElMessage.success(status === "passed" ? "提案通过" : "提案未通过");
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function remove(id: string) {
  try {
    await removeBusinessRecord(requireDirectory(), "governance", id);
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function generateBrief() {
  briefLoading.value = true;
  briefText.value = "";
  try {
    const topPartners = partners.value.slice(0, 5).map(p => `${p.member}(${p.level}/${p.score}分)`).join("；") || "无";
    const passed = proposals.value.filter(p => p.status === "passed").length;
    const rejected = proposals.value.filter(p => p.status === "rejected").length;
    briefText.value = await requestAgentText([
      "你是共创社区治理顾问，请基于以下数据输出 200 字内治理简报：",
      "1) 治理健康度判断；2) 激励是否均衡（积分是否过度集中）；3) 下一步建议（1-2 条）。",
      `累计积分：${totalScore.value}，合伙人 ${partnerCount.value} 位，Top5：${topPartners}`,
      `提案：进行中 ${openProposals.value} / 通过 ${passed} / 未通过 ${rejected}`,
      `收益覆盖天数：${coverageDays.value === null ? "未获取到经营数据" : `${coverageDays.value} 天`}`,
    ].join("\n"));
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    briefLoading.value = false;
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.govPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.govHeader {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}

.govTitle {
  margin: 0;
  font-size: 18px;
  color: var(--el-text-color-primary);
}

.govSubtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.govActions {
  display: flex;
  gap: 8px;
}

.govStats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
}

.statCard {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.statValue {
  font-size: 22px;
  font-weight: 600;
  color: var(--el-color-primary);
}

.statLabel {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.govSection {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 12px;
  background: var(--el-bg-color);
  display: flex;
  flex-direction: column;
  gap: 10px;

  h3 {
    margin: 0;
    font-size: 14px;
    color: var(--el-text-color-primary);
  }
}

.score {
  color: var(--el-color-warning);
}

.ladderHint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.briefHeader {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.briefText {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-regular);
  font-family: inherit;
}

.timeline {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.timelineItem {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}

.timelineTime {
  color: var(--el-text-color-secondary);
  min-width: 150px;
}

.timelineTitle {
  flex: 1;
  color: var(--el-text-color-regular);
}

.formRow {
  display: flex;
  gap: 10px;

  .formCol {
    flex: 1;
  }
}

.muted {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
</style>
