import * as file from "@toonflow/file";
import * as scaffold from "@toonflow/multi-tenant-scaffold";
import * as zod from "zod";
import * as i18n from "@/lib/i18n";
import * as drivers from "@/utils/drivers";
import * as workspace from "@/utils/workspace/projects";
import * as database from "@/utils/database";
import * as databaseSettings from "@/utils/database/settings";
import * as storage from "@/utils/storage";
import { assertAppRequest } from "@/utils/mcp/control";
import conf from "@/utils/conf";
import * as accounts from "./accounts";
import * as control from "./control";
import * as mode from "./mode";
import * as registry from "./registry";

// 这些对象是进程单例。打包时保留外部引用，防止在 UMD 内创建第二份数据库或请求上下文。
export const imports = Object.freeze({
  "@toonflow/file": file,
  "@toonflow/multi-tenant-scaffold": scaffold,
  zod,
  "@/utils/conf": conf,
  "@/lib/i18n": i18n,
  "@/utils/storage": storage,
  "@/utils/database": database,
  "@/utils/database/settings": databaseSettings,
  "@/utils/drivers": drivers,
  "@/utils/mcp/control": { assertAppRequest },
  "@/utils/workspace/projects": workspace,
  "./accounts": accounts,
  "./control": control,
  "./mode": mode,
  "./modules": registry,
  "./registry": registry,
});


// 模块只可通过公开的 SDK 名称取得进程单例。延迟导入避免启动阶段形成循环。
export async function moduleImports(): Promise<Readonly<Record<string, unknown>>> {
  const services = {
    accounts, control, mode, registry,
    "lib/i18n": i18n,
    "lib/middleware": await import("@/lib/middleware"),
    "lib/responseFormat": await import("@/lib/responseFormat"),
    "agent/runtime/sessions": await import("@/agent/runtime/sessions"),
    "utils/conf": conf,
    "utils/storage": storage,
    "utils/drivers": drivers,
    "utils/mcp/control": { assertAppRequest },
    "utils/workspace/projects": workspace,
    "utils/workspace/archive": await import("@/utils/workspace/archive"),
    "utils/fileHttp": await import("@/utils/fileHttp"),
    "utils/channel": await import("@/utils/channel"),
    "utils/ai/assistant": await import("@/utils/ai/assistant"),
    "utils/ai/platformModels": await import("@/utils/ai/platformModels"),
    "utils/ai/provider": await import("@/utils/ai/provider"),
    "utils/media/builtin": await import("@/utils/media/builtin"),
    "utils/media/provider": await import("@/utils/media/provider"),
    "utils/media/schemas": await import("@/utils/media/schemas"),
    "utils/media/tasks": await import("@/utils/media/tasks"),
  };
  return Object.freeze({
    "@toonflow/file": file, "@toonflow/multi-tenant-scaffold": scaffold, zod,
    express: await import("express"),
    ...Object.fromEntries(Object.entries(services).map(([key, value]) => ["@toonflow/multi-tenant-scaffold/host/" + key, value])),
  });
}
