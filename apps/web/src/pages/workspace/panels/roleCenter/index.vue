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
      <details class="exampleSection" open>
        <summary><strong>官方锚定角色库</strong><span>{{ officialRoles.length }} 个官方角色文字设定 · 登记后写入项目角色资产记录</span></summary>
        <div class="officialRoleGrid">
          <article v-for="role in officialRoles" :key="role.id" class="officialRoleCard">
            <div class="officialRoleHead">
              <strong>{{ role.name }}</strong>
              <el-tag size="small" type="info">{{ role.genre }} · {{ role.style }}</el-tag>
            </div>
            <p>{{ role.appearance }}</p>
            <p class="officialRoleMeta">{{ role.personality }}</p>
            <div class="officialRoleTags">
              <el-tag v-for="tag in role.tags" :key="tag" size="small">{{ tag }}</el-tag>
            </div>
            <div class="officialRoleFooter">
              <span>音色建议：{{ role.voiceHint }}</span>
              <el-button
                size="small"
                type="primary"
                :loading="officialSavingId === role.id"
                :disabled="isOfficialRegistered(role.id)"
                @click="registerOfficialRole(role)">{{ isOfficialRegistered(role.id) ? "已登记" : "登记角色资产" }}</el-button>
            </div>
          </article>
        </div>
      </details>

      <details class="exampleSection" open>
        <summary><strong>角色示例</strong><span>{{ exampleRoles.length }} 个虚构角色 · 每人含立绘、三视图和 6 张独立表情 · 仅界面展示，不写入项目</span></summary>
        <div class="exampleToolbar">
          <span class="exampleFilterLabel">题材</span>
          <div class="exampleFilters">
            <button v-for="genre in roleGenres" :key="genre" type="button" class="exampleFilterButton" :class="{ active: roleGenre === genre }" :aria-pressed="roleGenre === genre" @click="roleGenre = genre">{{ genre }}</button>
          </div>
        </div>
        <div v-if="filteredRoleExamples.length" class="roleExampleGrid">
          <exampleRoleCard v-for="role in filteredRoleExamples" :key="role.key" :role="role" />
        </div>
        <div v-else class="exampleEmpty">该题材暂无示例，请切换其他题材。</div>
      </details>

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
            <assetCoverage :characterId="char.id" class="cardCoverage" />
            <el-select
              :model-value="sceneIdsOf(char.id)"
              multiple
              collapse-tags
              size="small"
              class="sceneSelect"
              placeholder="出场场景"
              @change="onScenesChange(char.id, $event)">
              <el-option v-for="scene in sceneOptions" :key="scene.id" :label="scene.name" :value="scene.id" />
            </el-select>
            <el-button
              size="small"
              text
              :type="isLocked(char) ? 'warning' : 'success'"
              :icon="isLocked(char) ? IconLockOpen : IconLock"
              @click="openLock(char)">{{ isLocked(char) ? "解锁" : "锁定" }}</el-button>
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

      <section class="rcSection rcAssetRecords">
        <div class="rcSectionHeader">
          <h3>角色资产记录</h3>
          <div class="rcAssetActions">
            <el-input v-model="assetTitle" size="small" placeholder="角色资产标题" @keyup.enter="registerAsset" />
            <el-button size="small" type="primary" :loading="assetSaving" @click="registerAsset">登记角色资产</el-button>
          </div>
        </div>
        <el-alert v-if="assetError" type="warning" :closable="false" show-icon :title="assetError" />
        <el-table v-else-if="assetRecords.length" :data="assetRecords" size="small" border>
          <el-table-column prop="title" label="标题" min-width="180" show-overflow-tooltip />
          <el-table-column prop="status" label="状态" width="90" />
          <el-table-column label="更新时间" width="170">
            <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
          </el-table-column>
        </el-table>
        <el-empty v-else description="暂无角色资产记录" />
      </section>
    </div>
    <lockDialog v-model="lockVisible" :characterId="lockCharacterId" :characterName="lockCharacterName" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import { formatTime } from "@toonflow/contracts";
import { IconLock, IconLockOpen, IconPhoto, IconLink } from "@tabler/icons-vue";
import { createRoleOperationsSnapshot, type CollisionSimulation, type RoleContribution, type RoleOperationRecord, type RoleOperationsSnapshot } from "@toonflow/role-operations";
import { useWorldStateStore } from "@/stores/worldState";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, type BusinessRecord } from "@/lib/businessRecords";
import type { VisualAssetEntry } from "@toonflow/world-state";
import exampleRoleCard from "@/components/exampleRoleCard.vue";
import { exampleRoles, exampleRoleGenres } from "@/lib/exampleRoles";
import { officialRoles, type OfficialRole } from "@/lib/officialRoles";
import assetCoverage from "./assetCoverage.vue";
import lockDialog from "./lockDialog.vue";

const worldState = useWorldStateStore();
const workspace = useWorkspaceStore();
const assetRecords = ref<BusinessRecord[]>([]);
const assetTitle = ref("");
const assetError = ref("");
const assetSaving = ref(false);
const officialSavingId = ref("");

function isOfficialRegistered(roleId: string) {
  return assetRecords.value.some(record => record.fields.officialRoleId === roleId);
}

async function registerOfficialRole(role: OfficialRole) {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (isOfficialRegistered(role.id)) { ElMessage.info("该官方角色已登记"); return; }
  officialSavingId.value = role.id;
  try {
    await addBusinessRecord(directory, "character", {
      title: role.name,
      fields: {
        source: "officialAnchor",
        officialRoleId: role.id,
        genre: role.genre,
        style: role.style,
        appearance: role.appearance,
        personality: role.personality,
        tags: role.tags,
        voiceHint: role.voiceHint,
        sampleLine: role.sampleLine,
      },
    });
    await loadAssets();
    ElMessage.success(`已登记官方角色：${role.name}`);
  } catch (error) {
    ElMessage.error(`登记官方角色失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    officialSavingId.value = "";
  }
}

async function loadAssets() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  assetError.value = "";
  try {
    const records = await readBusinessRecords(directory, "character");
    if (workspace.project?.directory !== directory) return;
    assetRecords.value = records;
  } catch (error) {
    if (workspace.project?.directory !== directory) return;
    assetError.value = `读取角色资产记录失败：${error instanceof Error ? error.message : String(error)}`;
  }
}

async function registerAsset() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  assetSaving.value = true;
  try {
    await addBusinessRecord(directory, "character", { title: assetTitle.value, fields: { source: "roleCenter" } });
    assetTitle.value = "";
    await loadAssets();
    ElMessage.success("角色资产记录已登记");
  } catch (error) {
    ElMessage.error(`登记角色资产失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    assetSaving.value = false;
  }
}

const operations = ref<RoleOperationsSnapshot>(createRoleOperationsSnapshot());
const contributions = ref<RoleContribution[]>([]);
const operationsLoading = ref(false);
const submittingId = ref("");
const reviewingId = ref("");
const simulateCollision = ref<CollisionSimulation>("unavailable");
const lockVisible = ref(false);
const lockCharacterId = ref("");
const lockCharacterName = ref("");

function isLocked(character: { assetLock?: { state: string } }) {
  return character.assetLock?.state === "locked";
}

function openLock(character: { id: string; name: string }) {
  lockCharacterId.value = character.id;
  lockCharacterName.value = character.name;
  lockVisible.value = true;
}

const sceneOptions = computed(() => Object.values(worldState.state?.space.scenes ?? {}));

function sceneIdsOf(id: string) {
  return worldState.state?.space.characters[id]?.sceneIds ?? [];
}

function onScenesChange(id: string, value: unknown) {
  try {
    worldState.setCharacterScenes(id, Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "更新出场场景失败");
  }
}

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

const roleGenres = exampleRoleGenres;
const roleGenre = ref("全部题材");
const filteredRoleExamples = computed(() => roleGenre.value === "全部题材"
  ? exampleRoles
  : exampleRoles.filter(role => role.genre === roleGenre.value));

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
  assetRecords.value = [];
  assetError.value = "";
  assetTitle.value = "";
  if (directory) await Promise.all([loadOperations(), loadAssets()]);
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
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 16px 48px;
}

.exampleSection {
  margin-bottom: 16px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  overflow: hidden;
  background: var(--el-bg-color);

  summary {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 11px 14px;
    cursor: pointer;

    strong { font-size: 14px; }
    span { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.exampleToolbar {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 0 14px 12px;
}

.exampleFilterLabel {
  flex-shrink: 0;
  padding-top: 6px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.exampleFilters {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.exampleFilterButton {
  padding: 5px 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 999px;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-blank);
  font-size: 12px;
  cursor: pointer;

  &:hover { color: var(--el-color-primary); border-color: var(--el-color-primary-light-5); }
  &.active { color: #fff; border-color: var(--el-color-primary); background: var(--el-color-primary); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
}

.exampleEmpty {
  margin: 0 12px 12px;
  padding: 22px 12px;
  border: 1px dashed var(--el-border-color);
  border-radius: 8px;
  text-align: center;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.roleExampleGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  padding: 0 12px 12px;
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

.officialRoleGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
  padding: 10px 12px 12px;

  .officialRoleCard {
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
    padding: 10px;
    background: var(--el-bg-color);
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;

    .officialRoleHead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 14px;
    }

    p { margin: 0; font-size: 12px; line-height: 1.6; color: var(--el-text-color-regular); }
    .officialRoleMeta { color: var(--el-text-color-secondary); }

    .officialRoleTags { display: flex; gap: 4px; flex-wrap: wrap; }

    .officialRoleFooter {
      margin-top: auto;
      padding-top: 8px;
      border-top: 1px dashed var(--el-border-color-lighter);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;

      span { font-size: 11px; color: var(--el-text-color-secondary); }
    }
  }
}
</style>
