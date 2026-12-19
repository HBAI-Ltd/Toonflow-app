import type { MediaTool } from "@toonflow/node-shared/mediaTools";
import { IconArrowsDiagonal, IconArrowsExchange, IconArrowsJoin, IconBlur, IconBrightnessHalf, IconCameraCheck, IconClockEdit, IconColorFilter, IconColorPicker, IconCrop, IconEraser, IconFocus2, IconGauge, IconLayoutColumns, IconMicrophone, IconMovie, IconMusicPlus, IconPhoto, IconPhotoPlus, IconPictureInPicture, IconPlayerPause, IconPlayerTrackPrev, IconRepeat, IconRotateClockwise2, IconScissors, IconSubtitles, IconTypography, IconVolume, IconVolumeOff, IconWand, IconWaveSine } from "@tabler/icons-vue";
import videoTimeEditor from "./components/videoTimeEditor.vue";
import videoCadenceEditor from "./components/videoCadenceEditor.vue";
import videoBoomerangEditor from "./components/videoBoomerangEditor.vue";
import videoRegionEditor from "./components/videoRegionEditor.vue";
import videoColorEditor from "./components/videoColorEditor.vue";
import videoChromaEditor from "./components/videoChromaEditor.vue";
import videoTransformEditor from "./components/videoTransformEditor.vue";
import videoOverlayEditor from "./components/videoOverlayEditor.vue";
import videoSubtitleEditor from "./components/videoSubtitleEditor.vue";
import videoSyncEditor from "./components/videoSyncEditor.vue";
import productionTimeEditor from "./components/productionTimeEditor.vue";
import subtitleAlignEditor from "./components/subtitleAlignEditor.vue";

// 菜单只在节点加载，参数定义与处理逻辑也供服务端使用。
const controls: Record<string, Pick<MediaTool, "icon" | "editor">> = {
  "merge-video": { icon: IconArrowsJoin },
  "reverse-video": { icon: IconPlayerTrackPrev },
  "boomerang-video": { icon: IconRepeat, editor: videoBoomerangEditor },
  "split-video": { icon: IconScissors, editor: videoTimeEditor },
  "fade-video": { icon: IconBrightnessHalf, editor: videoTimeEditor },
  "speed-video": { icon: IconGauge, editor: videoTimeEditor },
  "loop-video": { icon: IconRepeat, editor: videoTimeEditor },
  "freeze-video": { icon: IconPlayerPause, editor: videoTimeEditor },
  "stop-motion": { icon: IconMovie, editor: videoCadenceEditor },
  "add-intro-image-to-video": { icon: IconPhoto },
  "pixelate-video": { icon: IconBlur, editor: videoRegionEditor },
  "video-stabilizer": { icon: IconCameraCheck },
  "rotate-video": { icon: IconRotateClockwise2, editor: videoTransformEditor },
  "resize-video": { icon: IconArrowsDiagonal, editor: videoTransformEditor },
  "adjust-video": { icon: IconColorFilter, editor: videoColorEditor },
  "crop-video": { icon: IconCrop, editor: videoRegionEditor },
  "green-screen-editor": { icon: IconColorPicker, editor: videoChromaEditor },
  "remove-video-watermark": { icon: IconEraser, editor: videoRegionEditor },
  "split-screen-video": { icon: IconLayoutColumns, editor: videoOverlayEditor },
  "add-subtitles": { icon: IconSubtitles, editor: videoSubtitleEditor },
  "add-text-to-video": { icon: IconTypography, editor: videoOverlayEditor },
  "add-photo-to-video": { icon: IconPhotoPlus, editor: videoOverlayEditor },
  "picture-in-picture": { icon: IconPictureInPicture, editor: videoOverlayEditor },
  "change-volume": { icon: IconVolume },
  "add-audio-to-video": { icon: IconMusicPlus },
  "audio-video-sync": { icon: IconArrowsExchange, editor: videoSyncEditor },
  "video-voice-changer": { icon: IconMicrophone },
  "remove-silence": { icon: IconVolumeOff },
  "audio-waveform-video": { icon: IconWaveSine },
  "restoreSubtitles": { icon: IconEraser, editor: videoRegionEditor },
  "readSubtitles": { icon: IconSubtitles, editor: videoRegionEditor },
  "trackTarget": { icon: IconFocus2, editor: videoRegionEditor },
  "eraseObject": { icon: IconEraser, editor: videoRegionEditor },
  "repairBadFrame": { icon: IconMovie, editor: productionTimeEditor },
  "cleanPlate": { icon: IconEraser, editor: videoRegionEditor },
  "patchGoodFrame": { icon: IconWand, editor: videoRegionEditor },
  "blendLoop": { icon: IconRepeat, editor: productionTimeEditor },
  "cleanBackground": { icon: IconFocus2 },
  "deflicker": { icon: IconWand, editor: productionTimeEditor },
  "alignSubtitleTiming": { icon: IconClockEdit, editor: subtitleAlignEditor },
};

export function withControls(tool: MediaTool): MediaTool {
  return controls[tool.id] ? { ...tool, ...controls[tool.id] } : tool;
}
