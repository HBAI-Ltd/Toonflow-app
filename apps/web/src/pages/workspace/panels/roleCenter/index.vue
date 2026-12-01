<template>
  <div class="roleCenterPanel">
    <header class="rcHeader">
      <div class="rcHeaderLeft">
        <h2 class="rcTitle">角色中心</h2>
        <el-tag v-if="!worldState.hasState" size="small" type="info">未加载 World State</el-tag>
      </div>
      <div class="rcHeaderRight">
        <el-radio-group v-model="filter" size="small" aria-label="角色筛选">
          <el-radio-button value="all">全部 ({{ allCount }})</el-radio-button>
          <el-radio-button value="frozen">已冻结 ({{ frozenCount }})</el-radio-button>
          <el-radio-button value="unfrozen">未冻结 ({{ unfrozenCount }})</el-radio-button>
        </el-radio-group>
        <el-button size="small" :loading="operationsLoading" @click="loadOperations">刷新共建</el-button>
      </div>
    </header>

    <div class="operationToolbar">
      <span>防撞筛查（开发模拟，非真实人脸认证）</span>
      <el-select v-model="simulateCollision" aria-label="防撞筛查模拟结果" size="small">
        <el-option label="服务不可用（默认）" value="unavailable" />
        <el-option label="模拟高风险" value="highRisk" />
        <el-option label="模拟通过" value="passed" />
      </el-select>
      <span class="operationSummary">锚定层 {{ anchorRoles.length }} · 衡生层 {{ hengShengRoles.length }} · 待筛查 {{ pendingRoles.length }} · 高风险 {{ highRiskRoles.length }}</span>
    </div>

    <div class="rcBody">
      <div v-if="filteredList.length === 0" class="emptyWrap">
        <el-empty description="暂无角色">
          <template #default>
            <p class="emptyTip">先用画布或 Harness 创建角色，这里会自动同步。</p>
          </template>
        </el-empty>
      </div>

      <div v-else class="roleGrid">
        <div v-for="char in filteredList" :key="char.id" class="roleCard" :class="{ frozen: char.frozen }">
          <div class="roleAvatar" :class="{ frozenBg: char.frozen }">
            <span class="avatarText">{{ char.name.charAt(0) }}</span>
            <el-tag v-if="char.frozen" size="small" type="success" class="frozenBadge">
              <icon-lock :size="10" />
              已冻结
            </el-tag>
          </div>

          <div class="roleBody">
            <div class="roleNameRow">
              <h3 class="roleName">{{ char.name }}</h3>
              <el-tag v-if="char.consistencyScore != null" size="small" :type="scoreTagType(char.consistencyScore)">
                {{ char.consistencyScore }}
              </el-tag>
            </div>

            <div class="roleStats">
              <div class="statItem">
                <icon-photo :size="14" />
                <span>{{ char.referenceImages.length }} 参考图</span>
              </div>
              <div class="statItem">
                <icon-link :size="14" />
                <span>{{ char.anchorAssets.length }} 锚定</span>
              </div>
            </div>

            <div v-if="char.anchorAssets.length > 0" class="assetList">
              <el-tag v-for="a in char.anchorAssets" :key="a.sourcePath + a.sha256" size="small" :type="assetTagType(a.type)" class="assetTag">
                {{ assetTypeLabel(a.type) }}
              </el-tag>
            </div>

            <div v-if="char.costume" class="roleDetail">服装: {{ char.costume }}</div>
            <div v-if="char.poseBaseline" class="roleDetail">姿态: {{ char.poseBaseline }}</div>
            <div class="contributionText">贡献积分 {{ contributionForCharacter(char.id)?.points ?? 0 }} · 真实资产调用 {{ contributionForCharacter(char.id)?.callCount ?? 0 }}</div>
          </div>

          <div class="roleActions">
            <el-button
              size="small"
              text
              type="primary"
              :loading="submittingId === char.id"
              :disabled="Boolean(roleForCharacter(char.id))"
              @click="submitCharacter(char.id)">{{ roleForCharacter(char.id) ? "已提交" : "提交共建" }}</el-button>
            <el-button
              v-if="char.frozen"
              size="small"
              text
              type="warning"
              :icon="IconLockOpen"
              @click="worldState.unfreezeCharacter(char.id)">解冻</el-button>
            <el-button
              v-else
              size="small"
              text
              type="success"
              :icon="IconLock"
              @click="worldState.freezeCharacter(char.id)">冻结</el-button>
          </div>
        </div>
      </div>

      <section class="submissionSection">
        <div class="submissionHeader">
          <h3>共建提交记录</h3>
          <span>积分仅按 World State 中真实资产调用逐次计算，上传、提交和审核不加分。</span>
        </div>
        <el-table :data="operations.roles" size="small" emptyText="尚无共建提交">
          <el-table-column prop="name" label="角色" min-width="100" />
          <el-table-column label="所在层" width="90">
            <template #default="{ row }">{{ layerLabel(row) }}</template>
          </el-table-column>
          <el-table-column label="筛查与审核" min-width="180">
            <template #default="{ row }">
              <el-tag size="small" :type="statusTagType(row)">{{ statusLabel(row) }}</el-tag>
              <el-tag size="small" type="info" class="stubTag">模拟认证</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="存证哈希" min-width="130">
            <template #default="{ row }"><span class="hashText">{{ row.evidenceHash ? `${row.evidenceHash.slice(0, 12)}…` : "—" }}</span></template>
          </el-table-column>
          <el-table-column label="调用 / 积分" width="100">
            <template #default="{ row }">{{ contributionForRole(row.id)?.callCount ?? 0 }} / {{ contributionForRole(row.id)?.points ?? 0 }}</template>
          </el-table-column>
          <el-table-column label="人工操作" width="160" fixed="right">
            <template #default="{ row }">
              <template v-if="row.status === 'pendingReview' && row.layer === 'hengSheng'">
                <el-button size="small" type="success" :loading="reviewingId === row.id" @click="review(row.id, 'approve')">升锚定层</el-button>
                <el-button size="small" type="danger" text :disabled="reviewingId === row.id" @click="review(row.id, 'reject')">拒绝</el-button>
              </template>
              <span v-else>—</span>
            </template>
          </el-table-column>
        </el-table>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconLock, IconLockOpen, IconPhoto, IconLink } from "@tabler/icons-vue";
import { createRoleOperationsSnapshot, type CollisionSimulation, type RoleContribution, type RoleOperationRecord, type RoleOperationsSnapshot } from "@toonflow/role-operations";
import { useWorldStateStore } from "@/stores/worldState";
import { useWorkspaceStore } from "@/stores/workspace";
import type { VisualAssetEntry } from "@toonflow/world-state";

const worldState = useWorldStateStore();
const workspace = useWorkspaceStore();
const operations = ref<RoleOperationsSnapshot>(createRoleOperationsSnapshot());
const contributions = ref<RoleContribution[]>([]);
const operationsLoading = ref(false);
const submittingId = ref("");
const reviewingId = ref("");
const simulateCollision = ref<CollisionSimulation>("unavailable");

type FilterMode = "all" | "frozen" | "unfrozen";
const filter = ref<FilterMode>("all");

const allList = computed(() => Object.values(worldState.state?.visual.characters ?? {}));
const allCount = computed(() => allList.value.length);
const frozenCount = computed(() => allList.value.filter(c => c.frozen).length);
const unfrozenCount = computed(() => allList.value.filter(c => !c.frozen).length);

const filteredList = computed(() => {
  if (filter.value === "frozen") return allList.value.filter(c => c.frozen);
  if (filter.value === "unfrozen") return allList.value.filter(c => !c.frozen);
  return allList.value;
});

const anchorRoles = computed(() => operations.value.roles.filter(role => role.layer === "anchor"));
const hengShengRoles = computed(() => operations.value.roles.filter(role => role.layer === "hengSheng"));
const pendingRoles = computed(() => operations.value.roles.filter(role => role.status === "pendingScan"));
const highRiskRoles = computed(() => operations.value.roles.filter(role => role.status === "highRisk"));

function scoreTagType(score: number): "success" | "warning" | "danger" {
  if (score >= 90) return "success";
  if (score >= 70) return "warning";
  return "danger";
}

function assetTypeLabel(type: VisualAssetEntry["type"]): string {
  return { lora: "LoRA", faceId: "FaceID", ipAdapter: "IP-Adapter", voice: "音色" }[type];
}

function assetTagType(type: VisualAssetEntry["type"]): "primary" | "success" | "warning" | "info" {
  const map: Record<VisualAssetEntry["type"], "primary" | "success" | "warning" | "info"> = { lora: "primary", faceId: "success", ipAdapter: "warning", voice: "info" };
  return map[type];
}

function roleForCharacter(characterId: string) {
  return operations.value.roles.find(role => role.characterId === characterId);
}

function contributionForCharacter(characterId: string) {
  const role = roleForCharacter(characterId);
  return role ? contributionForRole(role.id) : undefined;
}

function contributionForRole(roleId: string) {
  return contributions.value.find(item => item.roleId === roleId);
}

function layerLabel(role: Partial<RoleOperationRecord>): string {
  if (role.status === "pendingScan") return "待筛查";
  if (role.status === "highRisk") return "未入层";
  return role.layer ? { none: "未入层", hengSheng: "衡生层", anchor: "锚定层" }[role.layer] : "未入层";
}

function statusLabel(role: Partial<RoleOperationRecord>): string {
  if (!role.status) return "未知";
  return {
    pendingScan: "防撞服务不可用",
    highRisk: "高风险，禁止入层",
    pendingReview: "模拟通过，待审核",
    approved: "人工审核通过",
    rejected: "人工审核拒绝",
  }[role.status];
}

function statusTagType(role: Partial<RoleOperationRecord>): "success" | "warning" | "danger" | "info" {
  if (role.status === "approved") return "success";
  if (role.status === "highRisk" || role.status === "rejected") return "danger";
  if (role.status === "pendingReview") return "warning";
  return "info";
}

function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { message?: string } | undefined;
    return data?.message ?? error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

async function loadOperations() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  operationsLoading.value = true;
  try {
    const response = await axios.get<{ data: { snapshot: RoleOperationsSnapshot; contributions: RoleContribution[] } }>("/api/roles/list", { params: { directory } });
    if (workspace.project?.directory !== directory) return;
    operations.value = response.data.data.snapshot;
    contributions.value = response.data.data.contributions;
  } catch (error) {
    ElMessage.error(`加载角色共建失败：${errorMessage(error)}`);
  } finally {
    operationsLoading.value = false;
  }
}

async function submitCharacter(characterId: string) {
  const directory = workspace.project?.directory;
  if (!directory) return ElMessage.warning("请先选择工作目录");
  submittingId.value = characterId;
  try {
    const response = await axios.post<{ data: { code?: "COLLISION_CHECK_PENDING" } }>("/api/roles/submit", { directory, characterId, simulateCollision: simulateCollision.value });
    if (response.data.data.code === "COLLISION_CHECK_PENDING") ElMessage.warning("COLLISION_CHECK_PENDING：已暂存，等待防撞服务可用");
    else if (simulateCollision.value === "highRisk") ElMessage.warning("已标记高风险，未进入角色层");
    else ElMessage.success("模拟筛查通过，已进入衡生层并等待人工审核");
    await loadOperations();
  } catch (error) {
    ElMessage.error(`提交共建失败：${errorMessage(error)}`);
  } finally {
    submittingId.value = "";
  }
}

async function review(roleId: string, decision: "approve" | "reject") {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    await ElMessageBox.confirm(decision === "approve" ? "确认人工审核通过并升级到锚定层？" : "确认拒绝这次角色共建？", "人工审核", { type: "warning" });
  } catch { return; }
  reviewingId.value = roleId;
  try {
    await axios.put("/api/roles/review", { directory, roleId, decision });
    ElMessage.success(decision === "approve" ? "已升级到锚定层" : "已拒绝，本次审核不加分");
    await loadOperations();
  } catch (error) {
    ElMessage.error(`审核失败：${errorMessage(error)}`);
  } finally {
    reviewingId.value = "";
  }
}

watch(() => workspace.project?.directory, async directory => {
  operations.value = createRoleOperationsSnapshot();
  contributions.value = [];
  if (directory) await loadOperations();
}, { immediate: true });
</script>

<style scoped lang="scss">
.roleCenterPanel {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--el-bg-color-page);
}

.rcHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  flex-shrink: 0;
}

.rcHeaderLeft {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rcTitle {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
}

.rcHeaderRight {
  display: flex;
  align-items: center;
  gap: 8px;
}

.operationToolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 12px;
  color: var(--el-text-color-secondary);
  flex-wrap: wrap;

  .el-select { width: 180px; }
  .operationSummary { margin-left: auto; }
}

.rcBody {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
}

.emptyWrap {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.emptyTip {
  font-size: 13px;
  color: var(--el-text-color-placeholder);
  margin: 0;
}

.roleGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 16px;
}

.roleCard {
  padding: 16px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  display: flex;
  gap: 12px;
  transition: box-shadow 0.2s, border-color 0.2s;

  &:hover {
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06);
  }

  &.frozen {
    border-color: var(--el-color-success-light-5);
    background: var(--el-color-success-light-9);

    .roleAvatar {
      border-color: var(--el-color-success-light-5);
    }
  }
}

.roleAvatar {
  width: 52px;
  height: 52px;
  border-radius: 10px;
  background: var(--el-color-primary-light-9);
  border: 1px solid var(--el-border-color-lighter);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  position: relative;

  &.frozenBg {
    background: var(--el-color-success-light-9);
  }

  .avatarText {
    font-size: 22px;
    font-weight: 700;
    color: var(--el-color-primary-dark-2);
  }

  .frozenBadge {
    position: absolute;
    bottom: -6px;
    left: 50%;
    transform: translateX(-50%);
    font-size: 10px;
    padding: 0 4px;
  }
}

.roleBody {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.roleNameRow {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.roleName {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.roleStats {
  display: flex;
  gap: 10px;
  margin-top: 4px;
}

.statItem {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.assetList {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}

.assetTag {
  font-size: 11px;
}

.roleDetail {
  font-size: 11px;
  color: var(--el-text-color-secondary);
  font-family: "Consolas", "Monaco", monospace;
}

.contributionText {
  margin-top: 4px;
  font-size: 11px;
  color: var(--el-color-primary);
}

.roleActions {
  align-self: flex-start;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.submissionSection {
  margin-top: 18px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  overflow: hidden;
  background: var(--el-bg-color);
}

.submissionHeader {
  padding: 10px 12px;
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;

  h3 { margin: 0; font-size: 14px; }
  span { font-size: 11px; color: var(--el-text-color-secondary); }
}

.stubTag { margin-left: 4px; }
.hashText { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; }
</style>
