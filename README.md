# Jobflow

Jobflow is a multi-user job application tracker. Users can save opportunities, move them through stages on a pipeline board, star priorities, keep a status timeline, manage all tasks in one hub, search and filter, see analytics and follow-up suggestions, opt in to email reminders, export their data, and delete their account. An applied job with a posting URL can be shared with other signed-in members from its application details. The Shared jobs area shows only the company, role, and posting link; the owner can remove a share at any time.

## Stack

- React, TypeScript, Vite frontend
- Express 5, TypeScript API
- PostgreSQL with versioned SQL migrations
- Argon2 password hashes and opaque, database-backed, HttpOnly sessions
- Caddy for HTTPS in the example deployment

Set `ADMIN_EMAILS` to a comma-separated allowlist of trusted account emails to
show the admin-only Portal activity dashboard. The audit log records successful
page visits and meaningful mutations, but excludes secrets, email bodies, notes,
and keystrokes. Audit records are included in account export and removed when
the account is deleted.

## Local development

Requirements: Node 22+, npm, PostgreSQL 17+.

1. Run `npm ci`.
2. Create a PostgreSQL database and copy `.env.example` to `.env`.
3. Set `DATABASE_URL` to your database and keep `APP_ORIGIN=http://localhost:5173`.
4. Run `npm run db:migrate`.
5. In one terminal run `npm run dev:api`; in another run `npm run dev`.
6. Open `http://localhost:5173`.

To test email reminders locally, set SMTP values in `.env` and run `npm run dev:reminders` in another terminal.

Signup verification, password recovery, and email reminders need SMTP settings. Users verify a one-time email code before an account is created. When SMTP is unconfigured, existing members can sign in and new signups are paused. `npm run build` checks both frontend and backend. `npm test` runs integration tests and needs a migrated test database in `DATABASE_URL`.

## Azure free-account deployment

Azure Container Apps supplies a default HTTPS hostname, so no purchased domain or Caddy container is needed. Azure Container Apps has a monthly free consumption allowance; an eligible new Azure free account has a **12-month** PostgreSQL Flexible Server offer. Neither guarantees a zero bill for the whole application. Check the portal's free-offer eligibility and estimated cost before creating resources. Create a small budget alert first.

**Trial expiry:** A new Azure free-trial subscription is disabled at the end of its 30-day credit period unless upgraded to pay-as-you-go. The 12-month free-service quantities can continue after an upgrade, but usage beyond those quantities can be billed. Treat the deployment as a short demo unless you choose to upgrade and monitor costs. Check the live expiry date in your subscription before launching.

1. Push this complete source tree to your GitHub repository. The release workflow in `.github/workflows/ci.yml` publishes a container image to GitHub Container Registry after a `v*` tag passes CI. Make the package public or configure Azure to pull a private image.
2. In the Azure portal, create a resource group and PostgreSQL Flexible Server using the free-account eligible Burstable B1MS option, 32 GB storage, and no high availability. Save its hostname, admin username, and password securely. Create a `jobflow` database, configure TLS and network access for the Container App, then run `npm run db:migrate` once with `DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/jobflow?sslmode=require` (URL-encode special characters in the password). Do not expose database credentials in Git or command logs.
3. Create a Container Apps environment and a **Consumption** container app from the published image. Enable external HTTP ingress to target port 3000, minimum replicas 0 or 1 depending on desired availability, and maximum replicas 1 for the initial deployment. Set `NODE_ENV=production`, `PORT=3000`, `TRUST_PROXY=1`, and `DATABASE_URL` as a secret-backed environment variable. Do not run Caddy or the Compose PostgreSQL container in Azure Container Apps.
4. Copy the Container App's generated `https://...azurecontainerapps.io` URL into `APP_ORIGIN` exactly, then deploy a new revision. The app requires this exact origin for browser mutations and secure cookies. Check `/api/health` and run `node scripts/ops/smoke.mjs https://...azurecontainerapps.io`.
5. Configure SMTP to admit new members and enable password recovery. Set `SMTP_HOST`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASSWORD`, and `MAIL_FROM` as secret-backed values. Use the provider's verified sender address. Verify a real signup email before sharing the registration link. Run the reminder worker after SMTP works.
6. Enable PostgreSQL backups and periodically test a restore. Set Azure budget alerts and monitor Container App availability, failed requests, and database storage. Test registration and login in a normal browser before sharing the URL.

The `infra/aws` Terraform and `scripts/ops/deploy.sh` target a VM, not Azure Container Apps. They remain examples for the single-server deployment path. Azure deployment must use the Container Apps steps above.

## Public deployment

The provided `compose.yaml` runs PostgreSQL, a one-shot migration, the app, a reminder worker, and Caddy. It is a **single server** deployment. The app and database are not published directly; only ports 80 and 443 are exposed. You need a domain, a Linux server with Docker Compose, a real SMTP account, and off-server backup storage. Check hosting costs before provisioning.

1. Create a server manually or use `infra/aws` (see below). Install Docker Engine and the Compose plugin using your distribution's official Docker instructions. Put the repository on the server and protect access to its directory.
2. Point the domain's DNS A record to the server's public IP. Open inbound 80/443 and restrict SSH to your own IP. Do not open PostgreSQL's port.
3. Copy `.env.production.example` to `.env`. Set `DOMAIN`, matching `APP_ORIGIN=https://DOMAIN`, a long URL-safe `POSTGRES_PASSWORD`, and working SMTP values. Keep `.env` out of Git and run `chmod 600 .env`. A URL-safe password is required because Compose interpolates it into `DATABASE_URL`.
4. For an initial source deployment, run `docker compose up -d --build`. Caddy obtains and renews the TLS certificate. Later releases can use the versioned image workflow below.
5. Run `node scripts/ops/smoke.mjs https://your-domain` to check the public page, database health, and signup availability. To run the full authenticated smoke test, verify a dedicated test account through signup, then set `JOBFLOW_SMOKE_EMAIL` and `JOBFLOW_SMOKE_PASSWORD` in the local shell. The script removes its temporary application afterward. Separately verify password recovery and reminder delivery with a real mailbox.
6. Arrange an **external** HTTPS uptime check and alerts for downtime and repeated server errors. Review `docker compose logs app reminders` and disk usage. The app logs requests as JSON and `/api/health` checks its database connection.

### Versioned releases and rollback

The GitHub Actions workflow runs formatting, build, database migrations, integration tests, and dependency audit. Pushing a `v*` tag after those checks publishes `ghcr.io/OWNER/REPOSITORY:vX.Y.Z` to GitHub Container Registry. Connect this folder to a GitHub repository first. If the package is private, log the server in to GHCR with a read-only package credential. On the server, run:

```sh
bash scripts/ops/deploy.sh ghcr.io/owner/repository:v1.0.0 https://jobs.example.com
```

The script pulls the image, runs Compose (including migrations), checks the public health URL, and restores the previous image if the check fails. It records the chosen image in ignored `.release.env`. To roll back later, run the script with the previous tag. Keep database migrations backward compatible across a rollback; a container rollback does **not** reverse database schema changes. Deploy during a maintenance window for any incompatible migration. Keep the previous image available in GHCR.

### Backups, restore drills, and housekeeping

Install `age` on the server and keep its **private identity off the server**. Store the encrypted backups on a separate machine or object-storage mount; a backup on the same VM is not disaster recovery. Schedule these commands with a systemd timer or cron, and monitor their exit status:

```sh
bash scripts/ops/backup.sh age1YOURPUBLICRECIPIENT /offsite/jobflow-backups
docker compose --profile ops run --rm maintenance
```

The backup script writes an encrypted PostgreSQL custom-format dump atomically. Retain multiple versions and periodically run a restore drill with the private identity on a controlled machine that has access to a copy of the deployment:

```sh
bash scripts/ops/restore-drill.sh /secure/age-identity.txt /offsite/jobflow-backups/jobflow-TIMESTAMP.dump.age
```

The drill restores into a temporary database, checks the main tables, then removes that database. Never test a restore over the live database. Record a recovery procedure and test it before accepting user data. The `maintenance` command removes expired authentication records.

### Optional AWS infrastructure

`infra/aws` defines a VPC, public subnet, restricted SSH security group, encrypted EC2 root disk, and static public IP. It provisions infrastructure only: you still install Docker, configure DNS, and deploy the application. From `infra/aws`, copy `terraform.tfvars.example` to `terraform.tfvars`, set your AWS region, existing EC2 key pair, and your own `/32` SSH address, then run `terraform init`, `terraform plan`, and `terraform apply`. Review the plan and AWS charges before applying. Keep Terraform state in a protected remote backend for shared or long-lived use; state files and real variable files are ignored locally. The provider lock file is versioned so later runs use the tested provider version.

For higher availability, move PostgreSQL to a managed service and deploy multiple app replicas behind a load balancer. This repository has not been operated or load tested in that topology.

## Security and data

- Database queries use parameters. Every application and task query is scoped by the authenticated user.
- Passwords use Argon2. Session tokens are random and stored only as SHA-256 hashes. Production cookies are Secure, HttpOnly, SameSite=Strict, and use the `__Host-` prefix.
- Mutations check the request Origin. Login and registration attempts are limited using PostgreSQL counters. Helmet applies browser security headers, including a content security policy.
- Password reset links expire after 30 minutes and can be used once. Resetting a password revokes existing sessions.
- Signup codes have six digits, expire after 10 minutes, allow at most five guesses, and are replaced on resend. The database stores digests rather than plaintext codes. Accounts created before email verification was introduced keep their existing sign-in behavior.
- Users can download their data and permanently delete their account. Deletion cascades to applications, tasks, events, and sessions.

## Phase 2 behavior

- The application form warns about similar records owned by the same user. URL matching removes common tracking query parameters and fragments; company and role matching is case insensitive. A warning does not prevent saving when two applications are intentional.
- Dashboard analytics count applications that reached a submitted stage and those that ever reached interview. The eight-week activity chart counts transitions into Applied, grouped by UTC week. The dashboard also highlights deadlines within seven days and Applied records with no activity or open tasks for seven days.
- Task due dates appear in the dashboard and each application. Users can edit, complete, or delete tasks. Changing a task due date or application deadline re-arms its reminder. Email reminders are **off by default** and require opt-in in Account settings. The worker checks every five minutes and sends one reminder for a task in the next 24 hours and one for an application deadline today or tomorrow in the user's chosen timezone.
- Reminder claims have a 15-minute lease so a worker restart can retry unfinished sends. SMTP delivery and database updates cannot be one atomic transaction, so a crash immediately after acceptance by the mail server could cause a duplicate email on retry.

## Current scope

- Push notifications are not implemented. Email delivery must be verified with a real SMTP account before launch.
- There is no import from job boards or automatic job posting scraping. Users enter the job details themselves.
- The app has no shared/team features or resume file storage.
- Public launch still requires a domain, hosting, working SMTP account, backup plan, monitoring, and final smoke test in the chosen environment.

## API

`/api/auth/*` handles registration, login, logout, current user, and password recovery. `/api/applications` supports list, create, detail, update, delete, stage transitions, and starred filtering. `/api/board` returns the full pipeline; `/api/applications/:id/star` sets a priority star. `/api/applications/duplicates` returns possible duplicates. `/api/applications/:id/tasks` creates tasks; `/api/tasks` lists open or completed tasks across applications; `/api/tasks/:id` updates or deletes a task. `/api/dashboard` returns stages, tasks, analytics, follow-ups, and deadlines. `/api/account/preferences` manages reminder opt-in and timezone. `/api/account/export` and `/api/account` provide data export and deletion.

## Import application confirmations from email

In **Account → Email import**, users can paste a confirmation email at any time. To enable automatic forwarding:

1. Open [Resend Receiving](https://resend.com/emails/receiving) and copy the assigned team receiving domain (for example, `example.resend.app`). A custom domain is optional. Use a separate Resend project/account for inbound processing if you use Resend for other mail.
2. In [Resend Webhooks](https://resend.com/webhooks), create an endpoint for `https://YOUR-JOBFLOW-HOST/api/webhooks/resend/inbound` and subscribe to `email.received`. Copy its signing secret. Create an API key with access to the Receiving API.
3. Set `EMAIL_IMPORT_DOMAIN` to the assigned domain, `RESEND_RECEIVING_API_KEY` to the API key, and `RESEND_RECEIVING_WEBHOOK_SECRET` to the signing secret. On the Azure VM these go in the private `/opt/jobflow/app.env`. Recreate the app container and verify the health endpoint.
4. Generate a private forwarding address in JobFlow. Add it to Gmail, verify the address using the code or link shown after clicking **Refresh imports**, then create a forwarding filter for application confirmation messages. Leave global forwarding disabled. Test with a sample confirmation in an inbox you control.

JobFlow verifies webhook signatures, matches the provider's recipient address to a JobFlow account, and deduplicates deliveries. It stores the subject, extracted company and role, import status, and application link. It does not persist message bodies or attachments. Gmail forwarding verification details are displayed for up to one day. Review unclear confirmations in Account. Disabling forwarding invalidates the private address and keeps imported applications. The inbound provider processes messages first, so its own retention policy applies.

## Connect Gmail directly

Open **Account → Email import → Connect Gmail**. The user selects a Google account and grants read access. JobFlow searches for application confirmations in the last seven days on connection, then checks roughly every five minutes. **Check Gmail now** queues a check. **Disconnect Gmail** stops future checks and requests that Google revoke the authorization. Imported applications remain available.

To enable this option on a deployment:

1. Enable the Gmail API in a Google Cloud project. Configure its OAuth consent screen and add your account as a test user if using Testing mode.
2. Create a Web application OAuth client. Add the exact redirect URI `APP_ORIGIN/api/account/gmail/callback`. The production URL must use HTTPS and meet [Google's redirect domain policy](https://developers.google.com/identity/protocols/oauth2/policies).
3. Set `GOOGLE_GMAIL_CLIENT_ID`, `GOOGLE_GMAIL_CLIENT_SECRET`, and a stable 32-byte base64 `GMAIL_IMPORT_ENCRYPTION_KEY` in the deployment environment, then recreate the app. On the demo Azure VM use the private `/opt/jobflow/app.env`. Keep the encryption key stable across deploys. Replacing it requires users to reconnect.
4. Use a test mailbox you control to connect, import a sample confirmation, and disconnect before enabling the option for other users.

The integration requests [Gmail read-only access](https://developers.google.com/workspace/gmail/api/auth/scopes), which Google classifies as restricted. External test users typically need to reconnect after seven days. Public deployment with server-side Gmail processing requires Google's restricted-scope verification and security assessment unless an exception applies. JobFlow stores the connected address, sync state, an encrypted refresh token, and extracted import fields. It does not retain the full message body or attachments.

### Public Gmail launch

The Azure demo hostname supports the test flow. Google verifies production OAuth domains by DNS ownership. Use an owned, DNS-verifiable domain for the production app and serve the homepage, `/privacy`, `/terms`, and the OAuth callback on the production site. Do not list unrelated domains, old callback URLs, or origins on the production OAuth client.

1. Point the production hostname to the deployment, verify HTTPS, update `APP_ORIGIN`, and add the new `https://<production-host>/api/account/gmail/callback` URI to the production client. Verify the Domain property in Google Search Console as a Google Cloud project owner.
2. Enter the homepage, privacy policy, and terms URLs under Google Auth Platform → Branding. List only the Gmail read-only scope in Data Access unless additional scopes are actually used.
3. Record a test using a dedicated inbox with fictional application data. Show the URL and client ID during the Google consent step, approval of the Gmail read permission, a confirmation appearing under **Recent imports** and in the tracker, and the disconnect flow. Upload the recording as unlisted and make its URL available to the reviewer.
4. Use the Google Auth Platform Verification Center for brand and restricted-scope review. If Google directs you to a security assessment, complete it with a Google-approved assessor. Review current hosting and assessment costs before making spending commitments.
5. After approval, verify on the production hostname with an account outside the test list. Confirm connection, import, and revocation. Keep the existing beta configuration separate if using a dedicated test project.

**Scope justification for review:** JobFlow uses Gmail read-only access to search for job application confirmations and read candidate message bodies to extract the company and role for the user’s private tracker. Gmail metadata access cannot search with the API query used here or read message bodies. Write, send, and delete permissions are unnecessary. The application retains extracted fields and an encrypted refresh token for recurring import, and does not retain complete message bodies or attachments.
