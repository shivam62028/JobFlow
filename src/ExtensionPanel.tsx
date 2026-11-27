import { useEffect, useState } from "react";
import { api } from "./api";

export function ExtensionPanel() {
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let active = true;
    api<{ expiresAt: string | null }>("/account/extension")
      .then((result) => {
        if (active) setExpiresAt(result.expiresAt);
      })
      .catch((error: Error) => {
        if (active) setMessage(error.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function update(method: "POST" | "DELETE") {
    setBusy(true);
    setMessage("");
    try {
      if (method === "POST") {
        const result = await api<{ token: string; expiresAt: string }>(
          "/account/extension",
          method,
        );
        setToken(result.token);
        setExpiresAt(result.expiresAt);
      } else {
        await api("/account/extension", method);
        setToken("");
        setExpiresAt(null);
        setMessage("Extension key revoked.");
      }
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card section">
      <h3>Browser extension</h3>
      <p className="muted">
        Generate a key and paste it into the JobFlow extension. Each new key
        replaces the previous key.
      </p>
      {expiresAt && (
        <p className="muted">
          Key expires {new Date(expiresAt).toLocaleDateString()}.
        </p>
      )}
      {token && (
        <label>
          Extension key
          <input
            readOnly
            value={token}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
      <button
        className="secondary account-action"
        disabled={busy}
        onClick={() => update("POST")}
      >
        {expiresAt ? "Generate replacement key" : "Generate key"}
      </button>
      {expiresAt && (
        <button
          className="secondary account-action"
          disabled={busy}
          onClick={() => update("DELETE")}
        >
          Revoke key
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
