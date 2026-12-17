<template>
  <figure class="networkTopology">
    <figcaption>网络拓扑图</figcaption>
    <svg class="diagram" viewBox="0 0 400 370" role="img" :aria-label="description">
      <g class="layer" :style="{ transform: hostTransform }">
        <g v-for="service in external" :key="service.kind" class="layer" :style="{ transform: 'translateX(' + service.x + 'px)' }">
          <path class="link" d="M0 -24 V0" />
          <g :key="service.name" class="node" :class="{ active: step === service.kind }">
            <title>{{ service.label }}</title>
            <rect class="surface" x="-91" y="-68" width="182" height="44" rx="11" />
            <image v-if="service.brand" :href="service.brand" x="-81" y="-58" width="24" height="24" />
            <component v-else :is="service.icon" x="-81" y="-58" :size="24" stroke="1.7" />
            <foreignObject x="-49" y="-64" width="135" height="36">
              <div class="serviceName"><span>{{ service.label }}</span></div>
            </foreignObject>
          </g>
        </g>

        <g :class="{ active: ['target', 'other', 'environment'].includes(step) }">
          <rect class="surface" x="-124" y="0" width="248" :height="hostHeight" rx="16" />
          <g :key="hostName" class="node">
            <component :is="hostIcon" x="-109" y="9" :size="21" stroke="1.6" />
            <text x="-80" y="24" text-anchor="start" class="hostName">{{ hostName }}</text>
          </g>
          <circle cx="103" cy="19" r="3" class="accent" />
          <circle cx="91" cy="19" r="3" class="accent" opacity=".34" />
          <g :key="deployment.environment" class="node">
            <rect class="runtime" :class="{ docker }" x="-112" y="38" width="224" height="54" rx="9" />
            <g :transform="docker ? 'translate(-46 0)' : undefined">
              <image class="logo" :href="logo" x="-59" y="50" width="30" height="30" />
              <text class="appName" x="17" y="71">Toonflow</text>
            </g>
            <g v-if="docker" class="dockerLabel">
              <icon-brand-docker x="25" y="53" :size="24" stroke="1.7" />
              <text x="75" y="70">Docker</text>
            </g>
          </g>
          <g v-for="service in local" :key="service.kind" class="layer" :style="{ transform: 'translateX(' + service.x + 'px)' }">
            <g class="node" :class="{ selected: service.kind === step }">
              <component :is="service.icon" x="-42" y="101" :size="19" stroke="1.7" />
              <text x="11" y="116">{{ service.label }}</text>
            </g>
          </g>
        </g>

        <g v-if="connected" class="layer" :style="{ transform: 'translateY(' + hostHeight + 'px)' }">
          <path class="link" d="M0 0 V24 M0 62 V94 M0 78 H-104 Q-116 78 -116 90 V94 M0 78 H104 Q116 78 116 90 V94" />
          <g :key="deployment.network" class="node" :class="{ active: step === 'network' }">
            <rect class="surface" x="-59" y="24" width="118" height="38" rx="19" />
            <component :is="internet ? IconWorld : IconRouter" x="-42" y="31" :size="24" stroke="1.7" />
            <text x="14" y="48">{{ networkName }}</text>
          </g>
          <g v-for="(browser, i) in browsers" :key="i" :transform="'translate(' + ((i - 1) * 116) + ' 94)'">
            <rect class="surface" x="-34" y="0" width="68" height="49" rx="8" />
            <path class="browserBar" d="M-34 12 H34" />
            <circle v-for="x in [-25, -19, -13]" :key="x" :cx="x" cy="6" r="1.5" class="accent" />
            <component :is="browser" x="-12" y="18" :size="24" stroke="1.6" />
          </g>
          <text y="165">小伙伴的浏览器</text>
        </g>
      </g>
    </svg>
    <p aria-live="polite">{{ hint }}</p>
  </figure>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { IconBrandApple, IconBrandChrome, IconBrandDocker, IconBrandEdge, IconBrandMysql, IconBrandSafari, IconBrandWindows,
  IconCloud, IconDatabase, IconDeviceDesktop, IconFolder, IconRouter, IconServer, IconTerminal2, IconWorld } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { getServiceIcon } from "@toonflow/model-icons";
import logo from "@toonflow/assets/logo.svg";
import type { Deployment } from "./launchScript";
import type { ServiceNode } from "./driverStep.vue";

const { deployment, step, database, storage } = defineProps<{
  deployment: Deployment; step: string; database?: ServiceNode; storage?: ServiceNode;
}>();
const browsers = [IconBrandChrome, IconBrandSafari, IconBrandEdge];
const connected = computed(() => step !== "target" && deployment.target !== "other");
const internet = computed(() => deployment.network === "internet");
const networkName = computed(() => internet.value ? translate("互联网") : translate("局域网"));
const docker = computed(() => deployment.environment === "docker");
const hostIcon = computed(() => {
  if (deployment.target === "other") return IconDeviceDesktop;
  if (deployment.target === "server") return IconServer;
  return { windows: IconBrandWindows, mac: IconBrandApple, linux: IconTerminal2 }[deployment.system];
});
const hostName = computed(() => {
  if (deployment.target === "other") return translate("另一台电脑");
  if (deployment.target === "server") return translate("远程 Linux 服务器");
  const system = { windows: "Windows", mac: "macOS", linux: "Linux" }[deployment.system];
  return system + " · " + translate("这台电脑");
});

const services = computed(() => {
  if (!connected.value) return [];
  const items = [];
  if (database) items.push({ ...database, kind: "database", icon: database.name === "mysql" ? IconBrandMysql : IconDatabase });
  if (storage) items.push({ ...storage, kind: "storage", icon: storage.external ? IconCloud : IconFolder });
  return items;
});
const local = computed(() => services.value.filter(item => !item.external)
  .map((item, i, list) => ({ ...item, x: list.length === 1 ? 0 : i ? 56 : -56 })));
const external = computed(() => services.value.filter(item => item.external)
  .map((item, i, list) => ({ ...item, brand: getServiceIcon(item.name), x: list.length === 1 ? 0 : i ? 98 : -98 })));
const hostHeight = computed(() => local.value.length ? 130 : 104);
const hostTransform = computed(() => {
  if (!connected.value) return "translate(200px, 120px) scale(1.25)";
  // 主机上方给外部服务留 68，下方给网络和浏览器留 170，整张图居中。
  const y = (370 - hostHeight.value - 170 + (external.value.length ? 68 : 0)) / 2;
  return "translate(200px, " + y + "px)";
});
const description = computed(() => [hostName.value, docker.value && "Docker", "Toonflow",
  ...services.value.map(item => item.label), connected.value && networkName.value, connected.value && translate("小伙伴的浏览器"),
].filter(Boolean).join(" · "));
const hint = computed(() => {
  if (!connected.value) {
    if (deployment.target === "here") return translate("这台电脑负责运行站点。使用期间请保持开机，避免休眠。");
    if (deployment.target === "other") return translate("让那台电脑保持开机。站点启动后，你和小伙伴都可以通过浏览器访问，当前电脑仍保持单机模式。");
    return translate("向导会生成启动命令和文件。请拿到目标主机上运行，当前电脑会保持单机模式。");
  }
  if (step === "environment" && docker.value) return translate("Docker 在主机里运行 Toonflow，小伙伴只需打开浏览器。");
  if (step === "database") return database?.external ? translate("主机连接外部数据库，统一保存账号和站点设置。") : translate("数据库保存账号和设置。小伙伴通过站点登录，无需安装数据库。");
  if (step === "storage") return storage?.external ? translate("主机将图片、视频和项目文件保存到所选的外部存储。") : translate("文件由主机统一管理，每个小伙伴都有独立的项目。");
  return internet.value ? translate("配置好公网入口后，请用外网设备打开站点网址，确认能看到登录页。")
    : translate("小伙伴连接同一个网络，在浏览器里打开主机的局域网地址。");
});
</script>

<style lang="scss" scoped>
.networkTopology {
  --line: color-mix(in srgb, var(--el-color-primary) 36%, var(--el-border-color-light));
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 0;
  min-width: 0;
  padding: 18px 16px;
  gap: 10px;
  border-radius: 16px;
  color: var(--el-text-color-primary);
  background-color: color-mix(in srgb, var(--el-color-primary) 4%, var(--el-bg-color));
  background-image: radial-gradient(color-mix(in srgb, var(--el-color-primary) 16%, transparent) 1px, transparent 1px);
  background-size: 16px 16px;
  background-position: center;
  figcaption { font-size: 15px; font-weight: 600; line-height: 1.5; }
  .diagram {
    flex: 1;
    min-height: 0;
    width: 100%;
    overflow: visible;
    text-anchor: middle;
    font-size: 14px;
    font-weight: 500;
    .layer { transition: transform .18s ease; }
    .node { animation: reveal .16s ease; }
    .link { fill: none; stroke: var(--el-color-primary); stroke-width: 1.7; stroke-dasharray: 5 4; }
    .surface { fill: var(--el-bg-color-overlay); stroke: var(--line); stroke-width: 1.3; }
    .accent { fill: var(--el-color-primary); }
    .active .surface { stroke: var(--el-color-primary); stroke-width: 2; }
    .selected, .active { color: var(--el-color-primary); }
    text { fill: currentColor; }
    .serviceName {
      display: flex;
      align-items: center;
      height: 100%;
      font-size: 13px;
      line-height: 17px;
      span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
    }
    .hostName { font-weight: 600; }
    .runtime { fill: color-mix(in srgb, var(--el-color-primary) 7%, var(--el-bg-color-overlay)); }
    .docker { stroke: var(--el-color-primary); stroke-dasharray: 4 3; }
    .dockerLabel { color: var(--el-color-primary); }
    .appName { font-size: 17px; font-weight: 650; fill: var(--el-text-color-primary); }
    .browserBar { stroke: var(--line); }
  }
  p { margin: 0; max-width: 360px; text-align: center; font-size: 13px; line-height: 1.65; color: var(--el-text-color-regular); }
  @media (min-width: 801px) and (max-height: 680px) {
    padding: 10px 14px;
    gap: 4px;
    p { font-size: 12px; }
  }
  @media (max-width: 800px), (max-height: 520px) {
    flex: none;
    padding: 14px;
    .diagram { flex: none; max-height: 326px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .diagram {
      .node { animation: none; }
      .layer { transition: none; }
    }
  }
}
:global(html.dark .networkTopology .logo) { filter: invert(1); }
@keyframes reveal { from { opacity: 0; } }
</style>
