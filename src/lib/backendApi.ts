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

export async function backendRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const client = requireSupabase();
  const { data, error } = await client.auth.getSession();
  if (error) throw new Error(`Could not read the signed-in session: ${error.message}`);
  if (!data.session?.access_token) {
    throw new BackendApiError("Please sign in again to continue.", 401);
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${data.session.access_token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, { ...init, headers });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an invalid response.");
  }
  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "The request could not be completed.";
    const normalizedMessage =
      message.includes("Failed to perform database operation")
        ? "A database operation failed. Refresh and try again; if it continues, verify the latest Supabase migrations."
        : message;
    throw new BackendApiError(normalizedMessage, response.status);
  }
  return payload as T;
}
