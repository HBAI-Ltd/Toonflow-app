import type { AuthenticatedOptions, RequestOptions, ProviderSources, Vendor, VendorKind } from "./channel/types";

export type LoginParams = { userName: string; password: string; captcha: string; originalCaptcha: string };

export function getChannel(): {
  getCaptcha(options?: RequestOptions): Promise<{ svg: string; captcha: string }>;
  login(params: LoginParams, options?: RequestOptions): Promise<{ token: string; info: { userName: string; phone: string } }>;
  getProviderSource(options: AuthenticatedOptions): Promise<ProviderSources>;
  getVendors(kind: VendorKind, options?: RequestOptions): Promise<Vendor[]>;
};
