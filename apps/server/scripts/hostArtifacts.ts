import { tenantWebFile } from "@toonflow/multi-tenant-scaffold/extension";

// 只有基础协议从固定文件引导。所有可安装功能由 installed.json 决定。
export const hostExtensions = ["creation", "agent", "execution", "dbDriver", "fileDriver"];
export const serverEntries = [...hostExtensions, "identity"];
export const hostArtifacts = [...serverEntries.map(name => name + ".server.umd.cjs"), tenantWebFile("adminShell"), tenantWebFile("memberShell")];
