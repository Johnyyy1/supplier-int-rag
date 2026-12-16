/** Calls a Better Auth endpoint from the browser (same origin, session cookie). */
export async function authApi<T = unknown>(path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T | null; message: string }> {
  const response = await fetch(`/api/auth${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => null);
  const message = response.status === 429
    ? "Příliš mnoho pokusů. Zkuste to prosím za chvíli."
    : (data as { message?: string } | null)?.message ?? (response.ok ? "" : "Akce se nepodařila.");
  return { ok: response.ok, status: response.status, data: data as T | null, message };
}

/** Only same-site relative paths, never an open redirect. */
export const safeNext = (value: string | null) => (value && /^\/(?!\/)[\w\-/?=&%.]*$/.test(value) ? value : "/dashboard");
