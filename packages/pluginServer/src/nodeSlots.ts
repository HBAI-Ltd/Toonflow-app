import { z } from "zod";

const slot = z.enum(["top", "bottom"]);
const name = z.string().max(96).regex(/^[a-z][a-zA-Z0-9]*$/);
const registration = z.strictObject({
  id: name,
  targets: z.array(name).min(1).transform(targets => [...new Set(targets)]),
  slot,
  index: z.int().nonnegative().optional(),
});

// 只校验声明结构。目标插件可稍后安装，实际能否挂载由当前画布的启用列表决定。
export const nodeSlotMetadataSchema = z.object({
  slotOnly: z.boolean().optional(),
  slotButtons: z.array(registration)
    .refine(buttons => new Set(buttons.map(button => button.id)).size === buttons.length, "同一插件的槽位按钮 ID 不能重复")
    .optional(),
  supportedSlots: z.array(slot).max(2)
    .refine(slots => new Set(slots).size === slots.length, "节点支持的槽位不能重复")
    .optional(),
}).refine(metadata => !metadata.slotOnly || !!metadata.slotButtons?.length, "纯按钮插件至少需要声明一个槽位按钮")
  .refine(metadata => !metadata.slotOnly || !metadata.supportedSlots?.length, "纯按钮插件不能提供挂载槽位");

export type NodeSlotRegistration = z.infer<typeof registration>;
export type NodeSlotMetadata = z.infer<typeof nodeSlotMetadataSchema>;
