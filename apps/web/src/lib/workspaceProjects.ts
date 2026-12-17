import { tenantProvider } from "@/pages/multiTenant/modules";
import { beforeMemberAction } from "./memberActions";
import client from "./workspaceClient";

// 多租户下项目登记在服务端：项目编号就是文件操作使用的目录参数，页面拿不到也不需要实际路径。这些接口只在多租户模式可用。
export type WorkspaceProject = { id: string; name: string; createdAt: number; updatedAt: number };

function projectBase() {
  const base = tenantProvider("workspace.projects")?.entry.memberBase;
  if (!base) throw new Error("成员工作区暂不可用");
  return base;
}

export async function listProjects(signal?: AbortSignal) {
  const { data } = await client.get<{ data: WorkspaceProject[] }>("/list", { baseURL: projectBase(), signal });
  return data.data;
}

// 新建项目：服务端把文件夹建在本人目录下，name 被占用时自动加编号（“未命名项目 2”），返回实际用的名称。
export async function createProject(name?: string) {
  await beforeMemberAction("project.create", "create");
  const { data } = await client.post<{ data: WorkspaceProject }>("/create", name === undefined ? {} : { name }, { baseURL: projectBase() });
  return data.data;
}

// 改名连服务端的文件夹一起改：同名、项目里还有正在进行的生成或对话时会被拒绝。
export async function renameProject(id: string, name: string) {
  await client.post("/rename", { id, name }, { baseURL: projectBase() });
}

// 删除是移入回收站：项目从本人列表里消失，文件保留，管理员可以恢复。
export async function removeProject(id: string) {
  await client.post("/remove", { id }, { baseURL: projectBase() });
}

// 多租户下克隆直接生成一个新项目，不需要先选上级目录。
export async function cloneAsProject(project: { url: string; name: string }, signal?: AbortSignal) {
  await beforeMemberAction("project.create", "clone", undefined, signal);
  const { data } = await client.post<{ data: { directory: string; name?: string } }>("/clone", project, { baseURL: "/api/workspaces", signal });
  return data.data;
}
