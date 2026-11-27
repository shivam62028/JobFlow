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
const messages: Record<string, string> = {
  imported: "Application added to your tracker.",
  matched: "Confirmation linked to your existing application.",
  review: "Check the company and role below to finish importing.",
  duplicate: "This email has already been processed.",
  dismissed: "Email dismissed.",
};

export function EmailImportPanel({ onImported }: { onImported: () => void }) {
  const [settings, setSettings] = useState<Settings>();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    setSettings(await api<Settings>("/account/email-import"));
  }, []);
  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);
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
            Automatic forwarding is awaiting an inbound email provider. You can
            paste a confirmation below.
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
                  name="company"
                  required
                  maxLength={120}
                  defaultValue={item.company ?? ""}
                />
              </label>
              <label>
                Role
                <input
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
