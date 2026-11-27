import "dotenv/config";
import { runRemindersOnce } from "./reminders.js";
import { pool } from "./db.js";
async function loop() {
  while (true) {
    try {
      const result = await runRemindersOnce();
      console.log(JSON.stringify({ event: "reminder_run", ...result }));
    } catch (e) {
      console.error("Reminder run failed", e);
    }
    await new Promise((resolve) => setTimeout(resolve, 5 * 60 * 1000));
  }
}
void loop();
process.on("SIGTERM", async () => {
  await pool.end();
  process.exit(0);
});
