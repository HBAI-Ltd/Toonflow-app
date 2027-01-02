import axios from "axios";
import type { AxiosRequestConfig } from "axios";
import type { RuntimeErrorId } from "@toonflow/contracts";
import { recordLastApiError, toApiError, type ApiError } from "@/lib/apiError";

type HttpRequestConfig = Pick<AxiosRequestConfig, "data" | "headers" | "params" | "signal" | "timeout"> & {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
};
type HttpResponse<T> = { code: number; data: T; message?: string; errorId?: RuntimeErrorId };

export default async function http<T>(config: HttpRequestConfig): Promise<T> {
  if (!/^\/api\/[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)*$/.test(config.url)) throw new Error("请求必须使用本地接口路径");
  try {
    const { data } = await axios.request<HttpResponse<T>>({
      timeout: 25000,
      ...config,
      headers: { ...config.headers, "x-toonflow-workspace": "1" },
    });
    if (!data || typeof data.code !== "number") {
      const invalid = new Error("接口响应格式不正确") as ApiError;
      invalid.errorId = "runtime.localServerUnavailable";
      recordLastApiError(invalid);
      throw invalid;
    }
    if (data.code !== 200) {
      const error = toApiError({ response: { status: data.code, data: { message: data.message, errorId: data.errorId, data: data.data } } });
      recordLastApiError(error);
      throw error;
    }
    return data.data;
  } catch (error) {
    if (axios.isCancel(error)) throw error;
    if (error instanceof Error && (error as ApiError).errorId) throw error;
    if (!axios.isAxiosError<{ message?: unknown; errorId?: RuntimeErrorId }>(error)) {
      const apiError = toApiError(error);
      recordLastApiError(apiError);
      throw apiError;
    }
    const data = error.response?.data;
    const apiError = toApiError(error, {
      serverMessage: typeof data?.message === "string" && data.message ? data.message : undefined,
      serverErrorId: data?.errorId,
    });
    recordLastApiError(apiError);
    throw apiError;
  }
}