export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (!response.ok) {
    const result = await response
      .json()
      .catch(() => ({ error: "Request failed" }));
    throw new Error(result.error || "Request failed");
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
