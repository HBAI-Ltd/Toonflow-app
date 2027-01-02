import type { MaybeRefOrGetter } from "vue";
import type { Screenplay } from "@toonflow/screenplay";
import useWorkspaceDocument from "@/lib/workspaceDocument";

export const screenplayFileName = "screenplay.json";
export const screenplayMarker = "toonflowScreenplay";
export const screenplayVersion = 1;

export function createScreenplay(projectName = ""): Screenplay {
  return {
    projectName,
    manuscript: "",
    style: "balanced",
    episodes: [],
    episodeScripts: [],
    pipelineArtifacts: {},
    updatedAt: Date.now(),
  };
}

export default function useScreenplayDocument(directory?: MaybeRefOrGetter<string | undefined>) {
  return useWorkspaceDocument<Screenplay>({
    file: screenplayFileName,
    marker: screenplayMarker,
    version: screenplayVersion,
    create: () => createScreenplay(),
  }, { directory });
}