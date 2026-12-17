export type RequestOptions = { signal?: AbortSignal };
export type AuthenticatedOptions = RequestOptions & { token: string };
export type ProviderSources = { language: string; media: string };
export type VendorKind = "language" | "media";
export type Vendor = { id: string; name: string; description: string; updateTime: number; version?: string };

export type Sponsor = { id: number; name: string; logoUrl: string; readme: string };
export type HomeAdvertisement = {
  title: string;
  content: string;
  imageUrl: string;
  buttonText: string;
  actionType: "web" | "path" | "settings";
  actionTarget: string;
  endsAt: number | null;
  updatedAt: number;
  appearance?: {
    mode: "text" | "image";
    backgroundColor: string;
    backgroundEndColor?: string;
    textColor: string;
    buttonColor: string;
    buttonTextColor: string;
  };
};
export type HomeAdvertisements = {
  banner: HomeAdvertisement | null;
  banners: HomeAdvertisement[];
  bannerMode: "carousel" | "stack";
  bannerInterval: number;
  sidebar: HomeAdvertisement[];
};
export type ExploreCategory = { id: string; name: string };
export type ExploreProject = {
  id: string;
  title: string;
  coverUrl: string;
  author: { id: string; name: string; avatarUrl?: string };
  likeCount: number;
  collectionCount: number;
};
export type ExploreParams = { cursor?: string; limit: number; categoryId?: string; searchKeyword?: string };
export type ExplorePage = { categories: ExploreCategory[]; list: ExploreProject[]; nextCursor: string | null };
export type ExploreDetail = ExploreProject & { description: string; videoUrl: string; shareUrl: string };
export type ExploreUploadSignatureParams = { kind: "cover" | "video" | "download"; fileName: string };
export type ExploreUploadSignature = { uploadUrl: string; fileKey: string; contentType: string };
export type UploadExploreProjectParams = { title: string; description?: string; coverKey: string; videoKey: string; downloadKey?: string };
export type ExploreSubmission = { id: number; state: 0 };

// 模块可接管的公共内容接口。其他渠道能力不交给页面或模块。
export interface Channel {
  getExploreProjects(params: ExploreParams, options?: RequestOptions): Promise<ExplorePage>;
  getExploreProject(projectId: string, options?: RequestOptions): Promise<ExploreDetail>;
  getExploreProcess(projectId: string, options?: RequestOptions): Promise<unknown>;
  getExploreDownload(projectId: string, options?: RequestOptions): Promise<{ downloadUrl: string }>;
  getExploreUploadSignature(params: ExploreUploadSignatureParams, options: RequestOptions): Promise<ExploreUploadSignature>;
  uploadExploreProject(params: UploadExploreProjectParams, options: RequestOptions): Promise<ExploreSubmission>;
  getSponsorList(options?: RequestOptions): Promise<Sponsor[]>;
  getAdvertisements(options?: RequestOptions): Promise<HomeAdvertisements>;
}
