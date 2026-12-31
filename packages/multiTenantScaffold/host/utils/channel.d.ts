import type { AuthenticatedOptions, RequestOptions, ProviderSources, Vendor, VendorKind } from "./channel/types";
import type { MediaEstimateParams, ModelPriceData } from "@toonflow/contracts/channel";

export type LoginParams = { userName: string; password: string; captcha: string; originalCaptcha: string };

export type { MediaEstimateParams, ModelPriceData };

export function getChannel(): {
  getCaptcha(options?: RequestOptions): Promise<{ svg: string; captcha: string }>;
  login(params: LoginParams, options?: RequestOptions): Promise<{ token: string; info: { userName: string; phone: string } }>;
  getWebCaptcha(options?: RequestOptions): Promise<{ svg: string; captcha: string }>;
  loginWeb(params: LoginParams, options?: RequestOptions): Promise<{ token: string }>;
  getProviderSource(options: AuthenticatedOptions): Promise<ProviderSources>;
  getModelPrice(params: { type: "all" }, options: AuthenticatedOptions): Promise<ModelPriceData[]>;
  getMediaEstimate?(params: MediaEstimateParams, options: AuthenticatedOptions): Promise<number | undefined>;
  getVendors(kind: VendorKind, options?: RequestOptions): Promise<Vendor[]>;
};
