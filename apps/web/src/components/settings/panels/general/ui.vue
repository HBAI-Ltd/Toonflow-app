<template>
  <div class="ui">
    <div class="intro">
      <span class="introIcon" aria-hidden="true"><icon-sparkles :size="20" /></span>
      <p>让创作空间更合你的习惯，修改会自动保存。</p>
      <span class="saveState"><i aria-hidden="true"></i>自动保存</span>
    </div>

    <section v-if="isMobile" class="settingSection" aria-labelledby="mobileScaleTitle">
      <div class="settingHeader">
        <h3 id="mobileScaleTitle">界面缩放</h3>
        <span class="settingValue">{{ mobileScale }}%</span>
      </div>
      <p class="description">缩小后可显示更多内容，字体大小仍可单独调整。</p>
      <el-slider
        v-model="mobileScale"
        class="settingSlider"
        :min="50"
        :max="100"
        :step="5"
        :marks="{ 50: '50%', 75: '75%（默认）', 100: '100%' }"
        showStops
        aria-label="界面缩放"
        @change="value => typeof value === 'number' && updateUiSettings({ mobileScale: value })" />
    </section>

    <section class="settingSection" aria-labelledby="languageTitle">
      <h3 id="languageTitle"><icon-language :size="18" />语言</h3>
      <p class="description">界面语言立即生效，默认跟随电脑语言。</p>
      <languageSelect class="languageCards" />
    </section>

    <section class="settingSection" aria-labelledby="themeTitle">
      <h3 id="themeTitle">
        <icon-sun-moon :size="18" />
        外观模式
      </h3>
      <el-radio-group
        class="themeOptions"
        :modelValue="uiSettings.theme"
        aria-label="外观模式"
        @click="captureThemeClickPoint"
        @change="(value) => changeTheme(String(value))">
        <el-radio v-for="item in themes" :key="item.value" :value="item.value" border>
          <span class="themeCard">
            <span class="themeVisual" :class="item.previewClass" aria-hidden="true">
              <span class="visualBar"><i></i><i></i><i></i></span>
              <span class="visualBody"><i></i><span><b></b><b></b><b></b></span></span>
            </span>
            <span class="themeLabel">
              <span class="themeName"><component :is="item.icon" :size="18" /><strong>{{ item.label }}</strong></span>
              <small>{{ item.description }}</small>
            </span>
          </span>
        </el-radio>
      </el-radio-group>
    </section>

    <section class="settingSection" aria-labelledby="colorTitle">
      <div class="settingHeader">
        <h3 id="colorTitle">
          <icon-palette :size="18" />
          主题颜色
        </h3>
        <span class="settingValue">{{ uiSettings.primaryColor.toUpperCase() }}</span>
      </div>
      <p class="description">用于按钮、选中状态与创作背景。</p>
      <div class="colorOptions">
        <el-button
          v-for="color in colors"
          :key="color.value"
          class="colorSwatch"
          circle
          :style="{ '--swatchColor': color.value }"
          :aria-label="color.label"
          :aria-pressed="uiSettings.primaryColor.toLowerCase() === color.value"
          :title="color.label"
          @click="updateUiSettings({ primaryColor: color.value })">
          <icon-check v-if="uiSettings.primaryColor.toLowerCase() === color.value" :size="18" />
        </el-button>
        <el-color-picker
          :modelValue="uiSettings.primaryColor"
          colorFormat="hex"
          aria-label="自定义主题颜色"
          @change="changeColor" />
        <span class="description">自定义</span>
      </div>
    </section>

    <section class="settingSection" aria-labelledby="fontTitle">
      <div class="settingHeader">
        <h3 id="fontTitle">
          <icon-text-size :size="18" />
          字体大小
        </h3>
        <span class="settingValue">{{ fontScale }}%</span>
      </div>
      <p class="description">统一调整界面、聊天和节点中的文字大小。</p>
      <el-slider
        v-model="fontScale"
        class="settingSlider"
        :min="85"
        :max="125"
        :step="5"
        :marks="{ 85: '较小', 100: '默认', 125: '较大' }"
        aria-label="字体大小"
        @change="(value) => typeof value === 'number' && updateUiSettings({ fontScale: value })" />
    </section>

    <section class="settingSection" aria-labelledby="radiusTitle">
      <div class="settingHeader">
        <h3 id="radiusTitle">
          <icon-border-radius :size="18" />
          界面圆角
        </h3>
        <span class="settingValue">{{ radius }} px</span>
      </div>
      <el-slider
        v-model="radius"
        class="settingSlider"
        :min="0"
        :max="16"
        :step="2"
        :marks="{ 0: '直角', 8: '默认', 16: '圆润' }"
        aria-label="界面圆角"
        @change="(value) => typeof value === 'number' && updateUiSettings({ radius: value })" />
    </section>

    <el-card class="appearancePreview" shadow="never">
      <div class="previewIcon"><icon-sparkles :size="20" /></div>
      <div class="previewText">
        <span class="previewEyebrow">LIVE / INTERFACE</span>
        <strong>名导漫剧创客AI 每一个灵感，都值得被看见</strong>
        <p>这是当前颜色、字体与圆角的实际效果。</p>
      </div>
      <el-tag type="primary" effect="light">预览</el-tag>
    </el-card>

    <div class="settingsFooter">
      <el-button :icon="IconRestore" @click="updateUiSettings({ ...defaultUiSettings, language: uiSettings.language, startupAnimation: uiSettings.startupAnimation })">恢复界面默认设置</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watchEffect } from "vue";
import {
  IconSun,
  IconMoon,
  IconDeviceDesktop,
  IconSunMoon,
  IconPalette,
  IconSparkles,
  IconCheck,
  IconRestore,
} from "@tabler/icons-vue";
import { defaultUiSettings, uiSettings, updateUiSettings } from "@/stores/settings";
import { isMobile } from "@/lib/platform";
import languageSelect from "@/components/languageSelect.vue";

const mobileScale = ref(uiSettings.value.mobileScale);
const fontScale = ref(uiSettings.value.fontScale);
const radius = ref(uiSettings.value.radius);
watchEffect(() => {
  mobileScale.value = uiSettings.value.mobileScale;
  fontScale.value = uiSettings.value.fontScale;
  radius.value = uiSettings.value.radius;
});

const themes = [
  { value: "light", label: "浅色", description: "明亮清晰", icon: IconSun, previewClass: "lightPreview" },
  { value: "dark", label: "深色", description: "沉浸创作", icon: IconMoon, previewClass: "darkPreview" },
  { value: "system", label: "跟随系统", description: "自动切换", icon: IconDeviceDesktop, previewClass: "systemPreview" },
];
const colors = [
  { value: "#409eff", label: "天空蓝" },
  { value: "#6366f1", label: "鸢尾紫" },
  { value: "#a855f7", label: "薰衣紫" },
  { value: "#e34b83", label: "蔷薇粉" },
  { value: "#e89524", label: "琥珀橙" },
  { value: "#18a17c", label: "松石绿" },
];
function changeColor(value: string | null) {
  if (value) updateUiSettings({ primaryColor: value });
}

// ACT: 圆心固定用视口中心，实际点击坐标由 captureThemeClickPoint 在 change 前写入。
let themeClickPoint = { x: innerWidth / 2, y: innerHeight / 2 };
function captureThemeClickPoint(event: MouseEvent) {
  themeClickPoint = { x: event.clientX, y: event.clientY };
}
function changeTheme(value: string) {
  const { x, y } = themeClickPoint;
  const root = document.documentElement;
  root.style.setProperty("--themeX", `${x}px`);
  root.style.setProperty("--themeY", `${y}px`);
  root.style.setProperty("--themeR", `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`);
  if (!document.startViewTransition) {
    updateUiSettings({ theme: value });
    return;
  }
  document.startViewTransition(async () => {
    updateUiSettings({ theme: value });
    await nextTick();
  });
}
</script>

<style lang="scss" scoped>
.ui {
  display: flex;
  flex-direction: column;
  gap: 12px;

  .intro {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 16px;
    border: 1px solid var(--consoleLine);
    border-radius: 12px;
    background: linear-gradient(100deg, var(--consoleGlow), transparent 65%);

    .introIcon {
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 36px;
      height: 36px;
      border: 1px solid color-mix(in srgb, var(--el-color-primary) 42%, transparent);
      border-radius: 9px;
      background: var(--consoleGlow);
      color: var(--el-color-primary);
      box-shadow: 0 0 18px var(--consoleGlow);
    }

    p {
      flex: 1;
      margin: 0;
      color: var(--el-text-color-secondary);
      font-size: 13px;
      line-height: 1.6;
    }

    .saveState {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      color: var(--el-text-color-secondary);
      font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
      font-size: 10px;

      i {
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--consoleSpectrum);
        box-shadow: 0 0 7px var(--consoleSpectrum);
      }
    }
  }

  .description {
    margin: 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.65;
  }

  .settingSection {
    position: relative;
    min-width: 0;
    padding: 20px;
    overflow: hidden;
    border: 1px solid var(--consoleLine);
    border-radius: 12px;
    background: linear-gradient(115deg, var(--consolePanel), color-mix(in srgb, var(--el-bg-color-overlay) 92%, transparent));
    transition: border-color 180ms ease, box-shadow 180ms ease;

    &::after {
      position: absolute;
      top: 0;
      right: 0;
      width: 28px;
      height: 28px;
      border-top: 1px solid var(--el-color-primary);
      border-right: 1px solid var(--el-color-primary);
      border-radius: 0 12px 0 0;
      content: "";
      opacity: 0.35;
      pointer-events: none;
    }

    &:hover {
      border-color: color-mix(in srgb, var(--el-color-primary) 38%, var(--consoleLine));
      box-shadow: 0 8px 24px color-mix(in srgb, var(--consoleGlow) 45%, transparent);
    }

    h3 {
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 0 0 12px;
      color: var(--el-text-color-primary);
      font-size: 14px;
      font-weight: 600;

      > svg { color: var(--el-color-primary); }
    }

    .settingHeader {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;

      h3 { margin-bottom: 7px; }

      .settingValue {
        padding: 4px 7px;
        border: 1px solid var(--consoleLine);
        border-radius: 5px;
        background: var(--consoleGlow);
        color: var(--el-color-primary);
        font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
        font-size: 10px;
        font-variant-numeric: tabular-nums;
      }
    }

    .languageCards { margin-top: 14px; }

    .themeOptions {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      width: 100%;

      :deep(.el-radio) {
        position: relative;
        height: auto;
        margin: 0;
        padding: 0;
        overflow: hidden;
        border: 1px solid var(--consoleLine);
        border-radius: 10px;
        background: var(--el-bg-color-overlay);
        transition: border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease;

        &:hover {
          border-color: var(--el-color-primary-light-5);
          transform: translateY(-2px);
        }

        &.is-checked {
          border-color: var(--el-color-primary);
          background: var(--el-color-primary-light-9);
          box-shadow: 0 0 0 1px var(--consoleGlow), 0 8px 22px var(--consoleGlow);
        }
      }

      :deep(.el-radio__input) {
        position: absolute;
        top: 12px;
        right: 12px;
        z-index: 2;
        margin: 0;
      }

      :deep(.el-radio__label) {
        width: 100%;
        min-width: 0;
        padding: 0;
      }

      .themeCard { display: block; width: 100%; }

      .themeVisual {
        --previewBackground: #e9eff4;
        --previewSurface: #fff;
        --previewInk: #718295;
        --previewLine: #d9e3eb;
        display: block;
        height: 86px;
        padding: 13px 12px 10px;
        background: var(--previewBackground);
        color: var(--previewInk);

        &.darkPreview {
          --previewBackground: #0e171f;
          --previewSurface: #17232d;
          --previewInk: #7894a6;
          --previewLine: #293c49;
        }

        &.systemPreview {
          --previewBackground: linear-gradient(115deg, #e9eff4 0 50%, #0e171f 50%);
          --previewSurface: rgb(128 150 165 / 32%);
          --previewInk: #9bb0bd;
          --previewLine: rgb(128 150 165 / 34%);
        }

        .visualBar {
          display: flex;
          align-items: center;
          gap: 3px;
          height: 4px;

          i {
            width: 3px;
            height: 3px;
            border-radius: 50%;
            background: currentColor;
            opacity: 0.65;
          }
        }

        .visualBody {
          display: flex;
          gap: 7px;
          height: 48px;
          margin-top: 9px;

          > i {
            width: 22%;
            border: 1px solid var(--previewLine);
            border-radius: 3px;
            background: var(--previewSurface);
          }

          > span {
            display: flex;
            flex: 1;
            flex-direction: column;
            gap: 6px;
            min-width: 0;
            padding: 7px;
            border: 1px solid var(--previewLine);
            border-radius: 3px;
            background: var(--previewSurface);

            b {
              display: block;
              width: 72%;
              height: 4px;
              border-radius: 3px;
              background: var(--previewLine);

              &:first-child {
                width: 54%;
                height: 8px;
                background: var(--el-color-primary);
                box-shadow: 0 0 8px var(--consoleGlow);
                opacity: 0.85;
              }

              &:last-child { width: 42%; }
            }
          }
        }
      }

      .themeLabel {
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding: 12px 14px 14px;
        white-space: normal;

        .themeName {
          display: flex;
          align-items: center;
          gap: 7px;
          color: var(--el-text-color-primary);

          svg { color: var(--el-color-primary); }
          strong { font-size: 13px; font-weight: 600; }
        }

        small {
          padding-left: 25px;
          color: var(--el-text-color-secondary);
          font-size: 11px;
        }
      }
    }

    .colorOptions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 14px;
      margin-top: 16px;

      .colorSwatch {
        width: 34px;
        height: 34px;
        margin: 0;
        border: 2px solid color-mix(in srgb, var(--el-bg-color-overlay) 72%, transparent);
        color: #fff;
        background: var(--swatchColor);
        box-shadow: 0 3px 10px color-mix(in srgb, var(--swatchColor) 30%, transparent);
        transition: transform 160ms ease, box-shadow 160ms ease;

        &:hover { transform: scale(1.08); box-shadow: 0 0 16px color-mix(in srgb, var(--swatchColor) 55%, transparent); }

        &[aria-pressed="true"] {
          outline: 2px solid var(--swatchColor);
          outline-offset: 3px;
        }

        &:focus-visible {
          outline: 2px solid var(--el-text-color-primary);
          outline-offset: 3px;
        }
      }
    }

    .settingSlider {
      width: calc(100% - 48px);
      margin: 14px 24px 22px;

      :deep(.el-slider__runway) { background: var(--consoleLine); }
      :deep(.el-slider__bar) {
        background: linear-gradient(90deg, var(--el-color-primary), var(--consoleSpectrum));
        box-shadow: 0 0 10px var(--consoleGlow);
      }
      :deep(.el-slider__button) {
        border: 3px solid var(--el-color-primary);
        box-shadow: 0 0 0 4px var(--consoleGlow), 0 0 12px var(--consoleGlow);
      }
      :deep(.el-slider__stop) {
        background-color: var(--el-text-color-secondary);
        box-shadow: 0 0 0 1px var(--el-bg-color-overlay);
      }
      :deep(.el-slider__marks-text) { font-size: 10px; }
    }
  }

  .appearancePreview {
    position: relative;
    overflow: hidden;
    border: 1px solid var(--consoleLine);
    border-radius: 12px;
    background:
      radial-gradient(circle at 100% 0, var(--consoleGlow), transparent 48%),
      var(--consolePanel);

    &::before {
      position: absolute;
      inset: 0;
      background-image: radial-gradient(var(--consoleLine) 0.7px, transparent 0.7px);
      background-size: 12px 12px;
      opacity: 0.3;
      content: "";
      pointer-events: none;
    }

    :deep(.el-card__body) {
      position: relative;
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 20px;
    }

    .previewIcon {
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 44px;
      height: 44px;
      border: 1px solid var(--el-color-primary);
      border-radius: 10px;
      background: var(--consoleGlow);
      color: var(--el-color-primary);
      box-shadow: 0 0 18px var(--consoleGlow);
    }

    .previewText {
      flex: 1;
      min-width: 0;

      .previewEyebrow {
        display: block;
        margin-bottom: 6px;
        color: var(--el-color-primary);
        font-family: "Cascadia Code", "SFMono-Regular", Consolas, monospace;
        font-size: 8px;
        letter-spacing: 0.14em;
      }

      strong {
        font-size: 15px;
        font-weight: 500;
        color: var(--el-text-color-primary);
      }

      p {
        margin: 6px 0 0;
        color: var(--el-text-color-secondary);
        font-size: 12px;
        line-height: 1.6;
      }
    }
  }

  .settingsFooter {
    display: flex;
    justify-content: flex-end;
    padding-top: 4px;
  }

  @media (max-width: 700px) {
    gap: 10px;

    .intro { flex-wrap: wrap; padding: 12px; }
    .intro p { flex-basis: calc(100% - 52px); }
    .saveState { margin-left: 48px; }
    .settingSection { padding: 16px; }

    .settingSection .themeOptions {
      grid-template-columns: 1fr;

      .themeCard {
        display: grid;
        grid-template-columns: minmax(110px, 38%) minmax(0, 1fr);
        align-items: stretch;
      }

      .themeVisual { height: 100%; min-height: 88px; }
      .themeLabel { justify-content: center; }
    }

    .appearancePreview :deep(.el-card__body) {
      flex-wrap: wrap;
      padding: 16px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .settingSection,
    .themeOptions :deep(.el-radio),
    .colorSwatch { transition: none; }
  }
}
</style>
