import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";

type Duplicate = { id: string; company: string; role: string; status: string };
export function DuplicateNotice({
  company,
  role,
  url,
  excludeId,
  onOpen,
}: {
  company: string;
  role: string;
  url: string;
  excludeId?: string;
  onOpen: (id: string) => void;
}) {
  const [matches, setMatches] = useState<Duplicate[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!company.trim() || !role.trim()) {
      setMatches([]);
      return;
    }
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ company, role, url });
        if (excludeId) params.set("excludeId", excludeId);
        const result = await api<{ duplicates: Duplicate[] }>(
          "/applications/duplicates?" + params,
        );
        if (current) {
          setMatches(result.duplicates);
          setError("");
        }
      } catch (e) {
        if (current) {
          setMatches([]);
          setError((e as Error).message);
        }
      }
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [company, role, url, excludeId]);
  if (error)
    return (
      <p className="duplicate-error">Duplicate check unavailable: {error}</p>
    );
  if (!matches.length) return null;
  return (
    <div className="duplicate-warning" role="status">
      <strong>Possible duplicate</strong>
      <p>
        You already saved a similar opportunity. Check it before adding another
        record.
      </p>
      {matches.map((m) => (
        <button type="button" key={m.id} onClick={() => onOpen(m.id)}>
          {m.company} — {m.role} <span>{m.status}</span> →
        </button>
      ))}
    </div>
  );
}

type FollowUp = {
  id: string;
  company: string;
  role: string;
  updated_at: string;
};
type Deadline = { id: string; company: string; role: string; deadline: string };
type Week = { week: string; count: number };
export function AnalyticsPanel({
  applied,
  interviewed,
  weekly,
  followUps,
  deadlines,
  onOpen,
}: {
  applied: number;
  interviewed: number;
  weekly: Week[];
  followUps: FollowUp[];
  deadlines: Deadline[];
  onOpen: (id: string) => void;
}) {
  const lookup = new Map(weekly.map((w) => [w.week.slice(0, 10), w.count]));
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const d = new Date();
    d.setUTCHours(12, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - (7 - i) * 7);
    const key = d.toISOString().slice(0, 10);
    return {
      key,
      label: d.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
      count: lookup.get(key) || 0,
    };
  });
  const max = Math.max(1, ...weeks.map((w) => w.count));
  return (
    <div className="phase2-grid">
      <section className="card section">
        <div className="section-title">
          <div>
            <h3>Application activity</h3>
            <p className="muted">Applications sent over the last eight weeks</p>
          </div>
        </div>
        <div className="weekly-chart" aria-label="Applications sent by week">
          {weeks.map((w) => (
            <div className="week" key={w.key}>
              <span className="week-count">{w.count || ""}</span>
              <div className="week-track">
                <div
                  className="week-bar"
                  style={{
                    height: `${Math.max(w.count ? 12 : 0, (w.count / max) * 100)}%`,
                  }}
                />
              </div>
              <small>{w.label}</small>
            </div>
          ))}
        </div>
        <p className="metric-note">
          {interviewed} of {applied} submitted applications reached an interview
          · {applied ? Math.round((interviewed / applied) * 100) : 0}%
        </p>
      </section>
      <section className="card section">
        <h3>Needs your attention</h3>
        <p className="muted">
          Upcoming deadlines and applications awaiting a follow-up
        </p>
        {deadlines.length > 0 && (
          <div className="attention-group">
            <h4>Deadlines within 7 days</h4>
            {deadlines.map((d) => (
              <button
                key={d.id}
                className="attention-item"
                onClick={() => onOpen(d.id)}
              >
                <span>
                  <strong>{d.role}</strong>
                  <small>{d.company}</small>
                </span>
                <b>
                  {new Date(
                    d.deadline.slice(0, 10) + "T12:00:00",
                  ).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </b>
              </button>
            ))}
          </div>
        )}
        {followUps.length > 0 && (
          <div className="attention-group">
            <h4>No update for 7+ days</h4>
            {followUps.map((f) => (
              <button
                key={f.id}
                className="attention-item"
                onClick={() => onOpen(f.id)}
              >
                <span>
                  <strong>{f.role}</strong>
                  <small>{f.company}</small>
                </span>
                <b>Review →</b>
              </button>
            ))}
          </div>
        )}
        {!deadlines.length && !followUps.length && (
          <div className="empty-small">
            You’re caught up. Add tasks to keep track of your next actions.
          </div>
        )}
      </section>
    </div>
  );
}

type Preferences = { reminder_email_enabled: boolean; timezone: string };
export type TaskItem = {
  id: string;
  title: string;
  due_at: string | null;
  done: boolean;
};
function localInput(value: string | null) {
  if (!value) return "";
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function TaskRow({
  task,
  onToggle,
  onDelete,
  onSave,
}: {
  task: TaskItem;
  onToggle: (task: TaskItem) => void;
  onDelete: (task: TaskItem) => void;
  onSave: (
    task: TaskItem,
    update: { title: string; dueAt: string | null },
  ) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false),
    [title, setTitle] = useState(task.title),
    [due, setDue] = useState(localInput(task.due_at)),
    [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave(task, {
        title,
        dueAt: due ? new Date(due).toISOString() : null,
      });
      setEditing(false);
    } catch {
    } finally {
      setBusy(false);
    }
  }
  if (editing)
    return (
      <form className="task-edit" onSubmit={save}>
        <input
          aria-label="Edit task title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          maxLength={200}
        />
        <input
          aria-label="Edit task due date"
          type="datetime-local"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
        <div>
          <button className="primary" disabled={busy}>
            Save
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setEditing(false)}
          >
            Cancel
          </button>
        </div>
      </form>
    );
  return (
    <div className={"task-row " + (task.done ? "done" : "")}>
      <input
        aria-label={"Mark " + task.title + " done"}
        type="checkbox"
        checked={task.done}
        onChange={() => onToggle(task)}
      />
      <span>{task.title}</span>
      <small>
        {task.due_at
          ? new Date(task.due_at).toLocaleString(undefined, {
              day: "numeric",
              month: "short",
              hour: "numeric",
              minute: "2-digit",
            })
          : "No due date"}
      </small>
      <button
        type="button"
        className="task-edit-button"
        aria-label={"Edit " + task.title}
        onClick={() => setEditing(true)}
      >
        Edit
      </button>
      <button
        type="button"
        className="task-delete"
        aria-label={"Delete " + task.title}
        onClick={() => onDelete(task)}
      >
        ×
      </button>
    </div>
  );
}
export function PreferencesPanel() {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [available, setAvailable] = useState(false);
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ preferences: Preferences; emailAvailable: boolean }>(
      "/account/preferences",
    )
      .then((r) => {
        setPreferences(r.preferences);
        setAvailable(r.emailAvailable);
      })
      .catch((e) => setError(e.message));
  }, []);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!preferences) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const r = await api<{ preferences: Preferences }>(
        "/account/preferences",
        "PATCH",
        {
          reminderEmailEnabled: preferences.reminder_email_enabled,
          timezone: preferences.timezone,
        },
      );
      setPreferences(r.preferences);
      setMessage("Reminder settings saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const localTimezone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return (
    <section className="card section">
      <h3>Email reminders</h3>
      <p className="muted">
        Opt in to an email about tasks due within 24 hours and application
        deadlines today or tomorrow. Reminders are sent once per item.
      </p>
      {!available && (
        <p className="hint">Email delivery is not configured on this server.</p>
      )}
      {preferences && (
        <form className="preference-form" onSubmit={save}>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!available}
              checked={preferences.reminder_email_enabled}
              onChange={(e) =>
                setPreferences({
                  ...preferences,
                  reminder_email_enabled: e.target.checked,
                })
              }
            />{" "}
            Send me email reminders
          </label>
          <label>
            Timezone
            <select
              value={preferences.timezone}
              onChange={(e) =>
                setPreferences({ ...preferences, timezone: e.target.value })
              }
            >
              <option value={preferences.timezone}>
                {preferences.timezone}
              </option>
              {preferences.timezone !== localTimezone && (
                <option value={localTimezone}>
                  {localTimezone} (this device)
                </option>
              )}
              {preferences.timezone !== "UTC" && (
                <option value="UTC">UTC</option>
              )}
            </select>
          </label>
          {error && <div className="error">{error}</div>}
          {message && <div className="success">{message}</div>}
          <button className="primary preference-save" disabled={busy}>
            {busy ? "Saving…" : "Save preferences"}
          </button>
        </form>
      )}
    </section>
  );
}
