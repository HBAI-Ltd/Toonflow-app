import type { ImportPlatform } from "@toonflow/contracts/canvasImport";

export type Platform = {
  id: ImportPlatform;
  name: string;
  favicon?: string;
  iconBackground?: "light" | "dark";
};

// 使用官网声明的图标地址。部分网站的 /favicon.ico 实际返回 HTML。
export const platforms: Platform[] = [
  { id: "libTv", name: "LibTV", favicon: "https://www.libtv.com/assets/favicon-new.ico" },
  { id: "jimeng", name: "即梦AI", favicon: "https://lf3-lv-buz.vlabstatic.com/obj/image-lvweb-buz/common/images/dreamina-v5.ico" },
  {
    id: "lingjing", name: "京东灵境AIGC",
    favicon: "https://usercenter-jcloud-com.s3.cn-north-1.jdcloud-oss.com/-lingjing-only/brand/favicon.svg",
  },
  {
    id: "xiaoyunque", name: "小云雀AI", iconBackground: "light",
    favicon: "https://p26-piu.byteimg.com/tos-cn-i-8jisjyls3a/6c764ca8350d46218d462fe23ea42072~tplv-8jisjyls3a-3:0:0:q75.png",
  },
  { id: "runningHub", name: "RunningHub", favicon: "https://www.runninghub.cn/project/favicon.ico?v=1.4" },
  { id: "tapNow", name: "TapNow", favicon: "https://app.tapnow.plus/assets/favicons/favicon-32x32.png" },
  { id: "seko", name: "Seko", favicon: "https://seko.sensetime.com/logo-32x32.png" },
  { id: "updream", name: "updream", iconBackground: "dark", favicon: "https://s1.hdslb.com/bfs/static/jinkela/ai-tool/icon.png" },
  { id: "higgsfield", name: "Higgsfield", favicon: "https://higgsfield.ai/icon.png" },
  { id: "oiioii", name: "OiiOii", iconBackground: "dark", favicon: "https://www.oiioii.tv/favicon.ico" },
  { id: "other", name: "其他平台" },
];
