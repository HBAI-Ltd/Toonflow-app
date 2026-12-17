<template>
  <div class="deploymentGuide">
    <div class="sourceRow">
      <label for="siteSource">站点包下载源</label>
      <el-select id="siteSource" v-model="source" :disabled="saving" aria-label="站点包下载源">
        <el-option label="GitHub 官方源" value="github" />
        <el-option label="GHFast 镜像" value="ghFast" />
        <el-option label="GHProxy.net 镜像" value="ghProxyNet" />
        <el-option label="提前上传站点包" value="local" />
      </el-select>
    </div>
    <p v-if="source === 'local'">把官方发布页中以 <code>-site-linux-x64.tar.gz</code> 结尾的站点包和同名的 <code>.sha256</code> 文件放到服务器的 <code>~/toonflowSite/</code>。ARM64 主机请选择 <code>arm64</code>。同一架构只放一套，保留原文件名。</p>
    <template v-else>
      <p>每次运行都会获取最新正式版，自动匹配服务器架构。新版本会使用原来的站点数据。</p>
      <p v-if="source !== 'github'">站点包从所选镜像下载，校验文件从其他来源获取。也可提前把官方的 <code>.sha256</code> 文件放到 <code>~/toonflowSite/</code>。</p>
    </template>
    <template v-if="docker">
      <div class="sourceRow">
        <label for="dockerRegistry">Docker 镜像源</label>
        <el-input id="dockerRegistry" v-model="registry" :disabled="saving" maxlength="200" placeholder="留空使用主机默认源" clearable />
      </div>
      <p v-if="!script" class="sourceError" role="alert">请填写镜像源域名和可选端口，例如 registry.example.com:5000，不要包含账号或密码。</p>
      <p v-else>如果服务器连不上 Docker Hub，可填入可信的镜像源域名。仅用于构建时拉取 <code>library/debian:trixie-slim</code>。</p>
    </template>
    <p class="destination">{{ target === "server" ? "登录远程 Linux 服务器" : "在这台电脑上打开终端" }}，粘贴启动命令并按回车。</p>
    <div class="launchActions">
      <el-button type="primary" :icon="IconCopy" :disabled="!script" @click="copy">复制启动命令</el-button>
      <el-button :icon="IconDownload" :loading="saving" :disabled="!script" @click="download">下载 .sh 文件</el-button>
    </div>
    <details v-if="script" ref="preview">
      <summary>查看完整命令</summary>
      <pre tabindex="0" dir="ltr">{{ script.command }}</pre>
    </details>
    <p>也可以在主机上执行 <code>bash {{ fileName }}</code>。安装系统工具时可能需要输入主机密码。运行期间请保持终端开启。</p>
    <p v-if="docker">首次启动会按需安装 Docker。系统工具仍通过系统软件源安装。</p>
    <p v-if="database.external" class="note">请准备空库，并在主机设置 <code>TOONFLOW_MULTI_TENANT_SECRET</code>，使用 32 个随机字节的 Base64 编码。每次启动都用同一把密钥。</p>
    <p v-if="database.external || storage.external">{{ driverHint }}</p>
    <div class="afterLaunch">
      <strong>启动后怎么登录？</strong>
      <p v-if="docker">启动后，管理员登录文件会自动保存到主机的 <code>~/toonflowSite/info.txt</code>。如果已有不同内容的同名文件，请查看终端显示的新文件路径。</p>
      <p v-else>打开主机用户目录下的 <code>toonflowSite/data/teamSite/info.txt</code> 查看管理员账号、初始密码和后台地址。</p>
      <p v-if="!docker">新站优先使用 10888 端口。如果端口被占用，会自动分配一个空闲端口，实际地址以登录文件为准。</p>
      <p v-if="network === 'internet'">服务只在主机本地开放。将域名的 HTTPS 请求转发到登录文件中的创作入口，保留后台路径。开放前请核对自助注册设置，只向小伙伴分享站点根网址。</p>
      <p v-else>请将站点端口的访问范围限制在局域网，只把创作入口发给小伙伴。请勿转发登录文件。</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconCopy, IconDownload } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { writeClipboardText } from "@/lib/clipboard";
import saveFile from "@/lib/saveFile";
import { launchScript, type LaunchOptions, type SiteSource } from "./launchScript";

const props = defineProps<LaunchOptions>();
const docker = computed(() => props.environment === "docker");
const source = ref<SiteSource>("github");
const registry = ref("");
const preview = ref<HTMLDetailsElement>();
const saving = ref(false);
const driverHint = computed(() => {
  const services = [props.database, props.storage].filter(item => item.external).map(item => item.label).join("、");
  return t`首次运行时，在主机终端填写 ${services} 的连接信息。启动文件中没有密码。`;
});
const script = computed(() => launchScript(props, source.value, registry.value));
const fileName = "startToonflow.sh";

async function copy() {
  if (!script.value) return;
  try {
    await writeClipboardText(script.value.command);
    ElMessage.success("已复制启动命令");
  } catch {
    if (preview.value) preview.value.open = true;
    ElMessage.error("复制失败，请手动复制完整命令");
  }
}

async function download() {
  if (saving.value || !script.value) return;
  saving.value = true;
  try {
    await saveFile(new Blob([script.value.file], { type: "text/plain;charset=utf-8" }), fileName);
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : translate("保存启动文件失败"));
  } finally { saving.value = false; }
}
</script>

<style lang="scss" scoped>
.deploymentGuide {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  color: var(--el-text-color-regular);
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
  user-select: text;
  p { margin: 0; }
  .sourceRow {
    display: flex;
    align-items: center;
    gap: 14px;
    label { flex: none; color: var(--el-text-color-primary); font-size: 14px; font-weight: 500; }
    .el-select, .el-input { flex: 1; min-width: 0; }
  }
  .sourceError { color: var(--el-color-danger); }
  .destination { font-size: 14px; color: var(--el-text-color-primary); }
  .launchActions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    .el-button { height: 38px; border-radius: 10px; margin: 0; }
  }
  details {
    summary { width: fit-content; color: var(--el-color-primary); cursor: pointer; }
    pre {
      padding: 12px;
      margin: 8px 0 0;
      max-height: 180px;
      overflow: auto;
      border-radius: 10px;
      background: var(--el-fill-color-light);
      font-size: 12px;
      white-space: pre-wrap;
      user-select: all;
    }
  }
  code {
    color: var(--el-text-color-primary);
    font-size: 12px;
    user-select: all;
  }
  .note { color: var(--el-text-color-primary); }
  .afterLaunch {
    padding-top: 12px;
    border-top: 1px solid var(--el-border-color-lighter);
    strong { font-size: 14px; color: var(--el-text-color-primary); }
    p { margin-top: 6px; }
  }
}
</style>
