declare module "toonflow:markdown" {
  import type { DefineComponent } from "vue";
  const messageMarkdown: DefineComponent<{ content: string; streaming?: boolean; paused?: boolean; directory?: string; questionMode?: boolean }>;
  export default messageMarkdown;
}
