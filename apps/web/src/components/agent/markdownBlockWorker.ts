import { appendMarkdownBlocks, createMarkdownBlockState, type MarkdownBlockState } from "./markdownBlockSegments";

type AppendMessage = { type: "append"; id: string; generation: number; delta: string; done: boolean };
type ResetMessage = { type: "reset"; id: string; generation: number };
type WorkerMessage = AppendMessage | ResetMessage;

const states = new Map<string, MarkdownBlockState>();

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const message = event.data;
  if (message.type === "reset") {
    states.delete(message.id);
    return;
  }
  const state = states.get(message.id) ?? createMarkdownBlockState();
  states.set(message.id, state);
  const result = appendMarkdownBlocks(state, message.delta, message.done);
  self.postMessage({ id: message.id, generation: message.generation, ...result });
  if (message.done) states.delete(message.id);
};

export {};
