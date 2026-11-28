import "./landing.css";

export function PublicPolicy({ kind }: { kind: "privacy" | "terms" }) {
  const privacy = kind === "privacy";
  return (
    <div className="landing">
      <header className="public-policy-nav landing-wrap">
        <a href="/" className="landing-brand">
          JobFlow
        </a>
        <a href={privacy ? "/terms" : "/privacy"}>
          {privacy ? "Terms of service" : "Privacy policy"}
        </a>
      </header>
      <main className="public-policy landing-wrap">
        <h1>{privacy ? "Privacy policy" : "Terms of service"}</h1>
        {privacy ? <Privacy /> : <Terms />}
      </main>
    </div>
  );
}

function Privacy() {
  return (
    <>
      <p>
        JobFlow uses your account and application data to help you organize your
        job search. Connecting Gmail is optional.
      </p>

      <h2>What JobFlow stores</h2>
      <p>
        JobFlow stores your account email, a password hash, and the application
        details, notes, and tasks you enter. It uses session cookies to keep you
        signed in. JobFlow sends verification and recovery emails through its
        email delivery provider.
      </p>

      <h2>What happens when you connect Gmail</h2>
      <p>
        Google asks you to grant read-only access to Gmail. JobFlow uses it to
        search for job application confirmations from the last seven days on
        connection and to check for new confirmations in the background. JobFlow
        reads candidate messages so it can identify the company and role, add or
        match the application, or ask you to review an unclear match. The
        connection does not send, change, or delete mail.
      </p>
      <p>
        JobFlow stores your connected Gmail address, an encrypted Google refresh
        token, sync information, and import records such as the message subject,
        company, and role. It processes message bodies to extract those details
        and does not save full bodies or attachments. JobFlow uses data from
        Google to provide this import feature. It does not sell that data or use
        it for advertising or training AI models.
      </p>
      <p>
        JobFlow’s use of information received from Google APIs adheres to the{" "}
        <a href="https://developers.google.com/workspace/workspace-api-user-data-developer-policy">
          Google Workspace user data and developer policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>Forwarding and paste import</h2>
      <p>
        If you enable filtered forwarding, the receiving email provider
        processes the messages you forward and applies its own retention policy.
        If you paste an email, JobFlow processes the text to extract the same
        import details.
      </p>

      <h2>Service activity and administration</h2>
      <p>
        JobFlow records successful account and workspace actions, such as sign
        in, page visits, application or task changes, settings changes, and
        mailbox sync requests. The log includes the account email, time, action,
        device browser information, and a one-way hash of the network address.
        It does not record passwords, OAuth tokens, complete email bodies,
        application notes, or keystrokes. Authorized JobFlow administrators can
        view this log to operate, secure, and improve the service.
      </p>

      <h2>Manage or delete your data</h2>
      <p>
        Use <strong>Account → Email import → Disconnect Gmail</strong> to stop
        mailbox checks, remove the saved refresh token, and ask Google to revoke
        access. You can also revoke access in your{" "}
        <a href="https://myaccount.google.com/connections">Google Account</a>.
        Imported applications and import history remain in JobFlow after
        disconnecting.
      </p>
      <p>
        In <strong>Account</strong>, you can download your application records
        or delete your JobFlow account. Account deletion removes the account,
        saved applications, tasks, email import history, activity history, and
        mailbox connection from the active service.
      </p>
    </>
  );
}

function Terms() {
  return (
    <>
      <p>
        JobFlow helps you track job applications, organize follow-up tasks, and
        optionally import application confirmations from email.
      </p>

      <h2>Your account and imports</h2>
      <p>
        Connect a mailbox only if you own it or have permission to use it. Keep
        your sign-in credentials private. Review the entries JobFlow imports and
        correct any inaccurate details before relying on them.
      </p>

      <h2>Using JobFlow</h2>
      <p>
        Use the service for your own job search or to manage applications you
        are authorized to handle. Respect other people’s privacy and use the
        service lawfully. JobFlow organizes your records and does not submit
        applications or act on behalf of employers.
      </p>

      <h2>Leaving the service</h2>
      <p>
        You can disconnect Gmail, export your application records, or delete
        your account in Account settings. See the{" "}
        <a href="/privacy">privacy policy</a> for how JobFlow handles your data.
      </p>
    </>
  );
}
