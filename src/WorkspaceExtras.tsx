import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";

const stages = [
  "saved",
  "applied",
  "assessment",
  "interview",
  "offer",
  "rejected",
] as const;
type Application = {
  id: string;
  company: string;
  role: string;
  status: string;
  deadline: string | null;
  is_starred: boolean;
};
type Task = {
  id: string;
  application_id: string;
  title: string;
  due_at: string | null;
  done: boolean;
  company: string;
  role: string;
};
type Suggestion = {
  application_id: string;
  company: string;
  role: string;
  title: string;
  due_at: string;
};
const title = (s: string) => s[0].toUpperCase() + s.slice(1);
const date = (s: string | null) =>
  s
    ? new Date(s.length === 10 ? s + "T12:00:00" : s).toLocaleDateString(
        undefined,
        { month: "short", day: "numeric" },
      )
    : "No deadline";

export function Board({
  onOpen,
  onChanged,
}: {
  onOpen: (id: string) => void;
  onChanged: () => void;
}) {
  const [apps, setApps] = useState<Application[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  async function load() {
    try {
      const r = await api<{ applications: Application[] }>("/board");
      setApps(r.applications);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function move(a: Application, status: string) {
    try {
      await api(`/applications/${a.id}/status`, "POST", { status });
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function star(a: Application) {
    try {
      await api(`/applications/${a.id}/star`, "PATCH", {
        starred: !a.is_starred,
      });
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <div className="page-heading">
        <span className="eyebrow accent">YOUR PIPELINE</span>
        <h1>Pipeline board</h1>
        <p>
          See every opportunity by stage. Move a card as your search progresses.
        </p>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {loading ? (
        <p className="muted">Loading your board…</p>
      ) : (
        <div className="board">
          {stages.map((stage) => (
            <section className="board-column" key={stage}>
              <header>
                <span className={"board-dot " + stage} />
                <h2>{title(stage)}</h2>
                <b>{apps.filter((a) => a.status === stage).length}</b>
              </header>
              <div className="board-stack">
                {apps
                  .filter((a) => a.status === stage)
                  .map((a) => (
                    <article className="board-card" key={a.id}>
                      <div className="board-card-top">
                        <button
                          className="board-open"
                          onClick={() => onOpen(a.id)}
                        >
                          <strong>{a.role}</strong>
                          <small>{a.company}</small>
                        </button>
                        <button
                          className={
                            "star-button " + (a.is_starred ? "selected" : "")
                          }
                          aria-label={
                            a.is_starred ? "Remove star" : "Star application"
                          }
                          title={
                            a.is_starred ? "Remove star" : "Star application"
                          }
                          onClick={() => star(a)}
                        >
                          {a.is_starred ? "★" : "☆"}
                        </button>
                      </div>
                      <p>
                        {a.deadline
                          ? "Deadline " + date(a.deadline)
                          : "No deadline set"}
                      </p>
                      <label>
                        Move to
                        <select
                          aria-label={`Move ${a.role} at ${a.company}`}
                          value={a.status}
                          onChange={(e) => move(a, e.target.value)}
                        >
                          {stages.map((s) => (
                            <option value={s} key={s}>
                              {title(s)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </article>
                  ))}
                {!apps.some((a) => a.status === stage) && (
                  <div className="board-empty">No applications yet</div>
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

export function TaskHub({
  onOpen,
  onChanged,
}: {
  onOpen: (id: string) => void;
  onChanged: () => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]),
    [apps, setApps] = useState<Application[]>([]),
    [suggestions, setSuggestions] = useState<Suggestion[]>([]),
    [done, setDone] = useState(false),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [appId, setAppId] = useState(""),
    [taskTitle, setTaskTitle] = useState(""),
    [due, setDue] = useState("");
  async function load(current = done) {
    try {
      const [r, board, suggested] = await Promise.all([
        api<{ tasks: Task[] }>(`/tasks?done=${current}`),
        api<{ applications: Application[] }>("/board"),
        api<{ suggestions: Suggestion[] }>("/tasks/suggestions"),
      ]);
      setTasks(r.tasks);
      setApps(board.applications);
      setSuggestions(suggested.suggestions);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load(done);
  }, [done]);
  async function toggle(t: Task) {
    try {
      await api(`/tasks/${t.id}`, "PATCH", { done: !t.done });
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function addTask(e: FormEvent) {
    e.preventDefault();
    if (!appId || !taskTitle.trim() || saving) return;
    setSaving(true);
    try {
      await api(`/applications/${appId}/tasks`, "POST", {
        title: taskTitle.trim(),
        dueAt: due ? new Date(due).toISOString() : null,
      });
      setTaskTitle("");
      setDue("");
      setDone(false);
      await load(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  async function addSuggestion(suggestion: Suggestion) {
    if (saving) return;
    setSaving(true);
    try {
      await api(`/applications/${suggestion.application_id}/tasks`, "POST", {
        title: suggestion.title,
        dueAt: suggestion.due_at,
      });
      setDone(false);
      await load(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const now = new Date();
  const groups = done
    ? [{ name: "Completed", items: tasks }]
    : [
        {
          name: "Overdue",
          items: tasks.filter((t) => t.due_at && new Date(t.due_at) < now),
        },
        {
          name: "Coming up",
          items: tasks.filter((t) => t.due_at && new Date(t.due_at) >= now),
        },
        { name: "No due date", items: tasks.filter((t) => !t.due_at) },
      ];
  return (
    <>
      <div className="page-heading">
        <span className="eyebrow accent">ACTION CENTER</span>
        <h1>All tasks</h1>
        <p>
          Plan your next action for each job, set a due date, and mark it done.
        </p>
      </div>
      <section className="card section task-create">
        <h2>Add a task</h2>
        <p className="muted">
          Choose an application, then add a follow-up, assessment, or interview
          action.
        </p>
        <form onSubmit={addTask}>
          <label>
            Application
            <select
              required
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
            >
              <option value="">Choose an application</option>
              {apps.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.company} · {a.role}
                </option>
              ))}
            </select>
          </label>
          <label>
            Next action
            <input
              required
              maxLength={200}
              placeholder="e.g. Follow up with recruiter"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
            />
          </label>
          <label>
            Due date (optional)
            <input
              type="datetime-local"
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <button className="primary" disabled={saving || !apps.length}>
            Add task
          </button>
        </form>
        {!apps.length && !loading && (
          <p className="muted">
            Add an application first to plan its next step.
          </p>
        )}
      </section>
      {!done && suggestions.length > 0 && (
        <section className="card section task-suggestions">
          <h2>Suggested next steps</h2>
          <p className="muted">
            Based on your application stages. Add only the actions you want to
            track.
          </p>
          {suggestions.map((s) => (
            <div className="task-suggestion" key={s.application_id}>
              <div>
                <strong>{s.title}</strong>
                <small>
                  {s.company} · {s.role}
                </small>
              </div>
              <button
                className="secondary"
                disabled={saving}
                onClick={() => addSuggestion(s)}
              >
                Add to tasks
              </button>
            </div>
          ))}
        </section>
      )}
      <div className="task-hub-tabs">
        <button
          className={!done ? "active" : ""}
          onClick={() => setDone(false)}
        >
          Open
        </button>
        <button className={done ? "active" : ""} onClick={() => setDone(true)}>
          Completed
        </button>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {loading ? (
        <p className="muted">Loading tasks…</p>
      ) : tasks.length ? (
        groups
          .filter((g) => g.items.length)
          .map((g) => (
            <section className="hub-group card section" key={g.name}>
              <h2>
                {g.name}
                <span>{g.items.length}</span>
              </h2>
              {g.items.map((t) => (
                <div className="hub-task" key={t.id}>
                  <input
                    type="checkbox"
                    aria-label={`Mark ${t.title} ${t.done ? "open" : "done"}`}
                    checked={t.done}
                    onChange={() => toggle(t)}
                  />
                  <button onClick={() => onOpen(t.application_id)}>
                    <strong>{t.title}</strong>
                    <small>
                      {t.company} · {t.role}
                    </small>
                  </button>
                  <time
                    className={
                      t.due_at && new Date(t.due_at) < now && !t.done
                        ? "overdue"
                        : ""
                    }
                  >
                    {t.due_at
                      ? new Date(t.due_at).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })
                      : ""}
                  </time>
                </div>
              ))}
            </section>
          ))
      ) : (
        <div className="card section hub-empty">
          {done
            ? "No completed tasks yet."
            : "No open tasks. Add one above or choose a suggested next step."}
        </div>
      )}
    </>
  );
}
