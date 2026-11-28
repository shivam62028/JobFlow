import { Icon } from "./Icon";
import "./landing.css";

const features = [
  {
    icon: "columns",
    title: "See your whole pipeline",
    text: "Move applications from saved to offer on a board that makes it easy to see where every role stands.",
  },
  {
    icon: "checklist",
    title: "Stay on top of the next step",
    text: "Keep interview prep, application deadlines, and follow-ups together so you know what to do next.",
  },
  {
    icon: "briefcase",
    title: "Capture applications as you go",
    text: "Save confirmed applications from supported job boards with the browser extension or add any posting by hand.",
  },
] as const;

function Brand() {
  return (
    <>
      <span className="brand-mark" aria-hidden="true">
        J
      </span>
      <span>JobFlow</span>
    </>
  );
}

const sampleStages = [
  {
    name: "Applied",
    count: 4,
    tone: "mint",
    jobs: [
      { mark: "F", company: "Fable Studio", role: "Frontend Engineer" },
      { mark: "N", company: "Northline", role: "Platform Engineer" },
    ],
  },
  {
    name: "Interview",
    count: 2,
    tone: "blue",
    jobs: [{ mark: "O", company: "Orbit Labs", role: "DevOps Intern" }],
  },
  {
    name: "Offer",
    count: 1,
    tone: "gold",
    jobs: [{ mark: "L", company: "Luma Works", role: "Software Engineer" }],
  },
];

function PipelinePreview() {
  return (
    <figure
      className="landing-preview"
      aria-label="Example JobFlow application board"
    >
      <figcaption>
        <span>
          <Icon name="grid" size={15} /> Example workspace
        </span>
        <span className="landing-preview-window" aria-hidden="true">
          •••
        </span>
      </figcaption>
      <div className="landing-preview-body">
        <div className="landing-preview-heading">
          <h2>Application board</h2>
          <span>
            <Icon name="briefcase" size={14} /> 7 opportunities
          </span>
        </div>
        <div className="landing-preview-grid">
          {sampleStages.map(({ name, count, tone, jobs }) => (
            <div className={`landing-stage ${tone}`} key={name}>
              <h3>
                <span aria-hidden="true" />
                {name}
                <small>{count}</small>
              </h3>
              {jobs.map((job) => (
                <div className="landing-job" key={job.company}>
                  <span className="landing-job-mark" aria-hidden="true">
                    {job.mark}
                  </span>
                  <strong>{job.role}</strong>
                  <span className="landing-job-company">{job.company}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="landing-preview-task">
          <span className="landing-task-icon">
            <Icon name="calendar" size={17} />
          </span>
          <span>
            <strong>Prepare for the Orbit Labs interview</strong>
            <small>Upcoming task</small>
          </span>
          <span className="landing-task-date">Tomorrow</span>
        </div>
      </div>
    </figure>
  );
}

export function Landing() {
  return (
    <div className="landing">
      <header className="landing-header landing-wrap">
        <a className="landing-brand" href="/" aria-label="JobFlow home">
          <Brand />
        </a>
        <nav aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
        </nav>
        <a className="landing-login" href="?auth=login">
          Sign in <Icon name="arrow" size={16} />
        </a>
      </header>
      <main>
        <section className="landing-hero landing-wrap">
          <div className="landing-intro">
            <p className="landing-kicker">Job application tracker</p>
            <h1>
              Your job search, <em>in order.</em>
            </h1>
            <p className="landing-summary">
              Keep every application, interview, and follow-up in one workspace.
              See where you stand and what to do next.
            </p>
            <div className="landing-actions">
              <a className="landing-cta" href="?auth=register">
                Create an account <Icon name="arrow" size={18} />
              </a>
              <a className="landing-link" href="#features">
                Explore features
              </a>
            </div>
          </div>
          <PipelinePreview />
        </section>
        <section id="features" className="landing-features landing-wrap">
          <h2>Everything you need to keep up.</h2>
          <div className="landing-cards">
            {features.map(({ icon, title, text }) => (
              <article key={title}>
                <span>
                  <Icon name={icon} size={21} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="how-it-works" className="landing-steps landing-wrap">
          <div>
            <h2>From interesting role to next step.</h2>
            <p>Build a routine as you apply.</p>
          </div>
          <ol>
            <li>
              <strong>Add a role.</strong> Save its link, deadline, and notes.
            </li>
            <li>
              <strong>Update its stage.</strong> Record each application,
              interview, and decision.
            </li>
            <li>
              <strong>Plan your follow-up.</strong> Set a task for the next
              action.
            </li>
          </ol>
          <a className="landing-cta" href="?auth=register">
            Start tracking <Icon name="arrow" size={18} />
          </a>
        </section>
      </main>
      <footer className="landing-footer landing-wrap">
        <a href="/" className="landing-brand">
          <Brand />
        </a>
        <nav aria-label="Footer">
          <a href="/privacy">Privacy policy</a>
          <a href="/terms">Terms of service</a>
          <a href="?auth=login">Sign in</a>
        </nav>
        <div className="landing-footer-contact">
          <span>Built by Shivam Kumar</span>
          <nav aria-label="Developer contact">
            <a
              href="https://www.linkedin.com/in/shivam-kumar-a611a2290/"
              target="_blank"
              rel="noopener noreferrer"
            >
              LinkedIn
            </a>
            <a
              href="https://github.com/shivam62028/JobFlow"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub
            </a>
            <a href="mailto:shivamkumar620886@gmail.com">Email</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
