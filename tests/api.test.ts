import {
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import request from "supertest";
import { randomUUID, createHash } from "node:crypto";
import type { Express } from "express";
import { Webhook } from "svix";
const inboundSecret = "whsec_" + Buffer.alloc(32, 7).toString("base64");
const testMail = vi.hoisted(() => ({
  codes: new Map<string, string>(),
  available: true,
}));
vi.mock("../server/mail.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/mail.js")>()),
  get mailReady() {
    return testMail.available;
  },
  sendSignupCode: async (email: string, code: string) => {
    testMail.codes.set(email, code);
  },
}));
let app: Express;
let pool: typeof import("../server/db.js").pool;
const origin = "http://localhost:5173";
const post = (
  agent: ReturnType<typeof request.agent>,
  path: string,
  data: unknown,
) =>
  agent
    .post("/api" + path)
    .set("Origin", origin)
    .send(data);
async function requestCode(
  agent: ReturnType<typeof request.agent>,
  email: string,
) {
  const issued = await post(agent, "/auth/signup/code", { email });
  expect(issued.status).toBe(202);
  expect(issued.body.code).toBeUndefined();
  return {
    challenge: issued.body.challenge,
    code: testMail.codes.get(email) ?? "",
  };
}
async function register(
  agent: ReturnType<typeof request.agent>,
  data: { email: string; password: string },
) {
  const result = await post(agent, "/auth/register", {
    ...data,
    ...(await requestCode(agent, data.email)),
  });
  expect(result.status).toBe(201);
  return result;
}
beforeAll(async () => {
  process.env.APP_ORIGIN = origin;
  process.env.NODE_ENV = "test";
  process.env.SMTP_HOST = "localhost";
  process.env.SMTP_PORT = "2525";
  process.env.SMTP_USER = "test";
  process.env.SMTP_PASSWORD = "test";
  process.env.MAIL_FROM = "test@example.com";
  process.env.EMAIL_IMPORT_DOMAIN = "jobflow-test.resend.app";
  process.env.RESEND_RECEIVING_API_KEY = "test-only";
  process.env.RESEND_RECEIVING_WEBHOOK_SECRET = inboundSecret;
  process.env.GOOGLE_GMAIL_CLIENT_ID = "test-client";
  process.env.GOOGLE_GMAIL_CLIENT_SECRET = "test-secret";
  process.env.GMAIL_IMPORT_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString(
    "base64",
  );
  const db = await import("../server/db.js");
  pool = db.pool;
  app = (await import("../server/app.js")).default;
});
beforeEach(async () => {
  testMail.available = true;
  testMail.codes.clear();
  await pool.query(
    "DELETE FROM auth_attempts WHERE key LIKE 'register:%' OR key LIKE 'signup-%'",
  );
});
afterAll(async () => {
  await pool.end();
});
describe("account and application flows", () => {
  it("requires a matching, single-use signup code before it creates an account", async () => {
    const agent = request.agent(app);
    const email = `verify-${randomUUID()}@example.com`;
    const data = { email, password: "test-verification-password" };
    expect((await post(agent, "/auth/register", data)).status).toBe(400);
    const proof = await requestCode(agent, email);
    expect(proof.code).toMatch(/^\d{6}$/);
    expect((await post(agent, "/auth/signup/code", { email })).status).toBe(
      429,
    );
    expect((await post(agent, "/auth/login", data)).status).toBe(401);
    const incorrect = proof.code === "000000" ? "000001" : "000000";
    expect(
      (
        await post(agent, "/auth/register", {
          ...data,
          ...proof,
          code: incorrect,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(agent, "/auth/register", {
          ...data,
          ...proof,
          email: "other@example.com",
        })
      ).status,
    ).toBe(400);
    expect(
      (await post(agent, "/auth/register", { ...data, ...proof })).status,
    ).toBe(201);
    const row = await pool.query(
      "SELECT email_verified_at FROM users WHERE email=$1",
      [email],
    );
    expect(row.rows[0].email_verified_at).toBeInstanceOf(Date);
    expect(
      (await post(agent, "/auth/register", { ...data, ...proof })).status,
    ).toBe(400);
  });
  it("expires signup codes, caps guesses, and disables signup when mail is unavailable", async () => {
    const agent = request.agent(app);
    const email = `expire-${randomUUID()}@example.com`;
    const data = { email, password: "test-verification-password" };
    const old = await requestCode(agent, email);
    await pool.query(
      "UPDATE signup_challenges SET expires_at=now(),sent_at=now()-interval '61 seconds' WHERE email=$1",
      [email],
    );
    expect(
      (await post(agent, "/auth/register", { ...data, ...old })).status,
    ).toBe(400);
    const replacement = await requestCode(agent, email);
    const incorrect = replacement.code === "000000" ? "000001" : "000000";
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(
        (
          await post(agent, "/auth/register", {
            ...data,
            ...replacement,
            code: incorrect,
          })
        ).status,
      ).toBe(400);
    }
    expect(
      (await post(agent, "/auth/register", { ...data, ...replacement })).status,
    ).toBe(400);
    testMail.available = false;
    expect((await agent.get("/api/auth/signup")).body).toEqual({
      available: false,
    });
    expect((await post(agent, "/auth/signup/code", { email })).status).toBe(
      503,
    );
    expect(
      (await pool.query("SELECT 1 FROM users WHERE email=$1", [email]))
        .rowCount,
    ).toBe(0);
  });
  it("accepts extension captures only with a scoped key and deduplicates retries", async () => {
    const account = request.agent(app);
    const email = `extension-${randomUUID()}@example.com`;
    expect(
      (
        await register(account, {
          email,
          password: "extension-test-password",
        })
      ).status,
    ).toBe(201);
    const input = {
      company: "Example",
      role: "Engineer",
      url: "https://jobs.lever.co/example/a-job",
    };
    const original = await post(account, "/applications", {
      ...input,
      url: input.url + "?utm_source=sample",
    });
    expect(original.status).toBe(201);
    const pair = await post(account, "/account/extension", {});
    expect(pair.status).toBe(201);
    const capture = () =>
      request(app)
        .post("/api/extension/capture")
        .set("Authorization", "Bearer " + pair.body.token)
        .send(input);
    expect((await post(account, "/extension/capture", input)).status).toBe(401);
    const result = await capture();
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      id: original.body.application.id,
      saved: true,
    });
    expect((await capture()).body).toEqual({
      id: original.body.application.id,
      saved: false,
    });
    expect((await account.get("/api/board")).body.applications[0].status).toBe(
      "applied",
    );
    expect(
      (
        await request(app)
          .get("/api/board")
          .set("Authorization", "Bearer " + pair.body.token)
      ).status,
    ).toBe(401);
    expect(
      (await account.delete("/api/account/extension").set("Origin", origin))
        .status,
    ).toBe(204);
    expect((await capture()).status).toBe(401);
  });
  it("scopes the board, task hub, and stars to the signed-in user", async () => {
    const a = request.agent(app),
      b = request.agent(app);
    for (const agent of [a, b]) {
      expect(
        (
          await register(agent, {
            email: `productivity-${randomUUID()}@example.com`,
            password: "long-productivity-password",
          })
        ).status,
      ).toBe(201);
    }
    const created = await post(a, "/applications", {
      company: "Board Co",
      role: "Developer",
    });
    const id = created.body.application.id;
    const task = await post(a, `/applications/${id}/tasks`, {
      title: "Send follow-up",
    });
    expect(task.status).toBe(201);
    expect((await a.get("/api/board")).body.applications).toHaveLength(1);
    expect((await b.get("/api/board")).body.applications).toHaveLength(0);
    expect((await a.get("/api/tasks?done=false")).body.tasks).toHaveLength(1);
    expect((await b.get("/api/tasks?done=false")).body.tasks).toHaveLength(0);
    expect(
      (
        await b
          .patch(`/api/applications/${id}/star`)
          .set("Origin", origin)
          .send({ starred: true })
      ).status,
    ).toBe(404);
    expect(
      (
        await a
          .patch(`/api/applications/${id}/star`)
          .set("Origin", origin)
          .send({ starred: true })
      ).body.application.is_starred,
    ).toBe(true);
    expect((await a.get("/api/applications?starred=true")).body.total).toBe(1);
    expect((await b.get("/api/applications?starred=true")).body.total).toBe(0);
    expect(
      (await post(a, `/applications/${id}/status`, { status: "applied" }))
        .status,
    ).toBe(200);
    expect((await a.get("/api/board")).body.applications[0].status).toBe(
      "applied",
    );
    expect(
      (
        await a
          .patch(`/api/tasks/${task.body.task.id}`)
          .set("Origin", origin)
          .send({ done: true })
      ).status,
    ).toBe(200);
    expect((await a.get("/api/tasks?done=true")).body.tasks).toHaveLength(1);
    expect((await a.get("/api/tasks?done=false")).body.tasks).toHaveLength(0);
  });
  it("isolates each user and preserves status history and tasks", async () => {
    const a = request.agent(app),
      b = request.agent(app);
    const emailA = `a-${randomUUID()}@example.com`,
      emailB = `b-${randomUUID()}@example.com`;
    expect(
      (
        await register(a, {
          email: emailA,
          password: "a-long-test-password",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await register(b, {
          email: emailB,
          password: "another-test-password",
        })
      ).status,
    ).toBe(201);
    const created = await post(a, "/applications", {
      company: "Acme",
      role: "Engineer",
      url: "https://example.com/job",
      deadline: "2027-01-01",
      notes: "Interview prep",
    });
    expect(created.status).toBe(201);
    const id = created.body.application.id;
    expect((await b.get("/api/applications/" + id)).status).toBe(404);
    expect(
      (
        await post(b, "/applications/" + id + "/status", {
          status: "interview",
        })
      ).status,
    ).toBe(409);
    expect((await a.get("/api/applications")).body.total).toBe(1);
    expect(
      (await post(a, "/applications/" + id + "/status", { status: "applied" }))
        .status,
    ).toBe(200);
    expect(
      (
        await post(a, "/applications/" + id + "/status", {
          status: "interview",
        })
      ).status,
    ).toBe(200);
    const task = await post(a, "/applications/" + id + "/tasks", {
      title: "Prepare system design",
      dueAt: "2027-01-02T12:00:00.000Z",
    });
    expect(task.status).toBe(201);
    expect(
      (
        await b
          .patch("/api/tasks/" + task.body.task.id)
          .set("Origin", origin)
          .send({ done: true })
      ).status,
    ).toBe(404);
    const revised = await a
      .patch("/api/tasks/" + task.body.task.id)
      .set("Origin", origin)
      .send({ title: "Prepare API design", dueAt: "2027-01-03T12:00:00.000Z" });
    expect(revised.body.task.title).toBe("Prepare API design");
    expect(new Date(revised.body.task.due_at).toISOString()).toBe(
      "2027-01-03T12:00:00.000Z",
    );
    const detail = await a.get("/api/applications/" + id);
    expect(detail.body.events.map((e: { status: string }) => e.status)).toEqual(
      ["interview", "applied", "saved"],
    );
    expect(detail.body.tasks).toHaveLength(1);
    expect(
      (await b.delete("/api/tasks/" + task.body.task.id).set("Origin", origin))
        .status,
    ).toBe(404);
    expect(
      (await a.delete("/api/tasks/" + task.body.task.id).set("Origin", origin))
        .status,
    ).toBe(204);
    expect((await a.get("/api/dashboard")).body.counts[0].count).toBe(1);
    expect(
      (await a.post("/api/auth/logout").set("Origin", origin)).status,
    ).toBe(204);
    expect((await a.get("/api/auth/me")).status).toBe(401);
  });
  it("rejects invalid input and cross-origin mutations", async () => {
    const agent = request.agent(app);
    expect(
      (
        await agent
          .post("/api/auth/register")
          .set("Origin", "https://wrong.example")
          .send({ email: "x@example.com", password: "long-enough-password" })
      ).status,
    ).toBe(403);
    expect(
      (
        await post(agent, "/auth/register", {
          email: `${randomUUID()}@example.com`,
          password: "short",
        })
      ).status,
    ).toBe(400);
  });
  it("exports and deletes account data after password confirmation", async () => {
    const agent = request.agent(app),
      email = `delete-${randomUUID()}@example.com`,
      password = "a-long-test-password";
    expect((await register(agent, { email, password })).status).toBe(201);
    expect(
      (
        await post(agent, "/applications", {
          company: "Example",
          role: "Developer",
          url: "",
        })
      ).status,
    ).toBe(201);
    const exported = await agent.get("/api/account/export");
    expect(exported.status).toBe(200);
    expect(exported.body.applications).toHaveLength(1);
    expect(
      (
        await agent
          .delete("/api/account")
          .set("Origin", origin)
          .send({ password: "wrong" })
      ).status,
    ).toBe(403);
    expect(
      (
        await agent
          .delete("/api/account")
          .set("Origin", origin)
          .send({ password })
      ).status,
    ).toBe(204);
    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });
  it("uses a reset token once and revokes existing sessions", async () => {
    const agent = request.agent(app),
      email = `reset-${randomUUID()}@example.com`;
    const registered = await register(agent, {
      email,
      password: "old-test-password",
    });
    const token = "test-" + randomUUID() + randomUUID();
    await pool.query(
      "INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '30 minutes')",
      [
        createHash("sha256").update(token).digest("hex"),
        registered.body.user.id,
      ],
    );
    expect(
      (
        await post(agent, "/auth/reset-password", {
          token,
          password: "new-test-password",
        })
      ).status,
    ).toBe(200);
    expect((await agent.get("/api/auth/me")).status).toBe(401);
    expect(
      (
        await post(agent, "/auth/reset-password", {
          token,
          password: "another-password",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(agent, "/auth/login", {
          email,
          password: "old-test-password",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await post(agent, "/auth/login", {
          email,
          password: "new-test-password",
        })
      ).status,
    ).toBe(200);
  });
  it("warns about duplicates within one account and calculates analytics", async () => {
    const agent = request.agent(app),
      other = request.agent(app);
    await register(agent, {
      email: `dup-${randomUUID()}@example.com`,
      password: "a-long-test-password",
    });
    await register(other, {
      email: `other-${randomUUID()}@example.com`,
      password: "a-long-test-password",
    });
    const created = await post(agent, "/applications", {
      company: "Acme",
      role: "Engineer",
      url: "https://jobs.example.com/opening?utm_source=mail&id=9",
    });
    expect(created.status).toBe(201);
    const match = await agent.get("/api/applications/duplicates").query({
      company: "Else",
      role: "Else",
      url: "https://jobs.example.com/opening?id=9&utm_campaign=fall",
    });
    expect(match.body.duplicates.map((d: { id: string }) => d.id)).toContain(
      created.body.application.id,
    );
    expect(
      (
        await other
          .get("/api/applications/duplicates")
          .query({ company: "Acme", role: "Engineer" })
      ).body.duplicates,
    ).toHaveLength(0);
    await post(
      agent,
      "/applications/" + created.body.application.id + "/status",
      { status: "applied" },
    );
    await post(
      agent,
      "/applications/" + created.body.application.id + "/status",
      { status: "interview" },
    );
    const dashboard = await agent.get("/api/dashboard");
    expect(dashboard.body.analytics).toEqual({ applied: 1, interviewed: 1 });
    expect(dashboard.body.weekly[0].week).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(
      dashboard.body.weekly.reduce(
        (n: number, w: { count: number }) => n + w.count,
        0,
      ),
    ).toBeGreaterThanOrEqual(1);
  });
  it("sends opted-in reminders once and respects disabled accounts", async () => {
    const agent = request.agent(app),
      email = `reminder-${randomUUID()}@example.com`;
    await register(agent, {
      email,
      password: "a-long-test-password",
    });
    const due = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const created = await post(agent, "/applications", {
      company: "Reminder Co",
      role: "Engineer",
      deadline: tomorrow,
    });
    expect(created.body.application.deadline).toBe(tomorrow);
    await post(
      agent,
      "/applications/" + created.body.application.id + "/tasks",
      { title: "Follow up", dueAt: due },
    );
    const { runRemindersOnce } = await import("../server/reminders.js");
    const sent: { email: string; subject: string; text: string }[] = [];
    const fake = async (e: string, subject: string, text: string) => {
      sent.push({ email: e, subject, text });
    };
    expect((await runRemindersOnce(fake)).sent).toBe(0);
    expect(
      (
        await agent
          .patch("/api/account/preferences")
          .set("Origin", origin)
          .send({ reminderEmailEnabled: true, timezone: "Not/A_Zone" })
      ).status,
    ).toBe(400);
    const pref = await agent
      .patch("/api/account/preferences")
      .set("Origin", origin)
      .send({ reminderEmailEnabled: true, timezone: "UTC" });
    expect(pref.status).toBe(200);
    expect((await runRemindersOnce(fake)).sent).toBe(2);
    expect(sent).toHaveLength(2);
    expect(sent.every((m) => m.email === email)).toBe(true);
    expect((await runRemindersOnce(fake)).sent).toBe(0);
    await post(
      agent,
      "/applications/" + created.body.application.id + "/tasks",
      { title: "Retry this", dueAt: due },
    );
    const failed = await runRemindersOnce(async () => {
      throw Error("Temporary mail failure");
    });
    expect(failed.failed).toBe(1);
    expect((await runRemindersOnce(fake)).sent).toBe(1);
  });
  it("suggests a follow-up only when an applied record has no open task", async () => {
    const agent = request.agent(app);
    await register(agent, {
      email: `followup-${randomUUID()}@example.com`,
      password: "a-long-test-password",
    });
    const created = await post(agent, "/applications", {
      company: "Followup Co",
      role: "Developer",
    });
    const id = created.body.application.id;
    await post(agent, "/applications/" + id + "/status", { status: "applied" });
    await pool.query(
      "UPDATE applications SET updated_at=now()-interval '8 days' WHERE id=$1",
      [id],
    );
    expect(
      (await agent.get("/api/dashboard")).body.followUps.map(
        (f: { id: string }) => f.id,
      ),
    ).toContain(id);
    await post(agent, "/applications/" + id + "/tasks", {
      title: "Email recruiter",
    });
    expect(
      (await agent.get("/api/dashboard")).body.followUps.map(
        (f: { id: string }) => f.id,
      ),
    ).not.toContain(id);
  });
  it("offers actionable tasks without repeating completed suggestions or leaking another user's jobs", async () => {
    const owner = request.agent(app);
    const other = request.agent(app);
    await register(owner, {
      email: `task-owner-${randomUUID()}@example.com`,
      password: "a-long-test-password",
    });
    await register(other, {
      email: `task-other-${randomUUID()}@example.com`,
      password: "a-long-test-password",
    });
    const created = await post(owner, "/applications", {
      company: "Next Step Co",
      role: "Engineer",
    });
    const id = created.body.application.id;
    expect(
      (await other.get("/api/tasks/suggestions")).body.suggestions,
    ).toHaveLength(0);
    let suggestions = (await owner.get("/api/tasks/suggestions")).body
      .suggestions;
    expect(suggestions).toEqual([
      expect.objectContaining({
        application_id: id,
        title: "Submit this application",
      }),
    ]);
    await post(owner, "/applications/" + id + "/status", { status: "applied" });
    suggestions = (await owner.get("/api/tasks/suggestions")).body.suggestions;
    expect(suggestions[0].title).toBe("Follow up on application");
    const task = await post(owner, `/applications/${id}/tasks`, {
      title: suggestions[0].title,
      dueAt: suggestions[0].due_at,
    });
    expect(task.status).toBe(201);
    expect(
      (await owner.get("/api/tasks/suggestions")).body.suggestions,
    ).toHaveLength(0);
    await owner
      .patch(`/api/tasks/${task.body.task.id}`)
      .set("Origin", origin)
      .send({ done: true });
    expect(
      (await owner.get("/api/tasks/suggestions")).body.suggestions,
    ).toHaveLength(0);
  });
});
describe("email application import", () => {
  it("imports forwarded messages by delivery address, deduplicates retries and merges an extension capture", async () => {
    const agent = request.agent(app);
    await register(agent, {
      email: "inbound-" + randomUUID() + "@example.com",
      password: "long-inbound-test-password",
    });
    expect((await post(agent, "/account/email-import", {})).status).toBe(204);
    const account = await agent.get("/api/account/email-import");
    expect(account.body.address).toMatch(
      /^jf-[a-f0-9]{32}@jobflow-test\.resend\.app$/,
    );
    const event = JSON.stringify({
      type: "email.received",
      data: {
        email_id: randomUUID(),
        subject: "Application received",
        from: "careers@example.com",
        to: ["original-address@example.com"],
        received_for: [account.body.address],
      },
    });
    const delivery = () =>
      request(app)
        .post("/api/webhooks/resend/inbound")
        .set("Content-Type", "application/json");
    expect((await delivery().send(event)).status).toBe(401);
    const date = new Date();
    const id = "msg_jobflow_inbound";
    const signature = new Webhook(inboundSecret).sign(id, date, event);
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        text: "Thank you for applying to the Platform Engineer position at Example Labs.",
      }),
    );
    try {
      for (let repeat = 0; repeat < 2; repeat++) {
        const response = await delivery()
          .set("svix-id", id)
          .set("svix-timestamp", String(Math.floor(date.getTime() / 1000)))
          .set("svix-signature", signature)
          .send(event);
        expect(response.status).toBe(200);
      }
    } finally {
      fetcher.mockRestore();
    }
    const recent = (await agent.get("/api/account/email-import")).body.history;
    expect(recent).toHaveLength(1);
    expect(recent[0]).toMatchObject({
      company: "Example Labs",
      role: "Platform Engineer",
      status: "imported",
    });
    const ext = await post(agent, "/account/extension", {});
    const capture = await request(app)
      .post("/api/extension/capture")
      .set("Authorization", "Bearer " + ext.body.token)
      .send({
        company: "example labs",
        role: "Platform Engineer",
        url: "https://example.com/jobs/platform",
      });
    expect(capture.status).toBe(200);
    const record = await pool.query(
      "SELECT url,status FROM applications WHERE id=$1",
      [capture.body.id],
    );
    expect(record.rows[0]).toMatchObject({
      url: "https://example.com/jobs/platform",
      status: "applied",
    });
  });

  it("keeps unclear emails in review and limits review to the owning account", async () => {
    const agent = request.agent(app);
    const other = request.agent(app);
    for (const session of [agent, other]) {
      await register(session, {
        email: "review-" + randomUUID() + "@example.com",
        password: "long-review-test-password",
      });
    }
    const pasted = await post(agent, "/account/email-import/paste", {
      subject: "Application confirmation",
      text: "We have received your application.",
    });
    expect(pasted.body.status).toBe("review");
    const item = (await agent.get("/api/account/email-import")).body.history[0];
    const path = "/api/account/email-import/" + item.id;
    const submit = (session: typeof agent) =>
      session
        .patch(path)
        .set("Origin", origin)
        .send({ company: "Review Co", role: "Engineer" });
    expect((await submit(other)).status).toBe(404);
    expect((await submit(agent)).body.status).toBe("imported");
    expect((await submit(agent)).status).toBe(404);
  });
});

describe("Gmail connection", () => {
  it("binds consent to its browser session, syncs only candidate emails and revokes access on disconnect", async () => {
    const agent = request.agent(app);
    const account = await register(agent, {
      email: "gmail-" + randomUUID() + "@example.com",
      password: "long-gmail-test-password",
    });
    const start = await post(agent, "/account/gmail", {});
    expect(start.status).toBe(200);
    const consent = new URL(start.body.url);
    expect(consent.origin).toBe("https://accounts.google.com");
    expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
    const callback =
      "/api/account/gmail/callback?code=testing&state=" +
      consent.searchParams.get("state");
    expect((await request(app).get(callback)).headers.location).toContain(
      "gmail=expired",
    );

    const token = "mock-google-refresh-token";
    const scope = "https://www.googleapis.com/auth/gmail.readonly";
    const mail = {
      exampleMsg1: {
        subject: "Application for AI Engineer Intern received, Thank you!",
        from: "Sample Dollar Hiring Team <notifications@example.com>",
        text: "Thank you for applying to Sample Dollar for the AI Engineer Intern role.",
      },
      exampleMsg2: {
        subject:
          "Exciting News: We have received your Application || Software Development Engineer Intern || SampleRank",
        from: "no-reply <notifications@example.com>",
        text: "We greatly appreciate your interest.",
      },
      exampleMsg3: {
        subject: "Application for Backend Intern received, Thank you!",
        from: "Recruiting <notifications@example.com>",
        text: "Thank you for applying to Sample.AI.",
      },
      exampleMsg4: {
        subject: "Recommended application: Backend Intern",
        from: "Job Alerts <alerts@example.com>",
        text: "Apply now to be considered for this role.",
      },
      exampleMsg5: {
        subject: "Application for Data Intern received, Thank you!",
        from: "Recruiting <notifications@example.com>",
        text: "Thank you for applying to work with us.",
      },
    };
    const mailbox = "mailbox@example.com";
    const keyFor = (id: string) =>
      createHash("sha256")
        .update("gmail:" + mailbox + ":" + id)
        .digest("hex");
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) => {
        const address = new URL(String(url));
        if (address.pathname === "/token") {
          return Response.json({
            access_token: "mock-access",
            refresh_token: token,
            scope,
          });
        }
        if (address.pathname.endsWith("/profile"))
          return Response.json({ emailAddress: mailbox });
        if (address.pathname.endsWith("/messages")) {
          const search = address.searchParams.get("q")!;
          expect(search).toContain(
            "{application applying applied candidature}",
          );
          expect(search).not.toContain("pageToken");
          const start = Number(search.match(/after:(\d+)/)?.[1]);
          expect(Date.now() / 1000 - start).toBeGreaterThan(6 * 86400);
          expect(address.searchParams.has("pageToken")).toBe(false);
          return Response.json({
            messages: Object.keys(mail).map((id) => ({ id })),
          });
        }
        const messageId = address.pathname
          .split("/")
          .at(-1) as keyof typeof mail;
        if (Object.hasOwn(mail, messageId)) {
          const item = mail[messageId];
          return Response.json({
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "Subject", value: item.subject },
                { name: "From", value: item.from },
              ],
              body: {
                data: Buffer.from(item.text).toString("base64url"),
              },
            },
          });
        }
        if (address.pathname === "/revoke")
          return new Response(null, { status: 200 });
        throw new Error("Unexpected fetch");
      });
    try {
      expect((await agent.get(callback)).headers.location).toContain(
        "gmail=connected",
      );
      expect((await agent.get(callback)).headers.location).toContain(
        "gmail=expired",
      );
      const gmail = await agent.get("/api/account/gmail");
      expect(gmail.body.email).toBe("mailbox@example.com");
      const stored = await pool.query(
        "SELECT refresh_token FROM gmail_connections WHERE user_id=$1",
        [account.body.user.id],
      );
      expect(stored.rows[0].refresh_token).not.toContain(token);
      const userId = account.body.user.id;
      const saved = await post(agent, "/applications", {
        company: "SampleRank",
        role: "Software Development Engineer Intern",
      });
      await pool.query(
        "UPDATE gmail_connections SET confirmation_scan_version=0,cursor_at=now(),page_token='old-query',scan_until=now() WHERE user_id=$1",
        [userId],
      );
      const review = await pool.query(
        "INSERT INTO email_imports(user_id,message_key,subject,status) VALUES($1,$2,$3,'review') RETURNING id",
        [userId, keyFor("exampleMsg1"), mail.exampleMsg1.subject],
      );
      await (await import("../server/gmail-import.js")).runGmailSync();
      const imports = (await agent.get("/api/account/email-import")).body
        .history;
      expect(imports).toHaveLength(4);
      expect(imports).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: review.rows[0].id,
            company: "Sample Dollar",
            role: "AI Engineer Intern",
            status: "imported",
          }),
          expect.objectContaining({ company: "SampleRank", status: "matched" }),
          expect.objectContaining({
            company: "Sample.AI",
            role: "Backend Intern",
            status: "imported",
          }),
          expect.objectContaining({
            company: null,
            role: "Data Intern",
            status: "review",
          }),
        ]),
      );
      const updated = await pool.query(
        "SELECT status FROM applications WHERE id=$1",
        [saved.body.application.id],
      );
      expect(updated.rows[0].status).toBe("applied");
      const retried = await pool.query(
        "SELECT confirmation_scan_version,page_token FROM gmail_connections WHERE user_id=$1",
        [userId],
      );
      expect(retried.rows[0]).toEqual({
        confirmation_scan_version: 2,
        page_token: null,
      });
      const disconnected = await agent
        .delete("/api/account/gmail")
        .set("Origin", origin);
      expect(disconnected.body).toEqual({ revoked: true });
      expect((await agent.get("/api/account/gmail")).body.email).toBeNull();
      expect(
        (await agent.get("/api/account/email-import")).body.history,
      ).toHaveLength(4);
    } finally {
      fetcher.mockRestore();
      await pool.query("DELETE FROM users WHERE id=$1", [account.body.user.id]);
    }
  });
});

describe("shared jobs", () => {
  it("shares only an applied job link with signed-in members and lets the owner remove it", async () => {
    const owner = request.agent(app);
    const reader = request.agent(app);
    await register(owner, {
      email: "share-owner-" + randomUUID() + "@example.com",
      password: "long-share-test-password",
    });
    await register(reader, {
      email: "share-reader-" + randomUUID() + "@example.com",
      password: "long-share-test-password",
    });
    const created = await post(owner, "/applications", {
      company: "Example Labs",
      role: "Platform Engineer",
      url: "https://jobs.example.com/platform",
      notes: "Private interview notes",
    });
    const id = created.body.application.id;
    expect((await post(owner, `/applications/${id}/share`, {})).status).toBe(
      400,
    );
    await post(owner, `/applications/${id}/status`, { status: "applied" });
    expect((await post(reader, `/applications/${id}/share`, {})).status).toBe(
      404,
    );
    const shared = await post(owner, `/applications/${id}/share`, {});
    expect(shared.status).toBe(201);
    expect((await request(app).get("/api/shared-jobs")).status).toBe(401);
    const listing = await reader.get("/api/shared-jobs");
    const item = listing.body.jobs.find(
      (job: { id: string }) => job.id === shared.body.id,
    );
    expect(item).toMatchObject({
      company: "Example Labs",
      role: "Platform Engineer",
      url: "https://jobs.example.com/platform",
      is_mine: false,
    });
    expect(JSON.stringify(item)).not.toContain("Private interview notes");
    expect(
      (
        await reader
          .delete(`/api/shared-jobs/${shared.body.id}`)
          .set("Origin", origin)
      ).status,
    ).toBe(404);
    expect(
      (
        await owner
          .delete(`/api/shared-jobs/${shared.body.id}`)
          .set("Origin", origin)
      ).status,
    ).toBe(204);
    expect(
      (await reader.get("/api/shared-jobs")).body.jobs.some(
        (job: { id: string }) => job.id === shared.body.id,
      ),
    ).toBe(false);
  });
});
