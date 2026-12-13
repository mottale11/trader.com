import { requireSupabase } from "./supabase";

export class BackendApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "BackendApiError";
  }
}

export const SAFE_REQUEST_ERROR = "We couldn't complete that request. Please try again.";

function toSafeDisplayError(message: string): string {
  const trimmed = message.trim();
  if (
    !trimmed ||
    trimmed.length > 280 ||
    /[\r\n]/.test(trimmed) ||
    /\b(postgres|supabase|pgrst|sql|relation|syntax error|errcode|econn|enotfound|stack|trace)\b/i.test(trimmed)
  ) {
    return SAFE_REQUEST_ERROR;
  }
  return trimmed;
}

export function reportClientError(
  context: string,
  error: unknown,
  safeMessage = SAFE_REQUEST_ERROR,
) {
  console.error(`[Traderprofx] ${context}`, error);
  if (error instanceof BackendApiError && error.message && error.message !== SAFE_REQUEST_ERROR) {
    return error.message;
  }
  return safeMessage;
}

export async function backendRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  let client: ReturnType<typeof requireSupabase>;
  try {
    client = requireSupabase();
  } catch (error) {
    reportClientError("Backend client is unavailable", error);
    throw new BackendApiError(SAFE_REQUEST_ERROR, 0);
  }
  let sessionResult: Awaited<ReturnType<typeof client.auth.getSession>>;
  try {
    sessionResult = await client.auth.getSession();
  } catch (error) {
    reportClientError("Could not read the signed-in session", error);
    throw new BackendApiError(SAFE_REQUEST_ERROR, 0);
  }
  const { data, error } = sessionResult;
  if (error) {
    reportClientError("Could not read the signed-in session", error);
    throw new BackendApiError(SAFE_REQUEST_ERROR, 0);
  }
  if (!data.session?.access_token) {
    throw new BackendApiError("Please sign in to continue.", 401);
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${data.session.access_token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (error) {
    reportClientError(`Request failed (${init.method ?? "GET"} ${path})`, error);
    throw new BackendApiError(SAFE_REQUEST_ERROR, 0);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    reportClientError(`Invalid response (${response.status} ${path})`, error);
    throw new BackendApiError(SAFE_REQUEST_ERROR, response.status);
  }
  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "The request could not be completed.";
    reportClientError(`Request rejected (${response.status} ${path})`, { serverMessage: message });
    throw new BackendApiError(toSafeDisplayError(message), response.status);
  }
  return payload as T;
}
