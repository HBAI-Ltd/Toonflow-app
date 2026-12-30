import { bodyShell, cabin, bench, drivingControls, doorsAndMirrors, glazing, quadFaces } from "./everydayPassengerVehicleBatchOne";
import { box, cylinder, strut, surface, transportColors, type TransportDefinition } from "./parts";

export const everydayPassengerVehicleBatchSeven: TransportDefinition[] = [
  { name: "高舱隔室对坐布局专用城市出租汽车", theme: "现代", tags: ["汽车", "影视", "生活常见", "专用高舱城市出租汽车", "独立司机隔室与对坐五人客舱", "后铰长侧门与低位上下车踏步"], create: () => {
    const color = "#7f9295", parts = bodyShell({ front: -2.3, rear: 2.3, cowl: -0.85, width: 1.9, bottom: 0.25, radius: 0.34, axles: [-1.4, 1.45], track: 1.62, tire: 0.23, belt: 1.13, frontTop: 1.06, floorY: 0.29, floorZ: 0.2, floorLength: 1.9, color }, "高舱专用出租车的独立长前置机舱盖");
    cabin(parts, { belt: 1.13, roofY: 1.89, sideX: 0.875, roofX: 0.76, posts: [[-0.85, -0.55], [0.1, 0.1], [1.5, 1.5], [2.15, 1.75]], color, sillStart: -0.85, sillEnd: 2.15 });
    parts.push(box("司机和前侧行李区抬高但连接低地板的前平台", [0, 0.44, -0.65], [1.15, 0.18, 1.1], transportColors.dark), box("后车桥上方与低脚部地板分开的后排座位平台", [0, 0.49, 1.61], [1.27, 0.18, 1.02], transportColors.dark), box("低位客舱地板到高座位平台的实体过渡台阶", [0, 0.38, 1.075], [1.27, 0.1, 0.15], transportColors.dark), box("纵梁实际支承后座平台的短承重横架", [0, 0.365, 2.0], [1.27, 0.18, 0.14], transportColors.dark), box("近直立尾门玻璃下方闭合金属横框", [0, 1.13, 2.21], [1.78, 0.075, 0.12], color), box("尾部行李门外开把手", [0, 0.98, 2.321], [0.25, 0.045, 0.035], transportColors.trim), surface("司机与客舱之间从地板接到腰线的完整下隔墙", "#52686d", [[-0.91, 0.37, -0.05], [0.91, 0.37, -0.05], [0.87, 1.13, -0.05], [-0.87, 1.13, -0.05]], quadFaces), box("侧围承托下隔墙与后向座椅的实际横向加强梁", [0, 0.61, -0.05], [1.84, 0.07, 0.08], "#52686d"), glazing("完全分隔司机室与后客舱的透明上隔屏", [[-0.86, 1.13, -0.05], [0.86, 1.13, -0.05], [0.75, 1.855, -0.05], [-0.75, 1.855, -0.05]]), box("隔舱透明屏上缘实际接入顶侧梁的横框", [0, 1.855, -0.05], [1.56, 0.04, 0.045], "#52686d"), box("独立司机座垫", [-0.36, 0.66, -0.4], [0.5, 0.14, 0.46], "#465e67"), box("司机座位实际落在高前平台上的底架", [-0.36, 0.575, -0.4], [0.34, 0.13, 0.32], transportColors.dark), box("与司机座垫接合的独立靠背", [-0.36, 0.93, -0.2], [0.49, 0.52, 0.11], "#465e67"), box("司机座靠背上方实际叠合的头枕", [-0.36, 1.27, -0.2], [0.27, 0.18, 0.12], "#465e67"), box("司机旁为行李预留的固定承托台", [0.32, 0.585, -0.45], [0.5, 0.12, 0.6], "#52686d"), box("由车顶实际承托的专用出租标识灯壳", [0, 1.94, -0.2], [0.48, 0.08, 0.18], "#d4c792"));
    for (const side of [-1, 1]) {
      parts.push(strut("把上下隔屏边沿真正接到车顶侧梁的支柱", [side * 0.87, 1.13, -0.05], [side * 0.765, 1.855, -0.05], 0.045, "#52686d"), box("朝向后客舱并固定于隔墙的独立反向座垫", [side * 0.42, 0.61, 0.265], [0.42, 0.14, 0.48], "#465e67"), box("反向座位与隔墙叠合的独立靠背", [side * 0.42, 0.88, 0.015], [0.42, 0.5, 0.12], "#465e67"), box("反向座位与靠背真实相叠的头枕", [side * 0.42, 1.2, 0.015], [0.25, 0.18, 0.12], "#465e67"), strut("隔墙加强梁真实承托反向座垫的悬臂", [side * 0.42, 0.6, -0.05], [side * 0.42, 0.6, 0.1], 0.08), box("后客舱长侧门下方与门槛真实连接的低踏步", [side * 0.88, 0.3, 0.62], [0.2, 0.06, 1.25], transportColors.dark), strut("低客舱入口侧门的独立前端门缝", [side * 0.952, 0.3, 0.1], [side * 0.952, 1.13, 0.1], 0.014));
      for (const y of [0.88, 1.08]) parts.push(cylinder("长后侧门后铰链真实接到高位后侧围的轴节", [side * 0.955, y, 1.5], [0.035, 0.12, 0.035], transportColors.dark));
    }
    bench(parts, 1.45, 0.68, 0.58, 1.27);
    drivingControls(parts, -1.0, 0.99, 1.84, -0.36);
    doorsAndMirrors(parts, 1.9, 1.13, [-0.08, 0.3], -0.77);
    return parts;
  } },
];
