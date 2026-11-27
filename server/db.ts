import pg from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
pg.types.setTypeParser(1082, (value) => value);
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
});
export const query = (text: string, values: unknown[] = []) =>
  pool.query(text, values);
