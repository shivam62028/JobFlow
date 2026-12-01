import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";

type User = { id: string; email: string; isAdmin?: boolean };

export function AuthPage({
  mode,
  onAuthenticated,
}: {
  mode: "login" | "register";
  onAuthenticated: (user: User) => void;
}) {
  const registering = mode === "register";
  const [available, setAvailable] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const verifying = registering && Boolean(challenge);

  useEffect(() => {
    if (!registering) return;
    let active = true;
    api<{ available: boolean }>("/auth/signup")
      .then((data) => {
        if (active) setAvailable(data.available);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [registering]);

  useEffect(() => {
    if (!resendAt) return;
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setWait(seconds);
      if (!seconds) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);

  async function sendCode() {
    setBusy(true);
    setError("");
    setMessage("");
    const address = email.trim().toLowerCase();
    try {
      const result = await api<{ challenge: string }>(
        "/auth/signup/code",
        "POST",
        { email: address },
      );
      setEmail(address);
      setChallenge(result.challenge);
      setCode("");
      setWait(60);
      setResendAt(Date.now() + 60_000);
      setMessage(
        "If this address can be used to create an account, a code will arrive shortly.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (registering && !verifying) {
      await sendCode();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<{ user: User }>(
        registering ? "/auth/register" : "/auth/login",
        "POST",
        registering
          ? { email, password, challenge, code }
          : { email, password },
      );
      onAuthenticated(result.user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function changeEmail() {
    setChallenge("");
    setCode("");
    setPassword("");
    setError("");
    setMessage("");
  }

  return (
    <main className="auth-page">
      <section className="auth-art">
        <div className="brand light">
          <span className="brand-mark" aria-hidden="true">
            J
          </span>{" "}
          JobFlow
        </div>
        <div>
          <h1>Keep your job search moving.</h1>
          <p>
            Track your applications, plan follow-ups, and see what comes next.
          </p>
        </div>
        <div className="art-card">
          Software Engineer <b>Interview scheduled</b>
        </div>
      </section>
      <section className="auth-panel">
        <div className="auth-box">
          <a href="/" className="link public-back">
            ← Back to JobFlow
          </a>
          <h2>
            {verifying
              ? "Verify your email"
              : registering
                ? "Create your JobFlow account"
                : "Welcome back"}
          </h2>
          <p className="muted">
            {verifying ? (
              <>
                Enter the code sent to <strong>{email}</strong> and choose a
                password. Codes expire after 10 minutes.
              </>
            ) : registering ? (
              "We’ll email you a verification code to confirm your address."
            ) : (
              "Sign in to pick up where you left off."
            )}
          </p>
          {registering && available === false && (
            <div className="error" role="status">
              Signup email is temporarily unavailable. Existing members can
              still sign in.
            </div>
          )}
          <form onSubmit={submit}>
            {!verifying && (
              <label>
                Email address
                <input
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  required
                  disabled={busy}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            {verifying && (
              <label>
                Verification code
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  disabled={busy}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                />
              </label>
            )}
            {(!registering || verifying) && (
              <label>
                Password
                <input
                  type="password"
                  minLength={12}
                  maxLength={128}
                  autoComplete={
                    registering ? "new-password" : "current-password"
                  }
                  required
                  disabled={busy}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
            {verifying && <p className="hint">Use at least 12 characters.</p>}
            {!registering && (
              <a className="link forgot-link" href="?auth=forgot">
                Forgot password?
              </a>
            )}
            {message && (
              <p className="hint" role="status">
                {message}
              </p>
            )}
            {error && (
              <div className="error" role="alert">
                {error}
              </div>
            )}
            <button
              className="primary full"
              disabled={busy || (registering && available === false)}
            >
              {busy
                ? "Please wait…"
                : verifying
                  ? "Verify and create account"
                  : registering
                    ? "Send verification code"
                    : "Sign in"}
            </button>
            {verifying && (
              <div className="otp-follow-up">
                <button
                  type="button"
                  className="link"
                  onClick={changeEmail}
                  disabled={busy}
                >
                  Change email
                </button>
                <button
                  type="button"
                  className="link"
                  disabled={busy || wait > 0}
                  onClick={sendCode}
                >
                  {wait ? `Resend in ${wait}s` : "Resend code"}
                </button>
              </div>
            )}
          </form>
          <p className="switch">
            {registering ? "Already have an account?" : "New to JobFlow?"}{" "}
            <a
              className="link"
              href={
                (registering ? "?auth=login" : "?auth=register") +
                (new URLSearchParams(location.search).has("shared")
                  ? "&shared=1"
                  : "")
              }
            >
              {registering ? "Sign in" : "Create account"}
            </a>
          </p>
        </div>
      </section>
    </main>
  );
}
