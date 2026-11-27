import "dotenv/config";
import pg from "pg";
if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is required");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("DELETE FROM sessions WHERE expires_at<now()");
  await client.query("DELETE FROM password_resets WHERE expires_at<now()");
  await client.query("DELETE FROM signup_challenges WHERE expires_at<now()");
  await client.query("DELETE FROM gmail_oauth_attempts WHERE expires_at<now()");
  await client.query(
    "UPDATE email_import_addresses SET gmail_code=NULL,gmail_link=NULL,gmail_expires_at=NULL WHERE gmail_expires_at<now()",
  );
  await client.query(
    "DELETE FROM auth_attempts WHERE window_start<now()-interval '1 day'",
  );
  console.log("Expired authentication records removed");
} finally {
  await client.end();
}
