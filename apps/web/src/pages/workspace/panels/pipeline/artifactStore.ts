import type { PipelineArtifact, TruthInjectionRecord } from "@toonflow/screenplay";
import useScreenplayDocument from "@/lib/screenplayDocument";
import { enqueueWrite, writeQueueKey } from "./writeQueue";

const screenplayFile = "screenplay.json";

export default function createArtifactStore(getDirectory: () => string | undefined) {
  function directory() {
    const value = getDirectory();
    if (!value) throw new Error("请先选择工作目录");
    return value;
  }

  async function mutate(stepKey: string, change: (current: PipelineArtifact | undefined) => PipelineArtifact | undefined, dir = directory()) {
    await enqueueWrite(writeQueueKey(dir, screenplayFile), async () => {
      await useScreenplayDocument(dir).update(document => {
        // 文档来自工作区文件，结构未校验；损坏的 pipelineArtifacts 先归一为对象再写入。
        const artifacts = document.pipelineArtifacts && typeof document.pipelineArtifacts === "object" && !Array.isArray(document.pipelineArtifacts)
          ? document.pipelineArtifacts
          : (document.pipelineArtifacts = {});
        const next = change(artifacts[stepKey]);
        if (next) artifacts[stepKey] = next;
        document.updatedAt = Date.now();
        return document;
      });
    });
  }

  async function readAll() {
    const dir = getDirectory();
    if (!dir) return {} as Record<string, PipelineArtifact>;
    return (await useScreenplayDocument(dir).read()).data.pipelineArtifacts ?? {};
  }

  async function save(stepKey: string, artifact: PipelineArtifact, targetDirectory?: string) {
    await mutate(stepKey, () => artifact, targetDirectory);
  }

  async function confirm(stepKey: string, confirmedAt = Date.now(), expected?: PipelineArtifact) {
    let confirmed = false;
    await mutate(stepKey, current => {
      if (!current?.text.trim()) return current;
      if (expected && (current.at !== expected.at || current.text !== expected.text)) return current;
      confirmed = true;
      return { ...current, confirmedAt, stale: false };
    });
    return confirmed;
  }

  async function markStale(stepKeys: string[], targetDirectory?: string) {
    const dir = targetDirectory ?? directory();
    for (const stepKey of stepKeys) {
      await mutate(stepKey, current => current ? { ...current, stale: true } : current, dir);
    }
  }

  async function appendTruthInjection(stepKey: string, injection: TruthInjectionRecord, by: string, targetDirectory?: string) {
    await mutate(stepKey, current => {
      const base = current ?? {
        stepKey, status: "done" as const, text: "", source: "localRule" as const,
        quick: false, at: Date.now(),
      };
      return {
        ...base,
        truthInjection: [...(base.truthInjection ?? []), { ...injection, at: Date.now(), by }],
      };
    }, targetDirectory);
  }

  async function saveAlternate(stepKey: string, artifact: PipelineArtifact, suffix: string) {
    await mutate(`${stepKey}:${suffix}`, () => artifact);
  }

  async function readAlternates(stepKey: string) {
    const record = await readAll();
    return Object.entries(record)
      .filter(([key]) => key.startsWith(`${stepKey}:`))
      .map(([, artifact]) => artifact);
  }

  return { readAll, save, confirm, markStale, saveAlternate, readAlternates, appendTruthInjection };
}

export type ArtifactStore = ReturnType<typeof createArtifactStore>;