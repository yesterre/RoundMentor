import type {
  AuthTokenResponse,
  InterviewMode,
  InterviewReport,
  InterviewSessionSnapshot,
  InterviewSessionSummary,
  StartInterviewResponse,
  UserPublic,
} from "./types";

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000/api";

export const HEALTH_URL = API_BASE_URL.replace(/\/api$/, "/health");

export class ApiError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message);
    this.name = "ApiError";
  }
}

function absoluteApiBase(): string {
  if (/^https?:\/\//i.test(API_BASE_URL)) {
    return API_BASE_URL;
  }
  return new URL(API_BASE_URL, window.location.origin).toString().replace(/\/$/, "");
}

export function websocketUrl(sessionId: string, token?: string): string {
  const wsBase = absoluteApiBase().replace(/^http:/, "ws:").replace(/^https:/, "wss:");
  const jwt = token?.trim();
  const suffix = jwt ? `?token=${encodeURIComponent(jwt)}` : "";
  return `${wsBase}/ws/interview/${sessionId}${suffix}`;
}

async function request(url: string, options?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, options);
  } catch {
    throw new ApiError("网络连接异常，请检查网络后重试。", null);
  }
}

async function parseJson<T>(response: Response): Promise<T> {
  const payload: (T & { detail?: unknown; message?: unknown }) | null = await response
    .json()
    .catch(() => null);
  if (!response.ok) {
    const detail = payload?.detail ?? payload?.message;
    const fallback =
      response.status >= 500
        ? `服务暂时不可用（HTTP ${response.status}），请稍后重试。`
        : `请求失败（HTTP ${response.status}）。`;
    const message =
      response.status === 413
        ? "上传请求超出服务端大小限制，请选择更小的简历。"
        : formatApiError(detail) || fallback;
    throw new ApiError(message, response.status);
  }
  if (payload === null) {
    throw new ApiError("服务返回了无法读取的响应，请稍后重试。", response.status);
  }
  return payload;
}

function formatApiError(detail: unknown): string {
  if (Array.isArray(detail)) {
    return detail
      .map((item: unknown) =>
        item && typeof item === "object" && "msg" in item && typeof item.msg === "string"
          ? item.msg
          : "",
      )
      .filter(Boolean)
      .join("；");
  }
  if (typeof detail !== "string") {
    return "";
  }
  const map: Record<string, string> = {
    "Authentication required.": "请先登录后再继续操作。",
    "Invalid authentication token.": "登录状态无效，请重新登录。",
    "Authentication token has expired.": "登录已过期，请重新登录。",
    "User not found or inactive.": "账号不存在或已被停用。",
    "Invalid username or password.": "用户名或密码错误。",
    "Username already exists.": "用户名已存在。",
    "Session access denied": "当前账号无权访问这个面试会话。",
  };
  return map[detail] ?? detail;
}

function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
  };
}

export async function checkHealth(): Promise<{ status: string; model?: string; debug?: boolean }> {
  const response = await request(HEALTH_URL);
  return parseJson(response);
}

export async function register(input: {
  username: string;
  password: string;
  displayName: string;
}): Promise<AuthTokenResponse> {
  const response = await request(`${API_BASE_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: input.username,
      password: input.password,
      display_name: input.displayName,
    }),
  });
  return parseJson(response);
}

export async function login(input: {
  username: string;
  password: string;
}): Promise<AuthTokenResponse> {
  const response = await request(`${API_BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: input.username,
      password: input.password,
    }),
  });
  return parseJson(response);
}

export async function getMe(token: string): Promise<UserPublic> {
  const response = await request(`${API_BASE_URL}/auth/me`, {
    headers: authHeaders(token),
  });
  return parseJson(response);
}

export async function listInterviewSessions(token: string, signal?: AbortSignal): Promise<InterviewSessionSummary[]> {
  const response = await request(`${API_BASE_URL}/interview/sessions`, {
    headers: authHeaders(token),
    signal,
  });
  const payload = await parseJson<{ items: InterviewSessionSummary[] }>(response);
  return payload.items;
}

export async function getInterviewSession(
  token: string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<InterviewSessionSnapshot> {
  const response = await request(`${API_BASE_URL}/interview/session/${encodeURIComponent(sessionId)}`, {
    headers: authHeaders(token),
    signal,
  });
  return parseJson(response);
}

export async function getInterviewReport(
  token: string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<InterviewReport> {
  const response = await request(`${API_BASE_URL}/interview/report/${sessionId}`, {
    headers: authHeaders(token),
    signal,
  });
  return parseJson(response);
}

export async function exportInterviewReport(
  token: string,
  sessionId: string,
  format: "markdown" | "pdf" | "html",
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await request(
    `${API_BASE_URL}/interview/report/${sessionId}/export?format=${encodeURIComponent(format)}`,
    {
      headers: authHeaders(token),
      signal,
    },
  );
  if (!response.ok) {
    await parseJson(response);
  }
  return response.blob();
}

export async function startInterview(input: {
  jdText: string;
  maxFollowUps: number;
  mode: InterviewMode;
  token: string;
  resumeFile?: File | null;
}): Promise<StartInterviewResponse> {
  if (input.resumeFile) {
    const form = new FormData();
    form.append("jd_text", input.jdText);
    form.append("resume_file", input.resumeFile);
    form.append("max_follow_ups", String(input.maxFollowUps));
    form.append("mode", input.mode);
    const response = await request(`${API_BASE_URL}/interview/start-with-resume`, {
      method: "POST",
      headers: authHeaders(input.token),
      body: form,
    });
    return parseJson(response);
  }

  const response = await request(`${API_BASE_URL}/interview/start`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(input.token),
    },
    body: JSON.stringify({
      jd_text: input.jdText,
      max_follow_ups: input.maxFollowUps,
      mode: input.mode,
    }),
  });
  return parseJson(response);
}
