import * as assets from "@/utils/assets";
import * as browser from "@/utils/browser";
import * as canvasImport from "@/utils/canvasImport";
import * as singleAgent from "@/utils/singleAgent";
import * as desktop from "@/utils/desktop";
import * as providerDebug from "@/utils/media/debug";
import * as mediaGeneration from "@/utils/media/generation";
import * as mediaSchemas from "@/utils/media/schemas";
import * as mediaTasks from "@/utils/media/tasks";
import * as mediaProvider from "@/utils/media/provider";
import * as builtinProvider from "@/utils/media/builtin";
import * as mediaBilling from "@/utils/media/billing";
import * as mediaPreview from "@/utils/media/preview";
import { processWorkspaceMedia } from "@/utils/media/processing";
import { editWorkspaceVideo } from "@/utils/media/video";
import * as mediaThumbnail from "@/utils/media/thumbnail";
import * as fileHttp from "@/utils/fileHttp";
import * as ffmpeg from "@/utils/ffmpeg";
import * as localModels from "@/utils/localModel";
import * as localModelInference from "@/utils/localModel/inference";
import { processWorkspaceAudio } from "@/utils/localModel/audio/separation";
import { processWorkspaceImage } from "@/utils/localModel/image/upscale";
import { withModelFile } from "@/utils/localModel/workspace";
import { previewSourceFrame, previewSubtitleFrame, processWorkspaceVideo } from "@/utils/localModel/video/processing";
import * as pluginInstall from "@/utils/plugins/install";
import * as pluginDB from "@/utils/plugins/pluginDBAccess";
import * as pluginDevelopment from "@/utils/plugins/development";
import conf, { cleanNodeMenuSettings, removeLegacySettings, settingsRevision } from "@/utils/conf";
import * as ai from "@/utils/ai";
import * as plugins from "@/utils/plugins/tools";
import * as nodePlugins from "@/utils/plugins/nodes";
import * as panelPlugins from "@/utils/plugins/panels";
import * as extPlugins from "@/utils/plugins/ext";
import * as agent from "@/agent";
import * as canvas from "@/agent/bridge/canvas";
import * as question from "@/agent/bridge/question";
import * as workspace from "@/utils/workspace";
import * as workspaceFile from "@/utils/workspace/files";
import * as workspaceDownload from "@/utils/workspace/download";
import * as workspaceArchive from "@/utils/workspace/archive";
import * as chatImages from "@/utils/workspace/chatImages";
import * as skillFile from "@/utils/skills/files";
import * as mcpControl from "@/utils/mcp/control";
import * as mcpRuntime from "@/utils/mcp/runtime";
import * as mcpServers from "@/utils/mcp/servers";
import * as mcpDxt from "@/utils/mcp/dxt";
import * as mobileLink from "@/utils/mobileLink";
import * as teams from "@/utils/teams";
import * as a2aSettings from "@/agent/a2a/settings";
import * as personalization from "@/utils/personalization";
import * as mentionFiles from "@/agent/mentionFiles";
import * as channel from "@/utils/channel";
import * as multiTenant from "@/utils/multiTenant";
import * as storage from "@/utils/storage";
import * as storageSettings from "@/utils/storage/settings";
import * as databaseSettings from "@/utils/database/settings";
import * as pluginServer from "@/utils/pluginServer";
import * as collab from "@/utils/collab";
import * as pageEvents from "@/utils/pageEvents";

export default {
  assets,
  browser,
  canvasImport,
  singleAgent,
  desktop,
  providerDebug,
  mediaGeneration,
  mediaSchemas,
  mediaTasks,
  mediaProvider,
  builtinProvider,
  mediaBilling,
  mediaPreview,
  editWorkspaceVideo,
  processWorkspaceMedia,
  mediaThumbnail,
  fileHttp,
  ffmpeg,
  localModels,
  localModelInference,
  processWorkspaceAudio,
  processWorkspaceImage,
  processWorkspaceVideo,
  withModelFile,
  previewSourceFrame,
  previewSubtitleFrame,
  pluginInstall,
  pluginDB,
  pluginDevelopment,
  conf,
  cleanNodeMenuSettings,
  removeLegacySettings,
  settingsRevision,
  ai,
  plugins,
  nodePlugins,
  panelPlugins,
  extPlugins,
  agent,
  canvas,
  question,
  workspace,
  workspaceFile,
  workspaceDownload,
  workspaceArchive,
  chatImages,
  skillFile,
  mcpControl,
  mcpRuntime,
  mcpServers,
  mcpDxt,
  mobileLink,
  teams,
  a2aSettings,
  personalization,
  mentionFiles,
  channel,
  multiTenant,
  storage,
  storageSettings,
  databaseSettings,
  pluginServer,
  collab,
  pageEvents,
};
