<template>
  <div class="platformPanel">
    <header class="pfHeader">
      <div>
        <h2 class="pfTitle">发布平台百科</h2>
        <p class="pfSubtitle">14 个平台定位与变现对比 · 入驻清单</p>
      </div>
    </header>

    <section class="pfSection">
      <h3>平台对比</h3>
      <el-table :data="platforms" size="small" border>
        <el-table-column prop="name" label="平台" width="100" />
        <el-table-column prop="type" label="类型" width="110" />
        <el-table-column prop="monetization" label="变现模式" min-width="160" show-overflow-tooltip />
        <el-table-column prop="genres" label="适合题材" min-width="150" show-overflow-tooltip />
        <el-table-column prop="difficulty" label="入驻难度" width="90" />
        <el-table-column label="操作" width="80">
          <template #default="{ row }"><el-button size="small" text type="primary" @click="detail = (row as PlatformInfo)">详情</el-button></template>
        </el-table-column>
      </el-table>
    </section>

    <section class="pfSection">
      <div class="sectionHeader">
        <h3>入驻清单</h3>
        <span class="sectionHint">{{ checkedItems.length }}/{{ checklistItems.length }} 已完成（本机保存）</span>
      </div>
      <div class="checklistGrid">
        <el-checkbox v-for="item in checklistItems" :key="item" :model-value="checkedItems.includes(item)" @change="toggleItem(item)">{{ item }}</el-checkbox>
      </div>
    </section>

    <el-dialog :model-value="Boolean(detail)" :title="detail?.name ?? ''" width="min(480px, calc(100vw - 32px))" @close="detail = undefined">
      <template v-if="detail">
        <p class="detailLine"><strong>定位：</strong>{{ detail.positioning }}</p>
        <p class="detailLine"><strong>变现：</strong>{{ detail.monetization }}</p>
        <p class="detailLine"><strong>题材建议：</strong>{{ detail.advice }}</p>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";

interface PlatformInfo {
  name: string;
  type: string;
  monetization: string;
  genres: string;
  difficulty: string;
  positioning: string;
  advice: string;
}

const platforms: PlatformInfo[] = [
  { name: "红果", type: "短剧 APP", monetization: "免费 + 广告分账（IAA）", genres: "逆袭/复仇/甜宠/家庭", difficulty: "中", positioning: "字节免费短剧主阵地，以广告解锁分账为主", advice: "强钩子 + 高频反转，单集 1-3 分钟，重视完播率" },
  { name: "番茄", type: "短剧 APP", monetization: "免费分账 + IP 联动", genres: "甜宠/重生/穿越", difficulty: "中", positioning: "番茄小说生态衍生，适合网文 IP 改编", advice: "优先改编站内高热度网文，复用原著流量" },
  { name: "河马", type: "短剧 APP", monetization: "付费解锁 + 分账", genres: "都市/悬疑", difficulty: "中", positioning: "付费短剧平台，单集解锁模式", advice: "每集结尾必须留付费钩子" },
  { name: "繁花", type: "短剧 APP", monetization: "分账 + 会员", genres: "古风/宫斗", difficulty: "中", positioning: "主打女性向精品短剧", advice: "重视服化道与画面质感" },
  { name: "星芽", type: "短剧 APP", monetization: "分账", genres: "甜宠/校园", difficulty: "低", positioning: "新兴短剧平台，入驻门槛较低", advice: "适合新团队试水与冷启动" },
  { name: "九州", type: "短剧 APP", monetization: "分账 + 定制", genres: "玄幻/热血", difficulty: "中", positioning: "男频向短剧平台", advice: "突出升级体系与打斗节奏" },
  { name: "山海", type: "短剧 APP", monetization: "分账", genres: "悬疑/灵异", difficulty: "中", positioning: "悬疑惊悚垂类平台", advice: "严格把控审核尺度，重视氛围营造" },
  { name: "掌玩", type: "短剧 APP", monetization: "分账 + 广告", genres: "搞笑/治愈", difficulty: "低", positioning: "轻量休闲短剧平台", advice: "短平快，单集 1 分钟内" },
  { name: "点众", type: "短剧 APP", monetization: "分账 + IP 合作", genres: "都市/逆袭", difficulty: "中", positioning: "老牌数字阅读与短剧厂商", advice: "可走 IP 联合开发" },
  { name: "抖音", type: "短视频平台", monetization: "流量分成 + 投流回收 + 电商", genres: "全题材", difficulty: "低", positioning: "最大公域流量池，适合切片引流与账号运营", advice: "前 3 秒定生死，配合 DOU+ 测试素材" },
  { name: "快手", type: "短视频平台", monetization: "流量分成 + 直播 + 电商", genres: "逆袭/家庭/搞笑", difficulty: "低", positioning: "下沉市场优势，老铁文化", advice: "重视真实感与评论区互动" },
  { name: "B站", type: "视频社区", monetization: "创作激励 + 充电 + 商单", genres: "悬疑推理/科幻/二次元", difficulty: "低", positioning: "年轻用户与深度内容社区", advice: "可发合集与解析向内容，重视弹幕互动" },
  { name: "TikTok", type: "海外短视频", monetization: "创作者基金 + 广告 + 引流", genres: "甜宠/复仇/逆袭", difficulty: "中", positioning: "海外公域引流主渠道", advice: "需本地化字幕与配音，注意区域内容政策" },
  { name: "YouTube", type: "海外视频平台", monetization: "广告分成 + 会员", genres: "全题材（长合集）", difficulty: "中", positioning: "适合短剧合集与多语言分发", advice: "按合集发布，优化标题与缩略图 SEO" },
];

const checklistItems = ["实名认证", "营业执照", "版权证明", "AI 标识方案", "内容安全承诺书", "结算账户", "联系方式", "作品样片", "平台协议签署"];
const storageKey = "platform_checklist_v1";
const detail = ref<PlatformInfo>();
const checkedItems = ref<string[]>(readChecked());

function readChecked(): string[] {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function toggleItem(item: string) {
  checkedItems.value = checkedItems.value.includes(item) ? checkedItems.value.filter(entry => entry !== item) : [...checkedItems.value, item];
  localStorage.setItem(storageKey, JSON.stringify(checkedItems.value));
}
</script>

<style scoped lang="scss">
.platformPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pfHeader {
  .pfTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .pfSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.pfSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
  .sectionHeader { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; h3 { margin: 0; } }
  .sectionHint { font-size: 12px; color: var(--el-text-color-secondary); }
}

.checklistGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 4px;
}

.detailLine { margin: 0 0 10px; font-size: 13px; line-height: 1.7; }
</style>
