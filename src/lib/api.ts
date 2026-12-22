export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const NETWORK_ERROR = "Could not reach the SafetyNet server. Check your internet connection and try again.";

export const SIGNED_OUT = "sn:signed-out";

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("content-type")) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, NETWORK_ERROR);
  }
  const data = await res.json().catch(() => ({}));
  // The session ended (expired, or signed out by an administrator): go back to Sign In.
  if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event(SIGNED_OUT));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status}).`);
  return data as T;
}

/** master = software owner; admin = organisation administrator; user = organisation employee. */
export type Role = "master" | "admin" | "user";
export interface User { id: string; email: string; name: string; picture: string | null; role: Role; org_id: string | null; org_name: string | null; org_logo?: string | null }

export interface EventRow {
  id: string;
  source: "camera" | "image" | "video";
  required_ppe: string[];
  missing_ppe: string[];
  people_total: number;
  people_red: number;
  image_url: string | null;
  alert_siren?: number | null;
  alert_email?: "off" | "pending" | "sent" | "failed" | null;
  alert_email_error?: string | null;
  reviewed: number;
  false_alarm?: number;
  false_alarm_at?: string | null;
  false_alarm_by_name?: string | null;
  sent_to_training: number;
  created_at: string;
  user_name: string;
  user_email: string;
  camera_name: string | null;
  camera_location: string | null;
  department_name: string | null;
}
