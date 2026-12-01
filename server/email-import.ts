import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { PoolClient } from "pg";
import { convert } from "html-to-text";
import { Webhook } from "svix";
import { z } from "zod";
import { pool, query } from "./db.js";

const details = z.object({
  company: z.string().trim().min(1).max(120),
  role: z.string().trim().min(1).max(120),
});
const input = z.object({
  subject: z.string().trim().max(240).default(""),
  text: z.string().trim().min(1).max(12000),
});
const eventSchema = z.object({
  type: z.literal("email.received"),
  data: z.object({
    email_id: z.uuid(),
    to: z.array(z.string()),
    received_for: z.array(z.string()).optional(),
    subject: z.string().nullish(),
    from: z.string(),
  }),
});
const domain = process.env.EMAIL_IMPORT_DOMAIN?.trim().toLowerCase();
const apiKey = process.env.RESEND_RECEIVING_API_KEY;
const webhookSecret = process.env.RESEND_RECEIVING_WEBHOOK_SECRET;
const forwardingAvailable = Boolean(
  domain && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) && apiKey && webhookSecret,
);

const clean = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const confirmWording =
  /\b(?:(?:thank(?:s| you) for applying|thank you for (?:submitting|your) application)|(?:your )?application (?:has been |was |successfully )?(?:received|submitted)|we(?:'ve| have)? received your application|application (?:submission )?confirmation|you(?:'ve| have) (?:successfully )?applied|(?:we|our team) (?:have )?(?:received|reviewing) your application)\b/i;
const unrelatedSubject =
  /\b(interview|assessment|rejection|regret|declined|offer|withdrawn|not selected|status update|verify your email)\b/i;

function companyFromAcknowledgement(text: string, from: string) {
  const acknowledgement = text.match(
    /\b(?:thanks|thank you)\s+for\s+applying\s+to\s+([^\r\n]{1,180})/i,
  )?.[1];
  if (!acknowledgement) return;
  const name = from
    .match(/^\s*"?([^"<]+?)"?\s*<[^<>]+>\s*$/)?.[1]
    ?.replace(
      /\s+(?:(?:talent acquisition|recruiting|recruitment|hiring)(?:\s+team)?|careers|team)$/i,
      "",
    )
    .trim();
  if (
    name &&
    !/^(?:no[ -]?reply|recruiting|recruitment|hiring|careers|team|hr)$/i.test(
      name,
    )
  ) {
    const candidate = name.toLowerCase();
    const mentioned = acknowledgement.toLowerCase();
    if (
      mentioned.startsWith(candidate) &&
      /^(?:[.!?,]|\s|$)/.test(mentioned.slice(candidate.length))
    )
      return name;
  }
  const company = acknowledgement.match(
    /^(.{1,120}?)(?:\s+for\s+(?:the|our)\b|[.!?](?=\s|$))/i,
  )?.[1];
  if (company && !/^(?:us(?:\s|$)|(?:our|this|work|join|be)\b)/i.test(company))
    return company;
}

function companyFromSender(from: string) {
  const display = from.match(/^\s*"?([^"<]+?)"?\s*<[^<>]+>\s*$/)?.[1];
  const name = display
    ?.match(
      /^(.+?)\s+(?:(?:talent acquisition|recruiting|recruitment|hiring|talent)(?:\s+team)?|careers|jobs|team)$/i,
    )?.[1]
    ?.trim();
  return name &&
    name.length <= 120 &&
    !/^(?:no[ -]?reply|recruiting|recruitment|hiring|careers|jobs|team|hr|notifications)$/i.test(
      name,
    )
    ? name
    : undefined;
}

export function parseConfirmation(subject: string, text: string, from = "") {
  const normalized = subject.replace(/^(?:\s*(?:fwd?|re):)+\s*/i, "");
  const received = normalized.match(
    /^application\s+for\s+(?:the\s+)?(.{1,120}?)\s+(?:(?:was|has been)\s+)?(?:received|submitted)(?:\s*[,!.]\s*(?:thank(?:s| you)[.!]?)?)?$/i,
  );
  const [heading, pipeRole, pipeCompany, ...extra] = normalized
    .split(/\s*\|\|\s*/)
    .map((part) => part.trim());
  const structured =
    /\b(?:we(?:'ve| have)? received your application|your application (?:was |has been )?received)[.!]?$/i.test(
      heading,
    ) && Boolean(pipeRole && pipeCompany && !extra.length);
  const confirmsSubject = Boolean(received || confirmWording.test(normalized));
  if (unrelatedSubject.test(normalized) && !confirmsSubject) return null;
  if (!confirmsSubject && !confirmWording.test(text.replace(/\s+/g, " ")))
    return null;
  const fields = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const field = line.match(
      /^\s*(company(?: name)?|employer|(?:job |position |role )?title|role|position|job)\s*:\s*(.+)$/i,
    );
    if (field)
      fields.set(field[1].toLowerCase(), clean(field[2]).slice(0, 120));
  }
  const read = (...keys: string[]) =>
    keys.map((key) => fields.get(key)).find(Boolean);
  const title = normalized.match(
    /^(?:thanks|thank you) for applying (?:for|to)\s+(?:the\s+)?(.+?)\s+at\s+(.+?)[.!]?$/i,
  );
  const sentence = text.match(
    /\b(?:thanks|thank you) for applying (?:for|to) (?:the )?([^\r\n]{1,120}?) (?:position|role) at ([^\r\n!?]{1,120}?)(?:[.!?](?=\s|$)|\r?\n|$)/i,
  );
  const subjectCompany = normalized.match(
    /^(?:thank(?:s| you) for applying to|your application to)\s+(.{2,120}?)[.!]?$/i,
  )?.[1];
  const applicationSentence = text.match(
    /\b(?:your application|you applied|thank(?:s| you) for applying)\s+(?:for|to)\s+(?:the\s+)?([^\r\n.!?]{2,120}?)\s+(?:position|role|job)\s+(?:at|with)\s+([^\r\n.!?]{2,120}?)(?:[.!?](?=\s|$)|\r?\n|$)/i,
  );
  const bodyRole = text.match(
    /\b(?:your application|you applied|thank(?:s| you) for applying)\s+for\s+(?:the\s+)?([^\r\n.!?]{2,120}?)\s+(?:position|role|job)\b/i,
  )?.[1];
  const company =
    read("company", "company name", "employer") ||
    title?.[2] ||
    sentence?.[2] ||
    applicationSentence?.[2] ||
    (structured ? pipeCompany : undefined) ||
    subjectCompany ||
    companyFromAcknowledgement(text, from) ||
    companyFromSender(from);
  const role =
    read(
      "job title",
      "position title",
      "role title",
      "title",
      "role",
      "position",
      "job",
    ) ||
    title?.[1] ||
    sentence?.[1] ||
    applicationSentence?.[1] ||
    bodyRole ||
    (structured ? pipeRole : undefined) ||
    received?.[1];
  return {
    company: company ? clean(company).slice(0, 120) : null,
    role: role ? clean(role).slice(0, 120) : null,
  };
}

export const captureLock = (client: PoolClient, userId: string) =>
  client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "job-capture:" + userId,
  ]);

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function applicationMatches(
  client: PoolClient,
  userId: string,
  company: string,
  role: string,
) {
  return client.query(
    "SELECT id,status,url_key FROM applications WHERE user_id=$1 AND lower(regexp_replace(btrim(company),'[[:space:]]+',' ','g'))=lower(regexp_replace(btrim($2),'[[:space:]]+',' ','g')) AND lower(regexp_replace(btrim(role),'[[:space:]]+',' ','g'))=lower(regexp_replace(btrim($3),'[[:space:]]+',' ','g')) ORDER BY created_at DESC LIMIT 2 FOR UPDATE",
    [userId, company, role],
  );
}

async function applyConfirmation(
  client: PoolClient,
  userId: string,
  company: string,
  role: string,
) {
  const { rows } = await applicationMatches(client, userId, company, role);
  if (rows.length > 1) return null;
  const match = rows[0];
  let id = match?.id;
  if (!match) {
    const result = await client.query(
      "INSERT INTO applications(user_id,company,role,status) VALUES($1,$2,$3,'applied') RETURNING id",
      [userId, company, role],
    );
    id = result.rows[0].id;
  } else if (match.status === "saved") {
    await client.query(
      "UPDATE applications SET status='applied',updated_at=now() WHERE id=$1",
      [id],
    );
  }
  if (!match || match.status === "saved") {
    await client.query(
      "INSERT INTO status_events(user_id,application_id,status) VALUES($1,$2,'applied')",
      [userId, id],
    );
  }
  return { id: id as string, status: match ? "matched" : "imported" };
}

export async function saveConfirmation(
  userId: string,
  subject: string,
  body: string,
  key: string,
  source?: { alias: string } | { gmailConnection: string; from: string },
) {
  const gmail = source && "gmailConnection" in source ? source : undefined;
  const parsed = parseConfirmation(subject, body, gmail?.from);
  if (!parsed) return "ignored";
  return transaction(async (client) => {
    await captureLock(client, userId);
    if (source && "alias" in source) {
      const active = await client.query(
        "SELECT 1 FROM email_import_addresses WHERE user_id=$1 AND alias=$2 FOR UPDATE",
        [userId, source.alias],
      );
      if (!active.rowCount) return "ignored";
    }
    if (source && "gmailConnection" in source) {
      const active = await client.query(
        "SELECT 1 FROM gmail_connections WHERE user_id=$1 AND id=$2 FOR UPDATE",
        [userId, source.gmailConnection],
      );
      if (!active.rowCount) return "ignored";
    }
    const result = await client.query(
      "INSERT INTO email_imports(user_id,message_key,subject,company,role,status) VALUES($1,$2,$3,$4,$5,'review') ON CONFLICT(user_id,message_key) DO NOTHING RETURNING id",
      [
        userId,
        key,
        clean(subject).slice(0, 240) || "Application confirmation",
        parsed.company,
        parsed.role,
      ],
    );
    let id = result.rows[0]?.id;
    let { company, role } = parsed;
    if (!id) {
      if (!gmail) return "duplicate";
      const review = await client.query(
        "SELECT id,company,role FROM email_imports WHERE user_id=$1 AND message_key=$2 AND status='review' FOR UPDATE",
        [userId, key],
      );
      const existing = review.rows[0];
      if (!existing) return "duplicate";
      id = existing.id;
      company = existing.company ?? company;
      role = existing.role ?? role;
      await client.query(
        "UPDATE email_imports SET company=$2,role=$3 WHERE id=$1",
        [id, company, role],
      );
    }
    if (!company || !role) return "review";
    const applied = await applyConfirmation(client, userId, company, role);
    if (!applied) return "review";
    await client.query(
      "UPDATE email_imports SET status=$2,application_id=$3 WHERE id=$1",
      [id, applied.status, applied.id],
    );
    return applied.status;
  });
}

export async function receiveEmail(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!forwardingAvailable || !webhookSecret) {
    res.status(503).json({ error: "Email forwarding is not configured" });
    return;
  }
  let payload: unknown;
  try {
    new Webhook(webhookSecret).verify(req.body, {
      "svix-id": req.get("svix-id") ?? "",
      "svix-timestamp": req.get("svix-timestamp") ?? "",
      "svix-signature": req.get("svix-signature") ?? "",
    });
    payload = JSON.parse(req.body);
  } catch {
    res.status(401).json({ error: "Invalid webhook signature" });
    return;
  }
  const parsed = eventSchema.safeParse(payload);
  if (!parsed.success) {
    res.status(200).json({ received: true });
    return;
  }
  try {
    const event = parsed.data.data;
    const recipients = (
      event.received_for?.length ? event.received_for : event.to
    ).map((value) => value.toLowerCase());
    const aliases = recipients
      .filter((value) => value.endsWith("@" + domain))
      .map((value) => value.split("@")[0])
      .filter((value) => /^jf-[0-9a-f]{32}$/.test(value));
    const accounts = await query(
      "SELECT user_id,alias FROM email_import_addresses WHERE alias=ANY($1::text[])",
      [aliases],
    );
    if (!accounts.rowCount) {
      res.json({ received: true });
      return;
    }
    const response = await fetch(
      "https://api.resend.com/emails/receiving/" + event.email_id,
      {
        headers: { Authorization: "Bearer " + apiKey },
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!response.ok) {
      res.status(503).json({ error: "Unable to retrieve the message" });
      return;
    }
    const mail = z
      .object({
        text: z.string().nullish(),
        html: z.string().nullish(),
        authentication: z.object({ dmarc: z.string().nullish() }).nullish(),
      })
      .parse(await response.json());
    const subject = (event.subject || "").slice(0, 240);
    const body =
      mail.text?.slice(0, 12000) ||
      convert(mail.html?.slice(0, 75000) || "", {
        wordwrap: false,
        selectors: [{ selector: "img", format: "skip" }],
      }).slice(0, 12000);
    const gmail =
      /^forwarding-noreply@(?:google|gmail)\.com$/i.test(event.from) &&
      mail.authentication?.dmarc === "pass" &&
      /forwarding confirmation/i.test(subject);
    for (const account of accounts.rows) {
      if (gmail) {
        const code =
          body.match(/confirmation code\s*:\s*(\d{5,12})\b/i)?.[1] ?? null;
        const link =
          body.match(
            /https:\/\/mail\.google\.com\/mail\/vf-[A-Za-z0-9_-]+/i,
          )?.[0] ?? null;
        if (code || link) {
          await query(
            "UPDATE email_import_addresses SET gmail_code=$3,gmail_link=$4,gmail_expires_at=now()+interval '1 day' WHERE user_id=$1 AND alias=$2",
            [account.user_id, account.alias, code, link],
          );
        }
      } else {
        await saveConfirmation(
          account.user_id,
          subject,
          body,
          digest("resend:" + event.email_id),
          { alias: account.alias },
        );
      }
    }
    res.json({ received: true });
  } catch (e) {
    next(e);
  }
}

export async function emailImportSettings(req: Request, res: Response) {
  const [address, history] = await Promise.all([
    query(
      "SELECT alias,CASE WHEN gmail_expires_at>now() THEN gmail_code END AS code,CASE WHEN gmail_expires_at>now() THEN gmail_link END AS link FROM email_import_addresses WHERE user_id=$1",
      [req.userId],
    ),
    query(
      "SELECT id,subject,company,role,status,created_at FROM email_imports WHERE user_id=$1 AND status<>'dismissed' ORDER BY (status='review') DESC,created_at DESC LIMIT 20",
      [req.userId],
    ),
  ]);
  const current = address.rows[0];
  res.set("Cache-Control", "no-store").json({
    forwardingAvailable,
    address:
      forwardingAvailable && current ? current.alias + "@" + domain : null,
    gmailCode: forwardingAvailable ? (current?.code ?? null) : null,
    gmailLink: forwardingAvailable ? (current?.link ?? null) : null,
    history: history.rows,
  });
}

export async function changeEmailAddress(req: Request, res: Response) {
  if (req.method === "DELETE") {
    await query("DELETE FROM email_import_addresses WHERE user_id=$1", [
      req.userId,
    ]);
    res.status(204).end();
    return;
  }
  if (!forwardingAvailable) {
    res.status(503).json({ error: "Email forwarding is not configured" });
    return;
  }
  await query(
    "INSERT INTO email_import_addresses(user_id,alias) VALUES($1,$2) ON CONFLICT(user_id) DO NOTHING",
    [req.userId, "jf-" + randomBytes(16).toString("hex")],
  );
  res.status(204).end();
}

export async function pasteConfirmation(req: Request, res: Response) {
  const { subject, text } = input.parse(req.body);
  const status = await saveConfirmation(
    req.userId!,
    subject,
    text,
    digest("paste:" + subject + "\n" + text),
  );
  if (status === "ignored") {
    res.status(422).json({
      error:
        "No application confirmation found. Paste the confirmation email, including the line that says the application was received.",
    });
    return;
  }
  res.json({ status });
}

export async function reviewConfirmation(req: Request, res: Response) {
  const id = z.uuid().parse(req.params.id);
  const userId = req.userId!;
  const values = req.method === "DELETE" ? null : details.parse(req.body);
  const status = await transaction(async (client) => {
    await captureLock(client, userId);
    const found = await client.query(
      "SELECT id FROM email_imports WHERE id=$1 AND user_id=$2 AND status='review' FOR UPDATE",
      [id, userId],
    );
    if (!found.rowCount) return "missing";
    if (!values) {
      await client.query(
        "UPDATE email_imports SET status='dismissed',subject='',company=NULL,role=NULL WHERE id=$1",
        [id],
      );
      return "dismissed";
    }
    const applied = await applyConfirmation(
      client,
      userId,
      values.company,
      values.role,
    );
    if (!applied) return "ambiguous";
    await client.query(
      "UPDATE email_imports SET status=$2,application_id=$3,company=$4,role=$5 WHERE id=$1",
      [id, applied.status, applied.id, values.company, values.role],
    );
    return applied.status;
  });
  if (status === "missing") {
    res
      .status(404)
      .json({ error: "This import is no longer waiting for review." });
  } else if (status === "ambiguous") {
    res.status(409).json({
      error:
        "Several applications match. Update the right application in your tracker and dismiss this email.",
    });
  } else {
    res.json({ status });
  }
}
