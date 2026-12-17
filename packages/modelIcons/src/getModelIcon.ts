// 模型图形取自 https://github.com/SandAI-org/MAGI-1/blob/0fcefdef8ce2df37a3b8890979433c06eb003328/figures/logo_black.png
import magiIcon from "./icons/magi.png?url&no-inline";

const iconFiles = import.meta.glob<string>([
  "../node_modules/@lobehub/icons-static-svg/icons/*.svg",
  "!../node_modules/@lobehub/icons-static-svg/icons/*-text*.svg",
  "!../node_modules/@lobehub/icons-static-svg/icons/*-brand*.svg",
], {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});

const icons = new Map<string, { src: string; monochrome: boolean }>();
for (const [path, src] of Object.entries(iconFiles)) {
  const file = path.split("/").pop()!.replace(/\.svg$/, "");
  const name = file.replace(/-color$/, "");
  if (name.includes("-")) continue;
  const monochrome = file === name;
  if (!icons.has(name) || !monochrome) icons.set(name, { src, monochrome });
}
if (!icons.has("magi")) icons.set("magi", { src: magiIcon, monochrome: true });

const serviceBrands = new Map([
  ["aliyunOss", "alibabacloud"], ["aliyunRds", "alibabacloud"],
  ["tencentCos", "tencentcloud"], ["tencentCloudMysql", "tencentcloud"],
  ["s3", "aws"], ["awsRds", "aws"], ["huaweiCloudRds", "huaweicloud"],
]);

export function getServiceIcon(name: string) {
  return icons.get(serviceBrands.get(name) ?? name)?.src;
}

const fallbackIcon = {
  src: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><linearGradient id="sparkleGradient" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a855f7"/><stop offset="1" stop-color="#3b82f6"/></linearGradient></defs><path fill="url(#sparkleGradient)" d="M10 3c1.1 5.2 3.8 7.9 9 9-5.2 1.1-7.9 3.8-9 9C8.9 15.8 6.2 13.1 1 12c5.2-1.1 7.9-3.8 9-9ZM19 1c.5 2.3 1.7 3.5 4 4-2.3.5-3.5 1.7-4 4-.5-2.3-1.7-3.5-4-4 2.3-.5 3.5-1.7 4-4Z"/></svg>'),
  monochrome: false,
};

// 模型家族名与品牌图标不同的映射；同名品牌自动使用整个图标包中的资源。
const aliases: Record<string, string[]> = {
  openai: ["open-ai", "gpt", "gptimage", "chatgpt", "chat-gpt", "codex", "whisper", "tts", "o1", "o3", "o4", "text-embedding-3", "text-embedding-ada", "omni-moderation", "safety-gpt-oss", "全能图片g"],
  claude: ["anthropic", "claudesonnet", "claudeopus", "claudehaiku", "克劳德"],
  gemini: ["google-gemini", "geminiflash", "geminipro", "deep-research-preview", "deep-research-max-preview", "谷歌双子座", "双子座"],
  gemma: ["paligemma", "codegemma", "medgemma", "shieldgemma", "embeddinggemma"],
  deepseek: ["deep-seek", "deepseekr1", "deepseekcoder", "deepseekvl", "深度求索"],
  qwen: ["qwq", "qvq", "qwenimage", "qwenedit", "qwenvl", "qwenomni", "cosyvoice", "cosy-voice", "funasr", "sensevoice", "通义千问", "千问", "通义千问图像", "千问图像", "通义千问视觉"],
  meta: ["llama", "meta-llama", "codellama", "code-llama", "llamaguard", "sam2", "segment-anything"],
  mistral: ["mixtral", "magistral", "codestral", "ministral", "pixtral", "devstral", "voxtral", "mistralai", "mathstral", "open-mistral", "open-mixtral", "labs-devstral"],
  kimi: ["moonshot", "moonshotai", "moonshot-ai", "kimik", "k3", "月之暗面"],
  chatglm: ["chat-glm", "glm", "智谱", "智谱清言", "智谱ai", "智谱glm"],
  doubao: ["豆包", "豆包大模型", "豆包视频", "豆包文生图"],
  xiaomimimo: ["mimo", "xiaomi-mimo", "小米mimo"],
  microsoft: ["phi", "mai-1", "mai-code", "florence-2"],
  nvidia: ["nemotron", "nvidia-nemotron", "cosmos-predict", "cosmos-transfer", "cosmos-reason", "parakeet"],
  aionlabs: ["aion-labs", "aion-2", "aion-3"],
  dotsstudio: ["dots-studio", "dots-3", "dots3", "dots-ocr"],
  antgroup: ["inclusionai", "ring-1t", "ring-2", "蚂蚁百灵"],
  arcee: ["arcee-ai", "trinity-large", "trinity-mini"],
  inception: ["mercury-2", "mercury-coder"],
  kwaikat: ["kat-coder", "katcoder", "kwai-kat"],
  poolside: ["laguna-xs", "laguna-s"],
  grok: ["spacexai", "xai-grok", "x-ai-grok"],
  zai: ["z-ai"],
  ai2: ["olmo", "molmo", "allenai"],
  ai21: ["jamba", "ai21labs"],
  aws: ["amazon-titan", "amazon-ergo"],
  sakana: ["fugu", "sakanaai", "sakana-ai"],
  ling: ["bailing", "ling-flash", "ling-mini", "百灵大模型"],
  typesafeai: ["jev", "typesafe-ai"],
  nova: ["amazon-nova"],
  ibm: ["granite", "ibm-granite"],
  tii: ["falcon", "tiiuae"],
  liquid: ["lfm", "liquidai"],
  nousresearch: ["hermes", "deephermes", "nous-hermes"],
  upstage: ["solar-pro", "solar-mini"],
  baichuan: ["百川", "百川智能"],
  internlm: ["internvl", "intern-vl", "书生", "书生浦语", "书生万象"],
  yi: ["零一万物", "yi-lightning"],
  spark: ["讯飞星火", "星火大模型", "sparkdesk", "iflytek-spark"],
  sensenova: ["商汤日日新", "日日新", "sensechat"],
  longcat: ["美团龙猫", "long-cat"],
  skywork: ["天工大模型", "昆仑天工"],
  perplexity: ["sonar"],
  cohere: ["command-r", "command-a", "command-light", "embed-english", "embed-multilingual", "rerank-english", "rerank-multilingual"],
  baai: ["bge", "智源", "智源研究院"],
  wenxin: ["ernie", "erniebot", "文心", "文心一言", "文心大模型", "百度文心", "文心一格"],

  kling: ["klingai", "klingo1", "klingvideo", "可灵", "可灵ai", "快手可灵", "可灵视频", "可灵图像", "可灵o1"],
  kolors: ["可图", "快手可图", "kwai-kolors"],
  vidu: ["viduq", "viduai", "生数科技", "生数vidu"],
  pixverse: ["pix-verse", "pixverseai", "拍我", "拍我ai", "爱诗科技"],
  nanobanana: ["nano-banana", "nanobananapro", "nano-bananapro", "纳米香蕉", "香蕉pro"],
  midjourney: ["mid-journey", "mj", "niji"],
  adobefirefly: ["firefly", "adobe-firefly"],
  google: ["veo", "imagen", "lyria", "chirp-hd", "text-bison", "chat-bison", "aqa"],
  runway: ["runwayml", "gen2", "gen3", "gen4", "gen-2", "gen-3", "gen-4", "act-one", "act-two", "aleph"],
  luma: ["ray", "dream-machine", "lumalabs", "lumaai", "photon"],
  pika: ["pikaart", "pikalabs", "pikaframes", "pikascenes", "pikaswaps", "pikadditions", "pikaffects", "pikatwists"],
  hailuo: ["minimax-hailuo", "hailuoai", "海螺", "海螺ai", "海螺视频", "海螺视频生成"],
  magi: ["sandai", "sand-ai", "sandai-magi"],
  happyhorse: ["happy-horse"],
  alibaba: ["wan", "wanx", "wanvideo", "wan-video", "wanxiang", "万相", "通义万相", "阿里万相", "万相视频", "万相图像", "通义万相视频", "通义万相图像"],
  bytedance: ["seedance", "seedream", "seededit", "seed-dance", "seed-dream", "seed-edit", "seed-tts", "seed-1", "byte-dance", "字节跳动", "字节seedance", "字节seedream"],
  jimeng: ["即梦", "即梦ai", "即梦视频", "即梦图片", "即梦图像", "即梦文生图", "即梦图生视频", "dreamina"],
  hunyuan: ["hy3", "hy4", "hun-yuan", "hunyuanvideo", "hunyuanimage", "hunyuan3d", "hunyuandit", "hunyuanworld", "混元", "腾讯混元", "混元视频", "混元图像", "混元生图", "腾讯混元视频", "腾讯混元图像"],
  cogvideo: ["cogvideox", "cog-video", "cog-video-x", "清影", "智谱清影"],
  cogview: ["cog-view", "智谱清言绘画", "智谱绘图"],
  lightricks: ["ltx", "ltxvideo", "ltxstudio"],
  tripo: ["triposr", "tripoai", "tripo-3d"],
  meshy: ["meshyai"],
  topazlabs: ["topaz", "gigapixel"],
  briaai: ["bria"],
  ideogram: ["ideogramai"],
  recraft: ["recraftai"],
  elevenlabs: ["eleven", "scribe"],
  fishaudio: ["fish-audio", "fish-speech", "fishspeech", "fishagent"],
  minimax: ["mini-max", "speech", "music", "abab", "minimaxm", "minimaxmusic", "minimaxspeech", "海螺音乐"],
  stepfun: ["step", "step-audio", "stepaudio", "stepvideo", "step1x", "阶跃星辰", "阶跃"],
  suno: ["chirp", "sunoai"],
  coqui: ["xtts", "coqui-tts"],
  assemblyai: ["universal-2", "universal-3-pro"],
  stability: ["stable-diffusion", "stablediffusion", "stable-audio", "stable-video", "stable-image", "stable-cascade", "stabilityai", "sdxl", "sd", "svd"],
  dalle: ["dall-e"],
  flux: ["black-forest-labs", "blackforestlabs", "fluxkontext", "fluxschnell", "fluxdev"],

  // 平台专用模型和供应商 ID；带路径时仍优先识别末段模型。
  opencode: ["open-code", "big-pickle", "omen-alpha", "crouton-alpha", "seaglass-alpha", "cat-jam-free", "space-bunny-free"],
  openrouter: ["open-router", "auto-router", "free-models-router"],
  bedrock: ["amazon-bedrock", "aws-bedrock"],
  vertexai: ["vertex-ai", "google-vertex", "google-cloud-vertex"],
  githubcopilot: ["github-copilot"],
  workersai: ["cloudflare-workers-ai", "workers-ai"],
  azureai: ["azure-ai", "azure-cognitive-services"],
  siliconcloud: ["siliconflow", "silicon-flow", "硅基流动", "硅基云"],
  bailian: ["dashscope", "dash-scope", "阿里云百炼", "百炼"],
  volcengine: ["volc-engine", "火山引擎", "火山方舟", "火山引擎方舟"],
  zhipu: ["zhipuai", "zhipu-ai", "智谱开放平台"],
  modelscope: ["model-scope", "魔搭", "魔搭社区"],
  huggingface: ["hugging-face"],
  together: ["togetherai", "together-ai"],
  wavespeed: ["wavespeedai", "wave-speed"],
  ionet: ["io-net"],
  ai302: ["302ai", "302-ai"],
  xai: ["x-ai"],
};

const modelNames = [...icons.keys()].map(name => ({ prefix: name, brand: name }));
if (!icons.has("happywan")) modelNames.push({ prefix: "happywan", brand: "alibaba" });
modelNames.push({ prefix: "happy-wan", brand: icons.has("happywan") ? "happywan" : "alibaba" });
for (const [brand, names] of Object.entries(aliases)) {
  for (const prefix of names) modelNames.unshift({ prefix, brand });
}
modelNames.sort((left, right) => right.prefix.length - left.prefix.length);

export function getModelIcon(model: string) {
  // ACT: 无法凭任意名称可靠识别品牌；优先模型路径末段，未匹配再尝试服务商，最终使用通用图标。
  // 兼容「供应商: 模型」展示名，保留 :free、:0 等版本后缀。
  const segments = model.normalize("NFKC").toLowerCase().split(/\/|:\s+/).reverse();
  for (const segment of segments) {
    const name = segment.trim()
      .replace(/^(?:global|us|eu|au|jp|apac|ca|in)(?:\.|\s+)/, "")
      .replace(/[_.\s(【-]+/g, "-");
    // 连写版本必须以数字开头（如 PixVerseV7），避免把普通单词当作家族前缀。
    const match = modelNames.find(({ prefix }) => name.startsWith(prefix)
      && /^(?:$|[-:@]|v?\d)/.test(name.slice(prefix.length)));
    const icon = match && icons.get(match.brand);
    if (icon) return icon;
  }
  return fallbackIcon;
}
