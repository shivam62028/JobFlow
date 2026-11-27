const origin = process.argv[2]?.replace(/\/$/, "");
if (
  !origin ||
  (!/^https:\/\/[^/]+$/.test(origin) &&
    !/^http:\/\/localhost:\d+$/.test(origin))
) {
  throw new Error("Usage: node scripts/ops/smoke.mjs https://jobs.example.com");
}
const email = process.env.JOBFLOW_SMOKE_EMAIL;
const password = process.env.JOBFLOW_SMOKE_PASSWORD;
let cookie = "";
let applicationId;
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
if (!(await api("/health")).ok) throw new Error("Health check failed");
const signup = await api("/auth/signup");
if (typeof signup.available !== "boolean")
  throw new Error("Signup health check failed");
const homepage = await fetch(origin);
if (!homepage.ok || !(await homepage.text()).includes('id="app"'))
  throw new Error("Homepage did not serve the app");
if (!email && !password) {
  console.log(
    "Public smoke check passed: homepage, database health, signup availability (" +
      signup.available +
      ").",
  );
  process.exit(0);
}
if (!email || !password)
  throw new Error("Provide both smoke account environment variables.");
try {
  await api("/auth/login", "POST", { email, password });
  const created = await api("/applications", "POST", {
    company: "Jobflow smoke test",
    role: "Test engineer",
  });
  const id = created.application.id;
  applicationId = id;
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
  if (applicationId) {
    try {
      await api("/auth/login", "POST", { email, password });
      await api(`/applications/${applicationId}`, "DELETE");
      console.log("Temporary smoke application removed");
    } catch (error) {
      console.error(
        `Remove temporary smoke application ${applicationId} manually:`,
        error,
      );
      process.exitCode = 1;
    }
  }
}
