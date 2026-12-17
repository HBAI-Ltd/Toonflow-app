import { markMessages } from "@toonflow/i18n";
import type { ModelAsset } from "@/utils/localModel/catalog";
import { huggingFaceSources } from "@/utils/localModel/assets/sources";
import { sttnAsset } from "@/utils/localModel/assets/sttn";

export const videoProductionAssets: ModelAsset[] = [
  { id: "ppOcrV5Det", name: "PP-OCRv5 Mobile Det", displayName: markMessages("定位画面中的字幕"), version: "v5", fileName: "ppOcrV5Det.onnx", size: 4826518,
    sha256: "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d",
    sources: huggingFaceSources("PaddlePaddle/PP-OCRv5_mobile_det_onnx", "e6f4fa85f00e168c862bc462aebca69eef9b3d3d", "inference.onnx") },
  { id: "bigLama", name: "Big LaMa", displayName: markMessages("修补擦除后的画面"), version: "FP32", fileName: "bigLama.onnx", size: 208044816,
    sha256: "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6",
    sources: huggingFaceSources("Carve/LaMa-ONNX", "c3c0c9e468934d62e79c329e35d82dd09ff8c444", "lama_fp32.onnx") },
  sttnAsset,
  { id: "raft", name: "RAFT", displayName: markMessages("估计画面运动"), version: "2023.08", fileName: "raft.onnx", size: 64119337,
    sha256: "a50a1130f4b83fce0e3132e6f4503e28fbc652bf8d0239a47bd4687f148252be",
    sources: huggingFaceSources("opencv/optical_flow_estimation_raft", "06ce4aec9b40dd3121e3d856211f14493d5f9931", "optical_flow_estimation_raft_2023aug.onnx") },
  { id: "ppOcrV5Rec", name: "PP-OCRv5 Mobile Rec", displayName: markMessages("读取画面中的字幕"), version: "v5", fileName: "ppOcrV5Rec.onnx", size: 16534782,
    sha256: "da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092",
    sources: huggingFaceSources("PaddlePaddle/PP-OCRv5_mobile_rec_onnx", "ed152b8b495f84de93cda5709d768548a9127622", "inference.onnx") },
  { id: "xfeat", name: "XFeat", displayName: markMessages("参考画面对齐"), version: "FP32", fileName: "xfeat.onnx", size: 2761136,
    sha256: "85912f6fbc838bc1f01c55b2bf95493def40fd781ccbab19a07a71c72e9f4fff",
    sources: huggingFaceSources("Inbolt/xfeat", "7b3902da7f368f56649a4ca609da1c16ffa09a3d", "xfeat_cpu.onnx") },
  { id: "vitTrack", name: "VitTrack", displayName: markMessages("视频主体跟踪"), version: "2023.09", fileName: "vitTrack.onnx", size: 714726,
    sha256: "2990f0b7cd44d92afa48cd97db6de7be113fc1d9594fddb74e2725c10478e91d",
    sources: huggingFaceSources("opencv/object_tracking_vittrack", "868e4c941984c6363594ec34ee1c3ba0b75378a3", "object_tracking_vittrack_2023sep.onnx") },
];
