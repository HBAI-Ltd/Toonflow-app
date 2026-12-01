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
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="结果" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.fields.publishUrl || row.fields.error || "—" }}</template>
        </el-table-column>
        <el-table-column label="时间" width="160">
          <template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import http from "@/lib/http";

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
  const record = await addBusinessRecord(directory, "release", {
    title: form.title.trim(),
    status: "checked",
    fields: { platform: form.platform, videoPath: form.videoPath.trim(), labels: { ...form.labels } },
  });
  try {
    const result = await http<{ status: string; publishUrl?: string; error?: string; platformPostId?: string }>({
      method: "POST",
      url: "/api/publish/submit",
      data: {
        directory,
        shotId: record.id,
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
    const successPublish = result.status === "published";
    await updateBusinessRecord(directory, "release", record.id, {
      status: successPublish ? "live" : "rejected",
      fields: { ...record.fields, publishUrl: result.publishUrl ?? "", platformPostId: result.platformPostId ?? "", error: result.error ?? "" },
    });
    if (successPublish) ElMessage.success("发布成功");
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
