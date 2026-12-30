import type { AuthenticatedOptions, RequestOptions, ProviderSources, Vendor, VendorKind } from "./channel/types";
import type { ModelPriceData } from "@toonflow/contracts/channel";

export type LoginParams = { userName: string; password: string; captcha: string; originalCaptcha: string };

export type { ModelPriceData };

export function getChannel(): {
  getCaptcha(options?: RequestOptions): Promise<{ svg: string; captcha: string }>;
  login(params: LoginParams, options?: RequestOptions): Promise<{ token: string; info: { userName: string; phone: string } }>;
  getWebCaptcha(options?: RequestOptions): Promise<{ svg: string; captcha: string }>;
  loginWeb(params: LoginParams, options?: RequestOptions): Promise<{ token: string }>;
  getProviderSource(options: AuthenticatedOptions): Promise<ProviderSources>;
  getModelPrice(params: { type: "all" }, options: AuthenticatedOptions): Promise<ModelPriceData[]>;
  getVendors(kind: VendorKind, options?: RequestOptions): Promise<Vendor[]>;
};
