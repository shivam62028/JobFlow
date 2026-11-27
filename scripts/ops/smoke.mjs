import { randomBytes, randomUUID } from "node:crypto";

const origin = process.argv[2]?.replace(/\/$/, "");
if (
  !origin ||
  (!/^https:\/\/[^/]+$/.test(origin) &&
    !/^http:\/\/localhost:\d+$/.test(origin))
) {
  throw new Error("Usage: node scripts/ops/smoke.mjs https://jobs.example.com");
}
const email = `smoke-${randomUUID()}@example.com`;
const password = randomBytes(30).toString("base64url");
let cookie = "";
let registered = false;
async function api(path, method = "GET", body) {
  const response = await fetch(origin + "/api" + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method !== "GET" ? { Origin: origin } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok)
    throw new Error(
      `${method} ${path}: ${response.status} ${JSON.stringify(data)}`,
    );
  return data;
}
try {
  if (!(await api("/health")).ok) throw new Error("Health check failed");
  await api("/auth/register", "POST", { email, password });
  registered = true;
  const created = await api("/applications", "POST", {
    company: "Jobflow smoke test",
    role: "Test engineer",
  });
  const id = created.application.id;
  await api(`/applications/${id}/status`, "POST", { status: "applied" });
  await api(`/applications/${id}/star`, "PATCH", { starred: true });
  await api(`/applications/${id}/tasks`, "POST", { title: "Check task flow" });
  const board = await api("/board");
  if (
    !board.applications.some(
      (a) => a.id === id && a.is_starred && a.status === "applied",
    )
  )
    throw new Error("Board check failed");
  const tasks = await api("/tasks?done=false");
  if (!tasks.tasks.some((t) => t.application_id === id))
    throw new Error("Task hub check failed");
  await api("/auth/logout", "POST");
  await api("/auth/login", "POST", { email, password });
  const exported = await api("/account/export");
  if (!exported.applications?.some((a) => a.id === id))
    throw new Error("Export check failed");
  console.log(
    "Smoke check passed: health, auth, application, stage, star, task, board, export",
  );
} finally {
  if (registered) {
    try {
      await api("/account", "DELETE", { password });
      console.log("Temporary smoke account removed");
    } catch (error) {
      console.error(`Remove temporary account ${email} manually:`, error);
      process.exitCode = 1;
    }
  }
}
