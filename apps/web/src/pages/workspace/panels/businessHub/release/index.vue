<template>
  <div class="releasePanel">
    <header class="rlHeader">
      <div>
        <h2 class="rlTitle">封装发布</h2>
        <p class="rlSubtitle">AIGC 标识 5 项自检 · 发布闸门 · 状态流转（复用 publish 合规门禁）</p>
      </div>
      <el-button size="small" :icon="Refresh" @click="reload">刷新记录</el-button>
    </header>

    <section class="rlSection">
      <h3>发布信息</h3>
      <div class="rlForm">
        <div class="formRow">
          <el-select v-model="form.platform" size="small" class="platformSelect" aria-label="发布平台">
            <el-option v-for="item in platformOptions" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
          <el-input v-model="form.title" size="small" placeholder="发布标题（50 字内）" maxlength="50" class="titleInput" />
        </div>
        <el-input v-model="form.videoPath" size="small" placeholder="视频文件路径（工作区内相对路径）" />
        <el-input v-model="form.description" size="small" placeholder="描述（可选，500 字内）" maxlength="500" />
        <el-input v-model="form.tagsText" size="small" placeholder="标签，逗号分隔，如 #漫剧,#逆袭" />
      </div>
    </section>

    <section class="rlSection">
      <div class="sectionHeader">
        <h3>AIGC 标识自检（强制）</h3>
        <el-tag size="small" :type="allChecked ? 'success' : 'danger'">{{ checkedCount }}/5</el-tag>
      </div>
      <div class="labelChecks">
        <el-checkbox v-for="item in labelItems" :key="item.key" v-model="form.labels[item.key]">{{ item.label }}</el-checkbox>
      </div>
      <el-alert v-if="!allChecked" type="error" :closable="false" show-icon title="发布闸门：5 项标识未全部确认前禁止提交，红灯不写入发布状态。" />
      <el-alert v-else type="success" :closable="false" show-icon title="标识齐全，可提交发布（水印与 C2PA 随合规输入强制声明）。" />
    </section>

    <el-button type="primary" :loading="submitting" :disabled="!allChecked" @click="submit">合规检查并提交发布</el-button>
    <p v-if="submitError" class="submitError">{{ submitError }}</p>

    <section class="rlSection">
      <h3>发布记录</h3>
      <el-table :data="records" size="small" border empty-text="暂无发布记录">
        <el-table-column prop="title" label="标题" min-width="160" show-overflow-tooltip />
        <el-table-column label="平台" width="100">
          <template #default="{ row }">{{ platformLabel(row.fields.platform) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="160">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag>
            <el-tag v-if="row.fields.simulated" size="small" type="warning" class="stateTag">模拟（未上传）</el-tag>
            <el-tag v-else-if="row.fields.degraded" size="small" type="info" class="stateTag">已降级为物料包</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="结果" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.fields.publishUrl || row.fields.error || "—" }}</template>
        </el-table-column>
        <el-table-column label="指纹" width="180">
          <template #default="{ row }">
            <span class="fingerprint" :title="String(row.fields.fingerprint || '')">{{ String(row.fields.fingerprint || '').slice(0, 12) || "—" }}</span>
          </template>
        </el-table-column>
        <el-table-column label="消费" width="100">
          <template #default="{ row }">
            <el-button size="small" text :disabled="!row.fields.fingerprint" @click="openBackfill(row)">回填消费</el-button>
          </template>
        </el-table-column>
        <el-table-column label="时间" width="160">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="backfillVisible" title="消费回填" width="560px">
      <p class="backfillHint">粘贴消费记录 JSON 数组；缺失字段会报错并保留原值。</p>
      <el-input v-model="backfillText" type="textarea" :rows="8" placeholder='[{"platform":"douyin","projectId":"p","episodeId":"e","source":"manual","windowStart":0,"windowEnd":86400000,"views":100,"completedViews":40,"totalWatchSeconds":90000,"interactions":{"likes":30,"comments":5,"shares":2},"collectedAt":86400001}]' />
      <template #footer>
        <el-button @click="backfillVisible = false">取消</el-button>
        <el-button type="primary" :loading="backfillBusy" @click="submitBackfill">提交回填</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import http from "@/lib/http";
import { backfillConsumption } from "@/lib/consumption";

const platformOptions = [
  { value: "douyin", label: "抖音" },
  { value: "hongguo", label: "红果" },
  { value: "dramabox", label: "DramaBox" },
  { value: "dramawave", label: "DramaWave" },
  { value: "netshort", label: "NetShort" },
  { value: "reelshort", label: "ReelShort" },
];
const labelItems = [
  { key: "opening", label: "片头 AI 标识" },
  { key: "watermark", label: "画面水印标识" },
  { key: "ending", label: "结尾 AI 标识" },
  { key: "metadata", label: "元数据标识（C2PA）" },
  { key: "filename", label: "文件名标识" },
];
const statusLabels: Record<string, string> = { packaged: "已封装", checked: "合规通过", submitted: "已提交", live: "已上线", rejected: "已驳回" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const submitting = ref(false);
const submitError = ref("");
const form = reactive({
  platform: "douyin", title: "", videoPath: "", description: "", tagsText: "",
  labels: { opening: false, watermark: false, ending: false, metadata: false, filename: false } as Record<string, boolean>,
});

const checkedCount = computed(() => labelItems.filter(item => form.labels[item.key]).length);
const allChecked = computed(() => checkedCount.value === 5);

function statusText(status: string) { return statusLabels[status] ?? status; }
function statusTag(status: string) { return status === "live" ? "success" : status === "rejected" ? "danger" : "primary"; }
function platformLabel(value: unknown) { return platformOptions.find(item => item.value === value)?.label ?? String(value ?? ""); }

async function submit() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!allChecked.value) { ElMessage.error("发布闸门：5 项 AIGC 标识未全部确认，禁止提交"); return; }
  if (!form.title.trim() || !form.videoPath.trim()) { ElMessage.warning("请填写发布标题与视频路径"); return; }
  submitting.value = true;
  submitError.value = "";
  // 先落一条 checked 记录，发布失败也保留尝试痕迹
  const fingerprint = [form.videoPath.trim(), form.title.trim(), form.platform].join("|");
  const record = await addBusinessRecord(directory, "release", {
    title: form.title.trim(),
    status: "checked",
    fields: { platform: form.platform, videoPath: form.videoPath.trim(), fingerprint, labels: { ...form.labels } },
  });
  try {
    const result = await http<{ status: string; publishUrl?: string; error?: string; platformPostId?: string; simulated?: boolean; degraded?: boolean }>({
      method: "POST",
      url: "/api/publish/submit",
      data: {
        directory,
        shotId: record.id,
        fingerprint,
        platform: form.platform,
        videoPath: form.videoPath.trim(),
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        tags: form.tagsText.split(/[,，]/).map(tag => tag.trim()).filter(tag => tag.startsWith("#")),
        aigcLabel: "AI生成 · 名导漫剧创客AI",
        compliance: {
          outlets: [form.platform],
          plannedUntil: Date.now() + 30 * 86_400_000,
          scanInput: { prompt: form.title.trim(), characterNames: [], styleKeywords: [] },
          identity: {
            platform: "Toonflow",
            generatedAt: Date.now(),
            modelIds: [],
            nodeChain: [],
            projectRef: { name: workspace.project?.name ?? "未命名项目" },
          },
          watermarked: true,
          c2paEmbedded: true,
        },
      },
    });
    const isSimulated = result.simulated === true || result.status === "simulated";
    const isDegraded = result.degraded === true;
    const successPublish = result.status === "published" && !isSimulated && !isDegraded;
    await updateBusinessRecord(directory, "release", record.id, {
      status: successPublish ? "live" : isSimulated || isDegraded ? "checked" : "rejected",
      fields: {
        ...record.fields,
        publishUrl: result.publishUrl ?? "",
        platformPostId: result.platformPostId ?? "",
        error: result.error ?? "",
        simulated: isSimulated,
        degraded: isDegraded,
      },
    });
    if (successPublish) ElMessage.success("发布成功");
    else if (isSimulated) ElMessage.info("模拟发布（未上传），未计入真实上线");
    else if (isDegraded) ElMessage.warning("平台不可用，已降级为物料包/排队重试");
    else ElMessage.warning(`发布未完成：${result.error ?? result.status}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    submitError.value = message;
    await updateBusinessRecord(directory, "release", record.id, { status: "rejected", fields: { ...record.fields, error: message } });
    ElMessage.error(`发布失败：${message}`);
  } finally {
    submitting.value = false;
    await reload();
  }
}

const backfillVisible = ref(false);
const backfillBusy = ref(false);
const backfillText = ref("");
const backfillFingerprint = ref("");

function openBackfill(row: { fields?: Record<string, unknown> }) {
  backfillFingerprint.value = String(row.fields?.fingerprint ?? "");
  backfillVisible.value = true;
}

async function submitBackfill() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!backfillFingerprint.value) { ElMessage.warning("该记录没有指纹，无法回填"); return; }
  backfillBusy.value = true;
  try {
    const parsed = JSON.parse(backfillText.value) as unknown;
    const rows = Array.isArray(parsed) ? parsed : (parsed as { rows?: unknown[] } | null)?.rows;
    if (!Array.isArray(rows) || !rows.length) throw new Error("请输入至少一行消费记录");
    const result = await backfillConsumption({
      directory,
      projectRef: workspace.project?.name ?? "未命名项目",
      fingerprint: backfillFingerprint.value,
      rows: rows as Record<string, unknown>[],
    });
    ElMessage.success(`回填完成：新增 ${result.committed}，更新 ${result.updated}`);
    backfillVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(`回填失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    backfillBusy.value = false;
  }
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "release")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.releasePanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rlHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .rlTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .rlSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.rlSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;

  h3 { margin: 0; font-size: 14px; }
  .sectionHeader { display: flex; align-items: center; justify-content: space-between; }
}

.rlForm {
  display: flex;
  flex-direction: column;
  gap: 8px;

  .formRow { display: flex; gap: 8px; }
  .platformSelect { width: 160px; flex-shrink: 0; }
  .titleInput { flex: 1; }
}

.labelChecks { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.submitError { margin: 0; font-size: 12px; color: var(--el-color-danger); }
</style>
