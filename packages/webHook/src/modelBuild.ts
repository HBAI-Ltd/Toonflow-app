import { fileURLToPath } from "node:url";
import { runnerImport, type Plugin } from "vite";
import type { ModelAsset } from "./modelCatalog";

const dependencies: Record<string, string[]> = { handPose: ["palmDetection"], ppOcrV5Rec: ["ppOcrV5Det"] };

// 浏览器跨域下载要求重定向的每一跳都允许 CORS。GitHub 的 raw 链接直接用最终地址。
function sourcesForBrowser({ id, fileName, sources }: Omit<ModelAsset, "requiredAssetIds">) {
  if (id === "sttn") {
    // 上游只发布了分片，使用允许跨域的 GitHub 镜像逐个下载。
    const github = sources.find(source => source.id === "github")!;
    return [
      { id: "ghProxy", label: "GH-Proxy", url: "https://gh-proxy.org/" + github.url },
      { id: "ghProxyFastly", label: "GH-Proxy Fastly", url: "https://cdn.gh-proxy.org/" + github.url },
    ];
  }
  if (id === "rvmMobileNet") {
    // GitHub Release 不允许跨域，使用与上游 SHA-256 相同的 ONNX 文件。
    const path = `eafish/web-onnx/resolve/576473dca1b5792d8c30753b21325edc4063440b/${fileName}`;
    return [
      { id: "hfMirrorNet", label: "HF-Mirror.net", url: "https://hf-mirror.net/" + path },
      { id: "huggingface", label: "Hugging Face", url: "https://huggingface.co/" + path },
    ];
  }
  return sources.filter(source => !["hfMirror", "ghfast", "ghproxy"].includes(source.id)).map(source => ({
    ...source,
    url: source.url.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/raw\//, "https://raw.githubusercontent.com/$1/"),
  }));
}

export function modelBuild(): Plugin {
  return {
    name: "toonflowBrowserModels",
    apply: "build",
    transform(code, id) {
      // STTN 的线路地址指向第一片，不能作为完整模型的手动下载链接。
      if (id.endsWith("/pluginMarket/localModels.vue")) {
        return code.replace('v-if="!item.remoteAvailable && currentSource(item)', 'v-if="item.id !== \'sttn\' && !item.remoteAvailable && currentSource(item)');
      }
    },
    async config() {
      // 只在构建时读取服务端目录，保留原有的文件版本、大小和 SHA-256，不引入原生运行库。
      const { module } = await runnerImport<{ modelAssets: Omit<ModelAsset, "requiredAssetIds">[] }>("@toonflow/server/modelCatalog", {
        configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), resolve: { tsconfigPaths: true },
      });
      const catalog = module.modelAssets.filter(asset => asset.fileName.endsWith(".onnx")).map(asset => {
        const { id, name, displayName, version, fileName, size, sha256 } = asset;
        const description = id === "sttn" ? "下载时自动合并 6 个分片。手动导入请选择合并后的 sttn.onnx。" : asset.description;
        return { id, name, displayName, description, version, fileName, size, sha256, sources: sourcesForBrowser(asset), requiredAssetIds: dependencies[id] ?? [] };
      });
      return { define: { browserModelCatalog: JSON.stringify(catalog) } };
    },
  };
}
