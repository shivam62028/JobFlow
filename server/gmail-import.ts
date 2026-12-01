import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";
import { convert } from "html-to-text";
import { z } from "zod";
import { query } from "./db.js";
import { saveConfirmation } from "./email-import.js";

const clientId = process.env.GOOGLE_GMAIL_CLIENT_ID;
const clientSecret = process.env.GOOGLE_GMAIL_CLIENT_SECRET;
const key = Buffer.from(
  process.env.GMAIL_IMPORT_ENCRYPTION_KEY ?? "",
  "base64",
);
const available = Boolean(clientId && clientSecret && key.length === 32);
const redirectUri = process.env.APP_ORIGIN + "/api/account/gmail/callback";
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const gmail = "https://gmail.googleapis.com/gmail/v1/users/me";
const isProd = process.env.NODE_ENV === "production";
const flowCookie = isProd ? "__Host-jobflow-gmail" : "jobflow-gmail";
const cookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "lax" as const,
  path: "/",
};
const secret = () => randomBytes(32).toString("base64url");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
// Gmail search is only a candidate filter. parseConfirmation rejects job alerts and
// other messages that do not acknowledge an actual application.
const confirmationQuery =
  "{application applying applied candidature} -in:sent -in:drafts";
type Connection = {
  id: string;
  user_id: string;
  email: string;
  refresh_token: string;
  synced_at: Date | null;
  cursor_at: Date;
  scan_until: Date | null;
  page_token: string | null;
  sync_error: string | null;
};

function encrypt(value: string, userId: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(userId));
  const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString("base64");
}
function decrypt(value: string, userId: string) {
  const bytes = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(userId));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    cipher.update(bytes.subarray(28)),
    cipher.final(),
  ]).toString("utf8");
}
async function tokenRequest(fields: Record<string, string>) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: clientId!,
      client_secret: clientSecret!,
      ...fields,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const result = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
    error?: string;
  };
  if (!response.ok) throw new GoogleFailure(result.error === "invalid_grant");
  return result;
}
class GoogleFailure extends Error {
  constructor(
    readonly reconnect = false,
    readonly status?: number,
  ) {
    super("Google request failed");
  }
}
async function gmailRequest(path: string, token: string) {
  const response = await fetch(gmail + path, {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok)
    throw new GoogleFailure(response.status === 401, response.status);
  return response.json();
}
export async function gmailSettings(req: Request, res: Response) {
  const result = await query(
    "SELECT email,synced_at,sync_error FROM gmail_connections WHERE user_id=$1",
    [req.userId],
  );
  const row = result.rows[0];
  res.set("Cache-Control", "no-store").json({
    available,
    email: row?.email ?? null,
    syncedAt: row?.synced_at ?? null,
    problem: row?.sync_error ?? null,
  });
}

export async function startGmailConnection(req: Request, res: Response) {
  if (!available) {
    res.status(503).json({ error: "Gmail connection is not configured" });
    return;
  }
  if (
    (
      await query("SELECT 1 FROM gmail_connections WHERE user_id=$1", [
        req.userId,
      ])
    ).rowCount
  ) {
    res
      .status(409)
      .json({ error: "Disconnect your current Gmail account first." });
    return;
  }
  const state = secret();
  const verifier = secret();
  const session = req.cookies[isProd ? "__Host-jobflow" : "jobflow"];
  await query(
    "INSERT INTO gmail_oauth_attempts(user_id,state_hash,session_hash,verifier,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes') ON CONFLICT(user_id) DO UPDATE SET state_hash=excluded.state_hash,session_hash=excluded.session_hash,verifier=excluded.verifier,expires_at=excluded.expires_at",
    [req.userId, hash(state), hash(session), verifier],
  );
  const params = new URLSearchParams({
    client_id: clientId!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope,
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  res.cookie(flowCookie, state, { ...cookieOptions, maxAge: 600000 });
  res
    .set("Cache-Control", "no-store")
    .json({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + params });
}

export async function gmailCallback(req: Request, res: Response) {
  const back = (result: string) =>
    res
      .set("Cache-Control", "no-store")
      .set("Referrer-Policy", "no-referrer")
      .clearCookie(flowCookie, cookieOptions)
      .redirect(303, "/?settings=email&gmail=" + result);
  const { state, code } = req.query;
  const cookie = req.cookies[flowCookie];
  if (
    !available ||
    typeof state !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    typeof cookie !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(cookie) ||
    !timingSafeEqual(Buffer.from(state), Buffer.from(cookie))
  ) {
    back("expired");
    return;
  }
  const { rows } = await query(
    "DELETE FROM gmail_oauth_attempts a USING sessions s WHERE a.state_hash=$1 AND a.session_hash=s.token_hash AND a.user_id=s.user_id AND a.expires_at>now() AND s.expires_at>now() RETURNING a.user_id,a.verifier,a.session_hash",
    [hash(state)],
  );
  const attempt = rows[0];
  if (!attempt) {
    back("expired");
    return;
  }
  if (typeof code !== "string" || code.length > 4096) {
    back("cancelled");
    return;
  }
  try {
    const tokens = await tokenRequest({
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
      code_verifier: attempt.verifier,
    });
    if (
      !tokens.refresh_token ||
      !tokens.access_token ||
      !tokens.scope?.split(" ").includes(scope)
    ) {
      back("permission");
      return;
    }
    const profile = z
      .object({ emailAddress: z.email().max(254) })
      .parse(await gmailRequest("/profile", tokens.access_token));
    const inserted = await query(
      "INSERT INTO gmail_connections(user_id,email,refresh_token) SELECT user_id,$2,$3 FROM sessions WHERE token_hash=$1 AND expires_at>now() ON CONFLICT(user_id) DO NOTHING",
      [
        attempt.session_hash,
        profile.emailAddress,
        encrypt(tokens.refresh_token, attempt.user_id),
      ],
    );
    back(inserted.rowCount ? "connected" : "expired");
  } catch {
    back("failed");
  }
}

export async function revokeGmailToken(sealed: string, userId: string) {
  if (key.length !== 32) return false;
  try {
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      body: new URLSearchParams({ token: decrypt(sealed, userId) }),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function disconnectGmail(req: Request, res: Response) {
  const { rows } = await query(
    "DELETE FROM gmail_connections WHERE user_id=$1 RETURNING refresh_token",
    [req.userId],
  );
  await query("DELETE FROM gmail_oauth_attempts WHERE user_id=$1", [
    req.userId,
  ]);
  const revoked =
    !rows.length ||
    (await revokeGmailToken(rows[0].refresh_token, req.userId!));
  res.json({ revoked });
}

export async function scheduleGmailSync(req: Request, res: Response) {
  if (!available) {
    res.status(503).json({ error: "Gmail connection is not configured" });
    return;
  }
  const result = await query(
    "UPDATE gmail_connections SET sync_after=now() WHERE user_id=$1 AND sync_error IS DISTINCT FROM 'reconnect' AND sync_after<=now()+interval '5 minutes'",
    [req.userId],
  );
  if (!result.rowCount) {
    res.status(409).json({
      error:
        "Gmail may already be checking. If reconnect is shown, disconnect and connect again.",
    });
    return;
  }
  res.status(202).json({ queued: true });
}

type MessagePart = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: MessagePart[];
};
function readMessage(payload: MessagePart) {
  const header = (name: string) =>
    payload.headers?.find((header) => header.name.toLowerCase() === name)
      ?.value ?? "";
  const parts = [payload];
  let text = "",
    html = "";
  for (let i = 0; i < Math.min(parts.length, 100); i++) {
    const part = parts[i];
    if (part.filename) continue;
    if (part.parts) parts.push(...part.parts.slice(0, 100));
    const encoded = part.body?.data;
    if (!encoded) continue;
    if (!text && part.mimeType === "text/plain")
      text = Buffer.from(encoded.slice(0, 64000), "base64url").toString("utf8");
    if (!html && part.mimeType === "text/html")
      html = Buffer.from(encoded.slice(0, 100000), "base64url").toString(
        "utf8",
      );
  }
  return {
    subject: header("subject").slice(0, 240),
    from: header("from").slice(0, 512),
    body: (
      text ||
      convert(html, {
        wordwrap: false,
        selectors: [{ selector: "img", format: "skip" }],
      })
    ).slice(0, 12000),
  };
}

async function syncPage(connection: Connection) {
  const token = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: decrypt(connection.refresh_token, connection.user_id),
  });
  if (!token.access_token) throw new GoogleFailure(true);
  const until = connection.scan_until ?? new Date();
  const from = Math.floor(connection.cursor_at.getTime() / 1000);
  const to = Math.floor(until.getTime() / 1000);
  const params = new URLSearchParams({
    q: confirmationQuery + " after:" + from + " before:" + to,
    maxResults: "30",
    fields: "messages(id),nextPageToken",
  });
  if (connection.page_token) params.set("pageToken", connection.page_token);
  const list = z
    .object({
      messages: z
        .array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }))
        .optional(),
      nextPageToken: z.string().optional(),
    })
    .parse(await gmailRequest("/messages?" + params, token.access_token));
  for (const message of list.messages ?? []) {
    const messageKey = hash(
      "gmail:" + connection.email.toLowerCase() + ":" + message.id,
    );
    if (
      (
        await query(
          "SELECT 1 FROM email_imports WHERE user_id=$1 AND message_key=$2 AND status<>'review'",
          [connection.user_id, messageKey],
        )
      ).rowCount
    )
      continue;
    let record: { payload?: MessagePart };
    try {
      record = await gmailRequest(
        "/messages/" + message.id + "?format=full&fields=payload",
        token.access_token,
      );
    } catch (e) {
      if (e instanceof GoogleFailure && e.status === 404) continue;
      throw e;
    }
    if (!record.payload) continue;
    const { subject, body, from } = readMessage(record.payload);
    await saveConfirmation(connection.user_id, subject, body, messageKey, {
      gmailConnection: connection.id,
      from,
    });
  }
  if (list.nextPageToken) {
    await query(
      "UPDATE gmail_connections SET scan_until=$2,page_token=$3,sync_after=now(),sync_error=NULL WHERE id=$1",
      [connection.id, until, list.nextPageToken],
    );
  } else {
    await query(
      "UPDATE gmail_connections SET cursor_at=$2::timestamptz-interval '2 minutes',scan_until=NULL,page_token=NULL,synced_at=now(),sync_after=now()+interval '5 minutes',sync_error=NULL WHERE id=$1",
      [connection.id, until],
    );
  }
}

export async function runGmailSync() {
  if (!available) return;
  const { rows } = await query(
    "UPDATE gmail_connections SET cursor_at=CASE WHEN confirmation_scan_version<2 THEN LEAST(cursor_at,now()-interval '7 days') ELSE cursor_at END,page_token=CASE WHEN confirmation_scan_version<2 THEN NULL ELSE page_token END,scan_until=CASE WHEN confirmation_scan_version<2 THEN NULL ELSE scan_until END,confirmation_scan_version=2,sync_after=now()+interval '10 minutes' WHERE id=(SELECT id FROM gmail_connections WHERE sync_after<=now() AND sync_error IS DISTINCT FROM 'reconnect' ORDER BY sync_after LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *",
  );
  const connection: Connection | undefined = rows[0];
  if (!connection) return;
  try {
    await syncPage(connection);
  } catch (e) {
    console.error(
      "Gmail sync failed",
      e instanceof GoogleFailure
        ? `Google HTTP ${e.status ?? "token"}`
        : e instanceof Error
          ? e.name
          : "unknown",
    );
    await query(
      "UPDATE gmail_connections SET sync_error=$2,sync_after=now()+interval '5 minutes',page_token=NULL,scan_until=NULL WHERE id=$1",
      [
        connection.id,
        e instanceof GoogleFailure && e.reconnect ? "reconnect" : "retry",
      ],
    );
  }
}

export function startGmailSyncWorker() {
  if (!available) return;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runGmailSync();
    } catch {
      console.error("Gmail sync worker could not update its queue");
    } finally {
      busy = false;
    }
  }, 15000);
  timer.unref();
}
