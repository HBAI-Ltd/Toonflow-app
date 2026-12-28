<template>
  <el-dialog v-model="visible" class="setupDialog" title="开启多租户" width="min(960px, 94vw)" alignCenter appendToBody
    :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy">
    <template #header="{ titleId }">
      <div class="guideHeader" :id="titleId">
        <strong>开启多租户</strong>
        <span class="counter">{{ index + 1 }} / {{ steps.length }}<span>{{ current.label }}</span></span>
      </div>
      <ol class="progress" :class="{ condensed: steps.length > 10 }" aria-label="设置进度">
        <li v-for="(step, i) in steps" :key="step.key" :class="{ done: i < index }" :aria-current="i === index ? 'step' : undefined">
          <span>{{ step.label }}</span>
        </li>
      </ol>
    </template>
    <div class="wizardLayout" :class="{ lastStep }">
      <businessContact v-if="lastStep" support />
      <div ref="layout" class="wizardContent">
        <div ref="body" class="setupWizard">
          <h3 ref="heading" tabindex="-1">{{ current.question }}</h3>
          <template v-if="current.key === 'target'">
            <p class="hint">选一台能保持开机的主机。你和小伙伴都用浏览器访问站点。</p>
            <setupChoices v-model="target" :label="current.question" :busy="busy" :options="[
              { value: 'here', title: translate('这台电脑'), icon: IconDeviceLaptop,
                hint: localSystem === 'linux' ? translate('直接在这里开启，或生成 Docker 启动文件。') : translate('使用当前安装的 Toonflow，保存设置后重启生效。') },
              { value: 'other', title: translate('另一台电脑'), hint: translate('到那台 Windows、Mac 或 Linux 电脑上安装并打开 Toonflow。'), icon: IconDeviceDesktop },
              { value: 'server', title: translate('远程 Linux 服务器'), hint: translate('选择服务器能访问的下载源，生成启动命令或文件。'), icon: IconServer },
            ]" />
            <details class="choiceHelp">
              <summary>不知道怎么选？</summary>
              <p>先试用可以选这台电脑。需要一直在线，就选一台不会休眠的电脑或远程服务器。单机项目会留在原处。</p>
            </details>
          </template>
          <template v-else-if="current.key === 'other'">
            <p class="hint">请到准备用作服务器的那台电脑上完成以下操作。</p>
            <ol class="otherSteps">
              <li>安装并运行 Toonflow。已经安装过，直接打开即可。</li>
              <li>打开「设置」→「多租户能力」，点击「开启多租户」。</li>
              <li>选择「这台电脑」，按引导完成设置并重启 Toonflow。</li>
            </ol>
            <p class="networkNote">如果那台 Linux 主机只有终端，请返回上一步，选择「远程 Linux 服务器」。</p>
          </template>
          <template v-else-if="current.key === 'network'">
            <p class="hint">选择小伙伴打开网页的方式，向导会给出对应的网络设置说明。</p>
            <setupChoices v-model="network" :label="current.question" :busy="busy" :options="[
              { value: 'lan', title: translate('在同一个网络使用'), hint: translate('小伙伴在办公室或家中，通过局域网地址访问。'), icon: IconRouter },
              { value: 'internet', title: translate('通过互联网使用'), hint: translate('小伙伴在不同地方，通过公网网址访问。'), icon: IconWorld },
            ]" />
            <p v-if="network === 'internet'" class="networkNote">需要可用的公网入口。准备好域名和 HTTPS 反向代理，开放前请在后台确认是否允许自助注册。</p>
            <p v-else class="networkNote">请在主机和路由器上限制访问范围。选择局域网不会自动修改防火墙。</p>
          </template>
          <template v-else-if="current.key === 'environment'">
            <p class="hint">{{ target === 'here' ? '已经打开 Toonflow，可以直接使用当前环境。' : '选好环境后，可以复制启动命令或下载启动文件。' }}</p>
            <setupChoices v-model="environment" :label="current.question" :busy="busy" :options="[
              { value: 'direct', title: translate('直接运行'), icon: target === 'server' ? IconTerminal2 : IconDeviceDesktop,
                hint: target === 'here' ? translate('保存设置并重启 Toonflow 后生效。') : translate('在 Linux 终端安装并启动服务。') },
              { value: 'docker', title: translate('使用 Docker'), hint: translate('在容器里运行服务，数据保存在独立的数据卷中。'), icon: IconBrandDocker },
            ]" />
          </template>
          <deploymentGuide v-else-if="current.key === 'guide' && database?.node && storage?.node" v-bind="deployment"
            :database="database.node" :storage="storage.node" />
          <template v-else-if="current.prompt">
            <p class="hint">{{ current.prompt.description }}</p>
            <setupFields v-if="current.prompt.fields" ref="fields" :key="current.key" :fields="current.prompt.fields"
              :modelValue="values[current.prompt.slot]!" :busy="busy" @update:modelValue="values[current.prompt.slot] = $event" />
            <setupChoices v-else v-model="choices[current.prompt.slot]!" :label="current.question" :busy="busy" :options="[
              { value: false, title: current.prompt.skip, hint: current.prompt.skipHint, icon: IconClock },
              { value: true, title: current.prompt.accept, hint: current.prompt.acceptHint, icon: current.icon! },
            ]" />
          </template>
          <section v-if="opened.has('database')" v-show="current.key === 'database'">
            <p class="hint" v-if="!planning && host.database.locked">数据库已由主机启动参数指定。</p>
            <p class="hint" v-else-if="!planning && host.adminConfigured">沿用已有管理员和数据。需要更换数据库时，请登录后台迁移。</p>
            <p class="hint" v-else>数据库保存账号和站点设置。主机上只运行一份 Toonflow 服务就是单实例，也可以多人同时使用。</p>
            <driverStep ref="database" kind="database" v-bind="host.database" :planning="planning" :locked="!planning && (host.database.locked || host.adminConfigured)" :busy="busy && current.key === 'database'" @change="error = ''" />
          </section>
          <section v-if="opened.has('storage')" v-show="current.key === 'storage'">
            <p class="hint" v-if="!planning && host.storage.locked">文件存储已由主机启动参数指定。</p>
            <p class="hint" v-else>小伙伴的图片、视频和其他项目文件都保存在这里。</p>
            <driverStep ref="storage" kind="storage" v-bind="host.storage" :planning="planning" :locked="!planning && host.storage.locked" :busy="busy && current.key === 'storage'" @change="error = ''" />
          </section>
          <template v-if="current.key === 'account'">
            <p v-if="host.adminConfigured" class="hint">继续使用原管理员账号和密码。下一步会生成新的访问信息。</p>
            <p v-else class="hint">{{ host.portLocked ? "只需要填账号，密码会自动生成。访问端口已由主机指定。" : "用这个账号管理站点和小伙伴的账号。密码和访问地址会自动生成。" }}</p>
            <el-form v-if="!host.adminConfigured" class="account" labelPosition="top" :disabled="busy" @submit.prevent="next">
              <el-form-item label="超级管理员账号" for="hostAdminName" required :error="error">
                <el-input id="hostAdminName" v-model="userName" :maxlength="64" autocomplete="off" placeholder="输入登录名，不含空格" @input="error = ''" />
              </el-form-item>
            </el-form>
            <p class="reviewTitle">核对设置<span>点击下方选项可返回查看</span></p>
            <div class="review">
              <button v-for="(step, i) in steps.slice(0, -2)" :key="step.key" type="button" :disabled="busy" @click="edit(i)">
                <component :is="step.icon" :size="17" stroke="1.7" aria-hidden="true" />
                <span>{{ step.label }}</span>
                <strong :title="summary(step)">{{ summary(step) }}</strong>
                <icon-chevron-right :size="15" aria-hidden="true" />
              </button>
            </div>
          </template>
          <template v-if="current.key === 'confirm' && access">
            <p class="hint">{{ host.adminConfigured ? "继续使用原来的账号和密码。新文件中有后台地址，请单独保存。" : "初始密码只在这份文件里显示。请妥善保管，别把文件发给其他人。" }}</p>
            <div class="accessInfo">
              <div class="fileHeading">
                <icon-file-text :size="21" stroke="1.7" aria-hidden="true" />
                <strong>{{ fileName }}</strong>
                <el-button v-if="downloaded" link type="primary" :disabled="busy" @click="downloadInfo">重新保存</el-button>
              </div>
              <dl>
                <dt>管理员</dt><dd>{{ host.adminConfigured ? translate("沿用原账号") : userName }}</dd>
                <dt v-if="!host.adminConfigured">初始密码</dt><dd v-if="!host.adminConfigured">仅在文件中显示</dd>
                <dt>本机后台入口</dt><dd dir="ltr">http://127.0.0.1:{{ access.port }}{{ access.adminPath }}</dd>
                <dt>本机创作入口</dt><dd dir="ltr">http://127.0.0.1:{{ access.port }}</dd>
              </dl>
            </div>
            <p class="saveHint" role="status">
              <icon-info-circle :size="17" aria-hidden="true" />
              <span v-if="!downloaded">保存后等 5 秒再确认开启。重启后，用文件里的网址登录。</span>
              <span v-else>请打开文件确认已保存。返回修改会重新生成登录信息，以最后一份为准。</span>
            </p>
          </template>
          <el-alert v-if="error && (current.key !== 'account' || host.adminConfigured)" class="stepError" type="error" :closable="false" :title="error" showIcon />
        </div>
        <networkTopology :deployment="deployment" :step="current.key" :database="database?.node" :storage="storage?.node" />
      </div>
    </div>
    <template #footer>
      <div class="stepActions">
        <businessContact v-if="!lastStep" compact />
        <el-button v-if="index && !editing" text :disabled="busy" @click="go(index - 1)"><icon-arrow-left :size="16" />上一步</el-button>
        <el-button v-else-if="!editing" text :disabled="busy" @click="visible = false">稍后再说</el-button>
        <el-button v-if="current.key === 'guide' || current.key === 'other'" type="primary" @click="visible = false">完成</el-button>
        <el-button v-else-if="current.key === 'confirm' && !downloaded" type="primary" :loading="busy" :disabled="busy" @click="downloadInfo">
          <icon-download v-if="!busy" :size="17" />保存 {{ fileName }}
        </el-button>
        <el-button v-else-if="current.key === 'confirm'" type="primary" :loading="busy" :disabled="busy || remaining > 0" @click="enable">
          {{ remaining ? t`确认开启 (${remaining} 秒)` : translate("已保存，确认开启") }}
        </el-button>
        <el-button v-else type="primary" :loading="busy" :disabled="busy" @click="next">
          {{ editing && !planning ? "返回核对" : planning && current.key === "storage" ? "生成启动命令" : "下一步" }}<icon-arrow-right v-if="!busy" :size="17" />
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch, type Component } from "vue";
import { IconArrowLeft, IconArrowRight, IconChevronRight, IconInfoCircle, IconClock, IconDatabase,
  IconDownload, IconFileText, IconFolders, IconPalette, IconPlugConnected, IconSparkles, IconDeviceLaptop, IconDeviceDesktop,
  IconServer, IconRouter, IconWorld, IconTerminal2, IconBrandDocker } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { createSetupPassword } from "@toonflow/multi-tenant-scaffold/extension";
import type { DriverDescription, ShownDriver } from "@toonflow/forms";
import type { ShownStorage } from "../storage/types";
import http from "@/lib/http";
import { actualPlatform } from "@/lib/platform";
import saveFile from "@/lib/saveFile";
import businessContact from "./businessContact.vue";
import deploymentGuide from "./deploymentGuide.vue";
import type { Deployment } from "./launchScript";
import networkTopology from "./networkTopology.vue";
import driverStep from "./driverStep.vue";
import setupChoices from "./setupChoices.vue";
import setupFields, { type SetupField, type SetupValues } from "./setupFields.vue";

type Prompt = { slot: string; order: number; label: string; question: string; description: string; icon?: string } & (
  { fields: SetupField[] } | { fields?: never; accept: string; skip: string; acceptHint?: string; skipHint?: string }
);
type Access = { accessId: string; port: number; addresses: string[]; adminPath: string };
type Step = { key: string; label: string; question: string; icon?: Component; prompt?: Prompt };
type DriverOptions = { drivers: DriverDescription[]; locked: boolean };
export type SetupHost = {
  port: number; portLocked: boolean; adminConfigured: boolean; prompts: Prompt[];
  database: DriverOptions & { saved: ShownDriver; localDriver: string };
  storage: DriverOptions & { saved: ShownStorage };
};

const { host } = defineProps<{ host: SetupHost }>();
const visible = defineModel<boolean>({ required: true });
const emit = defineEmits<{ enabled: [] }>();
const icons = new Map<string, Component>([["palette", IconPalette], ["plug", IconPlugConnected]]);
const target = ref<Deployment["target"]>("here");
const network = ref<Deployment["network"]>("lan");
const environment = ref<Deployment["environment"]>("direct");
const localSystem = actualPlatform.isWindows ? "windows" : actualPlatform.isMac ? "mac" : "linux";
const system = computed(() => target.value === "server" ? "linux" : localSystem);
watch(target, () => { environment.value = "direct"; }, { flush: "sync" });
const deployment = computed<Deployment>(() => ({
  target: target.value, system: system.value, network: network.value, environment: environment.value,
}));
// 只有本机直接运行才提交当前主机的配置。
const planning = computed(() => target.value !== "here" || environment.value === "docker");
const modules = host.prompts.map(prompt => ({ ...prompt, key: "module:" + prompt.slot, icon: icons.get(prompt.icon ?? "") ?? IconSparkles, prompt }));
const steps = computed<Step[]>(() => {
  const list: Step[] = [
    { key: "target", label: translate("主机"), question: translate("用哪台电脑运行 Toonflow？"), icon: IconDeviceDesktop },
  ];
  if (target.value === "other") {
    list.push({ key: "other", label: translate("前往另一台电脑"), question: translate("在另一台电脑上开启多租户") });
    return list;
  }
  list.push({ key: "network", label: translate("访问方式"), question: translate("小伙伴们在哪里使用？"), icon: network.value === "lan" ? IconRouter : IconWorld });
  if (system.value === "linux") list.push({ key: "environment", label: translate("运行环境"), question: translate("怎么运行 Toonflow？"), icon: IconServer });
  list.push(...[
    ...(planning.value ? [] : modules),
    { key: "database", icon: IconDatabase, order: 20, label: translate("数据库"), question: translate("站点数据存在哪里？") },
    { key: "storage", icon: IconFolders, order: 30, label: translate("文件存储"), question: translate("项目文件存在哪里？") },
  ].sort((a, b) => a.order - b.order));
  if (planning.value) list.push({ key: "guide", label: translate("启动站点"), question: translate("在主机上启动 Toonflow") });
  else list.push(
    { key: "account", label: translate("管理员"), question: host.adminConfigured ? translate("确认站点设置") : translate("创建管理员账号") },
    { key: "confirm", label: translate("登录信息"), question: translate("保存登录信息") },
  );
  return list;
});
const index = ref(0);
const editing = ref(false);
// 首次进入才挂载驱动编辑器，回退时保留表单。切换部署方式时清空，避免带入本机配置。
const opened = reactive(new Set<string>());
watch([target, planning], () => {
  editing.value = false;
  opened.clear();
});
const current = computed(() => steps.value[index.value]!);
const lastStep = computed(() => index.value === steps.value.length - 1);
const choices = reactive(Object.fromEntries(host.prompts.map(prompt => [prompt.slot, false])));
const setupSteps = computed(() => host.prompts.filter(prompt => !prompt.fields && choices[prompt.slot]).map(prompt => prompt.slot));
const values = reactive<Record<string, SetupValues>>(Object.fromEntries(host.prompts.filter(prompt => prompt.fields).map(prompt => [prompt.slot, {}])));
const fields = ref<InstanceType<typeof setupFields>>();
const userName = ref("");
const access = ref<Access>();
const fileName = host.adminConfigured ? "address.txt" : "info.txt";
let password = "";
const downloaded = ref(false);
const remaining = ref(0);
let timer: ReturnType<typeof setInterval> | undefined;
const database = ref<InstanceType<typeof driverStep>>();
const storage = ref<InstanceType<typeof driverStep>>();
const layout = ref<HTMLElement>();
const body = ref<HTMLElement>();
const heading = ref<HTMLElement>();
const busy = ref(false);
const draft: Record<string, unknown> = {};
const preview = reactive<Record<string, string>>({});
const error = ref("");
const controller = new AbortController();

function summary(step: Step) {
  if (step.key === "target") return translate("这台电脑");
  if (step.key === "network") return network.value === "lan" ? translate("局域网") : translate("公网");
  if (step.key === "environment") return translate("直接运行");
  if (step.prompt?.fields) {
    const data = values[step.prompt.slot]!;
    return step.prompt.fields.map(field => {
      const value = data[field.key];
      return typeof value === "string" ? value : value && field.label;
    }).filter(Boolean).join(" · ") || (host.adminConfigured ? translate("保留当前设置") : translate("使用默认设置"));
  }
  if (step.prompt) return choices[step.prompt.slot] ? step.prompt.accept : step.prompt.skip;
  return preview[step.key];
}

function edit(to: number) {
  editing.value = true;
  go(to);
}

function go(to: number) {
  if (current.value.key === "confirm") clearAccess();
  error.value = "";
  index.value = to;
  if (current.value.key === "database" || current.value.key === "storage") opened.add(current.value.key);
  nextTick(() => {
    layout.value?.scrollTo({ top: 0 });
    body.value?.scrollTo({ top: 0 });
    heading.value?.focus({ preventScroll: true });
  });
}

function clearAccess() {
  clearInterval(timer);
  password = "";
  access.value = undefined;
  remaining.value = 0;
  downloaded.value = false;
}

async function prepareAccess() {
  if (!host.adminConfigured) {
    const name = userName.value.trim().normalize("NFKC");
    if (!name) throw new Error(translate("请先填写管理员账号"));
    if (name.length > 64 || name.toLowerCase().length > 64 || /[\s\u0000-\u001f\u007f]/.test(name)) {
      throw new Error(translate("账号不能含空格，最多 64 个字符"));
    }
    userName.value = name;
  }
  access.value = await http<Access>({
    method: "POST", url: "/api/multiTenant/host/preview", data: { access: true, userName: host.adminConfigured ? undefined : userName.value }, signal: controller.signal,
  });
  if (!host.adminConfigured) password = createSetupPassword();
}

async function next() {
  if (busy.value || lastStep.value) return;
  busy.value = true;
  error.value = "";
  const step = current.value.key;
  try {
    const prompt = current.value.prompt;
    if (prompt?.fields) values[prompt.slot] = await fields.value!.read();
    if (step === "database" || step === "storage") {
      const editor = step === "database" ? database.value! : storage.value!;
      const settings = await editor.read();
      let label = editor.summary;
      if (!planning.value && settings) {
        const result = await http<{ summary: string }>({
          method: "POST", url: "/api/multiTenant/host/preview", data: { [step]: settings }, signal: controller.signal,
        });
        if ("config" in settings && result.summary) label += " · " + result.summary;
      }
      if (!planning.value) {
        draft[step] = settings;
        preview[step] = label;
      }
    }
    if (step === "account") await prepareAccess();
    go(editing.value && !planning.value ? steps.value.length - 2 : index.value + 1);
    editing.value = false;
  } catch (cause) {
    if (step === "database") database.value?.showConfig();
    if (step === "storage") storage.value?.showConfig();
    showError(cause);
  } finally { busy.value = false; }
}

async function downloadInfo() {
  if (!access.value || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const { port, addresses, adminPath } = access.value;
    const local = "http://127.0.0.1:" + port;
    const lan = addresses.filter(url => url !== local);
    const lines = [
      "Toonflow · " + translate("多租户登录信息"), "",
      translate("后台入口（仅管理员使用）"),
      translate("本机访问") + "   " + local + adminPath,
      ...lan.map(url => translate("局域网访问") + "   " + url + adminPath),
      ...(host.adminConfigured ? [translate("使用原来的超级管理员账号和密码登录。")] : [
        translate("超级管理员账号") + "   " + userName.value, translate("初始密码") + "   " + password,
      ]),
      "", translate("创作入口（小伙伴使用）"),
      translate("本机访问") + "   " + local,
      ...lan.map(url => translate("局域网访问") + "   " + url),
      translate("端口") + "   " + port,
      "", translate("确认开启并重启应用后生效。只向小伙伴分享创作入口，请勿转发此文件。"),
      ...(network.value === "internet" ? [translate("公网访问还需配置域名和 HTTPS 反向代理。开放前请先登录后台确认注册设置。从外网验证后，只分享站点根网址。")] : []),
    ];
    const saved = await saveFile(new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/plain;charset=utf-8" }), fileName);
    if (!saved || downloaded.value || controller.signal.aborted) return;
    downloaded.value = true;
    const readyAt = performance.now() + 5000;
    remaining.value = 5;
    timer = setInterval(() => {
      remaining.value = Math.max(0, Math.ceil((readyAt - performance.now()) / 1000));
      if (!remaining.value) clearInterval(timer);
    }, 200);
  } catch (cause) { showError(cause); }
  finally { busy.value = false; }
}

async function enable() {
  if (planning.value || busy.value || !access.value || !downloaded.value || remaining.value) return;
  busy.value = true;
  error.value = "";
  try {
    const { accessId, port } = access.value;
    await http({
      method: "POST", url: "/api/multiTenant/host/enable", signal: controller.signal,
      data: {
        accessId, port, setupSteps: setupSteps.value,
        setupValues: Object.fromEntries(Object.entries(values).filter(([, fields]) => Object.keys(fields).length)),
        ...draft,
        ...(host.adminConfigured ? {} : { userName: userName.value, password }),
      },
    });
    visible.value = false;
    emit("enabled");
  } catch (cause) { showError(cause); }
  finally { busy.value = false; }
}

function showError(cause: unknown) {
  if (controller.signal.aborted) return;
  error.value = cause instanceof Error ? cause.message : translate("操作失败，请重试");
  nextTick(() => {
    if (current.value.key === "account" && !host.adminConfigured) {
      layout.value?.scrollTo({ top: 0 });
      body.value?.scrollTo({ top: 0 });
    } else body.value?.querySelector(".stepError")?.scrollIntoView({ block: "nearest" });
  });
}

onBeforeUnmount(() => { controller.abort(); clearAccess(); });
</script>

<style lang="scss" scoped>
@use "../../connectionPanel";

:global(.el-dialog.setupDialog) {
  --el-dialog-padding-primary: clamp(18px, 4vw, 28px);
  --el-dialog-border-radius: 18px;
  background: var(--el-bg-color-overlay);
  display: flex;
  flex-direction: column;
  max-height: calc(96dvh - var(--titleBarHeight, 0px));
}
:global(.el-dialog.setupDialog .el-dialog__body) {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
:global(.el-dialog.setupDialog .el-dialog__footer) { padding-top: 14px; }
:global(.el-dialog.setupDialog .el-dialog__header.show-close) { padding-inline-end: 0; }
:global(.el-dialog.setupDialog .el-dialog__headerbtn) {
  top: calc(var(--el-dialog-padding-primary) - 6px);
  right: calc(var(--el-dialog-padding-primary) - 8px);
  width: 32px;
  height: 32px;
}
.guideHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-inline-end: 34px;
  gap: 10px;
  strong { font-size: 16px; font-weight: 600; color: var(--el-text-color-primary); }
  .counter {
    font-variant-numeric: tabular-nums;
    font-size: 13px;
    color: var(--el-text-color-secondary);
    span { display: none; }
  }
}

.progress {
  display: flex;
  gap: 6px;
  margin: 20px 0 0;
  padding: 0;
  list-style: none;
  li {
    flex: 1;
    min-width: 0;
    font-size: 13px;
    text-align: center;
    color: var(--el-text-color-secondary);
    &::before {
      content: "";
      display: block;
      height: 4px;
      border-radius: 4px;
      background: var(--el-fill-color-dark);
      margin-bottom: 9px;
      transition: background 200ms;
    }
    span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    &.done::before { background: var(--el-color-primary-light-5); }
    &[aria-current] {
      color: var(--el-color-primary);
      font-weight: 600;
      &::before { background: currentColor; }
    }
  }
  &.condensed li span { display: none; }
}

.wizardLayout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 28px;
  height: 492px;
  min-height: 0;

  .wizardContent { display: contents; }
  &.lastStep {
    height: 590px;
    grid-template-rows: minmax(0, 1fr) auto;
    row-gap: 14px;
    .businessContact { grid-area: 2 / 1; }
    .networkTopology { grid-area: 1 / 2 / -1; }
  }
}

.setupWizard {
  color: var(--el-text-color-primary);
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overflow-wrap: anywhere;
  margin: 0 -4px;
  padding: 0 4px;
  scrollbar-width: thin;

  h3 { margin: 8px 0; line-height: 1.45; font-size: 22px; font-weight: 600; outline: none; }
  .hint { margin: 0 0 22px; color: var(--el-text-color-regular); font-size: 14px; line-height: 1.7; }
  .networkNote { font-size: 13px; color: var(--el-text-color-regular); line-height: 1.7; margin: 18px 0 0; }
  .otherSteps {
    margin: 0;
    padding-inline-start: 22px;
    font-size: 14px;
    line-height: 1.7;
    li {
      padding-inline-start: 4px;
      & + li { margin-top: 14px; }
      &::marker { color: var(--el-color-primary); font-weight: 600; }
    }
  }
  .choiceHelp {
    margin-top: 16px;
    font-size: 13px;
    line-height: 1.65;
    summary { cursor: pointer; width: fit-content; color: var(--el-color-primary); }
    p { margin: 6px 0; color: var(--el-text-color-regular); }
  }
  .account {
    margin-top: 18px;
    :deep(.el-form-item) { margin-bottom: 14px; }
    :deep(.el-form-item__error) { position: static; margin-top: 3px; line-height: 1.5; }
    :deep(.el-input__wrapper) { min-height: 40px; }
  }

  .reviewTitle {
    display: flex;
    align-items: baseline;
    gap: 12px;
    margin: 20px 0 10px;
    font-size: 14px;
    font-weight: 500;
    span { font-size: 12px; font-weight: 400; color: var(--el-text-color-secondary); }
  }
  .review {
    margin-bottom: 4px;
    background: var(--el-fill-color-lighter);
    border-radius: var(--ui-radius-large, 12px);
    padding: 5px 10px;
    button {
      display: flex;
      align-items: center;
      width: 100%;
      gap: 10px;
      padding: 8px 4px;
      background: transparent;
      border: 0;
      border-radius: 8px;
      color: var(--el-text-color-secondary);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      &:hover { background: var(--el-fill-color-light); color: var(--el-color-primary); }
      > svg { flex-shrink: 0; }
      > span { flex-shrink: 0; }
      > strong { margin-left: auto; text-align: right; font-weight: 500; color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    }
  }
  .accessInfo {
    padding: 16px 18px;
    background: color-mix(in srgb, var(--el-color-primary) 6%, var(--el-bg-color-overlay));
    border: 1px solid var(--el-color-primary-light-7);
    border-radius: var(--ui-radius-large, 12px);
    .fileHeading {
      display: flex;
      align-items: center;
      gap: 8px;
      svg { color: var(--el-color-primary); }
      strong { font-size: 15px; font-weight: 600; }
      .el-button { margin-inline-start: auto; }
    }
    dl {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      margin: 14px 0 0;
      gap: 8px 16px;
      font-size: 13px;
      line-height: 1.5;
      dt { color: var(--el-text-color-secondary); }
      dd { margin: 0; font-variant-numeric: tabular-nums; }
    }
  }
  .saveHint {
    display: flex;
    gap: 6px;
    margin: 12px 0 0;
    line-height: 1.6;
    color: var(--el-text-color-regular);
    font-size: 13px;
    svg { flex: none; margin-top: 2px; color: var(--el-color-primary); }
  }
  .stepError { margin-top: 14px; }
}

.stepActions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 12px;
  .businessContact { min-width: 0; margin-inline-end: auto; }
  .el-button {
    height: 40px;
    padding: 0 20px;
    border-radius: 11px;
    margin: 0;
    > :deep(span) { gap: 7px; }
    &.el-button--primary { @include connectionPanel.primaryAction; }
    &.is-text { color: var(--el-text-color-regular); padding: 0 12px; }
  }
}

@media (min-width: 801px) and (max-height: 800px) {
  .setupWizard {
    h3 { margin: 0 0 6px; }
    .hint { margin-bottom: 12px; }
    .choiceHelp { margin-top: 10px; }
  }
  .wizardLayout.lastStep .setupWizard {
    h3 { font-size: 20px; }
    .accessInfo {
      padding: 12px;
      dl { margin-top: 10px; gap: 5px 12px; }
    }
    .saveHint { margin-top: 8px; }
  }
}
@media (min-width: 801px) and (max-height: 680px) {
  :global(.el-dialog.setupDialog) { --el-dialog-padding-primary: 16px; }
  .guideHeader .counter span { display: inline; margin-left: 8px; }
  .progress { margin-top: 12px; li span { display: none; } }
}
@media (max-width: 800px), (max-height: 520px) {
  .guideHeader .counter span { display: inline; margin-left: 8px; }
  .progress { margin-top: 16px; li span { display: none; } }
  .wizardLayout {
    display: flex;
    flex-direction: column;
    &, &.lastStep { height: auto; }
    .businessContact { flex: none; }
    .wizardContent {
      display: flex;
      flex-direction: column;
      gap: 18px;
      overflow: auto;
      scrollbar-width: thin;
      margin: 0 -4px;
      padding: 0 4px;
    }
  }
  .setupWizard { flex: none; overflow: visible; }
}
@media (max-width: 600px) {
  .stepActions {
    flex-wrap: wrap;
    gap: 8px;
    .businessContact { flex-basis: 100%; }
    .el-button { padding-inline: 12px; }
    .el-button:last-child { margin-inline-start: auto; }
  }
}
@media (max-width: 540px) {
  .setupWizard {
    h3 { margin-top: 4px; font-size: 19px; }
    .hint { margin-bottom: 16px; font-size: 13px; }
    .review button { gap: 6px; padding: 6px 0; font-size: 12px; }
  }
}

@media (prefers-reduced-motion: reduce) {
  .progress li::before { transition: none; }
}
</style>
