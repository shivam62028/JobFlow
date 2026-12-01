import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import argon2 from "argon2";
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { z, ZodError } from "zod";
import { pool, query } from "./db.js";
import { mailReady, sendReset, sendSignupCode } from "./mail.js";
import {
  applicationMatches,
  captureLock,
  changeEmailAddress,
  emailImportSettings,
  pasteConfirmation,
  receiveEmail,
  reviewConfirmation,
} from "./email-import.js";
import {
  disconnectGmail,
  gmailCallback,
  gmailSettings,
  revokeGmailToken,
  scheduleGmailSync,
  startGmailConnection,
} from "./gmail-import.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
      userEmail?: string;
      auditAction?: [string, string];
      auditDetails?: Record<string, string>;
    }
  }
}
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "1" ? 1 : false);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  }),
);
app.use((req, res, next) => {
  const started = Date.now();
  res.on("finish", () => {
    if (process.env.NODE_ENV !== "test" && req.path != "/api/health")
      console.log(
        JSON.stringify({
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - started,
        }),
      );
  });
  next();
});
app.post(
  "/api/webhooks/resend/inbound",
  express.text({ type: "application/json", limit: "64kb" }),
  receiveEmail,
);
app.use(express.json({ limit: "96kb" }));
app.use(cookieParser());
const origin = process.env.APP_ORIGIN;
if (!origin) throw new Error("APP_ORIGIN is required");
const isProd = process.env.NODE_ENV === "production";
const cookieName = isProd ? "__Host-jobflow" : "jobflow";
const cookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "strict" as const,
  path: "/",
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const emailSchema = z
  .email()
  .max(254)
  .transform((v) => v.trim().toLowerCase());
const credentials = z.object({
  email: emailSchema,
  password: z.string().min(12).max(128),
});
const statuses = [
  "saved",
  "applied",
  "assessment",
  "interview",
  "offer",
  "rejected",
] as const;
const applicationSchema = z.object({
  company: z.string().trim().min(1).max(120),
  role: z.string().trim().min(1).max(120),
  url: z
    .string()
    .max(2048)
    .refine((v) => {
      if (!v) return true;
      try {
        return ["http:", "https:"].includes(new URL(v).protocol);
      } catch {
        return false;
      }
    }, "Enter a valid HTTP or HTTPS URL")
    .optional()
    .nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  deadline: z.iso.date().optional().nullable(),
  notes: z.string().max(10000).optional(),
});
const taskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  dueAt: z.iso.datetime({ offset: true }).optional().nullable(),
});
function urlKey(value: string | null | undefined) {
  if (!value) return null;
  const u = new URL(value);
  u.hash = "";
  for (const key of [...u.searchParams.keys()])
    if (
      /^utm_/i.test(key) ||
      ["gclid", "fbclid", "msclkid"].includes(key.toLowerCase())
    )
      u.searchParams.delete(key);
  u.searchParams.sort();
  u.pathname = u.pathname.replace(/\/+$/, "") || "/";
  return u.toString().replace(/\/$/, "");
}
const idSchema = z.uuid();
const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

const adminEmails = new Set(
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);
const resourceIdPattern =
  /\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\/|$)/i;
function auditAction(method: string, path: string) {
  if (path.startsWith("/api/admin/")) return null;
  if (method === "POST" && path === "/api/auth/register")
    return ["account.registered", "account"];
  if (method === "POST" && path === "/api/auth/login")
    return ["auth.signed_in", "session"];
  if (method === "POST" && path === "/api/auth/logout")
    return ["auth.signed_out", "session"];
  if (path === "/api/account/preferences" && method === "PATCH")
    return ["settings.updated", "account"];
  if (path.startsWith("/api/account/gmail"))
    return [
      `gmail.${method === "DELETE" ? "disconnected" : method === "POST" ? "sync_or_connect_requested" : "updated"}`,
      "gmail",
    ];
  if (path.startsWith("/api/account/email-import"))
    return ["email_import.updated", "email_import"];
  if (path === "/api/account/extension")
    return [
      `extension.${method === "DELETE" ? "disconnected" : "connected"}`,
      "extension",
    ];
  if (path === "/api/extension/capture")
    return ["extension.application_captured", "application"];
  if (method === "POST" && /^\/api\/applications\/[^/]+\/share$/.test(path))
    return ["job.shared", "shared_job"];
  if (method === "DELETE" && /^\/api\/shared-jobs\/[^/]+$/.test(path))
    return ["job.unshared", "shared_job"];
  if (/^\/api\/applications\/[^/]+\/status$/.test(path))
    return ["application.stage_changed", "application"];
  if (/^\/api\/applications\/[^/]+\/star$/.test(path))
    return ["application.star_changed", "application"];
  if (/^\/api\/applications\/[^/]+\/tasks$/.test(path))
    return ["task.created", "task"];
  if (path === "/api/applications" && method === "POST")
    return ["application.created", "application"];
  if (/^\/api\/applications\/[^/]+$/.test(path))
    return [
      `application.${method === "DELETE" ? "deleted" : "updated"}`,
      "application",
    ];
  if (/^\/api\/tasks\/[^/]+$/.test(path))
    return [`task.${method === "DELETE" ? "deleted" : "updated"}`, "task"];
  if (method === "POST" && path === "/api/auth/reset-password")
    return ["auth.password_reset", "account"];
  if (method === "POST" && path === "/api/activity")
    return ["page.viewed", "page"];
  return null;
}
async function recordActivity(req: Request, status: number) {
  const classified = req.auditAction ?? auditAction(req.method, req.path);
  if (!classified || !req.userId || !req.userEmail) return;
  const resourceId = req.path.match(resourceIdPattern)?.[1] ?? null;
  await query(
    `INSERT INTO activity_events
      (user_id,actor_email,action,resource_type,resource_id,request_path,response_status,details,ip_hash,user_agent)
     VALUES((SELECT id FROM users WHERE id=$1),$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      req.userId,
      req.userEmail,
      classified[0],
      classified[1],
      resourceId,
      req.path.replace(resourceIdPattern, "/:id/"),
      status,
      JSON.stringify(req.auditDetails ?? {}),
      req.ip ? hash(req.ip) : null,
      (req.get("user-agent") ?? "unknown").slice(0, 500),
    ],
  );
}
app.use((req, res, next) => {
  res.on("finish", () => {
    if (res.statusCode >= 200 && res.statusCode < 400)
      void recordActivity(req, res.statusCode).catch((error) =>
        console.error("Activity audit failed", error),
      );
  });
  next();
});

app.use((req, res, next) => {
  if (
    ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
    !(req.method === "POST" && req.path === "/api/extension/capture") &&
    req.headers.origin !== origin
  ) {
    res.status(403).json({ error: "Invalid request origin" });
    return;
  }
  next();
});
app.get(
  "/api/health",
  asyncRoute(async (_req, res) => {
    await query("SELECT 1");
    res.json({ ok: true });
  }),
);

async function auth(req: Request, res: Response, next: NextFunction) {
  try {
    const token = req.cookies[cookieName];
    if (typeof token !== "string") {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const result = await query(
      `SELECT s.user_id,u.email FROM sessions s JOIN users u ON u.id=s.user_id
       WHERE s.token_hash=$1 AND s.expires_at > now()`,
      [hash(token)],
    );
    if (!result.rowCount) {
      res.status(401).json({ error: "Session expired" });
      return;
    }
    req.userId = result.rows[0].user_id;
    req.userEmail = result.rows[0].email;
    next();
  } catch (e) {
    next(e);
  }
}
function admin(req: Request, res: Response, next: NextFunction) {
  auth(req, res, (error?: unknown) => {
    if (error) return next(error);
    if (!req.userEmail || !adminEmails.has(req.userEmail.toLowerCase())) {
      res.status(403).json({ error: "Administrator access required" });
      return;
    }
    next();
  });
}
async function limitLogin(key: string, limit = 10) {
  const result = await query(
    `INSERT INTO auth_attempts(key,attempts) VALUES($1,1)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN auth_attempts.window_start < now()-interval '15 minutes' THEN 1 ELSE auth_attempts.attempts+1 END,
    window_start=CASE WHEN auth_attempts.window_start < now()-interval '15 minutes' THEN now() ELSE auth_attempts.window_start END
    RETURNING attempts`,
    [key],
  );
  return result.rows[0].attempts <= limit;
}
app
  .route("/api/account/email-import")
  .get(auth, asyncRoute(emailImportSettings))
  .post(auth, asyncRoute(changeEmailAddress))
  .delete(auth, asyncRoute(changeEmailAddress));
app.post(
  "/api/account/email-import/paste",
  auth,
  asyncRoute(pasteConfirmation),
);
app
  .route("/api/account/email-import/:id")
  .patch(auth, asyncRoute(reviewConfirmation))
  .delete(auth, asyncRoute(reviewConfirmation));
app
  .route("/api/account/gmail")
  .get(auth, asyncRoute(gmailSettings))
  .post(auth, asyncRoute(startGmailConnection))
  .delete(auth, asyncRoute(disconnectGmail));
app.get("/api/account/gmail/callback", asyncRoute(gmailCallback));
app.post("/api/account/gmail/sync", auth, asyncRoute(scheduleGmailSync));
app.get(
  "/api/account/extension",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query(
      "SELECT expires_at FROM extension_tokens WHERE user_id=$1 AND expires_at>now()",
      [req.userId],
    );
    res.json({ expiresAt: result.rows[0]?.expires_at ?? null });
  }),
);
app.post(
  "/api/account/extension",
  auth,
  asyncRoute(async (req, res) => {
    const token = "jf_" + randomBytes(32).toString("base64url");
    const result = await query(
      `INSERT INTO extension_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '90 days')
    ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at
    RETURNING expires_at`,
      [req.userId, hash(token)],
    );
    res
      .set("Cache-Control", "no-store")
      .status(201)
      .json({ token, expiresAt: result.rows[0].expires_at });
  }),
);
app.delete(
  "/api/account/extension",
  auth,
  asyncRoute(async (req, res) => {
    await query("DELETE FROM extension_tokens WHERE user_id=$1", [req.userId]);
    res.status(204).end();
  }),
);
app.post(
  "/api/extension/capture",
  asyncRoute(async (req, res) => {
    const authorization = req.get("Authorization") ?? "";
    if (!/^Bearer jf_[A-Za-z0-9_-]{43}$/.test(authorization)) {
      res.status(401).json({ error: "Extension key required" });
      return;
    }
    const tokenHash = hash(authorization.slice(7));
    const proof = await query(
      "SELECT user_id FROM extension_tokens WHERE token_hash=$1 AND expires_at>now()",
      [tokenHash],
    );
    if (!proof.rowCount) {
      res.status(401).json({ error: "Extension key expired or revoked" });
      return;
    }
    const userId = proof.rows[0].user_id;
    const actor = await query("SELECT email FROM users WHERE id=$1", [userId]);
    req.userId = userId;
    req.userEmail = actor.rows[0]?.email;
    const capture = applicationSchema
      .pick({ company: true, role: true, location: true })
      .extend({ url: z.url({ protocol: /^https?$/ }).max(2048) })
      .parse(req.body);
    const jobUrl = new URL(capture.url);
    if (jobUrl.username || jobUrl.password) {
      res.status(400).json({ error: "Job URL cannot include credentials" });
      return;
    }
    const key = urlKey(jobUrl.href);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await captureLock(client, userId);
      const existing = await client.query(
        "SELECT id,status FROM applications WHERE user_id=$1 AND url_key=$2 ORDER BY created_at LIMIT 1 FOR UPDATE",
        [userId, key],
      );
      if (!existing.rows.length) {
        const matches = await applicationMatches(
          client,
          userId,
          capture.company,
          capture.role,
        );
        const match = matches.rows.length === 1 ? matches.rows[0] : null;
        if (match && !match.url_key) {
          const linked = await client.query(
            "SELECT 1 FROM email_imports WHERE user_id=$1 AND application_id=$2 AND status='imported' LIMIT 1",
            [userId, match.id],
          );
          if (linked.rowCount) {
            await client.query(
              "UPDATE applications SET url=$2,url_key=$2,location=COALESCE(location,$3),updated_at=now() WHERE id=$1",
              [match.id, key, capture.location || null],
            );
            existing.rows.push(match);
          }
        }
      }
      let id = existing.rows[0]?.id;
      let saved = false;
      if (!id) {
        const inserted = await client.query(
          "INSERT INTO applications(user_id,company,role,url,url_key,location,status) VALUES($1,$2,$3,$4,$5,$6,'applied') RETURNING id",
          [
            userId,
            capture.company,
            capture.role,
            key,
            key,
            capture.location || null,
          ],
        );
        id = inserted.rows[0].id;
        saved = true;
      } else if (existing.rows[0].status === "saved") {
        await client.query(
          "UPDATE applications SET status='applied',updated_at=now() WHERE id=$1",
          [id],
        );
        saved = true;
      }
      if (saved) {
        await client.query(
          "INSERT INTO status_events(application_id,user_id,status) VALUES($1,$2,'applied')",
          [id, userId],
        );
      }
      await client.query("COMMIT");
      res.status(existing.rows.length ? 200 : 201).json({ id, saved });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);
async function makeSession(res: Response, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await query(
    "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '7 days')",
    [userId, hash(token)],
  );
  res.cookie(cookieName, token, {
    ...cookieOptions,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}
const signupUnavailable =
  "Signup email is temporarily unavailable. Existing members can still sign in.";
const signupCodeHash = (challenge: string, code: string) =>
  createHmac("sha256", challenge).update(code).digest();

app.get("/api/auth/signup", (_req, res) => {
  res.set("Cache-Control", "no-store").json({ available: mailReady });
});

app.post(
  "/api/auth/signup/code",
  asyncRoute(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    if (!mailReady) {
      res.status(503).json({ error: signupUnavailable });
      return;
    }
    if (
      !(await limitLogin("signup-send:" + req.ip, 15)) ||
      !(await limitLogin("signup-email:" + hash(email), 4))
    ) {
      res
        .status(429)
        .json({ error: "Too many code requests. Try again in a few minutes." });
      return;
    }
    const challenge = randomBytes(32).toString("base64url");
    const code = randomInt(1_000_000).toString().padStart(6, "0");
    const challengeHash = hash(challenge);
    const issued = await query(
      `INSERT INTO signup_challenges (email,challenge_hash,code_hash,expires_at)
     VALUES ($1,$2,$3,now()+interval '10 minutes')
     ON CONFLICT(email) DO UPDATE SET challenge_hash=excluded.challenge_hash,
       code_hash=excluded.code_hash,expires_at=excluded.expires_at,sent_at=now(),attempts=0
     WHERE signup_challenges.sent_at <= now()-interval '60 seconds'
     RETURNING challenge_hash`,
      [email, challengeHash, signupCodeHash(challenge, code).toString("hex")],
    );
    if (!issued.rowCount) {
      res.status(429).json({
        error: "Please wait one minute before requesting another code.",
      });
      return;
    }
    const existing = await query("SELECT 1 FROM users WHERE email=$1", [email]);
    if (!existing.rowCount) {
      try {
        await sendSignupCode(email, code);
      } catch {
        await query(
          "DELETE FROM signup_challenges WHERE email=$1 AND challenge_hash=$2",
          [email, challengeHash],
        );
        console.error("Signup email delivery failed");
        res.status(503).json({ error: signupUnavailable });
        return;
      }
    }
    res.status(202).json({ challenge });
  }),
);

app.post(
  "/api/auth/register",
  asyncRoute(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const data = credentials
      .extend({
        challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        code: z
          .string()
          .regex(/^\d{6}$/, "Enter the 6-digit verification code"),
      })
      .parse(req.body);
    if (!(await limitLogin("register:" + req.ip, 20))) {
      res.status(429).json({ error: "Too many attempts. Try again later." });
      return;
    }
    const client = await pool.connect();
    let verifiedUser: { id: string; email: string } | undefined;
    try {
      await client.query("BEGIN");
      const attempt = await client.query(
        `UPDATE signup_challenges SET attempts=attempts+1
       WHERE email=$1 AND challenge_hash=$2 AND attempts<5 AND expires_at>now()
       RETURNING code_hash`,
        [data.email, hash(data.challenge)],
      );
      if (
        !attempt.rowCount ||
        !timingSafeEqual(
          Buffer.from(attempt.rows[0].code_hash, "hex"),
          signupCodeHash(data.challenge, data.code),
        )
      ) {
        await client.query("COMMIT");
        res.status(400).json({
          error:
            "That code is invalid or expired. Check the code or request a new one.",
        });
        return;
      }
      const user = await client.query(
        `INSERT INTO users(email,password_hash,email_verified_at) VALUES($1,$2,now())
       ON CONFLICT(email) DO NOTHING RETURNING id,email`,
        [data.email, await argon2.hash(data.password)],
      );
      await client.query("DELETE FROM signup_challenges WHERE email=$1", [
        data.email,
      ]);
      await client.query("COMMIT");
      verifiedUser = user.rows[0];
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    if (!verifiedUser) {
      res
        .status(409)
        .json({ error: "An account already exists. Sign in to continue." });
      return;
    }
    await makeSession(res, verifiedUser.id);
    req.userId = verifiedUser.id;
    req.userEmail = verifiedUser.email;
    res.status(201).json({
      user: { ...verifiedUser, isAdmin: adminEmails.has(verifiedUser.email) },
    });
  }),
);
app.post(
  "/api/auth/login",
  asyncRoute(async (req, res) => {
    const data = credentials.parse(req.body);
    if (!(await limitLogin("login:" + req.ip + ":" + data.email))) {
      res.status(429).json({ error: "Too many attempts. Try again later." });
      return;
    }
    const result = await query(
      "SELECT id,email,password_hash FROM users WHERE email=$1",
      [data.email],
    );
    if (
      !result.rowCount ||
      !(await argon2.verify(result.rows[0].password_hash, data.password))
    ) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }
    await makeSession(res, result.rows[0].id);
    req.userId = result.rows[0].id;
    req.userEmail = result.rows[0].email;
    res.json({
      user: {
        id: result.rows[0].id,
        email: result.rows[0].email,
        isAdmin: adminEmails.has(result.rows[0].email),
      },
    });
  }),
);
app.get(
  "/api/auth/me",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query("SELECT id,email FROM users WHERE id=$1", [
      req.userId,
    ]);
    res.json({
      user: {
        ...result.rows[0],
        isAdmin: adminEmails.has(result.rows[0].email),
      },
    });
  }),
);
app.get(
  "/api/admin/activity",
  admin,
  asyncRoute(async (req, res) => {
    const limit = Math.max(25, Math.min(250, Number(req.query.limit) || 100));
    const [summary, users, events, actions, tracking] = await Promise.all([
      query(`SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM users WHERE email_verified_at IS NOT NULL) AS verified_users,
        (SELECT count(*)::int FROM sessions WHERE expires_at>now()) AS active_sessions,
        (SELECT count(*)::int FROM applications) AS applications,
        (SELECT count(*)::int FROM tasks) AS tasks,
        (SELECT count(*)::int FROM gmail_connections) AS gmail_connections,
        (SELECT count(*)::int FROM email_imports) AS email_imports,
        (SELECT count(*)::int FROM activity_events WHERE created_at>=now()-interval '24 hours') AS events_24h,
        (SELECT count(DISTINCT user_id)::int FROM activity_events WHERE created_at>=now()-interval '7 days') AS active_users_7d`),
      query(`SELECT u.id,u.email,u.created_at,u.email_verified_at,
        coalesce(s.active_sessions,0)::int AS active_sessions,s.last_session_at,
        coalesce(a.applications,0)::int AS applications,
        coalesce(t.tasks,0)::int AS tasks,(g.user_id IS NOT NULL) AS gmail_connected,
        coalesce(i.email_imports,0)::int AS email_imports,
        coalesce(ev.event_count,0)::int AS event_count,ev.last_activity_at
      FROM users u
      LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE expires_at>now()) active_sessions,max(created_at) last_session_at FROM sessions WHERE user_id=u.id) s ON true
      LEFT JOIN LATERAL (SELECT count(*) applications FROM applications WHERE user_id=u.id) a ON true
      LEFT JOIN LATERAL (SELECT count(*) tasks FROM tasks WHERE user_id=u.id) t ON true
      LEFT JOIN gmail_connections g ON g.user_id=u.id
      LEFT JOIN LATERAL (SELECT count(*) email_imports FROM email_imports WHERE user_id=u.id) i ON true
      LEFT JOIN LATERAL (SELECT count(*) event_count,max(created_at) last_activity_at FROM activity_events WHERE user_id=u.id) ev ON true
      ORDER BY coalesce(ev.last_activity_at,s.last_session_at,u.created_at) DESC`),
      query(
        `SELECT id,actor_email,action,resource_type,resource_id,request_path,response_status,details,user_agent,created_at
        FROM activity_events ORDER BY created_at DESC LIMIT $1`,
        [limit],
      ),
      query(`SELECT action,count(*)::int AS count FROM activity_events
        WHERE created_at>=now()-interval '30 days' GROUP BY action ORDER BY count DESC,action`),
      query("SELECT min(created_at) AS started_at FROM activity_events"),
    ]);
    res.set("Cache-Control", "no-store").json({
      summary: summary.rows[0],
      users: users.rows,
      events: events.rows,
      actions: actions.rows,
      trackingStartedAt: tracking.rows[0].started_at,
    });
  }),
);
app.post(
  "/api/activity",
  auth,
  asyncRoute(async (req, res) => {
    const { page } = z
      .object({
        page: z.enum([
          "overview",
          "applications",
          "board",
          "tasks",
          "account",
          "admin",
          "application-detail",
        ]),
      })
      .parse(req.body);
    req.auditDetails = { page };
    res.status(204).end();
  }),
);
app.post(
  "/api/auth/logout",
  auth,
  asyncRoute(async (req, res) => {
    await query("DELETE FROM sessions WHERE token_hash=$1", [
      hash(req.cookies[cookieName]),
    ]);
    res.clearCookie(cookieName, cookieOptions).status(204).end();
  }),
);
app.post(
  "/api/auth/forgot-password",
  asyncRoute(async (req, res) => {
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    if (!mailReady) {
      res.status(503).json({ error: "Password recovery is unavailable" });
      return;
    }
    if (!(await limitLogin("reset:" + req.ip + ":" + email))) {
      res.status(429).json({ error: "Too many attempts. Try again later." });
      return;
    }
    const user = await query("SELECT id FROM users WHERE email=$1", [email]);
    if (user.rowCount) {
      const token = randomBytes(32).toString("base64url");
      await query(
        "INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '30 minutes')",
        [hash(token), user.rows[0].id],
      );
      try {
        await sendReset(email, origin + "/?reset=" + encodeURIComponent(token));
      } catch (e) {
        console.error("Password reset email failed", e);
      }
    }
    res.json({ message: "If the account exists, a reset link has been sent." });
  }),
);
app.post(
  "/api/auth/reset-password",
  asyncRoute(async (req, res) => {
    const { token, password } = z
      .object({
        token: z.string().min(32).max(128),
        password: z.string().min(12).max(128),
      })
      .parse(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "DELETE FROM password_resets WHERE token_hash=$1 AND expires_at>now() RETURNING user_id",
        [hash(token)],
      );
      if (!result.rowCount) {
        await client.query("ROLLBACK");
        res.status(400).json({ error: "Reset link is invalid or expired" });
        return;
      }
      await client.query("UPDATE users SET password_hash=$2 WHERE id=$1", [
        result.rows[0].user_id,
        await argon2.hash(password),
      ]);
      await client.query("DELETE FROM sessions WHERE user_id=$1", [
        result.rows[0].user_id,
      ]);
      await client.query("DELETE FROM extension_tokens WHERE user_id=$1", [
        result.rows[0].user_id,
      ]);
      await client.query("DELETE FROM password_resets WHERE user_id=$1", [
        result.rows[0].user_id,
      ]);
      await client.query("COMMIT");
      const actor = await query("SELECT email FROM users WHERE id=$1", [
        result.rows[0].user_id,
      ]);
      req.userId = result.rows[0].user_id;
      req.userEmail = actor.rows[0]?.email;
      res.json({ message: "Password updated. Please sign in." });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);
app.get(
  "/api/account/export",
  auth,
  asyncRoute(async (req, res) => {
    const [user, applications, events, tasks, activity] = await Promise.all([
      query("SELECT email,created_at FROM users WHERE id=$1", [req.userId]),
      query("SELECT * FROM applications WHERE user_id=$1 ORDER BY created_at", [
        req.userId,
      ]),
      query(
        "SELECT * FROM status_events WHERE user_id=$1 ORDER BY created_at",
        [req.userId],
      ),
      query("SELECT * FROM tasks WHERE user_id=$1 ORDER BY created_at", [
        req.userId,
      ]),
      query(
        `SELECT action,resource_type,resource_id,request_path,response_status,details,user_agent,created_at
         FROM activity_events WHERE user_id=$1 ORDER BY created_at`,
        [req.userId],
      ),
    ]);
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="jobflow-export.json"',
    );
    res.json({
      user: user.rows[0],
      applications: applications.rows,
      statusEvents: events.rows,
      tasks: tasks.rows,
      activityEvents: activity.rows,
    });
  }),
);
app.get(
  "/api/account/preferences",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query(
      "SELECT reminder_email_enabled,timezone FROM users WHERE id=$1",
      [req.userId],
    );
    res.json({ preferences: result.rows[0], emailAvailable: mailReady });
  }),
);
app.patch(
  "/api/account/preferences",
  auth,
  asyncRoute(async (req, res) => {
    const { reminderEmailEnabled, timezone } = z
      .object({
        reminderEmailEnabled: z.boolean(),
        timezone: z
          .string()
          .min(1)
          .max(100)
          .refine((v) => {
            try {
              new Intl.DateTimeFormat("en", { timeZone: v });
              return true;
            } catch {
              return false;
            }
          }, "Invalid timezone"),
      })
      .parse(req.body);
    if (reminderEmailEnabled && !mailReady) {
      res.status(503).json({ error: "Email reminders are unavailable" });
      return;
    }
    const result = await query(
      "UPDATE users SET reminder_email_enabled=$2,timezone=$3 WHERE id=$1 RETURNING reminder_email_enabled,timezone",
      [req.userId, reminderEmailEnabled, timezone],
    );
    res.json({ preferences: result.rows[0] });
  }),
);
app.delete(
  "/api/account",
  auth,
  asyncRoute(async (req, res) => {
    const { password } = z
      .object({ password: z.string().min(1) })
      .parse(req.body);
    const user = await query("SELECT password_hash FROM users WHERE id=$1", [
      req.userId,
    ]);
    if (
      !user.rowCount ||
      !(await argon2.verify(user.rows[0].password_hash, password))
    ) {
      res.status(403).json({ error: "Incorrect password" });
      return;
    }
    const deleted = await query(
      "WITH gmail AS MATERIALIZED (SELECT refresh_token FROM gmail_connections WHERE user_id=$1) DELETE FROM users WHERE id=$1 RETURNING (SELECT refresh_token FROM gmail)",
      [req.userId],
    );
    const token = deleted.rows[0]?.refresh_token;
    if (token) await revokeGmailToken(token, req.userId!);
    res.clearCookie(cookieName, cookieOptions).status(204).end();
  }),
);

app.get(
  "/api/applications",
  auth,
  asyncRoute(async (req, res) => {
    const status =
      typeof req.query.status === "string" &&
      statuses.includes(req.query.status as any)
        ? req.query.status
        : null;
    const search =
      typeof req.query.search === "string"
        ? req.query.search.slice(0, 100)
        : "";
    const page = Math.max(1, Math.min(1000, Number(req.query.page) || 1));
    const starred = req.query.starred === "true";
    const clause = `FROM applications WHERE user_id=$1 AND ($2::text IS NULL OR status=$2)
    AND (company ILIKE '%'||$3||'%' OR role ILIKE '%'||$3||'%') AND ($4::boolean=false OR is_starred=true)`;
    const [result, count] = await Promise.all([
      query(
        `SELECT * ${clause} ORDER BY is_starred DESC,updated_at DESC LIMIT 25 OFFSET $5`,
        [req.userId, status, search, starred, (page - 1) * 25],
      ),
      query(`SELECT count(*)::int AS total ${clause}`, [
        req.userId,
        status,
        search,
        starred,
      ]),
    ]);
    res.json({ applications: result.rows, page, total: count.rows[0].total });
  }),
);
app.get(
  "/api/shared-jobs",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query(
      `SELECT id,company,role,url,created_at,(user_id=$1) AS is_mine
       FROM shared_jobs ORDER BY created_at DESC LIMIT 100`,
      [req.userId],
    );
    res.set("Cache-Control", "no-store").json({ jobs: result.rows });
  }),
);
app.post(
  "/api/applications/:id/share",
  auth,
  asyncRoute(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const application = await query(
      "SELECT company,role,url,status FROM applications WHERE id=$1 AND user_id=$2",
      [id, req.userId],
    );
    if (!application.rowCount) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    const job = application.rows[0];
    if (job.status === "saved" || !job.url) {
      res.status(400).json({
        error:
          "Mark this job as applied and add its job posting URL before sharing.",
      });
      return;
    }
    let address: URL;
    try {
      address = new URL(job.url);
    } catch {
      res.status(400).json({ error: "Add a valid job posting URL first." });
      return;
    }
    if (
      !["http:", "https:"].includes(address.protocol) ||
      address.username ||
      address.password
    ) {
      res.status(400).json({ error: "Add a valid job posting URL first." });
      return;
    }
    const result = await query(
      `INSERT INTO shared_jobs(application_id,user_id,company,role,url)
       VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(application_id) DO UPDATE SET company=excluded.company,role=excluded.role,url=excluded.url
       RETURNING id`,
      [id, req.userId, job.company, job.role, address.href],
    );
    res.status(201).json({ id: result.rows[0].id });
  }),
);
app.delete(
  "/api/shared-jobs/:id",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query(
      "DELETE FROM shared_jobs WHERE id=$1 AND user_id=$2",
      [idSchema.parse(req.params.id), req.userId],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "Shared job not found" });
      return;
    }
    res.status(204).end();
  }),
);
app.get(
  "/api/board",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query(
      "SELECT id,company,role,status,deadline,updated_at,is_starred FROM applications WHERE user_id=$1 ORDER BY is_starred DESC,updated_at DESC",
      [req.userId],
    );
    res.json({ applications: result.rows });
  }),
);
app.get(
  "/api/tasks",
  auth,
  asyncRoute(async (req, res) => {
    const done = req.query.done === "true";
    const result = await query(
      `SELECT t.id,t.application_id,t.title,t.due_at,t.done,a.company,a.role
    FROM tasks t JOIN applications a ON a.id=t.application_id
    WHERE t.user_id=$1 AND t.done=$2 ORDER BY t.due_at NULLS LAST,t.created_at DESC`,
      [req.userId, done],
    );
    res.json({ tasks: result.rows });
  }),
);
app.get(
  "/api/tasks/suggestions",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query(
      `WITH candidates AS (
        SELECT id,company,role,status,updated_at,
          CASE status
            WHEN 'saved' THEN 'Submit this application'
            WHEN 'applied' THEN 'Follow up on application'
            WHEN 'assessment' THEN 'Complete assessment'
            WHEN 'interview' THEN 'Prepare for interview'
            WHEN 'offer' THEN 'Review offer'
          END AS title
        FROM applications WHERE user_id=$1 AND status IN ('saved','applied','assessment','interview','offer')
      )
      SELECT c.id AS application_id,c.company,c.role,c.status,c.title,
        CASE WHEN c.status='applied'
          THEN greatest(c.updated_at+interval '7 days',now()+interval '1 day')
          ELSE now()+interval '1 day' END AS due_at
      FROM candidates c
      WHERE NOT EXISTS (
        SELECT 1 FROM tasks t WHERE t.application_id=c.id AND t.title=c.title
      )
      ORDER BY c.updated_at DESC LIMIT 8`,
      [req.userId],
    );
    res.json({ suggestions: result.rows });
  }),
);
app.get(
  "/api/applications/duplicates",
  auth,
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        company: z.string().trim().max(120).default(""),
        role: z.string().trim().max(120).default(""),
        url: z.string().max(2048).default(""),
        excludeId: z.uuid().optional(),
      })
      .parse(req.query);
    let key: string | null = null;
    try {
      key = urlKey(input.url);
    } catch {
      res.status(400).json({ error: "Invalid job URL" });
      return;
    }
    const result = await query(
      `SELECT id,company,role,status,url FROM applications WHERE user_id=$1 AND ($2::uuid IS NULL OR id<>$2)
    AND (($3::text IS NOT NULL AND url_key=$3) OR (lower(trim(company))=lower($4) AND lower(trim(role))=lower($5)))
    ORDER BY updated_at DESC LIMIT 5`,
      [req.userId, input.excludeId || null, key, input.company, input.role],
    );
    res.json({ duplicates: result.rows });
  }),
);
app.post(
  "/api/applications",
  auth,
  asyncRoute(async (req, res) => {
    const d = applicationSchema.parse(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO applications(user_id,company,role,url,url_key,location,deadline,notes)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          req.userId,
          d.company,
          d.role,
          d.url || null,
          urlKey(d.url),
          d.location || null,
          d.deadline || null,
          d.notes || "",
        ],
      );
      await client.query(
        "INSERT INTO status_events(application_id,user_id,status) VALUES($1,$2,$3)",
        [result.rows[0].id, req.userId, "saved"],
      );
      await client.query("COMMIT");
      res.status(201).json({ application: result.rows[0] });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);
app.get(
  "/api/applications/:id",
  auth,
  asyncRoute(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const [a, events, tasks] = await Promise.all([
      query("SELECT * FROM applications WHERE id=$1 AND user_id=$2", [
        id,
        req.userId,
      ]),
      query(
        "SELECT id,status,created_at FROM status_events WHERE application_id=$1 AND user_id=$2 ORDER BY created_at DESC",
        [id, req.userId],
      ),
      query(
        "SELECT * FROM tasks WHERE application_id=$1 AND user_id=$2 ORDER BY done,due_at NULLS LAST",
        [id, req.userId],
      ),
    ]);
    if (!a.rowCount) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    res.json({
      application: a.rows[0],
      events: events.rows,
      tasks: tasks.rows,
    });
  }),
);
app.patch(
  "/api/applications/:id",
  auth,
  asyncRoute(async (req, res) => {
    const id = idSchema.parse(req.params.id),
      d = applicationSchema.parse(req.body);
    const result = await query(
      `UPDATE applications SET company=$3,role=$4,url=$5,url_key=$6,location=$7,deadline=$8,notes=$9,updated_at=now(),
    deadline_reminder_sent_at=CASE WHEN deadline IS DISTINCT FROM $8::date THEN NULL ELSE deadline_reminder_sent_at END,
    deadline_reminder_claimed_at=CASE WHEN deadline IS DISTINCT FROM $8::date THEN NULL ELSE deadline_reminder_claimed_at END
    WHERE id=$1 AND user_id=$2 RETURNING *`,
      [
        id,
        req.userId,
        d.company,
        d.role,
        d.url || null,
        urlKey(d.url),
        d.location || null,
        d.deadline || null,
        d.notes || "",
      ],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    res.json({ application: result.rows[0] });
  }),
);
app.post(
  "/api/applications/:id/status",
  auth,
  asyncRoute(async (req, res) => {
    const id = idSchema.parse(req.params.id),
      { status } = z.object({ status: z.enum(statuses) }).parse(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "UPDATE applications SET status=$3,updated_at=now() WHERE id=$1 AND user_id=$2 AND status<>$3 RETURNING *",
        [id, req.userId, status],
      );
      if (!result.rowCount) {
        await client.query("ROLLBACK");
        res
          .status(409)
          .json({ error: "Application missing or already in this stage" });
        return;
      }
      await client.query(
        "INSERT INTO status_events(application_id,user_id,status) VALUES($1,$2,$3)",
        [id, req.userId, status],
      );
      await client.query("COMMIT");
      res.json({ application: result.rows[0] });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);
app.patch(
  "/api/applications/:id/star",
  auth,
  asyncRoute(async (req, res) => {
    const { starred } = z.object({ starred: z.boolean() }).parse(req.body);
    const result = await query(
      "UPDATE applications SET is_starred=$3,updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING *",
      [idSchema.parse(req.params.id), req.userId, starred],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    res.json({ application: result.rows[0] });
  }),
);
app.delete(
  "/api/applications/:id",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query(
      "DELETE FROM applications WHERE id=$1 AND user_id=$2",
      [idSchema.parse(req.params.id), req.userId],
    );
    res.status(result.rowCount ? 204 : 404).end();
  }),
);
app.post(
  "/api/applications/:id/tasks",
  auth,
  asyncRoute(async (req, res) => {
    const id = idSchema.parse(req.params.id),
      d = taskSchema.parse(req.body);
    const result = await query(
      `INSERT INTO tasks(application_id,user_id,title,due_at)
    SELECT id,user_id,$3,$4 FROM applications WHERE id=$1 AND user_id=$2 RETURNING *`,
      [id, req.userId, d.title, d.dueAt || null],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    res.status(201).json({ task: result.rows[0] });
  }),
);
app.patch(
  "/api/tasks/:id",
  auth,
  asyncRoute(async (req, res) => {
    const d = z
      .object({
        done: z.boolean().optional(),
        title: z.string().trim().min(1).max(200).optional(),
        dueAt: z.iso.datetime({ offset: true }).nullable().optional(),
      })
      .refine((v) => Object.keys(v).length > 0)
      .parse(req.body);
    const hasDue = Object.hasOwn(d, "dueAt");
    const result = await query(
      `UPDATE tasks SET done=COALESCE($3,done),title=COALESCE($4,title),
    due_at=CASE WHEN $5::boolean THEN $6::timestamptz ELSE due_at END,
    reminder_sent_at=CASE WHEN $5::boolean AND due_at IS DISTINCT FROM $6::timestamptz THEN NULL ELSE reminder_sent_at END,
    reminder_claimed_at=CASE WHEN $5::boolean AND due_at IS DISTINCT FROM $6::timestamptz THEN NULL ELSE reminder_claimed_at END
    WHERE id=$1 AND user_id=$2 RETURNING *`,
      [
        idSchema.parse(req.params.id),
        req.userId,
        d.done ?? null,
        d.title ?? null,
        hasDue,
        d.dueAt ?? null,
      ],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "Task not found" });
      return;
    }
    res.json({ task: result.rows[0] });
  }),
);
app.delete(
  "/api/tasks/:id",
  auth,
  asyncRoute(async (req, res) => {
    const result = await query("DELETE FROM tasks WHERE id=$1 AND user_id=$2", [
      idSchema.parse(req.params.id),
      req.userId,
    ]);
    res.status(result.rowCount ? 204 : 404).end();
  }),
);
app.get(
  "/api/dashboard",
  auth,
  asyncRoute(async (req, res) => {
    const [counts, tasks, analytics, weekly, followUps, deadlines] =
      await Promise.all([
        query(
          "SELECT status,count(*)::int AS count FROM applications WHERE user_id=$1 GROUP BY status",
          [req.userId],
        ),
        query(
          `SELECT t.id,t.application_id,t.title,t.due_at,a.company,a.role FROM tasks t JOIN applications a ON a.id=t.application_id
      WHERE t.user_id=$1 AND t.done=false ORDER BY t.due_at NULLS LAST LIMIT 10`,
          [req.userId],
        ),
        query(
          `SELECT count(*) FILTER (WHERE EXISTS(SELECT 1 FROM status_events e WHERE e.application_id=a.id AND e.status IN ('applied','assessment','interview','offer','rejected')))::int AS applied,
      count(*) FILTER (WHERE EXISTS(SELECT 1 FROM status_events e WHERE e.application_id=a.id AND e.status='interview'))::int AS interviewed
      FROM applications a WHERE a.user_id=$1`,
          [req.userId],
        ),
        query(
          `SELECT to_char(date_trunc('week',created_at AT TIME ZONE 'UTC'),'YYYY-MM-DD') AS week,count(*)::int AS count
      FROM status_events WHERE user_id=$1 AND status='applied' AND created_at>=now()-interval '8 weeks'
      GROUP BY 1 ORDER BY 1`,
          [req.userId],
        ),
        query(
          `SELECT id,company,role,updated_at FROM applications WHERE user_id=$1 AND status='applied'
      AND updated_at<now()-interval '7 days' AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.application_id=applications.id AND t.done=false)
      ORDER BY updated_at ASC LIMIT 5`,
          [req.userId],
        ),
        query(
          `SELECT a.id,a.company,a.role,a.deadline FROM applications a JOIN users u ON u.id=a.user_id
      WHERE a.user_id=$1 AND a.deadline>=(now() AT TIME ZONE u.timezone)::date
      AND a.deadline<=(now() AT TIME ZONE u.timezone)::date+7 ORDER BY a.deadline ASC LIMIT 5`,
          [req.userId],
        ),
      ]);
    res.json({
      counts: counts.rows,
      tasks: tasks.rows,
      analytics: analytics.rows[0],
      weekly: weekly.rows,
      followUps: followUps.rows,
      deadlines: deadlines.rows,
    });
  }),
);
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "Invalid input",
      details: err.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
    return;
  }
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({ error: "Invalid JSON" });
    return;
  }
  console.error(err);
  res.status(500).json({ error: "Server error" });
});
export default app;
