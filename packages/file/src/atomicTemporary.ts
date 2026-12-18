// 仅匹配原子写入生成的 UUID v4 名称。浏览器打包和服务端读目录时都排除崩溃后留下的快照。
export function isAtomicTemporary(name: string) {
  return /^\.write-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i.test(name);
}
