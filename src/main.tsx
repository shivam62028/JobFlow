import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { ExtensionPanel } from "./ExtensionPanel";
import { Icon } from "./Icon";
import { Onboarding } from "./Onboarding";
import { Board, TaskHub } from "./WorkspaceExtras";
import {
  AnalyticsPanel,
  DuplicateNotice,
  PreferencesPanel,
  TaskRow,
} from "./Phase2";
import "./style.css";
import "./phase2.css";
import "./redesign.css";
import "./productivity.css";

type Status =
  "saved" | "applied" | "assessment" | "interview" | "offer" | "rejected";
type Application = {
  id: string;
  company: string;
  role: string;
  url: string | null;
  location: string | null;
  deadline: string | null;
  notes: string;
  status: Status;
  is_starred: boolean;
  created_at: string;
  updated_at: string;
};
type Task = {
  id: string;
  application_id?: string;
  title: string;
  due_at: string | null;
  done: boolean;
  company?: string;
  role?: string;
};
type Event = { id: string; status: Status; created_at: string };
const stages: Status[] = [
  "saved",
  "applied",
  "assessment",
  "interview",
  "offer",
  "rejected",
];
const label = (s: string) => s[0].toUpperCase() + s.slice(1);
const date = (s: string | null) =>
  s
    ? (s.length === 10
        ? new Date(s + "T12:00:00")
        : new Date(s)
      ).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
const dateTime = (s: string | null) =>
  s
    ? new Date(s).toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      })
    : "No due date";
const emptyForm = {
  company: "",
  role: "",
  url: "",
  location: "",
  deadline: "",
  notes: "",
};
function Recovery({
  token,
  onBack,
}: {
  token: string | null;
  onBack: () => void;
}) {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ message: string }>(
        token ? "/auth/reset-password" : "/auth/forgot-password",
        "POST",
        token ? { token, password } : { email },
      );
      setMessage(r.message);
      if (token) {
        history.replaceState({}, "", location.pathname);
        setPassword("");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="recovery-page">
      <div className="auth-box card recovery-box">
        <div className="brand">
          <span className="brand-mark">J</span> jobflow
        </div>
        <h2>{token ? "Set a new password" : "Reset your password"}</h2>
        <p className="muted">
          {token
            ? "Choose a password with at least 12 characters."
            : "Enter your account email. We will send a reset link if it exists."}
        </p>
        <form onSubmit={submit}>
          {token ? (
            <label>
              New password
              <input
                type="password"
                minLength={12}
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          ) : (
            <label>
              Email address
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          )}
          {error && <div className="error">{error}</div>}
          {message && <div className="success">{message}</div>}
          <button className="primary full" disabled={busy}>
            {busy
              ? "Please wait…"
              : token
                ? "Update password"
                : "Send reset link"}
          </button>
        </form>
        <button className="link recovery-back" onClick={onBack}>
          ← Back to sign in
        </button>
      </div>
    </main>
  );
}
function AccountPanel({
  email,
  onDeleted,
  onLogout,
}: {
  email: string;
  onDeleted: () => void;
  onLogout: () => void;
}) {
  const [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function exportData() {
    try {
      const data = await api<unknown>("/account/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "jobflow-export.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function removeAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!confirm("Permanently delete your account and all applications?"))
      return;
    setBusy(true);
    setError("");
    try {
      await api("/account", "DELETE", { password });
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <span className="eyebrow accent">ACCOUNT</span>
        <h1>Your account</h1>
        <p>Manage your data and access.</p>
      </div>
      <div className="account-panels">
        <section className="card section">
          <h3>Profile</h3>
          <p className="muted">Signed in as {email}</p>
          <button className="secondary account-action" onClick={onLogout}>
            Sign out
          </button>
        </section>
        <PreferencesPanel />
        <ExtensionPanel />
        <section className="card section">
          <h3>Export your data</h3>
          <p className="muted">
            Download your applications, status history, and tasks as JSON.
          </p>
          <button className="secondary account-action" onClick={exportData}>
            Download data
          </button>
        </section>
        <section className="card section">
          <h3>Delete your account</h3>
          <p className="muted">
            This permanently removes your account and all associated records.
          </p>
          <form onSubmit={removeAccount}>
            <label>
              Confirm with password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </label>
            {error && <div className="error">{error}</div>}
            <button className="delete-button" disabled={busy}>
              Delete account
            </button>
          </form>
        </section>
      </div>
    </>
  );
}
function App() {
  const refreshSequence = useRef(0);
  const [user, setUser] = useState<{ id: string; email: string } | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState("");
  const [mode, setMode] = useState<"register" | "login" | "forgot">("register"),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [resetToken, setResetToken] = useState(
      new URLSearchParams(location.search).get("reset"),
    );
  const [view, setView] = useState<
      "overview" | "applications" | "board" | "tasks" | "account"
    >("overview"),
    [apps, setApps] = useState<Application[]>([]),
    [counts, setCounts] = useState<{ status: Status; count: number }[]>([]),
    [upcoming, setUpcoming] = useState<Task[]>([]),
    [page, setPage] = useState(1),
    [totalResults, setTotalResults] = useState(0);
  const [analytics, setAnalytics] = useState({ applied: 0, interviewed: 0 }),
    [weekly, setWeekly] = useState<{ week: string; count: number }[]>([]),
    [followUps, setFollowUps] = useState<
      { id: string; company: string; role: string; updated_at: string }[]
    >([]),
    [deadlines, setDeadlines] = useState<
      { id: string; company: string; role: string; deadline: string }[]
    >([]);
  const [selected, setSelected] = useState<Application | null>(null),
    [events, setEvents] = useState<Event[]>([]),
    [tasks, setTasks] = useState<Task[]>([]);
  const [editing, setEditing] = useState(false),
    [creating, setCreating] = useState(false),
    [form, setForm] = useState(emptyForm),
    [search, setSearch] = useState(""),
    [searchInput, setSearchInput] = useState(""),
    [starredOnly, setStarredOnly] = useState(false),
    [filter, setFilter] = useState("");
  const [taskTitle, setTaskTitle] = useState(""),
    [taskDate, setTaskDate] = useState("");
  useEffect(() => {
    api<{ user: { id: string; email: string } }>("/auth/me")
      .then((r) => setUser(r.user))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  async function refresh() {
    if (!user) return;
    const sequence = ++refreshSequence.current;
    try {
      const [a, d] = await Promise.all([
        api<{ applications: Application[]; total: number }>(
          "/applications?search=" +
            encodeURIComponent(search) +
            "&status=" +
            encodeURIComponent(filter) +
            "&page=" +
            page +
            "&starred=" +
            starredOnly,
        ),
        api<{
          counts: { status: Status; count: number }[];
          tasks: Task[];
          analytics: { applied: number; interviewed: number };
          weekly: { week: string; count: number }[];
          followUps: {
            id: string;
            company: string;
            role: string;
            updated_at: string;
          }[];
          deadlines: {
            id: string;
            company: string;
            role: string;
            deadline: string;
          }[];
        }>("/dashboard"),
      ]);
      if (sequence !== refreshSequence.current) return;
      setApps(a.applications);
      setTotalResults(a.total);
      setCounts(d.counts);
      setUpcoming(d.tasks);
      setAnalytics(d.analytics);
      setWeekly(d.weekly);
      setFollowUps(d.followUps);
      setDeadlines(d.deadlines);
    } catch (e) {
      if (sequence === refreshSequence.current) setError((e as Error).message);
    }
  }
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 3500);
    return () => clearTimeout(timer);
  }, [feedback]);
  useEffect(() => {
    refresh();
  }, [user, search, filter, page, starredOnly]);
  async function toggleStar(a: Application) {
    try {
      const r = await api<{ application: Application }>(
        `/applications/${a.id}/star`,
        "PATCH",
        { starred: !a.is_starred },
      );
      if (selected?.id === a.id) setSelected(r.application);
      await refresh();
      setFeedback(
        r.application.is_starred ? "Added to starred" : "Removed from starred",
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);
  async function open(id: string) {
    try {
      const r = await api<{
        application: Application;
        events: Event[];
        tasks: Task[];
      }>("/applications/" + id);
      setSelected(r.application);
      setEvents(r.events);
      setTasks(r.tasks);
      setEditing(false);
      setCreating(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function auth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ user: { id: string; email: string } }>(
        "/auth/" + mode,
        "POST",
        { email, password },
      );
      setUser(r.user);
      setPassword("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function beginCreate() {
    setForm(emptyForm);
    setSelected(null);
    setCreating(true);
    setEditing(false);
    setError("");
  }
  function beginEdit() {
    if (!selected) return;
    setForm({
      company: selected.company,
      role: selected.role,
      url: selected.url || "",
      location: selected.location || "",
      deadline: selected.deadline?.slice(0, 10) || "",
      notes: selected.notes,
    });
    setEditing(true);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api<{ application: Application }>(
        creating ? "/applications" : "/applications/" + selected?.id,
        creating ? "POST" : "PATCH",
        { ...form, deadline: form.deadline || null },
      );
      setCreating(false);
      setEditing(false);
      await refresh();
      await open(r.application.id);
      setFeedback(creating ? "Application added" : "Application updated");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function status(s: Status) {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      await api("/applications/" + selected.id + "/status", "POST", {
        status: s,
      });
      await open(selected.id);
      await refresh();
      setFeedback(`Moved to ${label(s)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function addTask(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      await api("/applications/" + selected.id + "/tasks", "POST", {
        title: taskTitle,
        dueAt: taskDate ? new Date(taskDate).toISOString() : null,
      });
      setTaskTitle("");
      setTaskDate("");
      await open(selected.id);
      await refresh();
      setFeedback("Task added");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function toggle(t: Task) {
    if (!selected) return;
    try {
      await api("/tasks/" + t.id, "PATCH", { done: !t.done });
      await open(selected.id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function removeTask(t: Task) {
    if (!selected || !confirm(`Delete task "${t.title}"?`)) return;
    try {
      await api("/tasks/" + t.id, "DELETE");
      await open(selected.id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function updateTask(
    t: Task,
    update: { title: string; dueAt: string | null },
  ) {
    if (!selected) return;
    try {
      await api("/tasks/" + t.id, "PATCH", update);
      await open(selected.id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      throw e;
    }
  }
  async function remove() {
    if (!selected || !confirm("Delete this application and its history?"))
      return;
    try {
      await api("/applications/" + selected.id, "DELETE");
      setSelected(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function logout() {
    try {
      await api("/auth/logout", "POST");
      setUser(null);
      setSelected(null);
      setApps([]);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (loading) return <div className="loading">Loading Jobflow…</div>;
  if (resetToken || mode === "forgot")
    return (
      <Recovery
        token={resetToken}
        onBack={() => {
          setResetToken(null);
          setMode("login");
          history.replaceState({}, "", location.pathname);
        }}
      />
    );
  if (!user)
    return (
      <main className="auth-page">
        <section className="auth-art">
          <div className="brand light">
            <span className="brand-mark">J</span> jobflow
          </div>
          <div>
            <span className="eyebrow">YOUR CAREER, ORGANIZED</span>
            <h1>Every opportunity deserves a clear next step.</h1>
            <p>
              Track applications, remember the details, and stay on top of what
              matters next.
            </p>
          </div>
          <div className="art-card">
            ● &nbsp;Software Engineer <b>Interview scheduled</b>
          </div>
        </section>
        <section className="auth-panel">
          <div className="auth-box">
            <div className="mobile-brand brand">
              <span className="brand-mark">J</span> jobflow
            </div>
            <span className="eyebrow accent">WELCOME TO JOBFLOW</span>
            <h2>
              {mode === "register"
                ? "Start your search with clarity"
                : "Welcome back"}
            </h2>
            <p className="muted">
              {mode === "register"
                ? "Create your workspace to track every opportunity."
                : "Sign in to pick up where you left off."}
            </p>
            <form onSubmit={auth}>
              <label>
                Email address
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  minLength={12}
                  autoComplete={
                    mode === "register" ? "new-password" : "current-password"
                  }
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              {mode === "register" && (
                <p className="hint">Use at least 12 characters.</p>
              )}
              {mode === "login" && (
                <button
                  type="button"
                  className="link forgot-link"
                  onClick={() => setMode("forgot")}
                >
                  Forgot password?
                </button>
              )}
              {error && <div className="error">{error}</div>}
              <button className="primary full" disabled={busy}>
                {busy
                  ? "Please wait…"
                  : mode === "register"
                    ? "Create account"
                    : "Sign in"}{" "}
                →
              </button>
            </form>
            <p className="switch">
              {mode === "register"
                ? "Already have an account?"
                : "New to Jobflow?"}{" "}
              <button
                className="link"
                onClick={() => {
                  setMode(mode === "register" ? "login" : "register");
                  setError("");
                }}
              >
                {mode === "register" ? "Sign in" : "Create account"}
              </button>
            </p>
          </div>
        </section>
      </main>
    );
  const total = counts.reduce((n, c) => n + c.count, 0),
    active = counts
      .filter((c) => !["offer", "rejected"].includes(c.status))
      .reduce((n, c) => n + c.count, 0);
  const table = (list: Application[], deadline = false) => (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>COMPANY / ROLE</th>
            <th>STAGE</th>
            {deadline && <th>DEADLINE</th>}
            <th>UPDATED</th>
          </tr>
        </thead>
        <tbody>
          {list.map((a) => (
            <tr
              key={a.id}
              onClick={() => open(a.id)}
              tabIndex={0}
              role="button"
              aria-label={`Open ${a.role} at ${a.company}`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  open(a.id);
                }
              }}
            >
              <td>
                <strong>{a.role}</strong>
                <small>
                  {a.company}
                  {a.location ? " · " + a.location : ""}
                </small>
              </td>
              <td>
                <span className={"badge " + a.status}>{label(a.status)}</span>
              </td>
              {deadline && (
                <td>{a.deadline ? `Due ${date(a.deadline)}` : ""}</td>
              )}
              <td>{date(a.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">J</span> jobflow
        </div>
        <div className="nav-heading">WORKSPACE</div>
        <button
          className={"nav " + (view === "overview" ? "active" : "")}
          onClick={() => {
            setView("overview");
            setSelected(null);
            setCreating(false);
          }}
        >
          <Icon name="grid" /> <span>Overview</span>
        </button>
        <button
          className={"nav " + (view === "applications" ? "active" : "")}
          onClick={() => {
            setView("applications");
            setSelected(null);
            setCreating(false);
          }}
        >
          <Icon name="briefcase" /> <span>Applications</span>
        </button>
        <button
          className={"nav " + (view === "board" ? "active" : "")}
          onClick={() => {
            setView("board");
            setSelected(null);
            setCreating(false);
          }}
        >
          <Icon name="columns" />
          <span>Board</span>
        </button>
        <button
          className={"nav " + (view === "tasks" ? "active" : "")}
          onClick={() => {
            setView("tasks");
            setSelected(null);
            setCreating(false);
          }}
        >
          <Icon name="checklist" />
          <span>Tasks</span>
        </button>
        <button
          className={"nav " + (view === "account" ? "active" : "")}
          onClick={() => {
            setView("account");
            setSelected(null);
            setCreating(false);
          }}
        >
          <Icon name="user" /> <span>Account</span>
        </button>
        <div className="sidebar-bottom">
          <div className="avatar">{user.email[0].toUpperCase()}</div>
          <div className="account">
            <strong>My workspace</strong>
            <small>{user.email}</small>
          </div>
          <button className="logout" title="Sign out" onClick={logout}>
            ↗
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="crumb">
            Workspace <span>/</span>{" "}
            {selected
              ? "Application"
              : creating
                ? "New application"
                : label(view)}
          </div>
          <div className="top-actions">
            <span className="today">
              {new Date().toLocaleDateString(undefined, {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}
            </span>
            <button
              className="primary new-app-button"
              aria-label="New application"
              onClick={beginCreate}
            >
              <Icon name="plus" size={17} /> <span>New application</span>
            </button>
          </div>
        </header>
        <div className="content">
          {feedback && (
            <div className="feedback-toast" role="status">
              <span>✓</span>
              {feedback}
            </div>
          )}
          {error && (
            <div className="error dismiss" role="alert">
              <span>{error}</span>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                ×
              </button>
            </div>
          )}
          {creating || editing ? (
            <>
              <button
                className="back"
                onClick={() => {
                  setCreating(false);
                  setEditing(false);
                }}
              >
                ← Back
              </button>
              <div className="page-heading">
                <span className="eyebrow accent">APPLICATION DETAILS</span>
                <h1>{creating ? "Add an opportunity" : "Edit application"}</h1>
                <p>
                  {creating
                    ? "Start with the essentials. You can add notes and tasks anytime."
                    : "Update the details for this opportunity."}
                </p>
              </div>
              <form className="editor card" onSubmit={save}>
                <div className="grid-two">
                  <label>
                    Company *
                    <input
                      required
                      maxLength={120}
                      placeholder="e.g. Acme"
                      value={form.company}
                      onChange={(e) =>
                        setForm({ ...form, company: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Role *
                    <input
                      required
                      maxLength={120}
                      placeholder="e.g. Software Engineer"
                      value={form.role}
                      onChange={(e) =>
                        setForm({ ...form, role: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Job URL
                    <input
                      type="url"
                      placeholder="https://…"
                      value={form.url}
                      onChange={(e) =>
                        setForm({ ...form, url: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Location
                    <input
                      placeholder="Remote / Bengaluru"
                      value={form.location}
                      onChange={(e) =>
                        setForm({ ...form, location: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Application deadline
                    <input
                      type="date"
                      value={form.deadline}
                      onChange={(e) =>
                        setForm({ ...form, deadline: e.target.value })
                      }
                    />
                  </label>
                </div>
                <label>
                  Notes
                  <textarea
                    rows={5}
                    maxLength={10000}
                    placeholder="What should you remember?"
                    value={form.notes}
                    onChange={(e) =>
                      setForm({ ...form, notes: e.target.value })
                    }
                  />
                </label>
                <DuplicateNotice
                  company={form.company}
                  role={form.role}
                  url={form.url}
                  excludeId={editing ? selected?.id : undefined}
                  onOpen={open}
                />
                <div className="form-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setCreating(false);
                      setEditing(false);
                    }}
                  >
                    Cancel
                  </button>
                  <button className="primary" disabled={busy}>
                    {busy ? "Saving…" : "Save application"}
                  </button>
                </div>
              </form>
            </>
          ) : selected ? (
            <>
              <button className="back" onClick={() => setSelected(null)}>
                ← All applications
              </button>
              <div className="page-heading detail-heading">
                <div>
                  <span className="eyebrow accent">APPLICATION</span>
                  <h1>{selected.role}</h1>
                  <p>
                    {selected.company}
                    {selected.location ? " · " + selected.location : ""}
                  </p>
                </div>
                <div className="detail-actions">
                  <button
                    className={
                      "secondary star-action " +
                      (selected.is_starred ? "selected" : "")
                    }
                    onClick={() => toggleStar(selected)}
                    aria-label={
                      selected.is_starred ? "Remove star" : "Star application"
                    }
                  >
                    {selected.is_starred ? "★ Starred" : "☆ Star"}
                  </button>
                  <button className="secondary" onClick={beginEdit}>
                    Edit details
                  </button>
                </div>
              </div>
              <div className="detail-grid">
                <div>
                  <section className="card section">
                    <div className="section-title">
                      <h3>Application stage</h3>
                      <span className={"badge " + selected.status}>
                        {label(selected.status)}
                      </span>
                    </div>
                    <p className="muted">
                      Select the latest stage. Each change is saved in your
                      activity timeline.
                    </p>
                    <div className="stage-buttons">
                      {stages.map((s) => (
                        <button
                          key={s}
                          disabled={busy || s === selected.status}
                          className={s === selected.status ? "chosen" : ""}
                          onClick={() => status(s)}
                        >
                          {label(s)}
                        </button>
                      ))}
                    </div>
                  </section>
                  <section className="card section">
                    <div className="section-title">
                      <h3>Next steps</h3>
                      <span className="subtle">
                        {tasks.filter((t) => !t.done).length} open
                      </span>
                    </div>
                    <form className="task-form" onSubmit={addTask}>
                      <input
                        aria-label="Task title"
                        required
                        maxLength={200}
                        placeholder="Add a follow-up or interview task"
                        value={taskTitle}
                        onChange={(e) => setTaskTitle(e.target.value)}
                      />
                      <input
                        aria-label="Due date"
                        type="datetime-local"
                        value={taskDate}
                        onChange={(e) => setTaskDate(e.target.value)}
                      />
                      <button className="primary" disabled={busy}>
                        Add
                      </button>
                    </form>
                    <div className="task-list">
                      {tasks.length ? (
                        tasks.map((t) => (
                          <TaskRow
                            key={t.id}
                            task={t}
                            onToggle={toggle}
                            onDelete={removeTask}
                            onSave={updateTask}
                          />
                        ))
                      ) : (
                        <div className="empty-inline">
                          No tasks yet. Add your next action.
                        </div>
                      )}
                    </div>
                  </section>
                  <section className="card section">
                    <h3>Notes</h3>
                    <p className="notes">{selected.notes || "No notes yet."}</p>
                  </section>
                </div>
                <div>
                  <section className="card section">
                    <h3>Details</h3>
                    <dl>
                      <dt>Company</dt>
                      <dd>{selected.company}</dd>
                      <dt>Location</dt>
                      <dd>{selected.location || "—"}</dd>
                      <dt>Deadline</dt>
                      <dd>{date(selected.deadline)}</dd>
                      <dt>Added</dt>
                      <dd>{date(selected.created_at)}</dd>
                      <dt>Job posting</dt>
                      <dd>
                        {selected.url ? (
                          <a
                            href={selected.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Open link ↗
                          </a>
                        ) : (
                          "—"
                        )}
                      </dd>
                    </dl>
                  </section>
                  <section className="card section">
                    <h3>Activity</h3>
                    <div className="timeline">
                      {events.map((ev) => (
                        <div className="event" key={ev.id}>
                          <span className="event-dot" />
                          <div>
                            <strong>Moved to {label(ev.status)}</strong>
                            <small>{date(ev.created_at)}</small>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                  <button className="danger-link" onClick={remove}>
                    Delete application
                  </button>
                </div>
              </div>
            </>
          ) : view === "account" ? (
            <AccountPanel
              email={user.email}
              onDeleted={() => {
                setUser(null);
                setSelected(null);
              }}
              onLogout={logout}
            />
          ) : view === "board" ? (
            <Board onOpen={open} onChanged={refresh} />
          ) : view === "tasks" ? (
            <TaskHub onOpen={open} onChanged={refresh} />
          ) : view === "overview" ? (
            <>
              <div className="page-heading">
                <span className="eyebrow accent">YOUR WORKSPACE</span>
                <h1>Your search, in focus.</h1>
                <p>
                  Pick up where you left off and keep every opportunity moving.
                </p>
              </div>
              {total === 0 ? (
                <Onboarding onCreate={beginCreate} />
              ) : (
                <>
                  <div className="stats">
                    <div className="stat card">
                      <span>Total applications</span>
                      <strong>{total}</strong>
                      <small>Across all stages</small>
                    </div>
                    <div className="stat card">
                      <span>Active opportunities</span>
                      <strong>{active}</strong>
                      <small>Still in progress</small>
                    </div>
                    <div className="stat card">
                      <span>Interviews</span>
                      <strong>
                        {counts.find((c) => c.status === "interview")?.count ||
                          0}
                      </strong>
                      <small>Currently interviewing</small>
                    </div>
                    <div className="stat card">
                      <span>Interview conversion</span>
                      <strong>
                        {analytics.applied
                          ? Math.round(
                              (analytics.interviewed / analytics.applied) * 100,
                            )
                          : 0}
                        %
                      </strong>
                      <small>
                        {analytics.interviewed} of {analytics.applied} submitted
                      </small>
                    </div>
                  </div>
                  <div className="overview-grid">
                    <section className="card section">
                      <div className="section-title">
                        <div>
                          <h3>Recent applications</h3>
                          <p className="muted">Your latest opportunities</p>
                        </div>
                        <button
                          className="link"
                          onClick={() => setView("applications")}
                        >
                          View all →
                        </button>
                      </div>
                      {apps.length ? (
                        table(apps.slice(0, 6))
                      ) : (
                        <div className="empty">
                          <div className="empty-icon">✦</div>
                          <h4>Start with your first opportunity</h4>
                          <p>
                            Save a role you’re interested in. You can track it
                            from first look to final decision.
                          </p>
                          <button className="primary" onClick={beginCreate}>
                            Add application
                          </button>
                        </div>
                      )}
                    </section>
                    <section className="card section">
                      <div className="section-title">
                        <div>
                          <h3>Next steps</h3>
                          <p className="muted">Keep your momentum going</p>
                        </div>
                      </div>
                      {upcoming.length ? (
                        upcoming.map((t) => (
                          <button
                            className="upcoming"
                            key={t.id}
                            onClick={() =>
                              t.application_id && open(t.application_id)
                            }
                          >
                            <span className="upcoming-icon">◷</span>
                            <span>
                              <strong>{t.title}</strong>
                              <small>
                                {t.company} · {dateTime(t.due_at)}
                              </small>
                            </span>
                          </button>
                        ))
                      ) : (
                        <div className="empty-small">
                          No open tasks yet. Add one to an application.
                        </div>
                      )}
                    </section>
                  </div>
                  <AnalyticsPanel
                    applied={analytics.applied}
                    interviewed={analytics.interviewed}
                    weekly={weekly}
                    followUps={followUps}
                    deadlines={deadlines}
                    onOpen={open}
                  />
                </>
              )}
            </>
          ) : (
            <>
              <div className="page-heading">
                <span className="eyebrow accent">YOUR PIPELINE</span>
                <h1>
                  Applications <span className="heading-count">{total}</span>
                </h1>
                <p>
                  Find a role, review its progress, or add your next
                  opportunity.
                </p>
              </div>
              <div className="card section">
                <div className="filters">
                  <div className="search-field">
                    <Icon name="search" size={18} />
                    <input
                      aria-label="Search applications"
                      placeholder="Search company or role…"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                    />
                  </div>
                  <select
                    aria-label="Filter by stage"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All stages</option>
                    {stages.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="star-filter">
                  <input
                    type="checkbox"
                    checked={starredOnly}
                    onChange={(e) => {
                      setStarredOnly(e.target.checked);
                      setPage(1);
                    }}
                  />{" "}
                  Show starred only
                </label>
                {apps.length ? (
                  table(apps, true)
                ) : (
                  <div className="empty">
                    <div className="empty-icon">⌕</div>
                    <h4>No applications found</h4>
                    <p>
                      {search || filter
                        ? "Try a different search or filter."
                        : "Add your first application to get started."}
                    </p>
                    {!search && !filter && (
                      <button className="primary" onClick={beginCreate}>
                        Add application
                      </button>
                    )}
                  </div>
                )}
                {totalResults > 25 && (
                  <div className="pagination">
                    <span>
                      {(page - 1) * 25 + 1}–{Math.min(page * 25, totalResults)}{" "}
                      of {totalResults}
                    </span>
                    <button
                      className="secondary"
                      disabled={page === 1}
                      onClick={() => setPage(page - 1)}
                    >
                      Previous
                    </button>
                    <button
                      className="secondary"
                      disabled={page * 25 >= totalResults}
                      onClick={() => setPage(page + 1)}
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById("app")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
