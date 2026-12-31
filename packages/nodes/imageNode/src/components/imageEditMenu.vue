<template>
  <el-dropdown trigger="click" placement="bottom-start" :persistent="false" :disabled="disabled" @command="emit('select', $event)">
    <el-button text :icon="IconPhotoEdit" :disabled="disabled" @click.stop>
      图片编辑<icon-chevron-down :size="14" aria-hidden="true" />
    </el-button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item command="crop" :icon="IconCrop">裁剪</el-dropdown-item>
        <el-dropdown-item command="resize" :icon="IconResize">缩放</el-dropdown-item>
        <el-dropdown-item command="rotate" :icon="IconRotateClockwise">旋转</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup lang="ts">
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu } from "element-plus";
import { IconChevronDown, IconCrop, IconPhotoEdit, IconResize, IconRotateClockwise } from "@tabler/icons-vue";

export type ImageEditMode = "crop" | "resize" | "rotate";

defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ select: [mode: ImageEditMode] }>();
</script>
