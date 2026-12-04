/** Pending login codes: one row per phone, holding only a hash of the code. */
import type postgres from 'postgres';

export function ensureOtpTable(sql: postgres.Sql) {
  return sql`
    CREATE TABLE IF NOT EXISTS otp_codes (
      phone       text PRIMARY KEY,
      code_hash   text NOT NULL,
      attempts    int  NOT NULL DEFAULT 0,
      created_at  timestamptz NOT NULL DEFAULT now(),
      expires_at  timestamptz NOT NULL
    )`;
}
