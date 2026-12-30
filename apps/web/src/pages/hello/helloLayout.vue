<template>
  <main class="hello" :class="{ configuring: !!$slots.configuration, guided }">
    <div class="pageLanguage"><languageSelect popover /></div>
    <div v-if="guided" class="guideBrand">
      <img :src="brandLogo" alt="" :class="{ customLogo }" />
      <span>{{ brandName }}</span>
    </div>
    <section class="welcomePanel" aria-labelledby="welcomeTitle">
      <slot name="configuration">
        <div class="welcomeContent">
          <h1 id="welcomeTitle" aria-live="polite">{{ title }}</h1>
          <p class="description">{{ description }}</p>
          <slot />
          <div class="secondaryActions"><slot name="secondary" /></div>
        </div>
      </slot>
      <footer class="pageFooter"><slot name="footer" /></footer>
    </section>
    <div v-if="!guided" class="artPanel" aria-hidden="true">
      <bg />
      <div class="artBrand">
        <img class="artLogo" :class="{ customLogo }" :src="brandLogo" alt="" />
        <span class="artName">{{ brandName }}</span>
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
import languageSelect from "@/components/languageSelect.vue";
import { brandLogo, brandName, customLogo } from "@/stores/multiTenant";
import bg from "./bg.vue";

defineProps<{ title?: string; description?: string; guided?: boolean }>();
</script>

<style lang="scss" scoped>
.hello {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: minmax(min-content, 1fr);
  height: var(--appContentHeight);
  overflow-y: auto;
  padding: 8px;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font-family: "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;

  .pageLanguage {
    position: absolute;
    top: 16px;
    inset-inline-end: calc(50% + 8px);
    z-index: 2;
    max-width: calc(50% - 24px);
  }

  .welcomePanel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 1fr auto;
    gap: 32px;
    min-width: 0;
    min-height: 544px;
    padding: 48px clamp(24px, 4.4vw, 64px);

    .welcomeContent {
      align-self: center;
      justify-self: center;
      width: 100%;
      max-width: 420px;
      min-width: 0;
      overflow-wrap: anywhere;

      h1 {
        margin: 0 0 12px;
        font-size: clamp(32px, 3.4vw, 40px);
        font-weight: 650;
        line-height: 1.35;
        letter-spacing: -0.8px;
        text-align: center;
      }

      .description {
        margin: 0 0 24px;
        color: var(--el-text-color-secondary);
        font-size: 14px;
        line-height: 1.8;
        text-align: center;
        text-wrap: balance;
      }

      :slotted(.startButton) {
        width: 100%;
        min-height: 42px;
      }

      .secondaryActions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 10px;
        margin-top: 20px;
        color: var(--el-text-color-secondary);
        font-size: 13px;

        :slotted(.el-button) {
          height: auto;
          min-height: 36px;
          margin: 0;
          padding: 8px 16px;
          white-space: normal;
          font-size: inherit;
        }
      }
    }

    .pageFooter {
      container-type: inline-size;
      align-self: end;
      min-width: 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }
  }

  &.configuring {
    grid-template-rows: minmax(0, 1fr);
    overflow: hidden;

    .welcomePanel {
      grid-template-rows: minmax(0, 1fr) auto;
      gap: 24px;
      min-height: 0;
    }
  }

  &.guided {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(min-content, 1fr);
    overflow-y: auto;

    .guideBrand {
      position: absolute; inset: 18px auto auto 26px; display: flex; align-items: center; gap: 9px;
      max-width: calc(100% - 190px); font-size: 17px; font-weight: 600;
      img {
        width: 26px; height: 26px; object-fit: contain;
        .dark &:not(.customLogo) { filter: invert(1); }
      }
      span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    }
    .pageLanguage { inset-inline-end: 16px; }
    .welcomePanel {
      grid-template-rows: minmax(0, auto) auto;
      align-content: center;
      width: 100%;
      max-width: 960px;
      justify-self: center;
      padding: 68px clamp(24px, 3.5vw, 64px) 32px;
    }
    @media (max-width: 900px) {
      grid-template-columns: minmax(0, 1fr);
      .pageLanguage { inset-inline-end: 16px; max-width: calc(100% - 32px); }
      .guideBrand { inset-inline-start: 15px; }
      .welcomePanel { padding: 62px 12px 16px; gap: 16px; }
    }
  }

  .artPanel {
    position: relative;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    justify-content: flex-end;
    padding: 28px;
    border-radius: calc(var(--ui-radius) * 1.125);
    overflow: hidden;

    .artBrand {
      position: relative;
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
      color: #fff;

      .artLogo {
        width: 44px;
        height: 44px;
        object-fit: contain;
        &:not(.customLogo) { filter: invert(1); }
      }

      .artName {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 30px;
        font-weight: 600;
        letter-spacing: 0.4px;
      }
    }
  }

  @media (max-width: 700px) {
    grid-template-columns: 1fr;

    .pageLanguage {
      inset-inline-end: 16px;
      max-width: calc(100% - 32px);
    }

    .welcomePanel {
      padding: 48px 20px 32px;
    }

    .artPanel { display: none; }
  }
}
</style>
