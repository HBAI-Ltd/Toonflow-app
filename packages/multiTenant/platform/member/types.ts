// 平台设置模块给会话接口的内容，页面按这里的形状使用。
// 站点的名称、标识、公告与登录页图片：名称和图片地址留空表示使用默认值，公告只在登录后下发。
export type SiteInfo = { name: string; logoUrl: string; announcement: string; loginImageUrl: string };
// 创作端维护：开启时成员只能看到维护页，message 是管理员写的说明（可为空）。
export type Maintenance = { enabled: boolean; message: string; endsAt: number };
export type PlatformSession = { site: SiteInfo; maintenance: Maintenance };
