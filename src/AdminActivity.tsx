import { useEffect, useMemo, useState } from "react";
import { api } from "./api";

type Summary = {
  users: number;
  verified_users: number;
  active_sessions: number;
  applications: number;
  tasks: number;
  gmail_connections: number;
  email_imports: number;
  events_24h: number;
  active_users_7d: number;
};
type PortalUser = {
  id: string;
  email: string;
  created_at: string;
  email_verified_at: string | null;
  active_sessions: number;
  last_session_at: string | null;
  applications: number;
  tasks: number;
  gmail_connected: boolean;
  email_imports: number;
  event_count: number;
  last_activity_at: string | null;
};
type Activity = {
  id: string;
  actor_email: string;
  action: string;
  resource_type: string | null;
  response_status: number;
  user_agent: string;
  details: { page?: string };
  created_at: string;
};
type Report = {
  summary: Summary;
  users: PortalUser[];
  events: Activity[];
  actions: { action: string; count: number }[];
  trackingStartedAt: string | null;
};

const when = (value: string | null) =>
  value
    ? new Date(value).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Not recorded";
const actionLabel = (value: string) =>
  value
    .split(".")
    .map((part) => part[0].toUpperCase() + part.slice(1).replaceAll("_", " "))
    .join(" · ");
function device(value: string) {
  if (!value) return "Unknown device";
  const browser = value.includes("Edg/")
    ? "Edge"
    : value.includes("Chrome/")
      ? "Chrome"
      : value.includes("Firefox/")
        ? "Firefox"
        : value.includes("Safari/")
          ? "Safari"
          : "Browser";
  const os = value.includes("Windows")
    ? "Windows"
    : value.includes("Android")
      ? "Android"
      : value.includes("iPhone") || value.includes("iPad")
        ? "iOS"
        : value.includes("Mac OS")
          ? "macOS"
          : value.includes("Linux")
            ? "Linux"
            : "Unknown OS";
  return `${browser} on ${os}`;
}

export function AdminActivity() {
  const [report, setReport] = useState<Report | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  async function load() {
    setLoading(true);
    setError("");
    try {
      setReport(await api<Report>("/admin/activity?limit=200"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const filtered = useMemo(() => {
    if (!report) return [];
    const term = query.trim().toLowerCase();
    return term
      ? report.events.filter(
          (event) =>
            event.actor_email.toLowerCase().includes(term) ||
            actionLabel(event.action).toLowerCase().includes(term),
        )
      : report.events;
  }, [report, query]);
  if (loading && !report)
    return <div className="admin-loading">Loading portal activity…</div>;
  if (error && !report) return <div className="error">{error}</div>;
  if (!report) return null;
  const cards = [
    ["Registered users", report.summary.users],
    ["Verified users", report.summary.verified_users],
    ["Active sessions", report.summary.active_sessions],
    ["Active users · 7d", report.summary.active_users_7d],
    ["Applications", report.summary.applications],
    ["Gmail connections", report.summary.gmail_connections],
    ["Email imports", report.summary.email_imports],
    ["Actions · 24h", report.summary.events_24h],
  ] as const;
  return (
    <div className="admin-activity">
      <div className="page-heading admin-heading">
        <div>
          <span className="eyebrow accent">ADMINISTRATION</span>
          <h1>Portal activity</h1>
          <p>
            Understand adoption, account health and meaningful user actions.
          </p>
        </div>
        <button className="secondary" onClick={load} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh data"}
        </button>
      </div>
      <div className="admin-notice">
        <strong>Privacy-safe audit log</strong>
        <span>
          Records actions and device type, never passwords, OAuth tokens, email
          bodies, notes or keystrokes. Detailed tracking started{" "}
          {when(report.trackingStartedAt)}.
        </span>
      </div>
      <div className="admin-stats">
        {cards.map(([title, value]) => (
          <div className="card admin-stat" key={title}>
            <span>{title}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <section className="card section admin-section">
        <div className="section-title">
          <div>
            <h3>Users</h3>
            <p className="muted">Current account and feature usage</p>
          </div>
          <span className="subtle">{report.users.length} accounts</span>
        </div>
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>USER</th>
                <th>STATUS</th>
                <th>LAST SEEN</th>
                <th>USAGE</th>
              </tr>
            </thead>
            <tbody>
              {report.users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <strong>{user.email}</strong>
                    <small>Joined {when(user.created_at)}</small>
                  </td>
                  <td>
                    <span
                      className={
                        user.email_verified_at
                          ? "admin-pill good"
                          : "admin-pill"
                      }
                    >
                      {user.email_verified_at ? "Verified" : "Unverified"}
                    </span>
                    <small>
                      {user.active_sessions} active session
                      {user.active_sessions === 1 ? "" : "s"}
                    </small>
                  </td>
                  <td>
                    {when(user.last_activity_at || user.last_session_at)}
                    <small>
                      {user.event_count} recorded action
                      {user.event_count === 1 ? "" : "s"}
                    </small>
                  </td>
                  <td>
                    <strong>
                      {user.applications} apps · {user.tasks} tasks
                    </strong>
                    <small>
                      {user.gmail_connected
                        ? `Gmail · ${user.email_imports} imports`
                        : "Gmail not connected"}
                    </small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card section admin-section">
        <div className="section-title admin-event-title">
          <div>
            <h3>Activity timeline</h3>
            <p className="muted">Newest successful actions first</p>
          </div>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter user or action"
            aria-label="Filter activity"
          />
        </div>
        <div className="admin-events">
          {filtered.length ? (
            filtered.map((event) => (
              <div className="admin-event" key={event.id}>
                <span className="event-dot" />
                <div className="admin-event-main">
                  <strong>{actionLabel(event.action)}</strong>
                  <span>
                    {event.actor_email}
                    {event.details?.page
                      ? ` · ${event.details.page.replaceAll("-", " ")}`
                      : ""}
                  </span>
                </div>
                <div>
                  <strong>{when(event.created_at)}</strong>
                  <span>{device(event.user_agent)}</span>
                </div>
              </div>
            ))
          ) : (
            <div className="empty-inline">No matching activity yet.</div>
          )}
        </div>
      </section>
    </div>
  );
}
