import { pool } from "./db.js";
import { sendReminder, mailReady } from "./mail.js";

type Sender = (email: string, subject: string, text: string) => Promise<void>;
type Reminder = {
  id: string;
  email: string;
  timezone: string;
  title?: string;
  due_at?: Date;
  company: string;
  role: string;
  deadline?: string;
};

async function claimTask(): Promise<Reminder | null> {
  const r = await pool.query(`WITH picked AS (
    SELECT t.id FROM tasks t JOIN users u ON u.id=t.user_id
    WHERE u.reminder_email_enabled=true AND t.done=false AND t.due_at>now() AND t.due_at<=now()+interval '24 hours'
      AND t.reminder_sent_at IS NULL AND (t.reminder_claimed_at IS NULL OR t.reminder_claimed_at<now()-interval '15 minutes')
    ORDER BY t.due_at LIMIT 1 FOR UPDATE OF t SKIP LOCKED
  ), claimed AS (UPDATE tasks t SET reminder_claimed_at=now() FROM picked WHERE t.id=picked.id RETURNING t.*)
  SELECT c.id,c.title,c.due_at,u.email,u.timezone,a.company,a.role FROM claimed c
  JOIN users u ON u.id=c.user_id JOIN applications a ON a.id=c.application_id`);
  return r.rows[0] || null;
}
async function claimDeadline(): Promise<Reminder | null> {
  const r = await pool.query(`WITH picked AS (
    SELECT a.id FROM applications a JOIN users u ON u.id=a.user_id
    WHERE u.reminder_email_enabled=true AND a.deadline IS NOT NULL
      AND a.deadline BETWEEN (now() AT TIME ZONE u.timezone)::date AND (now() AT TIME ZONE u.timezone)::date+1
      AND a.deadline_reminder_sent_at IS NULL
      AND (a.deadline_reminder_claimed_at IS NULL OR a.deadline_reminder_claimed_at<now()-interval '15 minutes')
    ORDER BY a.deadline LIMIT 1 FOR UPDATE OF a SKIP LOCKED
  ), claimed AS (UPDATE applications a SET deadline_reminder_claimed_at=now() FROM picked WHERE a.id=picked.id RETURNING a.*)
  SELECT c.id,c.deadline,u.email,u.timezone,c.company,c.role FROM claimed c JOIN users u ON u.id=c.user_id`);
  return r.rows[0] || null;
}
async function finish(
  table: "tasks" | "applications",
  column: string,
  id: string,
  expectedDate: Date | string,
  success: boolean,
) {
  const sent =
    table === "tasks" ? "reminder_sent_at" : "deadline_reminder_sent_at";
  const claimed =
    table === "tasks" ? "reminder_claimed_at" : "deadline_reminder_claimed_at";
  if (column !== claimed) throw Error("Invalid reminder column");
  const dateColumn = table === "tasks" ? "due_at" : "deadline";
  await pool.query(
    `UPDATE ${table} SET ${sent}=CASE WHEN $2 THEN now() ELSE ${sent} END,${claimed}=NULL WHERE id=$1 AND ${dateColumn}=$3`,
    [id, success, expectedDate],
  );
}
function taskText(r: Reminder) {
  const when = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: r.timezone,
  }).format(new Date(r.due_at!));
  return `Your task "${r.title}" for ${r.company} — ${r.role} is due ${when} (${r.timezone}).\n\nOpen Jobflow to review it.`;
}
export async function runRemindersOnce(send: Sender = sendReminder) {
  if (!mailReady && send === sendReminder)
    throw Error("SMTP must be configured for reminders");
  let sent = 0,
    failed = 0;
  for (let i = 0; i < 100; i++) {
    const task = await claimTask();
    if (!task) break;
    try {
      await send(
        task.email,
        `Jobflow task due soon: ${task.title}`,
        taskText(task) + "\n\n" + process.env.APP_ORIGIN,
      );
      await finish("tasks", "reminder_claimed_at", task.id, task.due_at!, true);
      sent++;
    } catch (e) {
      await finish(
        "tasks",
        "reminder_claimed_at",
        task.id,
        task.due_at!,
        false,
      );
      failed++;
      console.error("Task reminder failed", e);
      break;
    }
  }
  for (let i = 0; i < 100; i++) {
    const deadline = await claimDeadline();
    if (!deadline) break;
    try {
      await send(
        deadline.email,
        `Jobflow application deadline: ${deadline.company}`,
        `The deadline for ${deadline.role} at ${deadline.company} is ${deadline.deadline}.\n\nOpen Jobflow: ${process.env.APP_ORIGIN}`,
      );
      await finish(
        "applications",
        "deadline_reminder_claimed_at",
        deadline.id,
        deadline.deadline!,
        true,
      );
      sent++;
    } catch (e) {
      await finish(
        "applications",
        "deadline_reminder_claimed_at",
        deadline.id,
        deadline.deadline!,
        false,
      );
      failed++;
      console.error("Deadline reminder failed", e);
      break;
    }
  }
  return { sent, failed };
}
