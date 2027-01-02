const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/messageMarkdown-Cj5DDNfZ.js","assets/rolldown-runtime-Dd_uD5pT.js","assets/runtime-core.esm-bundler-BQN2Yjms.js","assets/vue-BTIApyS3.js","assets/preload-helper-Czpn1I53.js","assets/typescript-BOylOdcc.js","assets/dist-BG4cz7PY.js","assets/use-global-config-8s5bVVy4.js","assets/icon-CKFXRPCu.js","assets/get-D6wVuoKL.js","assets/isPlainObject-RPgpJIUn.js","assets/_baseSet-Bz126ZnA.js","assets/isEqual-DqOvsXZY.js","assets/_baseIsEqual-CImjpoJl.js","assets/_arrayPush-CqktXQIN.js","assets/use-locale-5zSxgc2l.js","assets/floating-ui.dom-CZMWQn0x.js","assets/axios-BJueP7CY.js","assets/index-Cx0oC51y.js","assets/use-form-common-props-DmGF-WSe.js","assets/config-provider-BZvjif8f.js","assets/css-BtD6s_u6.js","assets/css-CfEkCzBv.css","assets/css-C3tX10zG.css","assets/css-C8jHokMR.js","assets/css-tYtDR9oO.css","assets/css-CYcPcicO.js","assets/css-Wv38huFO.css","assets/index-CNWgdPFG.css","assets/i18n-DJ8dTJkZ.js","assets/dayjs.min-BEt9nRqS.js","assets/settings-DeEcbdzX.js","assets/message-a5s4ocVm.js","assets/nodeAi-eBg6ubaw.js","assets/schemas-CEdBGKB3.js","assets/css-DHq99dQm.js","assets/css-ZMC_CmX-.css","assets/_plugin-vue_export-helper-BDNMzG2s.js","assets/workspaceFiles-DOaPrMUz.js","assets/router-C2IrBtSO.js","assets/vue-router-Du4HUCbO.js","assets/router-DtV5tmqC.js","assets/saveFile-GNIu4sZ4.js","assets/anonymousData-DIBL4S7B.js","assets/marked.esm-B6qH2Gqc.js","assets/messageMarkdown-PVtw3UgH.css"])))=>i.map(i=>d[i]);
import{n as e}from"./rolldown-runtime-Dd_uD5pT.js";import{$ as t,D as n,E as r,Ft as i,O as a,On as o,_ as s,b as c,bt as l,g as u,k as d,mt as f,o as p,qt as m,rr as h,v as g,y as _}from"./runtime-core.esm-bundler-BQN2Yjms.js";import{i as v}from"./vue-BTIApyS3.js";import{t as y}from"./preload-helper-Czpn1I53.js";import{t as b}from"./dialog-VZoG7HSK.js";/* empty css            */import"./css-C8jHokMR.js";import{E as x}from"./index-Cx0oC51y.js";import"./css-kA2gcFW_.js";import{t as S}from"./IconArrowRight-C3Cm6nZ6.js";import{t as C}from"./IconX-GToyrKws.js";var w=`### 新增\r
\r
- 新增内置「白模预演 TrumanMap」节点，可用 AI、一键布景的常见影视景、粘贴剧本或素材库搭建三维白模场景，并用画笔铺设地形、道路和河流。\r
- 白模预演支持拖动画出人物走位，或让 AI 安排表演与动作；可自动排机位分镜或按对白分镜，在取景窗中调整景别、焦段和运镜，并一键切换日戏、黄昏、夜戏、阴天和雨夜光照。\r
- 白模预演可导出 720p／1080p 预演小样、含每镜截图的镜头表，以及画布中的分镜图片节点；素材库没有合适物件时，AI 可按描述制作新的三维模型。\r
- 首页新增「白模预演」页面，可新建、打开、重命名和移除白模场景；场景直接全屏编辑，导出内容可保存到素材库。\r
- 新增葡萄牙语（巴西）界面，支持的界面语言增至 22 种。\r
- 添加供应商新增「内置供应商」在线列表，内置供应商改为在线获取，不再随安装包附带或自动安装；已添加的供应商继续可用，有新版本时提示升级，文本供应商保留 API Key，媒体供应商保留连接配置。\r
- 支持将画布中框选的多个节点产出一次添加到素材库。\r
- 图片、视频、音频和逐帧拉片节点支持从素材库选择文件。\r
- 未登录时，首页、Agent 和各节点的模型选择列表提示登录名导漫剧创客AI，登录后即可使用官方模型，无需配置 API Key。\r
- 通用设置新增「素材库文件夹默认展开」开关。\r
- DEB 安装的 Linux 客户端支持应用内更新，优先下载增量补丁，安装前校验安装包并请求系统授权；2.0.10 的 DEB 用户需先手动覆盖安装一次。\r
- 支持同版本的小补丁更新，版本号不变时也会提示更新。\r
- 媒体供应商支持在桌面端调用本机命令行；通过文件、粘贴代码、MCP、插件链接或开发者调试添加此类供应商时，都会显示风险警告并需确认。\r
- 插件开发新增 HTTP 和 WebSocket 服务能力，节点与文件扩展可注册路由并提供访问地址；节点还可声明为全屏项目打开，并使用模型记忆、素材库选择与保存能力。\r
\r
### 优化\r
\r
- 首页改为通过侧栏切换首页、项目、探索、素材库和白模预演页面，首页展示项目与探索预览；素材库由弹窗改为独立页面。\r
- 首页侧栏新增账号菜单，可查看余额、登录或退出，设置、设备连接和 GitHub 入口统一收纳；有新版本时显示提示。\r
- 画布右上角的名导漫剧创客AI 余额可查看本金、赠送金与累计消费，并直接充值。\r
- 设置中的「第三方模型」分组更名为「模型」；名导漫剧创客AI 模型卡片新增充值按钮和网页查看入口。\r
- 媒体生成失败后任务直接结束，可立即重新生成，无需手动复查或放弃；关闭画布时中断的任务，重新打开后仍会自动复查。\r
- 图片、视频和音频生成节点会记住上次手动选择的模型，新建节点时优先使用。\r
- 拖动节点、选区或连线靠近画布边缘时自动平移视图。\r
- 从视频提取的音轨、音频节点的处理结果及逐帧拉片的原音轨改为 MP3 格式。\r
- 点击提示词输入框的空白处也能直接输入。\r
- 技能编辑器可直接以可视化方式编辑 Markdown 文件，并保留技能头部信息；Markdown 文档保存时保留未修改段落的原始格式。\r
- 插件市场所有类型的插件均显示封面，效果演示改在详情页播放，加载失败可重试；以其他名称安装的市场插件也能正确识别并提示更新。\r
- 文件扩展插件改用 .ext.js 格式，旧版 .umd.js 扩展仍可安装和加载，新旧文件同时存在时优先使用 .ext.js。\r
- Agent 中文长对话的上下文用量估算更准确；MCP 工具返回内容过长时自动截断，避免占满上下文。\r
- Agent 分页查询画布出错时给出明确的修正提示，减少无效重试。\r
- Agent 遇到视频生成失败时会说明失败原因，并告知预扣费用将自动退还。\r
- 支持识别 DeepSeek V4.1 Flash 的 1M 上下文长度。\r
- Windows 标题栏跟随应用的深浅色主题；优化启动加载动画，并遵循系统的减少动态效果设置。\r
- Windows 安装和更新不再联网下载解压工具；安装失败时显示失败步骤和返回码，并写入 %TEMP%\\toonflowInstall.log。\r
- Windows 客户端的 Bun 运行时保留官方数字签名。\r
\r
### 修复\r
\r
- 修复 LM Studio 等本地模型引擎无法解析部分工具参数，导致 Agent 调用失败的问题。\r
- 修复素材库刷新后文件夹展开状态被重置的问题。\r
- 修复 macOS 和 Linux 客户端下拉选项内容下移被裁切的问题。\r
- 修复旧版 APIMart 供应商的「请求地区」显示为输入框的问题。\r
- 修复 Windows 部分系统另存为窗口返回无效路径的问题。\r
- 修复数据目录位于 ~/.local 等隐藏目录时，Linux 客户端无法加载节点插件的问题。\r
- 修复 DEB 安装包部分程序文件权限过严，普通用户无法读取的问题。\r
- 修复 VMware 虚拟机中 Linux Wayland 会话白屏的问题。\r
`,T={class:`updateHeader`},E={class:`versionInfo`},D=[`id`],O={class:`versionNumber`},k={class:`buildInfo`},A={class:`buildLabel`},j=[`aria-label`,`onClick`],M={class:`updateBody`},N={class:`artworkSection`},P=[`aria-label`],F=[`transform`],I=[`fill`],L=[`transform`,`fill`],R={key:0,d:`M0 0H100A100 100 0 0 1 0 100Z`},z={key:1,cx:`50`,cy:`50`,r:`38`},B={key:2,d:`M0 0H50V50H100V100H50V50H0Z`},V={key:3,d:`M0 0H100V50H0Z`},H=[`aria-label`],U={class:`releaseTitle`},W=[`aria-label`],G=d({__name:`updateBox`,props:t({version:{},buildCode:{},markdown:{default:()=>w}},{modelValue:{type:Boolean,default:!1},modelModifiers:{}}),emits:t([`opened`,`close`],[`update:modelValue`]),setup(e,{emit:t}){let d=i(e,`modelValue`),w=t,G=a(()=>y(()=>import(`./messageMarkdown-Cj5DDNfZ.js`).then(e=>e.n),__vite__mapDeps([0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45]))),K=u(()=>{let t=2166136261;for(let n of e.buildCode)t=Math.imul(t^n.codePointAt(0),16777619)>>>0;let n=[[`#f1eadb`,`#d1d8bc`,`#7d9486`,`#c77e69`,`#e1b97a`,`#475957`],[`#ece9e1`,`#b9cddd`,`#698798`,`#d7977a`,`#dbc5a1`,`#43566e`],[`#eee7df`,`#cfbfce`,`#9a869f`,`#c98478`,`#d7b579`,`#5e6472`],[`#eeeade`,`#c7d3b6`,`#8fa58e`,`#dcad73`,`#b87f62`,`#536b68`]],r=n[t%n.length];return Array.from({length:12},()=>{t=Math.imul(t,1664525)+1013904223>>>0;let e=(t>>>16)%r.length;return{background:r[e],foreground:r[(e+1+(t>>>24)%(r.length-1))%r.length],shape:(t>>>8)%4,rotation:(t>>>12)%4*90}})});return(t,i)=>{let a=C,u=S,y=x,q=b;return f(),g(q,{modelValue:d.value,"onUpdate:modelValue":i[1]||=e=>d.value=e,class:`updateBox`,width:`min(620px, calc(100vw - 32px))`,alignCenter:``,appendToBody:``,destroyOnClose:``,showClose:!1,closeOnClickModal:!1,onOpened:i[2]||=e=>w(`opened`),onClose:i[3]||=e=>w(`close`)},{header:m(({titleId:t,close:i})=>[s(`div`,T,[s(`div`,E,[s(`h2`,{id:t,class:`updateTitle`},[r(h(o(v)(`名导漫剧创客AI`))+` `,1),s(`span`,O,`v`+h(e.version),1)],8,D),s(`div`,k,[s(`span`,A,h(o(v)(`构建代码`)),1),s(`code`,null,h(e.buildCode),1)])]),s(`button`,{class:`closeButton`,type:`button`,"aria-label":o(v)(`关闭更新说明`),onClick:i},[n(a,{size:20,"aria-hidden":`true`})],8,j)])]),footer:m(()=>[n(y,{class:`confirmButton`,type:`primary`,onClick:i[0]||=e=>d.value=!1},{default:m(()=>[r(h(o(v)(`开始使用`)),1),n(u,{size:16,"aria-hidden":`true`})]),_:1})]),default:m(()=>[s(`div`,M,[s(`div`,N,[(f(),c(`svg`,{class:`buildArtwork`,viewBox:`0 0 600 200`,role:`img`,"aria-label":o(v)(`构建 {0} 的色块图`,{0:e.buildCode})},[(f(!0),c(p,null,l(K.value,(e,t)=>(f(),c(`g`,{key:t,transform:`translate(${t%6*100} ${Math.floor(t/6)*100})`},[s(`rect`,{width:`100`,height:`100`,fill:e.background},null,8,I),s(`g`,{transform:`rotate(${e.rotation} 50 50)`,fill:e.foreground},[e.shape===0?(f(),c(`path`,R)):e.shape===1?(f(),c(`circle`,z)):e.shape===2?(f(),c(`path`,B)):(f(),c(`path`,V))],8,L)],8,F))),128))],8,P))]),s(`section`,{class:`releaseSection`,"aria-label":o(v)(`更新内容`)},[s(`h3`,U,h(o(v)(`更新内容`)),1),s(`div`,{class:`releaseContent`,tabindex:`0`,role:`region`,"aria-label":o(v)(`Markdown 更新说明`)},[e.markdown.trim()?(f(),g(o(G),{key:0,content:e.markdown},null,8,[`content`])):_(``,!0)],8,W)],8,H)])]),_:1},8,[`modelValue`])}}}),K=e({default:()=>q}),q=G;export{K as n,q as t};