import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

type Import = {
  id: string;
  subject: string;
  company: string | null;
  role: string | null;
  status: "review" | "imported" | "matched";
};
type Settings = {
  forwardingAvailable: boolean;
  address: string | null;
  gmailCode: string | null;
  gmailLink: string | null;
  history: Import[];
};
type Gmail = {
  available: boolean;
  email: string | null;
  syncedAt: string | null;
  problem: "reconnect" | "retry" | null;
};
const gmailFeedback: Record<string, string> = {
  connected: "Gmail is connected. Your first import will start shortly.",
  cancelled: "Gmail permission was cancelled.",
  expired: "That Gmail connection attempt expired. Start again.",
  permission: "Grant read access in Google to connect Gmail.",
  failed: "JobFlow couldn’t connect to Gmail. Try again.",
};
const messages: Record<string, string> = {
  imported: "Application added to your tracker.",
  matched: "Confirmation linked to your existing application.",
  review: "Check the company and role below to finish importing.",
  duplicate: "This email has already been processed.",
  dismissed: "Email dismissed.",
};

export function EmailImportPanel({ onImported }: { onImported: () => void }) {
  const [settings, setSettings] = useState<Settings>();
  const [gmail, setGmail] = useState<Gmail>();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(
    () =>
      gmailFeedback[new URLSearchParams(location.search).get("gmail") ?? ""] ||
      "",
  );
  const load = useCallback(async () => {
    const [next, mailbox] = await Promise.all([
      api<Settings>("/account/email-import"),
      api<Gmail>("/account/gmail"),
    ]);
    setSettings(next);
    setGmail(mailbox);
  }, []);
  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);
  useEffect(() => {
    if (!gmail?.email || gmail.problem === "reconnect") return;
    const timer = setInterval(() => {
      if (!document.hidden) void load().catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [gmail?.email, gmail?.problem, load]);
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.has("gmail")) {
      url.searchParams.delete("gmail");
      url.searchParams.delete("settings");
      history.replaceState(history.state, "", url);
    }
  }, []);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function report(status: string) {
    setNotice(messages[status] || "");
    if (status === "imported" || status === "matched") onImported();
  }

  return (
    <section className="card section email-import-panel">
      <h3>Email import</h3>
      <p className="muted">
        Turn application confirmation emails into entries in your tracker.
      </p>
      <div className="email-import-item">
        <h4>Gmail</h4>
        <p className="muted">
          <a href="/privacy">How JobFlow uses Gmail data</a>
        </p>
        {gmail?.email ? (
          <>
            <p>Connected as {gmail.email}</p>
            {gmail.problem === "reconnect" ? (
              <p className="muted">
                Google access expired or was revoked. Disconnect and connect
                again to resume.
              </p>
            ) : (
              <p className="muted">
                {gmail.problem === "retry"
                  ? "Gmail sync will retry automatically."
                  : gmail.syncedAt
                    ? "Last checked " +
                      new Date(gmail.syncedAt).toLocaleString()
                    : "Waiting for the first Gmail check."}
              </p>
            )}
            <div className="email-import-actions">
              <button
                className="secondary"
                type="button"
                disabled={
                  busy || !gmail.available || gmail.problem === "reconnect"
                }
                onClick={() =>
                  run(async () => {
                    await api("/account/gmail/sync", "POST");
                    setNotice(
                      "Gmail check queued. Confirmed applications go to your tracker, and emails missing details appear below for review.",
                    );
                  })
                }
              >
                Check Gmail now
              </button>
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const result = await api<{ revoked: boolean }>(
                      "/account/gmail",
                      "DELETE",
                    );
                    setNotice(
                      result.revoked
                        ? "Gmail disconnected. Your imported applications are still in JobFlow."
                        : "Gmail disconnected in JobFlow. You can also remove JobFlow in your Google Account permissions.",
                    );
                  })
                }
              >
                Disconnect Gmail
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              Choose your Google account and allow read access. JobFlow checks
              the last 7 days on connection, then checks for new application
              confirmations in the background.
            </p>
            <button
              className="secondary account-action"
              type="button"
              disabled={busy || !gmail?.available}
              onClick={() =>
                run(async () => {
                  const result = await api<{ url: string }>(
                    "/account/gmail",
                    "POST",
                  );
                  location.assign(result.url);
                })
              }
            >
              Connect Gmail
            </button>
            {gmail && !gmail.available && (
              <p className="muted">
                Gmail connection is awaiting Google setup.
              </p>
            )}
          </>
        )}
      </div>
      {settings?.forwardingAvailable ? (
        settings.address ? (
          <div className="email-import-setup">
            <label>
              Your private forwarding address
              <input
                aria-label="Your private forwarding address"
                readOnly
                value={settings.address}
              />
            </label>
            <div className="email-import-actions">
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await navigator.clipboard.writeText(settings.address!);
                    setNotice("Forwarding address copied.");
                  })
                }
              >
                Copy address
              </button>
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      "Disable this forwarding address? You’ll need to update your email filter to use a new one.",
                    )
                  ) {
                    void run(() => api("/account/email-import", "DELETE"));
                  }
                }}
              >
                Disable forwarding
              </button>
            </div>
            <ol>
              <li>
                Add the address in Gmail under Settings → Forwarding and
                POP/IMAP.
              </li>
              <li>
                Click Refresh imports after Gmail sends its verification email.
                Use the code or link shown here.
              </li>
              <li>
                Keep global forwarding off. Create a filter for confirmation
                subjects or senders and select “Forward it” to this address.
              </li>
            </ol>
            {settings.gmailCode && (
              <p>
                Gmail confirmation code <strong>{settings.gmailCode}</strong>
              </p>
            )}
            {settings.gmailLink && (
              <p>
                <a href={settings.gmailLink} target="_blank" rel="noreferrer">
                  Confirm forwarding in Gmail
                </a>
              </p>
            )}
            <a
              href="https://support.google.com/mail/answer/10957"
              target="_blank"
              rel="noreferrer"
            >
              Gmail forwarding instructions
            </a>
          </div>
        ) : (
          <button
            className="secondary account-action"
            type="button"
            disabled={busy}
            onClick={() => run(() => api("/account/email-import", "POST"))}
          >
            Create forwarding address
          </button>
        )
      ) : (
        settings && (
          <p className="muted">
            You can also paste a confirmation email below.
          </p>
        )
      )}
      <details>
        <summary>Paste a confirmation email</summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await api<{ status: string }>(
                "/account/email-import/paste",
                "POST",
                { subject, text: body },
              );
              setSubject("");
              setBody("");
              report(result.status);
            });
          }}
        >
          <label>
            Email subject
            <input
              value={subject}
              maxLength={240}
              onChange={(event) => setSubject(event.target.value)}
            />
          </label>
          <label>
            Email text
            <textarea
              value={body}
              required
              maxLength={12000}
              rows={4}
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
          <button className="primary" disabled={busy}>
            Import confirmation
          </button>
        </form>
      </details>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      <div className="email-import-actions">
        <h4>Recent imports</h4>
        <button
          className="secondary"
          type="button"
          disabled={busy}
          onClick={() => run(async () => {})}
        >
          Refresh imports
        </button>
      </div>
      {settings && settings.history.length === 0 && (
        <p className="muted">No confirmations imported yet.</p>
      )}
      {settings?.history.map((item) => (
        <article key={item.id} className="email-import-item">
          <strong>{item.subject}</strong>
          {item.status === "review" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                void run(async () => {
                  const result = await api<{ status: string }>(
                    `/account/email-import/${item.id}`,
                    "PATCH",
                    {
                      company: fields.get("company"),
                      role: fields.get("role"),
                    },
                  );
                  report(result.status);
                });
              }}
            >
              <p className="muted">Needs review</p>
              <label>
                Company
                <input
                  key={item.company ?? ""}
                  name="company"
                  required
                  maxLength={120}
                  defaultValue={item.company ?? ""}
                />
              </label>
              <label>
                Role
                <input
                  key={item.role ?? ""}
                  name="role"
                  required
                  maxLength={120}
                  defaultValue={item.role ?? ""}
                />
              </label>
              <div className="email-import-actions">
                <button className="primary" disabled={busy}>
                  Save application
                </button>
                <button
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(`/account/email-import/${item.id}`, "DELETE");
                      report("dismissed");
                    })
                  }
                >
                  Dismiss
                </button>
              </div>
            </form>
          ) : (
            <p className="muted">
              {item.company} · {item.role} ·{" "}
              {item.status === "matched" ? "Matched" : "Imported"}
            </p>
          )}
        </article>
      ))}
    </section>
  );
}
