<template>
  <div class="setupFields">
    <template v-for="field in fields" :key="field.key">
      <div v-if="field.type === 'text'" class="textField">
        <label :for="formId + field.key">{{ field.label }}</label>
        <el-input :id="formId + field.key" :modelValue="textValue(field.key)" :maxlength="field.maxLength" showWordLimit
          :disabled="busy" autocomplete="off" :placeholder="field.placeholder" @update:modelValue="update(field.key, $event)" />
      </div>
      <div v-else class="imageField">
        <div class="fieldHeader">
          <label :for="formId + field.key">{{ field.label }}<small v-if="!values[field.key]">选填</small></label>
          <el-button v-if="errors[field.key] || values[field.key]" link size="small" :disabled="busy || !!reading"
            :aria-label="translate('取消选择') + field.label" @click="cancel(field.key)">取消选择</el-button>
        </div>
        <label class="imageCard" :class="{ selected: values[field.key] }">
          <input :id="formId + field.key" type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy || !!reading"
            :aria-describedby="formId + field.key + 'Hint'" @change="selectImage(field, $event)" />
          <span class="preview">
            <img v-if="values[field.key]" :src="preview(field.key)" :alt="field.label" />
            <icon-photo-plus v-else :size="22" stroke="1.6" aria-hidden="true" />
          </span>
          <span class="imageInfo">
            <span>{{ reading?.key === field.key ? translate("正在读取") : values[field.key] ? translate("更换图片") : translate("上传图片") }}</span>
            <small :id="formId + field.key + 'Hint'">不超过 {{ sizeLimit(field.maxBytes) }}</small>
          </span>
        </label>
        <span v-if="errors[field.key]" class="fieldError" role="alert">{{ errors[field.key] }}</span>
      </div>
    </template>
    <p v-if="fields.some(field => field.type === 'image')" class="formats">支持 PNG、JPEG 和 WebP 格式的图片</p>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, reactive, shallowRef, useId } from "vue";
import { IconPhotoPlus } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { imageMatches, type SetupField, type SetupValues } from "@toonflow/multi-tenant-scaffold/extension";

export type { SetupField, SetupValues };
type ImageField = Extract<SetupField, { type: "image" }>;
type FieldImage = Exclude<SetupValues[string], string>;

const { fields, busy } = defineProps<{ fields: SetupField[]; busy: boolean }>();
const values = defineModel<SetupValues>({ required: true });
const formId = useId();
const reading = shallowRef<{ key: string; promise: Promise<void> }>();
const errors = reactive<Record<string, string>>({});

function textValue(key: string) {
  const value = values.value[key];
  return typeof value === "string" ? value : "";
}

function preview(key: string) {
  const value = values.value[key];
  return value && typeof value === "object" ? "data:" + value.type + ";base64," + value.data : "";
}

function sizeLimit(bytes: number) {
  return bytes >= 1048576 ? bytes / 1048576 + " MB" : bytes / 1024 + " KB";
}

function update(key: string, value?: string | FieldImage) {
  const next = { ...values.value };
  if (value) next[key] = value;
  else delete next[key];
  values.value = next;
}

function cancel(key: string) {
  if (errors[key]) delete errors[key];
  else update(key);
}

async function readImage(file: File, maxBytes: number): Promise<FieldImage> {
  const type = file.type;
  if (type !== "image/png" && type !== "image/jpeg" && type !== "image/webp") throw new Error(translate("请选择 PNG、JPEG 或 WebP 图片"));
  if (file.size > maxBytes) throw new Error(translate("图片大小不能超过") + " " + sizeLimit(maxBytes));
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(translate("读取失败，请重试")));
    reader.readAsDataURL(file);
  });
  const data = url.slice(url.indexOf(",") + 1);
  if (!imageMatches({ type, data }, maxBytes)) throw new Error(translate("图片内容与格式不符，请重新选择"));
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw new Error(translate("无法打开这张图片，请重新选择")); });
  return { type, data };
}

function selectImage(field: ImageField, event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy || reading.value) return;
  const key = field.key;
  delete errors[key];
  const promise = readImage(file, field.maxBytes).then(image => {
    if (reading.value?.promise === promise) update(key, image);
  }).catch(cause => {
    if (reading.value?.promise === promise) errors[key] = cause instanceof Error ? cause.message : translate("读取失败，请重试");
  }).finally(() => { reading.value = undefined; });
  reading.value = { key, promise };
}

async function read(): Promise<SetupValues> {
  await reading.value?.promise;
  const result: SetupValues = {};
  for (const field of fields) {
    if (errors[field.key]) throw new Error(translate("请重新选择图片或取消选择"));
    const value = field.type === "text" ? textValue(field.key).trim() : values.value[field.key];
    if (!value) continue;
    if (typeof value === "string" && /[\u0000-\u001f\u007f]/.test(value)) throw new Error(field.label + translate("不能包含控制字符"));
    result[field.key] = value;
  }
  return result;
}

onBeforeUnmount(() => { reading.value = undefined; });
defineExpose({ read });
</script>

<style lang="scss" scoped>
.setupFields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 218px), 1fr));
  gap: 18px 14px;
  font-size: 14px;
  color: var(--el-text-color-regular);

  .textField, .imageField {
    display: grid;
    align-content: start;
    min-width: 0;
    gap: 8px;
    line-height: 1.5;
  }
  .textField {
    grid-column: 1 / -1;
    :deep(.el-input__wrapper) { min-height: 40px; }
  }
  .formats { grid-column: 1 / -1; font-size: 12px; color: var(--el-text-color-secondary); margin: -7px 0 4px; }
  .imageField {
    .fieldHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      small { margin-inline-start: 7px; color: var(--el-text-color-secondary); font-size: 12px; }
      .el-button { flex-shrink: 0; color: var(--el-text-color-secondary); &:hover { color: var(--el-color-primary); } }
    }
    .imageCard {
      position: relative;
      display: flex;
      align-items: center;
      gap: 15px;
      padding: 15px;
      border: 1px dashed var(--el-border-color);
      border-radius: 12px;
      background: var(--el-fill-color-lighter);
      cursor: pointer;

      input { position: absolute; width: 1px; height: 1px; opacity: 0; }
      &.selected { border-style: solid; }
      &:hover {
        border-color: var(--el-color-primary);
        background: color-mix(in srgb, var(--el-color-primary) 5%, var(--el-bg-color-overlay));
      }
      &:has(:focus-visible) { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      &:has(:disabled) { cursor: not-allowed; opacity: 0.7; }
      .preview {
        display: grid;
        place-items: center;
        flex: 0 0 56px;
        height: 56px;
        border-radius: 9px;
        color: var(--el-text-color-secondary);
        background: var(--el-fill-color);
        overflow: hidden;
        img { width: 56px; height: 56px; object-fit: contain; }
      }
      .imageInfo {
        display: grid;
        gap: 4px;
        font-size: 13px;
        color: var(--el-color-primary);
        small { font-size: 12px; color: var(--el-text-color-secondary); text-wrap: balance; }
      }
    }
    .fieldError { font-size: 12px; color: var(--el-color-danger); }
  }
}
</style>
