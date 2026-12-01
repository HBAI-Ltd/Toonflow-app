<template>
  <div class="dhPanel">
    <header class="dhHeader">
      <div>
        <h2 class="dhTitle">数字人分身</h2>
        <p class="dhSubtitle">个人 / 明星 / 虚拟角色建立数字分身 · 被短剧电影使用即按分成比例结算收益</p>
      </div>
      <div class="dhActions">
        <el-button size="small" @click="openUsage()">登记使用</el-button>
        <el-button size="small" type="primary" :icon="Plus" @click="avatarVisible = true">登记分身</el-button>
      </div>
    </header>

    <div class="dhStats">
      <div class="statCard"><span class="statValue">{{ avatars.length }}</span><span class="statLabel">分身总数</span></div>
      <div class="statCard"><span class="statValue">{{ usageCount }}</span><span class="statLabel">被使用次数</span></div>
      <div class="statCard"><span class="statValue">{{ workCount }}</span><span class="statLabel">覆盖作品</span></div>
      <div class="statCard"><span class="statValue">¥{{ totalShare.toFixed(2) }}</span><span class="statLabel">累计分成</span></div>
    </div>

    <section class="dhSection">
      <h3>分身清单</h3>
      <el-table :data="avatars" size="small" border empty-text="暂无分身，点击「登记分身」创建">
        <el-table-column prop="title" label="分身名" min-width="150" />
        <el-table-column label="类型" width="100">
          <template #default="{ row }"><el-tag size="small" :type="avatarTypeTag(row.fields.avatarType)">{{ row.fields.avatarType }}</el-tag></template>
        </el-table-column>
        <el-table-column label="所有者/授权方" width="150"><template #default="{ row }">{{ row.fields.owner }}</template></el-table-column>
        <el-table-column label="分成比例" width="100" align="right"><template #default="{ row }">{{ row.fields.shareRate }}%</template></el-table-column>
        <el-table-column label="被使用" width="90" align="right"><template #default="{ row }">{{ usagesOf(row.id).length }} 次</template></el-table-column>
        <el-table-column label="累计分成" width="120" align="right">
          <template #default="{ row }"><strong class="share">¥{{ shareOf(row.id).toFixed(2) }}</strong></template>
        </el-table-column>
        <el-table-column label="操作" width="200">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="openUsage(row as BusinessRecord)">登记使用</el-button>
            <el-button size="small" text type="danger" @click="removeAvatar(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <section class="dhSection">
      <h3>使用与分成记录</h3>
      <el-table :data="usages" size="small" border empty-text="暂无使用记录">
        <el-table-column label="分身" width="130"><template #default="{ row }">{{ row.fields.avatarName }}</template></el-table-column>
        <el-table-column label="作品" min-width="160"><template #default="{ row }">{{ row.fields.work }}</template></el-table-column>
        <el-table-column label="作品收益" width="120" align="right"><template #default="{ row }">¥{{ Number(row.fields.revenue ?? 0).toFixed(2) }}</template></el-table-column>
        <el-table-column label="分成金额" width="120" align="right">
          <template #default="{ row }"><strong class="share">¥{{ Number(row.fields.shareAmount ?? 0).toFixed(2) }}</strong></template>
        </el-table-column>
        <el-table-column label="登记时间" width="170"><template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template></el-table-column>
        <el-table-column label="操作" width="90"><template #default="{ row }"><el-button size="small" text type="danger" @click="removeUsage(row.id)">删除</el-button></template></el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="avatarVisible" title="登记数字人分身" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="分身名"><el-input v-model="avatarForm.title" placeholder="如：虚拟主播·小满 / 演员·张三 分身" /></el-form-item>
        <div class="formRow">
          <el-form-item label="类型" class="formCol">
            <el-select v-model="avatarForm.avatarType">
              <el-option v-for="item in avatarTypes" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
          <el-form-item label="分成比例(%)" class="formCol">
            <el-input-number v-model="avatarForm.shareRate" :min="0" :max="100" :step="5" />
          </el-form-item>
        </div>
        <el-form-item label="所有者 / 授权方"><el-input v-model="avatarForm.owner" placeholder="个人姓名 / 经纪公司 / 虚拟角色所属方" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="avatarForm.note" type="textarea" :rows="2" resize="vertical" placeholder="授权范围、使用限制等" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="avatarVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveAvatar">登记</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="usageVisible" title="登记分身使用" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="选择分身">
          <el-select v-model="usageForm.avatarId" placeholder="选择被使用的分身" style="width: 100%">
            <el-option v-for="item in avatars" :key="item.id" :label="item.title + '（' + String(item.fields.shareRate) + '%）'" :value="item.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="作品名称"><el-input v-model="usageForm.work" placeholder="使用该分身的短剧 / 电影 / 项目名" /></el-form-item>
        <div class="formRow">
          <el-form-item label="作品收益（元）" class="formCol">
            <el-input-number v-model="usageForm.revenue" :min="0" :step="100" :precision="2" :controls="false" />
          </el-form-item>
          <el-form-item label="预计分成" class="formCol">
            <el-input :model-value="'¥' + computedShare.toFixed(2)" disabled />
          </el-form-item>
        </div>
        <el-form-item label="备注"><el-input v-model="usageForm.note" type="textarea" :rows="2" resize="vertical" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="usageVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" :disabled="!usageForm.avatarId" @click="saveUsage">登记</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

// ACT: 数字人分身为本地登记型 —— 分身与使用记录都存 business/digitalHuman.json，
// 用 fields.type 区分 avatar / usage；分成金额 = 作品收益 × 分成比例，登记时一次性计算并固定。
const avatarTypes = ["个人", "明星", "虚拟角色"];

const workspaceStore = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const saving = ref(false);
const avatarVisible = ref(false);
const usageVisible = ref(false);
const avatarForm = reactive({ title: "", avatarType: "个人", shareRate: 30, owner: "", note: "" });
const usageForm = reactive({ avatarId: "", work: "", revenue: 0, note: "" });

const avatars = computed(() => records.value.filter(item => item.fields.type === "avatar"));
const usages = computed(() => records.value.filter(item => item.fields.type === "usage"));
const usageCount = computed(() => usages.value.length);
const totalShare = computed(() => usages.value.reduce((sum, item) => sum + Number(item.fields.shareAmount ?? 0), 0));
const workCount = computed(() => new Set(usages.value.map(item => String(item.fields.work ?? "").trim()).filter(Boolean)).size);

const computedShare = computed(() => {
  const avatar = avatars.value.find(item => item.id === usageForm.avatarId);
  const rate = Number(avatar?.fields.shareRate ?? 0);
  return Math.round(usageForm.revenue * rate) / 100;
});

function usagesOf(avatarId: string) {
  return usages.value.filter(item => item.fields.avatarId === avatarId);
}

function shareOf(avatarId: string) {
  return usagesOf(avatarId).reduce((sum, item) => sum + Number(item.fields.shareAmount ?? 0), 0);
}

function avatarTypeTag(type: unknown): "success" | "warning" | "info" {
  if (type === "明星") return "warning";
  if (type === "虚拟角色") return "info";
  return "success";
}

function requireDirectory() {
  const directory = workspaceStore.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
}

async function reload() {
  try {
    records.value = await readBusinessRecords(requireDirectory(), "digitalHuman");
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function saveAvatar() {
  if (!avatarForm.title.trim() || !avatarForm.owner.trim()) {
    ElMessage.warning("请填写分身名与所有者");
    return;
  }
  saving.value = true;
  try {
    await addBusinessRecord(requireDirectory(), "digitalHuman", {
      title: avatarForm.title,
      status: "active",
      fields: { type: "avatar", avatarType: avatarForm.avatarType, owner: avatarForm.owner.trim(), shareRate: avatarForm.shareRate, note: avatarForm.note },
    });
    ElMessage.success("分身已登记");
    avatarVisible.value = false;
    avatarForm.title = "";
    avatarForm.owner = "";
    avatarForm.note = "";
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function openUsage(record?: BusinessRecord) {
  usageForm.avatarId = record?.id ?? "";
  usageForm.work = "";
  usageForm.revenue = 0;
  usageForm.note = "";
  usageVisible.value = true;
}

async function saveUsage() {
  const avatar = avatars.value.find(item => item.id === usageForm.avatarId);
  if (!avatar) {
    ElMessage.warning("请选择分身");
    return;
  }
  if (!usageForm.work.trim()) {
    ElMessage.warning("请填写作品名称");
    return;
  }
  saving.value = true;
  try {
    const rate = Number(avatar.fields.shareRate ?? 0);
    const shareAmount = Math.round(usageForm.revenue * rate) / 100;
    await addBusinessRecord(requireDirectory(), "digitalHuman", {
      title: avatar.title + " · " + usageForm.work.trim(),
      status: "done",
      fields: {
        type: "usage",
        avatarId: avatar.id,
        avatarName: avatar.title,
        work: usageForm.work.trim(),
        revenue: usageForm.revenue,
        shareRate: rate,
        shareAmount,
        note: usageForm.note,
      },
    });
    ElMessage.success("使用记录已登记，分成 ¥" + shareAmount.toFixed(2));
    usageVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function removeAvatar(id: string) {
  try {
    await ElMessageBox.confirm("删除分身不会删除其历史使用记录，确认删除？", "提示", { type: "warning" });
  } catch {
    return;
  }
  try {
    await removeBusinessRecord(requireDirectory(), "digitalHuman", id);
    ElMessage.success("已删除");
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function removeUsage(id: string) {
  try {
    await removeBusinessRecord(requireDirectory(), "digitalHuman", id);
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.dhPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dhHeader {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}

.dhTitle {
  margin: 0;
  font-size: 18px;
  color: var(--el-text-color-primary);
}

.dhSubtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.dhActions {
  display: flex;
  gap: 8px;
}

.dhStats {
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

.dhSection {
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

.share {
  color: var(--el-color-success);
}

.formRow {
  display: flex;
  gap: 10px;

  .formCol {
    flex: 1;
  }
}
</style>
