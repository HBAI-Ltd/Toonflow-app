import { markMessages } from "@toonflow/i18n";
import agentCommandsImage from "./images/agentCommands.webp";
import assetLibraryImage from "./images/assetLibrary.webp";
import canvasAlignImage from "./images/canvasAlign.webp";
import canvasCollabImage from "./images/canvasCollab.webp";
import canvasPerformanceImage from "./images/canvasPerformance.webp";
import cliProviderImage from "./images/cliProvider.webp";
import documentOverviewImage from "./images/documentOverview.webp";
import generationInfoImage from "./images/generationInfo.webp";
import modelRoutingImage from "./images/modelRouting.webp";
import mtProvidersImage from "./images/mtProviders.webp";
import mtRechargeImage from "./images/mtRecharge.webp";
import mtWalletImage from "./images/mtWallet.webp";
import multiTenantImage from "./images/multiTenant.webp";
import nodeMenuImage from "./images/nodeMenu.webp";
import previsExportImage from "./images/previsExport.webp";
import previsScriptImage from "./images/previsScript.webp";
import projectTabsImage from "./images/projectTabs.webp";
import promptEditorImage from "./images/promptEditor.webp";
import shortcutGuideImage from "./images/shortcutGuide.webp";
import storageImage from "./images/storage.webp";

type ReleaseSection = {
  title?: string;
  text?: string;
  images?: { src: string; alt: string }[];
  items?: string[];
};

type ReleaseCategory = { title: string; sections: ReleaseSection[] };

export const releaseIntro = markMessages("这次更新让大画布打开更快、缩放更流畅。白模预演可以根据剧本自动搭景和分镜。团队也能搭建自己的 Toonflow 站点，在同一张画布上实时协作。");

export const releaseCategories = markMessages<ReleaseCategory[]>([
  {
    title: "重点更新",
    sections: [
      {
        title: "大画布更流畅",
        text: "打开大项目时，先显示当前视野里的内容，其余节点在后台陆续加载。画布上有几百张图片时，平移、缩放和拖动节点也更流畅。",
        images: [{ src: canvasPerformanceImage, alt: "在有 500 个图片节点的画布上缩放、平移并拖出单个节点" }],
        items: [
          "缩放停下后，图片会按屏幕上的显示大小自动调整清晰度。",
          "优化了高分屏上的平移和缩放。",
          "节点较多时，点选、撤销和自动保存更快了。",
        ],
      },
      {
        title: "多人协作，实时看到队友的光标",
        text: "多人同时编辑一张画布时，每个人的鼠标指针旁都会显示名字。看指针和选框的颜色，就知道谁选中了哪个节点。队友拖出连线时，你也能实时看到连线预览。",
        images: [{ src: canvasCollabImage, alt: "三人协作示意图，蓝色和紫色光标分别选中两个节点，红色光标正拖出一条连线" }],
        items: [
          "单机模式下，大家可以从共享盘或 NAS 打开同一张画布。在「设置 → 通用设置 → 协作显示名称」里可以修改光标旁的名字。",
          "团队站点的成员从「团队 → 共享项目」进入，光标旁显示登录账号。",
          "多个窗口同时编辑同一张画布时，不同节点的改动会自动合并。",
        ],
      },
      {
        title: "白模预演会看剧本了",
        text: "在空场景粘贴剧本，点「一键预演」，就能自动搭景、安排角色站位和动作，播放时跟着台词切镜头。也可以把写好剧本的文本节点连到白模预演节点，点「按剧本一键预演」。",
        images: [{ src: previsScriptImage, alt: "在空场景粘贴古装剧本，一键搭出古街并排好站位和分镜" }],
        items: [
          "支持多场戏，换场时自动换景、换光线。",
          "人物换成了带五官的新模型，说话时会动嘴、眨眼。",
          "支持 42 种动作预设，包括握手、推门、遮雨、撑膝和探身。",
          "可以让 Agent 安排角色拿起、放回小道具，也能让道具滚动或掉落。",
          "画面加入景深和光影，导出的视频更有电影感。",
          "Agent 可以照着参考图搭场景。",
        ],
      },
      {
        title: "按镜头或整场导出白模预演",
        text: "在「每镜」或「整场」下勾选需要的内容，一次导出首帧、尾帧、精灵图和分镜视频。还可以导出 NormWire、线稿和深度视频，分辨率可选 720p 或 1080p。",
        images: [{ src: previsExportImage, alt: "白模预演导出面板中按镜头勾选首帧、尾帧和分镜视频" }],
        items: [
          "从节点打开时，可以直接导出到画布。点「拍照」还能把当前视角保存为图片节点。",
          "所有导出内容都能直接下载。单机模式下独立打开白模项目时，还能导出到素材库。",
          "四视图、场景微缩图、分镜脚本、预演小样、镜头表和 EDL 已下线。",
        ],
      },
      {
        title: "多项目标签与新标题栏",
        text: "在标题栏点标签就能切换项目。切换项目或回到首页时，原项目里的 Agent 会继续回答。标题栏还可以打开设置、查看余额，或在「按键指南」里查快捷键和手势。",
        images: [
          { src: projectTabsImage, alt: "标题栏上同时打开的三个项目标签" },
          { src: shortcutGuideImage, alt: "按键指南弹窗" },
        ],
      },
      {
        title: "拖动节点时自动对齐",
        text: "拖动节点靠近其他节点的边缘或中心线时，会出现参考线并自动吸附对齐。",
        images: [{ src: canvasAlignImage, alt: "拖动节点时出现的对齐虚线" }],
      },
      {
        title: "一键复制素材",
        text: "选中节点按 Ctrl+C（macOS 用 ⌘C），会优先复制素材。文字和单张图片可以直接粘贴到聊天窗口。Windows 和 macOS 桌面端还支持批量复制本地素材文件。",
        images: [{ src: nodeMenuImage, alt: "节点右键菜单中的「复制素材到剪贴板」和「复制节点到剪贴板」" }],
        items: ["没有可复制的素材时，快捷键会复制节点本身。也可以右键选择「复制节点到剪贴板」。"],
      },
      {
        title: "文档总览",
        text: "文档视图新增「总览」，按画布分组展示节点。点一张卡片就能打开对应的节点。",
        images: [{ src: documentOverviewImage, alt: "文档视图的总览页" }],
      },
      {
        title: "素材库支持标记和筛选",
        text: "可以给素材打星、标颜色、加标签，再按这些条件筛选。支持多选后一起拖进画布，也可以添加 NAS 等远程文件夹。",
        images: [{ src: assetLibraryImage, alt: "素材库里带星级和颜色标记的角色素材" }],
      },
      {
        title: "项目文件可以存到云端",
        text: "在「设置 → 文件存储」里，可以把项目文件存到阿里云 OSS、腾讯云 COS、飞牛 NAS 或 Amazon S3，其他服务可以安装驱动接入。",
        images: [{ src: storageImage, alt: "设置中的文件存储页面" }],
        items: [
          "更换存储位置时，选「迁移并切换」可以把文件复制到新位置，原文件会保留。迁移完成后重启生效。",
          "使用云端存储时，暂不支持后台自动化任务、通过 MCP 操作项目或将素材作为文件复制到系统剪贴板。文字和单张图片仍可复制。",
        ],
      },
      {
        title: "视频生成信息与擦除物体",
        text: "视频生成节点新增「生成信息」，可以查看用了哪个模型、各阶段耗时和任务号，生成时也会显示已用时间。",
        images: [{ src: generationInfoImage, alt: "视频生成节点的生成信息弹窗" }],
        items: [
          "使用「擦除物体」圈出画面中的物体，就能自动跟踪并擦掉它。",
          "擦除字幕换了新模型，修补后的画面更自然。",
          "片段重拍会自动识别镜头切点。拖动片段两端时会吸附到附近的切点，也可以关闭「分镜吸附」。",
        ],
      },
      {
        title: "提示词全屏编辑",
        text: "生成节点的提示词可以展开全屏编辑，支持查找替换和调整字号，写完直接在全屏窗口里生成。",
        images: [{ src: promptEditorImage, alt: "全屏编辑提示词时的查找替换" }],
      },
      {
        title: "支持命令行工具作为文本模型",
        text: "在单机模式下添加自定义文本供应商时，选择 cli 协议，就能使用本机已登录的 Claude Code 或 DeepSeek Harness（dsh），无需填写 API 密钥。支持桌面端和本机开发环境。",
        images: [{ src: cliProviderImage, alt: "添加自定义供应商时选择 cli 协议" }],
        items: ["每个模型供应商都可以单独停用。"],
      },
      {
        title: "Agent 自动压缩上下文",
        text: "默认情况下，上下文用到 80% 时，Agent 会自动压缩历史消息。输入 /autocompact 查看当前对话的设置，输入 /autocompact 70 就能把触发比例改为 70%。",
        images: [{ src: agentCommandsImage, alt: "对话框里的命令菜单" }],
        items: ["在对话框输入 / 可以查看所有命令。回复失败时可以点「重新回答」。"],
      },
    ],
  },
  {
    title: "团队多租户",
    sections: [
      {
        text: "用一台电脑就能在局域网里搭建团队站点，也可以部署到服务器供异地成员访问。大家都用浏览器登录，成员用创作地址，管理员用独立的后台地址。单机项目和设置保留在原处，不会带到团队站点。",
      },
      {
        title: "跟着向导搭建站点",
        text: "在「设置 → 多租户能力」里点「开启多租户」，选择主机、访问方式、数据库和文件存储。向导里的网络示意图会跟着你的选择更新。",
        items: [
          "选「这台电脑」直接运行时，可以用内置数据库和本机磁盘。创建管理员账号，保存登录信息，确认开启后重启 Toonflow。",
          "选「远程 Linux 服务器」时，可以复制启动命令或下载启动脚本，在服务器上直接运行或使用 Docker 部署。",
          "登录信息文件里有管理员初始密码和后台地址，请妥善保管。只把创作地址发给成员。",
          "首次登录后台后，跟着引导设置站点外观、接入模型。",
        ],
      },
      {
        title: "创建团队，邀请成员",
        text: "在首页侧栏打开「团队」，创建团队后把邀请码发给同事。成员加入后，模型费用从队长的个人余额扣除。队长可以查看每位成员的用量，分别设置累计限额。",
        items: [
          "成员可以自行退队，队长可以移除成员或解散团队。离队后，新任务由本人付费。",
          "队长可以邀请成员接任。对方确认后，原队长自动退队，原有项目停止共享，已预占的任务仍由原队长付费。",
        ],
      },
      {
        title: "在共享项目里一起创作",
        text: "队长在「团队 → 共享项目」里选择要共享的项目。成员从这里打开项目后，可以一起编辑画布、生成内容。项目标签会标明「共享」，修改会直接保存到原项目。",
        items: [
          "同一张画布上的节点、连线和文字实时同步。",
          "团队只共享选定的项目。其他个人项目和各自的 Agent 对话互不可见。",
          "撤销共享后，成员将无法继续保存。队长撤销前请先让大家保存修改。",
        ],
      },
      {
        title: "自定义站点外观与登录页",
        text: "在后台「站点设置」里可以修改站点名称、Logo 和登录页图片。Logo 也会显示在侧栏、浏览器标签和首页背景上。",
        items: [
          "可以开放自助注册，也可以只由管理员建账号。注册和登录时都需要填写图形验证码，点图片可以换一张。",
          "管理员发布的公告会显示在成员首页顶部。",
          "管理员可以统一设置默认外观和常用选项，成员也能按自己的习惯调整。",
          "首页「探索」可以展示本站作品，成员投稿后由管理员审核上架。",
        ],
      },
      {
        title: "管理后台",
        text: "管理员登录后进入后台，成员、项目、模型、费用和站点设置都在这里管。总览页能看到成员数、今天的任务和消耗，找不到功能时直接在左上角搜。",
        images: [{ src: multiTenantImage, alt: "管理后台的总览页" }],
        items: [
          "新增账号、重置密码、禁用账号。",
          "查看所有成员的项目，删掉的项目可以从回收站恢复。",
          "给每个账号设空间上限，也可以统一设默认值。",
          "插件由管理员统一安装和启用。在「模块管理」里还可以安装功能模块、切换兼容版本或停用可选模块。",
          "支持在后台迁移数据库和项目文件。多台服务器一起运行时，需共用同一个 MySQL 数据库和同一处文件存储。",
          "在「操作日志」里查看后台操作记录。",
          "要停机维护时可以开启维护模式，到点自动结束。",
        ],
      },
      {
        title: "接入模型并定价",
        text: "在「供应商管理」里登录 Toonflow 账号，同步官方文本和媒体模型，也可以添加其他供应商。接着在「模型路由」里选择要开放的模型，到「模型定价」里设置价格。",
        images: [
          { src: mtProvidersImage, alt: "供应商管理中的 Toonflow 登录入口" },
          { src: modelRoutingImage, alt: "模型路由中同一个模型的优先和备用供应商" },
        ],
        items: [
          "同一个模型可以接多家供应商，指定优先和备用顺序。",
          "支持分时计价。按北京时间设置每天的高峰价、低谷价，时段可以跨午夜，其余时间使用默认价。",
          "启用计费后，成员只能看到已定价的模型，选模型时就能查看价格。",
        ],
      },
      {
        title: "余额、充值与兑换码",
        text: "付费任务开始时先预占余额，完成后结算。确认失败且没有交付结果时会释放预占。管理员可以直接给成员加余额或发放兑换码，接入支付后成员也能在账号页自行充值。",
        images: [
          { src: mtRechargeImage, alt: "后台的充值开关和充值面额设置" },
          { src: mtWalletImage, alt: "成员账号页的余额和兑换码" },
        ],
        items: [
          "支付服务通过安装驱动接入，可以让 AI 照着支付平台的文档写驱动。",
          "每个任务的状态和花费都能在「任务记录」里查到。",
          "成员在账号页可以查看账目明细和充值记录。",
        ],
      },
    ],
  },
  {
    title: "其他变化",
    sections: [
      {
        items: [
          "添加节点菜单默认隐藏图片、视频、音频节点，可以在「设置 → 通用设置 → 节点菜单管理」里重新打开。",
          "图片和视频旁边会生成缩略图文件，用来加快加载。",
          "第一次使用擦除字幕需要下载约 340 MB 的模型。",
          "单机模式下，只能在桌面端或服务器本机上启用、停用和卸载节点插件。",
        ],
      },
    ],
  },
  {
    title: "体验优化",
    sections: [
      {
        title: "画布与节点",
        items: [
          "画布最小可以缩到 10%。",
          "画布与文档的切换按钮移到了左上角。",
          "新建生成节点会沿用上次的模型和参数。",
          "新建节点会自动避开已有节点和面板。",
          "多条报错会合并显示，一段时间后自动关闭。",
          "保存失败时会一直显示提示，方便查看原因。",
          "更多地方的视频预览换成了完整播放器，可以倍速播放。",
          "生成失败时立即显示原因，余额不足时会提醒充值。",
        ],
      },
      {
        title: "首页与项目",
        items: [
          "最近项目也可以重命名、导出和移除。",
          "从「探索」克隆项目时，单机模式可以选择保存目录。",
          "退出项目不再弹确认，未保存的内容会自动保存。",
          "未保存提示会写明是哪个项目。",
        ],
      },
      {
        title: "Agent 与模型",
        items: [
          "模型可以设置标签、排序和图标，并标明官方或第三方。",
          "单机模式连接本机免密的语言模型服务时，可以留空 API 密钥。",
          "某个插件出错时不再影响整个对话。",
          "修改 MCP 设置后会自动重新连接。",
          "历史消息里的视频不再重复发送。",
        ],
      },
      {
        title: "客户端",
        items: [
          "Windows 和 macOS 新增启动画面。",
          "退出时改用系统对话框确认。",
          "多个窗口之间的设置会自动同步。",
          "错误提示更容易看懂。",
          "Docker 镜像体积更小。",
        ],
      },
    ],
  },
  {
    title: "问题修复",
    sections: [
      {
        items: [
          "修复网页版打开多个标签页后卡住的问题。",
          "修复通过局域网 IP 打不开网页版的问题。",
          "修复把文件拖到页面空白处后页面被替换的问题。",
          "修复拖动节点后点击被当成双击的问题。",
          "修复按住空格平移时误触快捷键的问题。",
          "修复平移画布时弹出层不跟着走的问题。",
          "修复打开画布后没有修改却显示未保存的问题。",
          "修复文本节点加载失败时影响整张画布保存的问题。",
          "修复多个节点同时生成时保存冲突的问题。",
          "修复复制文件夹失败的问题。",
          "修复 Markdown 里的图片、代码和视频下载失败的问题。",
          "修复部分 Windows 电脑读取大视频、导入导出大插件失败的问题。",
          "修复菜单和弹窗被标题栏挡住的问题。",
          "修复 Windows 窗口最大化后挡住任务栏的问题。",
          "修复 Agent 历史记录没加载完时消息发错会话的问题。",
          "修复部分电脑因环境变量问题启动后打不开的问题。",
          "修复 Linux 在部分显卡和虚拟机里播放视频崩溃的问题。",
          "修复白模预演走位滑步、地面闪烁和短台词丢字幕等问题。",
          "修复白模预演修改镜头时长后动作丢失的问题。",
        ],
      },
    ],
  },
]);
