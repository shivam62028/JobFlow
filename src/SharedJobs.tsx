import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

type SharedJob = {
  id: string;
  company: string;
  role: string;
  url: string;
  created_at: string;
  is_mine: boolean;
};

export function SharedJobs() {
  const [jobs, setJobs] = useState<SharedJob[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const result = await api<{ jobs: SharedJob[] }>("/shared-jobs");
    setJobs(result.jobs);
  }, []);
  useEffect(() => {
    void load().catch((e: Error) => setError(e.message));
    const timer = setInterval(() => {
      if (!document.hidden) void load().catch(() => {});
    }, 30000);
    return () => clearInterval(timer);
  }, [load]);
  async function remove(id: string) {
    setBusy(id);
    setError("");
    try {
      await api("/shared-jobs/" + id, "DELETE");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
      <div className="page-heading">
        <span className="eyebrow accent">COMMUNITY</span>
        <h1>Shared jobs</h1>
        <p>
          Job links shared by people using JobFlow. Open a posting to see its
          details and apply.
        </p>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <section className="card section shared-jobs">
        {jobs.length ? (
          jobs.map((job) => (
            <article className="shared-job" key={job.id}>
              <div>
                <strong>{job.role}</strong>
                <p>{job.company}</p>
                <small>{new URL(job.url).hostname} · </small>
                <small>
                  Shared {new Date(job.created_at).toLocaleDateString()}
                </small>
              </div>
              <div className="shared-job-actions">
                <a
                  className="secondary"
                  href={job.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open job posting
                </a>
                {job.is_mine && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy === job.id}
                    onClick={() => void remove(job.id)}
                  >
                    Remove share
                  </button>
                )}
              </div>
            </article>
          ))
        ) : (
          <p className="muted">
            No jobs have been shared yet. Open one of your applied applications
            with a job link to share it.
          </p>
        )}
      </section>
    </>
  );
}
