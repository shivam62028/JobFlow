import { Icon } from "./Icon";

export function Onboarding({ onCreate }: { onCreate: () => void }) {
  return (
    <section className="onboarding card">
      <div className="onboarding-copy">
        <span className="eyebrow">A CLEARER SEARCH STARTS HERE</span>
        <h2>Give every opportunity a place to go.</h2>
        <p>
          Save the first role on your list. Jobflow will help you track its
          progress, remember the details, and stay ahead of the next step.
        </p>
        <button className="primary" onClick={onCreate}>
          Add your first application <Icon name="arrow" size={17} />
        </button>
      </div>
      <div className="onboarding-steps" aria-label="How Jobflow works">
        <div>
          <span>01</span>
          <div>
            <strong>Capture an opportunity</strong>
            <p>Keep the company, role, link, and deadline together.</p>
          </div>
        </div>
        <div>
          <span>02</span>
          <div>
            <strong>Track your progress</strong>
            <p>Move from saved to applied, interview, and offer.</p>
          </div>
        </div>
        <div>
          <span>03</span>
          <div>
            <strong>Know what comes next</strong>
            <p>Add tasks and see upcoming deadlines at a glance.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
