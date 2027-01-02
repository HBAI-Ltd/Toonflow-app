<template>
  <div class="dhPanel">
    <header class="dhHeader">
      <div>
        <h2 class="dhTitle">数字人分身</h2>
        <p class="dhSubtitle">上传本人真实照片生成专属数字人资产 · 出镜收益按分成比例自动结算</p>
      </div>
      <div class="dhActions">
        <el-button size="small" @click="openManualAvatar">手动登记</el-button>
        <el-button size="small" type="primary" :icon="Upload" @click="openUpload">上传照片生成</el-button>
      </div>
    </header>

    <div class="dhStats">
      <div class="statCard"><span class="statValue">{{ avatars.length }}</span><span class="statLabel">分身总数</span></div>
      <div class="statCard"><span class="statValue">{{ usageCount }}</span><span class="statLabel">被使用次数</span></div>
      <div class="statCard"><span class="statValue">{{ workCount }}</span><span class="statLabel">覆盖作品</span></div>
      <div class="statCard"><span class="statValue">¥{{ totalShare.toFixed(2) }}</span><span class="statLabel">累计分成</span></div>
      <div class="statCard"><span class="statValue">¥{{ availableBalance.toFixed(2) }}</span><span class="statLabel">可提现</span></div>
      <div class="statCard"><span class="statValue">¥{{ pendingWithdraw.toFixed(2) }}</span><span class="statLabel">提现审核中</span></div>
    </div>

    <el-tabs v-model="activeTab" class="dhTabs">
      <el-tab-pane label="分身资产" name="assets">
        <details class="exampleSection" open>
          <summary><strong>数字人分身示例</strong><span>虚构授权信息 · 含立绘、三视图和 6 张独立表情 · 不计入使用与分成统计</span></summary>
          <div class="avatarExampleGrid">
            <article v-for="avatar in avatarExamples" :key="avatar.role.key" class="avatarExampleCard">
              <exampleRoleGallery :role="avatar.role" />
              <div class="exampleCardBody">
                <div class="exampleTitle"><strong>{{ avatar.title }}</strong><span>{{ avatar.avatarType }}</span></div>
                <p>{{ avatar.description }}</p>
                <dl class="exampleInfoGrid">
                  <div><dt>授权方</dt><dd>{{ avatar.owner }}</dd></div>
                  <div><dt>示例分成</dt><dd>{{ avatar.shareRate }}</dd></div>
                  <div class="exampleScope"><dt>授权范围</dt><dd>{{ avatar.scope }}</dd></div>
                  <div class="exampleBasis"><dt>分成口径</dt><dd>按平台结算后净收入计算</dd></div>
                </dl>
                <div class="exampleProfile"><span>正面 / 侧面 / 背面</span><span>6 张独立表情</span><span>虚构授权</span></div>
              </div>
            </article>
          </div>
        </details>

        <section class="dhSection">
          <div class="sectionHeader">
            <h3>分身清单</h3>
            <span class="sectionHint">共 {{ avatars.length }} 个 · 照片与授权信息保存在当前工作区</span>
          </div>
          <el-table :data="avatars" size="small" border empty-text="暂无分身，点击「上传照片生成」创建">
            <el-table-column label="预览" width="86" align="center">
              <template #default="{ row }">
                <el-image
                  v-if="previewUrls[row.id]"
                  :src="previewUrls[row.id]"
                  :preview-src-list="[previewUrls[row.id]]"
                  preview-teleported
                  fit="cover"
                  class="avatarThumb"
                  alt="数字人照片预览"
                />
                <span v-else class="avatarThumbPlaceholder">无照片</span>
              </template>
            </el-table-column>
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
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="isRevoked(row as BusinessRecord) ? 'info' : 'success'">{{ isRevoked(row as BusinessRecord) ? "已撤回" : "可用" }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="300">
              <template #default="{ row }">
                <el-button size="small" text type="primary" :disabled="isRevoked(row as BusinessRecord)" @click="openUsage(row as BusinessRecord)">登记出镜</el-button>
                <el-button size="small" text @click="openAuthorization(row as BusinessRecord)">授权信息</el-button>
                <el-button size="small" text :disabled="!row.fields.assetPath" @click="copyAssetPath(row as BusinessRecord)">复制路径</el-button>
                <el-button size="small" text type="danger" @click="removeAvatar(row.id)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </section>
      </el-tab-pane>

      <el-tab-pane label="出镜记录" name="usages">
        <section class="dhSection">
          <div class="sectionHeader">
            <h3>出镜与分成明细</h3>
            <el-select v-model="usageFilterAvatar" size="small" clearable placeholder="全部分身" style="width: 180px">
              <el-option v-for="item in avatars" :key="item.id" :label="item.title" :value="item.id" />
            </el-select>
          </div>
          <el-table :data="filteredUsages" size="small" border empty-text="暂无出镜记录">
            <el-table-column label="分身" width="130"><template #default="{ row }">{{ row.fields.avatarName }}</template></el-table-column>
            <el-table-column label="场景" width="110"><template #default="{ row }"><el-tag size="small" type="info">{{ row.fields.scene || "短剧出镜" }}</el-tag></template></el-table-column>
            <el-table-column label="作品/栏目" min-width="160"><template #default="{ row }">{{ row.fields.work }}</template></el-table-column>
            <el-table-column label="作品收益" width="120" align="right"><template #default="{ row }">¥{{ Number(row.fields.revenue ?? 0).toFixed(2) }}</template></el-table-column>
            <el-table-column label="分成比例" width="100" align="right"><template #default="{ row }">{{ Number(row.fields.shareRate ?? 0) }}%</template></el-table-column>
            <el-table-column label="分成金额" width="120" align="right">
              <template #default="{ row }"><strong class="share">¥{{ Number(row.fields.shareAmount ?? 0).toFixed(2) }}</strong></template>
            </el-table-column>
            <el-table-column label="出镜日期" width="120"><template #default="{ row }">{{ formatDate(row.fields.occurredAt ?? row.createdAt) }}</template></el-table-column>
            <el-table-column label="操作" width="90"><template #default="{ row }"><el-button size="small" text type="danger" @click="removeUsage(row.id)">删除</el-button></template></el-table-column>
          </el-table>
        </section>
      </el-tab-pane>

      <el-tab-pane label="收益与提现" name="revenue">
        <el-alert
          type="info"
          :closable="false"
          show-icon
          class="revenueNotice"
          title="收益按「作品收益 × 分成比例」自动计算；提现仅生成本地申请记录，不会发起真实打款。"
        />

        <section class="dhSection">
          <div class="sectionHeader">
            <h3>收益账单</h3>
            <el-button size="small" type="primary" :disabled="availableBalance <= 0" @click="openWithdraw">申请提现</el-button>
          </div>
          <el-table :data="usages" size="small" border empty-text="暂无收益账单">
            <el-table-column label="日期" width="120"><template #default="{ row }">{{ formatDate(row.fields.occurredAt ?? row.createdAt) }}</template></el-table-column>
            <el-table-column label="分身" width="130"><template #default="{ row }">{{ row.fields.avatarName }}</template></el-table-column>
            <el-table-column label="作品/栏目" min-width="160"><template #default="{ row }">{{ row.fields.work }}</template></el-table-column>
            <el-table-column label="作品收益" width="120" align="right"><template #default="{ row }">¥{{ Number(row.fields.revenue ?? 0).toFixed(2) }}</template></el-table-column>
            <el-table-column label="我的分成" width="120" align="right">
              <template #default="{ row }"><strong class="share">¥{{ Number(row.fields.shareAmount ?? 0).toFixed(2) }}</strong></template>
            </el-table-column>
            <el-table-column label="结算状态" width="100"><template #default><el-tag size="small" type="success">已结算</el-tag></template></el-table-column>
          </el-table>
        </section>

        <section class="dhSection">
          <div class="sectionHeader">
            <h3>提现申请</h3>
            <span class="sectionHint">已提现 ¥{{ paidWithdraw.toFixed(2) }} · 审核中 ¥{{ pendingWithdraw.toFixed(2) }}</span>
          </div>
          <el-table :data="withdrawals" size="small" border empty-text="暂无提现申请">
            <el-table-column label="申请时间" width="170"><template #default="{ row }">{{ formatTime(row.fields.requestedAt ?? row.createdAt) }}</template></el-table-column>
            <el-table-column label="提现金额" width="120" align="right"><template #default="{ row }">¥{{ Number(row.fields.amount ?? 0).toFixed(2) }}</template></el-table-column>
            <el-table-column label="提现方式" width="110"><template #default="{ row }">{{ row.fields.method }}</template></el-table-column>
            <el-table-column label="收款账号" min-width="140" show-overflow-tooltip><template #default="{ row }">{{ row.fields.account || "—" }}</template></el-table-column>
            <el-table-column label="状态" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="withdrawalTag(row.fields.status)">{{ withdrawalText(row.fields.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="110">
              <template #default="{ row }">
                <el-button v-if="row.fields.status === 'pending'" size="small" text type="danger" @click="cancelWithdrawal(row.id)">撤销申请</el-button>
                <span v-else class="muted">—</span>
              </template>
            </el-table-column>
          </el-table>
        </section>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="uploadVisible" title="上传照片生成数字人" width="min(680px, calc(100vw - 32px))" :close-on-click-modal="!processing" :show-close="!processing" @closed="resetUpload">
      <div class="uploadBody">
        <input ref="fileInputRef" class="fileInput" type="file" accept="image/jpeg,image/png,image/webp" @change="onFileChange" />
        <div v-if="!selectedPhoto" class="uploadDrop" role="button" tabindex="0" @click="choosePhoto" @keydown.enter="choosePhoto" @dragover.prevent @drop.prevent="onDrop">
          <el-icon class="uploadIcon"><Upload /></el-icon>
          <strong>点击选择或拖入照片</strong>
          <span>仅支持 JPG / PNG / WebP，最大 15 MB；请使用清晰、正面、无遮挡的单人真实照片</span>
        </div>
        <template v-else>
          <div class="photoPreviewRow">
            <img v-if="photoPreviewUrl" :src="photoPreviewUrl" alt="待生成照片预览" class="photoPreview" />
            <div class="photoMeta">
              <div><span>文件</span><strong>{{ selectedPhoto.name }}</strong></div>
              <div><span>大小</span><strong>{{ (selectedPhoto.size / 1024 / 1024).toFixed(2) }} MB</strong></div>
              <el-button size="small" text type="primary" :disabled="processing" @click="choosePhoto">重新选择</el-button>
            </div>
          </div>

          <el-alert v-if="analysisError" :title="analysisError" type="error" :closable="false" show-icon />
          <el-alert v-else-if="analyzing" title="正在检测照片质量…" type="info" :closable="false" show-icon />

          <div v-if="quality" class="qualityBox">
            <div class="qualityHead">
              <strong>照片质量检测</strong>
              <el-tag size="small" :type="qualityPassed ? 'success' : 'danger'">{{ qualityPassed ? "检测通过" : "未通过" }}</el-tag>
            </div>
            <ul class="qualityList">
              <li v-for="item in qualityChecks" :key="item.label" :class="{ bad: !item.ok }">
                <span>{{ item.label }}</span>
                <strong>{{ item.value }}</strong>
                <em>{{ item.ok ? "通过" : "需处理" }}</em>
              </li>
            </ul>
            <p v-if="quality.face === 'manual'" class="qualityHint">当前浏览器不支持自动人脸检测，已改用人工确认；请勾选下方人工确认项。</p>
          </div>

          <el-form label-position="top" size="small" class="consentForm">
            <div class="formRow">
              <el-form-item label="数字人名称" class="formCol"><el-input v-model="consentForm.title" maxlength="40" placeholder="如：我的数字分身" /></el-form-item>
              <el-form-item label="所有者 / 授权方" class="formCol"><el-input v-model="consentForm.owner" maxlength="40" /></el-form-item>
            </div>
            <div class="formRow">
              <el-form-item label="分成比例（%）" class="formCol">
                <el-input-number v-model="consentForm.shareRate" :min="0" :max="100" :step="5" />
              </el-form-item>
              <el-form-item label="备注" class="formCol"><el-input v-model="consentForm.note" maxlength="80" placeholder="可选" /></el-form-item>
            </div>
            <el-form-item label="使用授权范围（可多选）">
              <el-checkbox-group v-model="consentForm.scopes">
                <el-checkbox v-for="scope in authScopes" :key="scope" :value="scope">{{ scope }}</el-checkbox>
              </el-checkbox-group>
            </el-form-item>
            <div class="consentChecks">
              <el-checkbox v-model="consentForm.confirmReal">我确认照片为本人真实照片，且拥有合法使用权</el-checkbox>
              <el-checkbox v-model="consentForm.confirmAuth">我同意平台在所选授权范围内使用该照片生成数字人资产</el-checkbox>
              <el-checkbox v-if="quality?.face === 'manual'" v-model="consentForm.confirmFace">我确认照片正面、清晰、单人、无遮挡</el-checkbox>
            </div>
            <el-alert
              type="info"
              :closable="false"
              show-icon
              title="隐私说明"
              description="照片与生成资产仅保存在当前工作区，用于本人出镜与收益统计；可随时撤回授权，撤回后不再允许登记新的出镜收益。"
            />
          </el-form>

          <div v-if="processing || processProgress > 0" class="progressBox">
            <div class="progressHead"><span>{{ processStage }}</span><strong>{{ processProgress }}%</strong></div>
            <el-progress :percentage="processProgress" :show-text="false" />
          </div>
        </template>
      </div>
      <template #footer>
        <el-button size="small" :disabled="processing" @click="uploadVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="processing" :disabled="!canGenerate" @click="generateAvatar">生成数字人资产</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="manualVisible" title="手动登记数字人" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="分身名"><el-input v-model="manualForm.title" placeholder="如：虚拟主播·小满 / 演员·张三 分身" /></el-form-item>
        <div class="formRow">
          <el-form-item label="类型" class="formCol">
            <el-select v-model="manualForm.avatarType">
              <el-option v-for="item in avatarTypes" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
          <el-form-item label="分成比例(%)" class="formCol">
            <el-input-number v-model="manualForm.shareRate" :min="0" :max="100" :step="5" />
          </el-form-item>
        </div>
        <el-form-item label="所有者 / 授权方"><el-input v-model="manualForm.owner" placeholder="个人姓名 / 经纪公司 / 虚拟角色所属方" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="manualForm.note" type="textarea" :rows="2" resize="vertical" placeholder="授权范围、使用限制等" /></el-form-item>
        <el-alert type="warning" :closable="false" show-icon title="本人照片请使用「上传照片生成」；手动登记适用于虚拟角色或已获授权的第三方形象。" />
      </el-form>
      <template #footer>
        <el-button size="small" @click="manualVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveManualAvatar">登记</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="usageVisible" title="登记出镜收益" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="选择分身">
          <el-select v-model="usageForm.avatarId" placeholder="选择被使用的分身" style="width: 100%">
            <el-option v-for="item in usableAvatars" :key="item.id" :label="item.title + '（' + String(item.fields.shareRate) + '%）'" :value="item.id" />
          </el-select>
        </el-form-item>
        <div class="formRow">
          <el-form-item label="出镜场景" class="formCol">
            <el-select v-model="usageForm.scene" style="width: 100%">
              <el-option v-for="item in selectedAvatarScopes" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
          <el-form-item label="出镜日期" class="formCol">
            <el-date-picker v-model="usageForm.occurredAt" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
          </el-form-item>
        </div>
        <el-form-item label="作品 / 栏目名称"><el-input v-model="usageForm.work" placeholder="使用该分身的短剧 / 直播 / 短视频 / 项目名" /></el-form-item>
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

    <el-dialog v-model="withdrawVisible" title="申请提现" width="min(480px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="可提现金额"><el-input :model-value="'¥' + availableBalance.toFixed(2)" disabled /></el-form-item>
        <el-form-item label="提现金额（元）">
          <el-input-number v-model="withdrawForm.amount" :min="0" :max="availableBalance" :step="10" :precision="2" :controls="false" />
        </el-form-item>
        <div class="formRow">
          <el-form-item label="提现方式" class="formCol">
            <el-select v-model="withdrawForm.method" style="width: 100%">
              <el-option v-for="item in withdrawMethods" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
          <el-form-item label="收款账号" class="formCol">
            <el-input v-model="withdrawForm.account" maxlength="80" placeholder="支付宝 / 微信 / 银行卡账号" />
          </el-form-item>
        </div>
        <el-form-item label="备注"><el-input v-model="withdrawForm.note" type="textarea" :rows="2" resize="vertical" placeholder="可选" /></el-form-item>
        <el-alert type="warning" :closable="false" show-icon title="当前为本地提现申请台账，不会自动打款；账号信息仅保存在当前工作区。" />
      </el-form>
      <template #footer>
        <el-button size="small" @click="withdrawVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveWithdrawal">提交申请</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="authVisible" title="授权与隐私信息" width="min(560px, calc(100vw - 32px))">
      <div v-if="authRecord" class="authDetail">
        <div class="authRow"><span>数字人</span><strong>{{ authRecord.title }}</strong></div>
        <div class="authRow"><span>所有者</span><strong>{{ String(authRecord.fields.owner ?? "—") }}</strong></div>
        <div class="authRow"><span>资产路径</span><code>{{ String(authRecord.fields.assetPath ?? "手动登记，无照片文件") }}</code></div>
        <div class="authRow"><span>授权范围</span><strong>{{ authScopeList.length ? authScopeList.join("、") : "未限制" }}</strong></div>
        <div class="authRow"><span>授权时间</span><strong>{{ formatTime(authInfo.consentedAt) }}</strong></div>
        <div class="authRow"><span>撤回时间</span><strong>{{ formatTime(authInfo.revokedAt) }}</strong></div>
        <el-alert v-if="isRevoked(authRecord)" type="warning" :closable="false" show-icon title="授权已撤回，不能再登记新的出镜收益；历史收益记录保留。" />
        <el-alert v-else type="info" :closable="false" show-icon title="撤回授权后，该数字人将不能继续用于新的出镜与收益登记。" />
      </div>
      <template #footer>
        <el-button size="small" @click="authVisible = false">关闭</el-button>
        <el-button v-if="authRecord && !isRevoked(authRecord)" size="small" type="danger" @click="revokeAuthorization">撤回授权</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconUpload as Upload } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { currentUser } from "@/stores/multiTenant";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import exampleRoleGallery from "@/components/exampleRoleGallery.vue";
import { exampleRoles } from "@/lib/exampleRoles";

// ACT: 数字人为本地资产型 —— 照片和预览存当前工作区 assets/digitalHuman/<assetId>/，
// 分身、出镜与提现记录存 business/digitalHuman.json；生成不调用外部引擎，质量检测受浏览器能力限制。
const avatarTypes = ["个人", "明星", "虚拟角色"];
const authScopes = ["短剧出镜", "直播", "短视频制作", "宣传物料"];
const withdrawMethods = ["支付宝", "微信", "银行卡"];
const maxPhotoBytes = 15 * 1024 * 1024;
const minPhotoSide = 512;
const avatarExamples = [
  {
    role: exampleRoles.find(role => role.key === "guNanxing")!,
    title: "顾南星·女法医分身",
    avatarType: "个人 · 真人写实",
    owner: "虚构授权方（示例）",
    shareRate: "15%",
    scope: "已授权短剧、角色宣传物料",
    description: "冷色写实职业形象，适用于悬疑短剧出镜与角色档案展示。",
  },
  {
    role: exampleRoles.find(role => role.key === "shenZhixia")!,
    title: "沈知夏·虚拟主播分身",
    avatarType: "虚拟角色 · 3D",
    owner: "星澜工作室（虚构示例）",
    shareRate: "15%",
    scope: "短剧出镜、直播切片",
    description: "都市感 3D 虚拟形象，适用于系列短剧与栏目化内容。",
  },
];

interface QualityReport {
  width: number;
  height: number;
  sizeBytes: number;
  format: string;
  brightness: number;
  sharpness: number;
  face: "detected" | "manual" | "none" | "multiple";
}

interface FaceDetectorInstance {
  detect(image: ImageBitmapSource): Promise<unknown[]>;
}

type FaceDetectorConstructor = new (options?: { fastMode?: boolean; maxDetectedFaces?: number }) => FaceDetectorInstance;

const workspaceStore = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const previewUrls = ref<Record<string, string>>({});
const urlHandles = new Map<string, { release: () => void }>();
const saving = ref(false);
const activeTab = ref("assets");

const manualVisible = ref(false);
const usageVisible = ref(false);
const withdrawVisible = ref(false);
const authVisible = ref(false);
const authRecord = ref<BusinessRecord | null>(null);
const usageFilterAvatar = ref("");

const manualForm = reactive({ title: "", avatarType: "个人", shareRate: 30, owner: "", note: "" });
const usageForm = reactive({ avatarId: "", scene: "短剧出镜", work: "", revenue: 0, occurredAt: todayString(), note: "" });
const withdrawForm = reactive({ amount: 0, method: "支付宝", account: "", note: "" });

const uploadVisible = ref(false);
const fileInputRef = ref<HTMLInputElement>();
const selectedPhoto = ref<File | null>(null);
const photoPreviewUrl = ref("");
const previewBlob = ref<Blob | null>(null);
const quality = ref<QualityReport | null>(null);
const analyzing = ref(false);
const analysisError = ref("");
const processing = ref(false);
const processStage = ref("");
const processProgress = ref(0);
const consentForm = reactive({
  title: "",
  owner: defaultOwner(),
  shareRate: 30,
  scopes: ["短剧出镜", "直播", "短视频制作"] as string[],
  confirmReal: false,
  confirmAuth: false,
  confirmFace: false,
  note: "",
});

const avatars = computed(() => records.value.filter(item => item.fields.type === "avatar"));
const usages = computed(() => records.value
  .filter(item => item.fields.type === "usage")
  .sort((a, b) => Number(b.fields.occurredAt ?? b.createdAt) - Number(a.fields.occurredAt ?? a.createdAt)));
const withdrawals = computed(() => records.value
  .filter(item => item.fields.type === "withdrawal")
  .sort((a, b) => Number(b.fields.requestedAt ?? b.createdAt) - Number(a.fields.requestedAt ?? a.createdAt)));
const usableAvatars = computed(() => avatars.value.filter(item => !isRevoked(item)));
const usageCount = computed(() => usages.value.length);
const totalShare = computed(() => round2(usages.value.reduce((sum, item) => sum + Number(item.fields.shareAmount ?? 0), 0)));
const workCount = computed(() => new Set(usages.value.map(item => String(item.fields.work ?? "").trim()).filter(Boolean)).size);
const pendingWithdraw = computed(() => round2(withdrawals.value
  .filter(item => item.fields.status === "pending")
  .reduce((sum, item) => sum + Number(item.fields.amount ?? 0), 0)));
const paidWithdraw = computed(() => round2(withdrawals.value
  .filter(item => item.fields.status === "paid")
  .reduce((sum, item) => sum + Number(item.fields.amount ?? 0), 0)));
const availableBalance = computed(() => Math.max(0, round2(totalShare.value - pendingWithdraw.value - paidWithdraw.value)));
const filteredUsages = computed(() => usageFilterAvatar.value
  ? usages.value.filter(item => item.fields.avatarId === usageFilterAvatar.value)
  : usages.value);

const computedShare = computed(() => {
  const avatar = avatars.value.find(item => item.id === usageForm.avatarId);
  const rate = Number(avatar?.fields.shareRate ?? 0);
  return round2(usageForm.revenue * rate / 100);
});
const selectedAvatar = computed(() => avatars.value.find(item => item.id === usageForm.avatarId));
const selectedAvatarScopes = computed(() => allowedScopesOf(selectedAvatar.value));
const authInfo = computed(() => objectOf(authRecord.value?.fields.authorization));
const authScopeList = computed(() => arrayOf(authInfo.value.scopes));

const qualityIssues = computed(() => {
  const report = quality.value;
  if (!report) return ["请先选择照片"];
  const issues: string[] = [];
  if (report.sizeBytes > maxPhotoBytes) issues.push("照片超过 15 MB");
  if (report.width < minPhotoSide || report.height < minPhotoSide) issues.push("分辨率低于 512 × 512");
  if (report.brightness < 32) issues.push("照片过暗");
  if (report.brightness > 235) issues.push("照片过曝");
  if (report.sharpness < 25) issues.push("照片清晰度不足");
  if (report.face === "none") issues.push("未检测到人脸");
  if (report.face === "multiple") issues.push("检测到多张人脸，请上传单人照片");
  return issues;
});
const qualityPassed = computed(() => !!quality.value && qualityIssues.value.length === 0);
const qualityChecks = computed(() => {
  const report = quality.value;
  if (!report) return [];
  return [
    { label: "格式", value: report.format, ok: true },
    { label: "分辨率", value: `${report.width} × ${report.height}`, ok: report.width >= minPhotoSide && report.height >= minPhotoSide },
    { label: "文件大小", value: `${(report.sizeBytes / 1024 / 1024).toFixed(2)} MB`, ok: report.sizeBytes <= maxPhotoBytes },
    { label: "亮度", value: report.brightness.toFixed(0), ok: report.brightness >= 32 && report.brightness <= 235 },
    { label: "清晰度", value: report.sharpness.toFixed(0), ok: report.sharpness >= 25 },
    { label: "人脸", value: faceText(report.face), ok: report.face === "detected" || report.face === "manual" },
  ];
});
const canGenerate = computed(() => !!selectedPhoto.value
  && !!previewBlob.value
  && qualityPassed.value
  && !analyzing.value
  && !!consentForm.title.trim()
  && !!consentForm.owner.trim()
  && consentForm.scopes.length > 0
  && consentForm.confirmReal
  && consentForm.confirmAuth
  && (quality.value?.face !== "manual" || consentForm.confirmFace));

watch(() => usageForm.avatarId, () => {
  const scopes = selectedAvatarScopes.value;
  if (!scopes.includes(usageForm.scene)) usageForm.scene = scopes[0] ?? "";
});

function todayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function defaultOwner() {
  return currentUser.value?.userName ?? "本机用户";
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function arrayOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(item => typeof item === "string") : [];
}

function isRevoked(record?: BusinessRecord | null) {
  if (!record) return false;
  const authorization = objectOf(record.fields.authorization);
  return record.status === "revoked" || !!authorization.revokedAt;
}

function allowedScopesOf(record?: BusinessRecord | null) {
  const scopes = arrayOf(objectOf(record?.fields.authorization).scopes).filter(scope => authScopes.includes(scope));
  return scopes.length ? scopes : authScopes;
}

function usagesOf(avatarId: string) {
  return usages.value.filter(item => item.fields.avatarId === avatarId);
}

function shareOf(avatarId: string) {
  return round2(usagesOf(avatarId).reduce((sum, item) => sum + Number(item.fields.shareAmount ?? 0), 0));
}

function avatarTypeTag(type: unknown): "success" | "warning" | "info" {
  if (type === "明星") return "warning";
  if (type === "虚拟角色") return "info";
  return "success";
}

function withdrawalTag(status: unknown): "success" | "warning" | "danger" | "info" {
  if (status === "paid") return "success";
  if (status === "rejected") return "danger";
  if (status === "cancelled") return "info";
  return "warning";
}

function withdrawalText(status: unknown) {
  if (status === "paid") return "已打款";
  if (status === "rejected") return "已驳回";
  if (status === "cancelled") return "已撤销";
  return "审核中";
}

function faceText(face: QualityReport["face"]) {
  if (face === "detected") return "检测到 1 张人脸";
  if (face === "multiple") return "检测到多张人脸";
  if (face === "none") return "未检测到人脸";
  return "需人工确认";
}

function formatTime(value: unknown) {
  const time = Number(value);
  return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : "—";
}

function formatDate(value: unknown) {
  const time = Number(value);
  return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleDateString() : "—";
}

function requireDirectory() {
  const directory = workspaceStore.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
}

function setPhotoPreview(url: string) {
  if (photoPreviewUrl.value.startsWith("blob:")) URL.revokeObjectURL(photoPreviewUrl.value);
  photoPreviewUrl.value = url;
}

async function reload() {
  const directory = requireDirectory();
  records.value = await readBusinessRecords(directory, "digitalHuman");
  await syncPreviewUrls(directory);
}

async function syncPreviewUrls(directory: string) {
  const files = useWorkspaceFiles(directory);
  const keep = new Set<string>();
  for (const avatar of avatars.value) {
    const path = String(avatar.fields.previewPath ?? "");
    if (!path) continue;
    keep.add(avatar.id);
    if (urlHandles.has(avatar.id)) continue;
    const handle = files.acquireUrl(path, "image/jpeg");
    urlHandles.set(avatar.id, handle);
    try {
      previewUrls.value[avatar.id] = await handle.url;
    } catch {
      urlHandles.delete(avatar.id);
      handle.release();
    }
  }
  for (const [id, handle] of [...urlHandles]) {
    if (keep.has(id)) continue;
    handle.release();
    urlHandles.delete(id);
    delete previewUrls.value[id];
  }
}

function choosePhoto() {
  fileInputRef.value?.click();
}

function onFileChange(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) void inspectPhoto(file);
}

function onDrop(event: DragEvent) {
  const file = event.dataTransfer?.files?.[0];
  if (file) void inspectPhoto(file);
}

async function inspectPhoto(file: File) {
  if (processing.value) return;
  analysisError.value = "";
  quality.value = null;
  previewBlob.value = null;
  selectedPhoto.value = file;
  consentForm.confirmReal = false;
  consentForm.confirmAuth = false;
  consentForm.confirmFace = false;
  setPhotoPreview(URL.createObjectURL(file));
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    analysisError.value = "仅支持 JPG、PNG、WebP 格式的个人真实照片";
    return;
  }
  if (file.size > maxPhotoBytes) {
    analysisError.value = "照片超过 15 MB，请压缩后再上传";
    return;
  }
  analyzing.value = true;
  try {
    const bitmap = await createImageBitmap(file);
    const width = bitmap.width;
    const height = bitmap.height;
    const scale = Math.min(1, 960 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器无法处理图片");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const preview = await canvasToBlob(canvas);
    previewBlob.value = preview;
    setPhotoPreview(URL.createObjectURL(preview));
    const metrics = measureQuality(canvas);
    const face = await detectFace(canvas);
    quality.value = {
      width,
      height,
      sizeBytes: file.size,
      format: file.type === "image/png" ? "PNG" : file.type === "image/webp" ? "WebP" : "JPG",
      brightness: metrics.brightness,
      sharpness: metrics.sharpness,
      face,
    };
  } catch (error) {
    analysisError.value = error instanceof Error ? error.message : "照片检测失败，请更换照片";
    quality.value = null;
    previewBlob.value = null;
  } finally {
    analyzing.value = false;
  }
}

function measureQuality(canvas: HTMLCanvasElement) {
  const size = 128;
  const sample = document.createElement("canvas");
  sample.width = size;
  sample.height = size;
  const context = sample.getContext("2d", { willReadFrequently: true });
  if (!context) return { brightness: 0, sharpness: 0 };
  context.drawImage(canvas, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  const gray = new Float32Array(size * size);
  let total = 0;
  for (let index = 0; index < gray.length; index++) {
    const offset = index * 4;
    const value = data[offset]! * 0.299 + data[offset + 1]! * 0.587 + data[offset + 2]! * 0.114;
    gray[index] = value;
    total += value;
  }
  let sum = 0;
  let square = 0;
  let count = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const index = y * size + x;
      const laplacian = 4 * gray[index]! - gray[index - 1]! - gray[index + 1]! - gray[index - size]! - gray[index + size]!;
      sum += laplacian;
      square += laplacian * laplacian;
      count++;
    }
  }
  return {
    brightness: total / gray.length,
    sharpness: count ? Math.max(0, square / count - (sum / count) ** 2) : 0,
  };
}

async function detectFace(canvas: HTMLCanvasElement): Promise<QualityReport["face"]> {
  const Detector = (window as unknown as { FaceDetector?: FaceDetectorConstructor }).FaceDetector;
  if (!Detector) return "manual";
  try {
    const faces = await new Detector({ fastMode: true, maxDetectedFaces: 3 }).detect(canvas);
    if (faces.length === 1) return "detected";
    return faces.length === 0 ? "none" : "multiple";
  } catch {
    return "manual";
  }
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("预览生成失败，请更换照片")), "image/jpeg", 0.86);
  });
}

async function ensureFolder(files: ReturnType<typeof useWorkspaceFiles>, folder: string) {
  const parts = folder.split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    try {
      await files.mkdir(current);
    } catch (error) {
      if (!isFolderExists(error)) throw error;
    }
  }
}

function isFolderExists(error: unknown) {
  const code = (error as { response?: { data?: { data?: { code?: string } } } })?.response?.data?.data?.code;
  return code === "EEXIST";
}

function photoExtension(file: File) {
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  return "jpg";
}

async function generateAvatar() {
  const photo = selectedPhoto.value;
  const preview = previewBlob.value;
  const report = quality.value;
  if (!canGenerate.value || !photo || !preview || !report) {
    ElMessage.warning(qualityIssues.value[0] ?? "请先完成照片检测与授权确认");
    return;
  }
  const directory = requireDirectory();
  const files = useWorkspaceFiles(directory);
  processing.value = true;
  processProgress.value = 2;
  processStage.value = "校验照片";
  try {
    const assetId = crypto.randomUUID();
    const folder = `assets/digitalHuman/${assetId}`;
    await files.ensureAssets();
    await ensureFolder(files, folder);
    const photoPath = `${folder}/photo.${photoExtension(photo)}`;
    const previewPath = `${folder}/preview.jpg`;
    processStage.value = "上传原始照片";
    processProgress.value = 8;
    await files.write(photoPath, photo, false, undefined, event => {
      if (!event.total) return;
      processProgress.value = Math.min(68, 8 + Math.round(event.loaded / event.total * 60));
    });
    processStage.value = "上传数字人预览";
    processProgress.value = 70;
    await files.write(previewPath, preview, false, undefined, event => {
      if (!event.total) return;
      processProgress.value = Math.min(94, 70 + Math.round(event.loaded / event.total * 24));
    });
    processStage.value = "绑定资产归属与授权";
    processProgress.value = 96;
    await addBusinessRecord(directory, "digitalHuman", {
      title: consentForm.title.trim(),
      status: "ready",
      fields: {
        type: "avatar",
        avatarType: "个人",
        owner: consentForm.owner.trim(),
        ownerId: currentUser.value?.id ?? "local",
        shareRate: consentForm.shareRate,
        note: consentForm.note.trim(),
        assetId,
        assetPath: photoPath,
        previewPath,
        engine: "local",
        source: "upload",
        quality: { ...report },
        authorization: {
          scopes: [...consentForm.scopes],
          consentedAt: Date.now(),
          version: "v1",
          statement: "本人确认照片为真实照片，并授权在上述范围内生成与使用数字人资产。",
        },
      },
    });
    processProgress.value = 100;
    processStage.value = "生成完成";
    ElMessage.success("数字人资产已生成并绑定归属");
    uploadVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "生成失败");
  } finally {
    processing.value = false;
  }
}

function openUpload() {
  resetUpload();
  consentForm.owner = defaultOwner();
  uploadVisible.value = true;
}

function resetUpload() {
  selectedPhoto.value = null;
  setPhotoPreview("");
  previewBlob.value = null;
  quality.value = null;
  analyzing.value = false;
  analysisError.value = "";
  processing.value = false;
  processProgress.value = 0;
  processStage.value = "";
  consentForm.title = "";
  consentForm.shareRate = 30;
  consentForm.scopes = ["短剧出镜", "直播", "短视频制作"];
  consentForm.confirmReal = false;
  consentForm.confirmAuth = false;
  consentForm.confirmFace = false;
  consentForm.note = "";
  if (fileInputRef.value) fileInputRef.value.value = "";
}

function openManualAvatar() {
  manualForm.title = "";
  manualForm.avatarType = "个人";
  manualForm.shareRate = 30;
  manualForm.owner = "";
  manualForm.note = "";
  manualVisible.value = true;
}

async function saveManualAvatar() {
  if (!manualForm.title.trim() || !manualForm.owner.trim()) {
    ElMessage.warning("请填写分身名与所有者");
    return;
  }
  const directory = requireDirectory();
  saving.value = true;
  try {
    await addBusinessRecord(directory, "digitalHuman", {
      title: manualForm.title,
      status: "ready",
      fields: {
        type: "avatar",
        avatarType: manualForm.avatarType,
        owner: manualForm.owner.trim(),
        ownerId: currentUser.value?.id ?? "local",
        shareRate: manualForm.shareRate,
        note: manualForm.note,
        source: "manual",
        authorization: { scopes: [...authScopes], consentedAt: Date.now(), version: "v1" },
      },
    });
    ElMessage.success("分身已登记");
    manualVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

function openUsage(record?: BusinessRecord) {
  if (record && isRevoked(record)) {
    ElMessage.warning("该分身授权已撤回，不能登记新的出镜收益");
    return;
  }
  usageForm.avatarId = record?.id ?? "";
  usageForm.scene = record ? allowedScopesOf(record)[0] ?? "短剧出镜" : "短剧出镜";
  usageForm.work = "";
  usageForm.revenue = 0;
  usageForm.occurredAt = todayString();
  usageForm.note = "";
  usageVisible.value = true;
}

async function saveUsage() {
  const avatar = avatars.value.find(item => item.id === usageForm.avatarId);
  if (!avatar) {
    ElMessage.warning("请选择分身");
    return;
  }
  if (isRevoked(avatar)) {
    ElMessage.warning("该分身授权已撤回");
    return;
  }
  if (!allowedScopesOf(avatar).includes(usageForm.scene)) {
    ElMessage.warning("该出镜场景不在授权范围内");
    return;
  }
  if (!usageForm.work.trim()) {
    ElMessage.warning("请填写作品或栏目名称");
    return;
  }
  if (usageForm.revenue < 0) {
    ElMessage.warning("作品收益不能为负数");
    return;
  }
  const directory = requireDirectory();
  saving.value = true;
  try {
    const rate = Number(avatar.fields.shareRate ?? 0);
    const shareAmount = round2(usageForm.revenue * rate / 100);
    const occurredAt = usageForm.occurredAt ? new Date(`${usageForm.occurredAt}T00:00:00`).getTime() : Date.now();
    await addBusinessRecord(directory, "digitalHuman", {
      title: avatar.title + " · " + usageForm.work.trim(),
      status: "settled",
      fields: {
        type: "usage",
        avatarId: avatar.id,
        avatarName: avatar.title,
        scene: usageForm.scene,
        work: usageForm.work.trim(),
        revenue: usageForm.revenue,
        shareRate: rate,
        shareAmount,
        occurredAt: Number.isFinite(occurredAt) ? occurredAt : Date.now(),
        settlement: "settled",
        note: usageForm.note,
      },
    });
    ElMessage.success("出镜收益已登记，分成 ¥" + shareAmount.toFixed(2));
    usageVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

function openWithdraw() {
  if (availableBalance.value <= 0) {
    ElMessage.warning("当前没有可提现收益");
    return;
  }
  withdrawForm.amount = availableBalance.value;
  withdrawForm.method = "支付宝";
  withdrawForm.account = "";
  withdrawForm.note = "";
  withdrawVisible.value = true;
}

async function saveWithdrawal() {
  const amount = round2(Number(withdrawForm.amount ?? 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    ElMessage.warning("请输入大于 0 的提现金额");
    return;
  }
  if (amount > availableBalance.value) {
    ElMessage.warning("提现金额不能超过可提现余额");
    return;
  }
  if (!withdrawForm.account.trim()) {
    ElMessage.warning("请填写收款账号");
    return;
  }
  const directory = requireDirectory();
  saving.value = true;
  try {
    await addBusinessRecord(directory, "digitalHuman", {
      title: "提现申请 ¥" + amount.toFixed(2),
      status: "pending",
      fields: {
        type: "withdrawal",
        amount,
        method: withdrawForm.method,
        account: withdrawForm.account.trim(),
        note: withdrawForm.note.trim(),
        requestedAt: Date.now(),
        status: "pending",
      },
    });
    ElMessage.success("提现申请已提交，等待平台处理");
    withdrawVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function cancelWithdrawal(id: string) {
  const record = withdrawals.value.find(item => item.id === id);
  if (!record || record.fields.status !== "pending") return;
  try {
    await ElMessageBox.confirm("撤销后该笔金额将回到可提现余额，确认撤销？", "提示", { type: "warning" });
  } catch {
    return;
  }
  try {
    await updateBusinessRecord(requireDirectory(), "digitalHuman", id, {
      status: "cancelled",
      fields: { ...record.fields, status: "cancelled", cancelledAt: Date.now() },
    });
    ElMessage.success("提现申请已撤销");
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

function openAuthorization(record: BusinessRecord) {
  authRecord.value = record;
  authVisible.value = true;
}

async function revokeAuthorization() {
  const record = authRecord.value;
  if (!record) return;
  try {
    await ElMessageBox.confirm("撤回后该数字人不能再登记新的出镜收益，历史记录保留。确认撤回？", "撤回授权", { type: "warning" });
  } catch {
    return;
  }
  try {
    const authorization = objectOf(record.fields.authorization);
    await updateBusinessRecord(requireDirectory(), "digitalHuman", record.id, {
      status: "revoked",
      fields: { ...record.fields, authorization: { ...authorization, revokedAt: Date.now() } },
    });
    ElMessage.success("授权已撤回");
    authVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function copyAssetPath(record: BusinessRecord) {
  const path = String(record.fields.assetPath ?? "");
  if (!path) {
    ElMessage.warning("手动登记的分身没有照片资产路径");
    return;
  }
  try {
    await navigator.clipboard.writeText(path);
    ElMessage.success("资产路径已复制，可在画布或素材中引用");
  } catch {
    ElMessage.error("复制失败，请手动记录路径：" + path);
  }
}

async function removeAvatar(id: string) {
  try {
    await ElMessageBox.confirm("删除分身不会删除历史出镜与收益记录，资产文件仍保留在工作区。确认删除？", "提示", { type: "warning" });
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
  const record = usages.value.find(item => item.id === id);
  if (!record) return;
  const remaining = round2(totalShare.value - Number(record.fields.shareAmount ?? 0));
  if (remaining < round2(pendingWithdraw.value + paidWithdraw.value)) {
    ElMessage.warning("删除后收益不足以覆盖已申请或已提现金额，请先撤销提现申请");
    return;
  }
  try {
    await ElMessageBox.confirm("删除该出镜记录会同步减少累计分成与可提现余额，确认删除？", "提示", { type: "warning" });
  } catch {
    return;
  }
  try {
    await removeBusinessRecord(requireDirectory(), "digitalHuman", id);
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

onMounted(reload);
onBeforeUnmount(() => {
  for (const handle of urlHandles.values()) handle.release();
  urlHandles.clear();
  if (photoPreviewUrl.value.startsWith("blob:")) URL.revokeObjectURL(photoPreviewUrl.value);
});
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
  flex-shrink: 0;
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
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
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

.dhTabs {
  flex: 1;
  min-height: 0;

  :deep(.el-tabs__content) { overflow: visible; }
}

.exampleSection {
  flex-shrink: 0;
  margin: 0 0 14px;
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

.avatarExampleGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 0 12px 12px;
}

.avatarExampleCard {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color-page);
}

.exampleCardBody {
  min-width: 0;
  padding: 13px;

  p { margin: 7px 0 0; font-size: 12px; line-height: 1.65; color: var(--el-text-color-regular); }
}

.exampleTitle {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;

  strong { font-size: 15px; color: var(--el-text-color-primary); }
  span { font-size: 11px; color: var(--el-color-primary); }
}

.exampleInfoGrid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 12px 0 0;

  div { min-width: 0; }
  dt { font-size: 11px; color: var(--el-text-color-secondary); }
  dd { margin: 3px 0 0; font-size: 12px; color: var(--el-text-color-primary); overflow-wrap: anywhere; }
  .exampleScope, .exampleBasis { grid-column: 1 / -1; }
}

.exampleProfile {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--el-border-color-lighter);

  span { padding: 2px 7px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; font-size: 11px; color: var(--el-text-color-secondary); }
}

.dhSection {
  flex-shrink: 0;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 14px;
  background: var(--el-bg-color);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sectionHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;

  h3 { margin: 0; font-size: 14px; color: var(--el-text-color-primary); }
}

.sectionHint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.avatarThumb {
  width: 44px;
  height: 44px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.avatarThumbPlaceholder {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-placeholder);
  font-size: 11px;
}

.share {
  color: var(--el-color-success);
}

.muted {
  color: var(--el-text-color-placeholder);
  font-size: 12px;
}

.revenueNotice {
  margin-bottom: 12px;
}

.formRow {
  display: flex;
  gap: 10px;

  .formCol {
    flex: 1;
  }
}

.uploadBody {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fileInput {
  display: none;
}

.uploadDrop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 150px;
  padding: 20px;
  border: 1px dashed var(--el-border-color);
  border-radius: 10px;
  background: var(--el-fill-color-blank);
  cursor: pointer;
  text-align: center;

  strong { font-size: 14px; color: var(--el-text-color-primary); }
  span { max-width: 420px; font-size: 12px; line-height: 1.6; color: var(--el-text-color-secondary); }
  &:hover { border-color: var(--el-color-primary); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
}

.uploadIcon {
  font-size: 30px;
  color: var(--el-color-primary);
}

.photoPreviewRow {
  display: flex;
  gap: 14px;
  align-items: flex-start;
}

.photoPreview {
  width: 132px;
  height: 176px;
  border-radius: 8px;
  object-fit: cover;
  background: var(--el-fill-color-light);
}

.photoMeta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;

  div { display: flex; gap: 8px; align-items: baseline; min-width: 0; }
  span { flex-shrink: 0; font-size: 12px; color: var(--el-text-color-secondary); }
  strong { font-size: 13px; color: var(--el-text-color-primary); overflow-wrap: anywhere; }
}

.qualityBox {
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-blank);
}

.qualityHead {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;

  strong { font-size: 13px; }
}

.qualityList {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 6px 12px;
  margin: 0;
  padding: 0;
  list-style: none;

  li {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 12px;

    span { color: var(--el-text-color-secondary); }
    strong { color: var(--el-text-color-primary); }
    em { margin-left: auto; color: var(--el-color-success); font-style: normal; }
    &.bad em { color: var(--el-color-danger); }
    &.bad strong { color: var(--el-color-danger); }
  }
}

.qualityHint {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--el-color-warning);
}

.consentForm {
  padding-top: 4px;
}

.consentChecks {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
}

.progressBox {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
}

.progressHead {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.authDetail {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.authRow {
  display: flex;
  gap: 10px;
  align-items: baseline;

  span { flex-shrink: 0; width: 72px; font-size: 12px; color: var(--el-text-color-secondary); }
  strong { font-size: 13px; color: var(--el-text-color-primary); overflow-wrap: anywhere; }
  code { font-size: 12px; color: var(--el-text-color-regular); overflow-wrap: anywhere; }
}

@media (max-width: 900px) {
  .avatarExampleGrid { grid-template-columns: 1fr; }
}

@media (max-width: 520px) {
  .photoPreviewRow { flex-direction: column; }
  .photoPreview { width: 100%; height: 220px; }
  .formRow { flex-direction: column; gap: 0; }
}
</style>
