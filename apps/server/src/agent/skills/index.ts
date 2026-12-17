import { t } from "@/lib/i18n";
import { existsSync, isStoragePath, localCopy, mkdir, readFile, realpath, stat } from "@toonflow/file";
import { basename, dirname, join, relative, sep } from "node:path";
import { loadSkills, parseFrontmatter } from "@earendil-works/pi-coding-agent";
import type { SkillContext, SkillLocation, SkillScope } from "@toonflow/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { directory, isEnabled } from "@/utils/skills/files";
import { isEnabled as isMultiTenantEnabled } from "@/utils/multiTenant/mode";
import { agentDirectory, isWithin, lockWorkspaceFiles, resolveWorkspacePath, writeProjectFile } from "@/utils/workspace/files";

export async function loadAgentSkills(cwd: string, scope?: SkillScope) {
  if (scope !== undefined && scope !== "workspace" && scope !== "global") throw new Error("技能范围无效");
  const projectSkills = join(cwd, "skill");
  // SDK 的扫描只认本机磁盘：项目在文件存储里时先把 skill/ 复制到本机临时目录扫描，再把路径换回存储里的位置。
  const stored = scope !== "global" && isStoragePath(projectSkills)
    && await stat(projectSkills).then(info => info.isDirectory(), (error: NodeJS.ErrnoException) => error.code === "ENOENT" ? false : Promise.reject(error));
  const local = stored ? await localCopy(projectSkills) : undefined;
  try {
    const result = loadSkills({
      cwd,
      agentDir: agentDirectory(cwd),
      includeDefaults: false,
      // 同名技能由工作区优先，列表与运行时共用 SDK 的扫描规则。
      skillPaths: [
        ...(scope !== "global" ? [local?.path ?? projectSkills] : []),
        ...(scope !== "workspace" ? [join(dirname(conf.path), "skills")] : []),
      ].filter(path => !isStoragePath(path) && existsSync(path)),
    });
    if (local) {
      const restore = (path: string) => isWithin(local.path, path) ? join(projectSkills, relative(local.path, path)) : path;
      result.skills = result.skills.map(skill => ({ ...skill, filePath: restore(skill.filePath), baseDir: restore(skill.baseDir) }));
    }
    result.skills = result.skills.filter(skill => !isWithin(directory(), skill.filePath) || isEnabled(skill.name));
    return result;
  } finally { await local?.release(); }
}

export function createSkillContext(cwd: string): SkillContext {
  const skillScope = (filePath: string): SkillScope => isWithin(join(cwd, "skill"), filePath) ? "workspace" : "global";

  async function locate(request: SkillLocation, create = false) {
    const scope = create ? request.scope ?? "workspace" : request.scope;
    const skill = (await loadAgentSkills(cwd, scope)).skills.find(skill => skill.name === request.name);
    if (!skill && !create) throw new Error(t`技能不存在：${request.name}`);
    if (!skill && (request.name.length > 64 || !/^[a-z][a-zA-Z0-9]*$/.test(request.name))) throw new Error("新技能名称必须为不超过 64 字符的小驼峰");
    const targetScope = scope ?? skillScope(skill!.filePath);
    const root = await realpath(targetScope === "workspace" ? cwd : dirname(conf.path));
    const { path: scopeDirectory } = await resolveWorkspacePath(root, targetScope === "workspace" ? "skill" : "skills", true);
    const baseDirectory = skill?.baseDir ?? join(scopeDirectory, request.name);
    if (!isWithin(scopeDirectory, baseDirectory)) throw new Error("技能目录超出指定范围");
    const { path: skillDirectory } = await resolveWorkspacePath(scopeDirectory, relative(scopeDirectory, baseDirectory), true);
    const path = request.path ?? (skill ? basename(skill.filePath) : "SKILL.md");
    const { path: target } = await resolveWorkspacePath(skillDirectory, path, true);
    const filePath = relative(skillDirectory, target).split(sep).join("/");
    if (!skill && filePath !== "SKILL.md") throw new Error("请先创建技能的 SKILL.md，再添加参考资料");
    return { name: request.name, scope: targetScope, path: filePath, target, manifest: basename(target).toLowerCase() === "skill.md" || target === skill?.filePath };
  }

  async function write(request: SkillLocation & { content: string }, create: boolean, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { target, manifest, ...document } = await locate(request, create);
    // 多租户下全局技能是平台公共配置，由管理员统一维护；对话里只能新建或修改当前项目里的技能。
    if (isMultiTenantEnabled() && document.scope === "global") throw new Error("全局技能由管理员统一维护，不能在对话中修改");
    if (manifest) {
      const { frontmatter } = parseFrontmatter(request.content);
      if (frontmatter.name !== request.name || typeof frontmatter.description !== "string" || !frontmatter.description.trim()) {
        throw new Error("SKILL.md 必须包含匹配的 name 和非空 description");
      }
    }
    const release = lockWorkspaceFiles([target]);
    try {
      if (!create && !(await stat(target)).isFile()) throw new Error("只能修改已有的普通文件");
      signal?.throwIfAborted();
      if (create) await mkdir(dirname(target), { recursive: true });
      signal?.throwIfAborted();
      await writeProjectFile(target, request.content, create);
      return document;
    } finally { release(); }
  }

  return {
    list: async scope => (await loadAgentSkills(cwd, scope)).skills.map(({ name, description, filePath, disableModelInvocation }) => ({
      name, description, filePath, disableModelInvocation, scope: skillScope(filePath),
    })),
    async read(request, signal) {
      signal?.throwIfAborted();
      const { target, manifest, ...document } = await locate(request);
      if (!(await stat(target)).isFile()) throw new Error("只能读取普通文件");
      return { ...document, content: await readFile(target, { encoding: "utf8", signal }) };
    },
    create: (request, signal) => write(request, true, signal),
    update: (request, signal) => write(request, false, signal),
  };
}
