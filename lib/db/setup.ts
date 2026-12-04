/**
 * Production-safe database setup. Runs on every deploy (`npm run vercel-build`).
 *
 * Unlike `npm run db:migrate`, this NEVER drops anything:
 *   - no tables yet      → apply the schema and seed the hall;
 *   - tables exist       → leave every booking exactly where it is;
 *   - always             → top up future shows so the demo never expires.
 *
 * Running it twice is a no-op, which is the property a deploy step needs.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { seedDatabase } from './seedData';
import { ensureUpcomingShows } from './upcomingShows';
import { ensureOtpTable } from './otpTable';
import { ensureCinemaHalls } from './cinemaHall';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set. On Vercel, connect a Neon database under Storage first.');
    process.exit(1);
  }

  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    const [{ exists }] = await sql<{ exists: boolean }[]>`SELECT to_regclass('public.halls') IS NOT NULL AS exists`;

    if (!exists) {
      console.log('No schema found — creating tables…');
      await sql.unsafe(readFileSync(resolve(process.cwd(), 'drizzle/0000_init.sql'), 'utf8'));
      const counts = await seedDatabase(sql);
      console.log(`Seeded: ${counts.seats} seats, ${counts.shows} shows.`);
    } else {
      console.log('Schema present — existing bookings left untouched.');
    }

    const added = await ensureUpcomingShows(sql);
    console.log(`Upcoming shows topped up (+${added}).`);
    // Additive upgrades for databases created before these columns existed.
    await sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS checked_in_at timestamptz`;
    await sql`CREATE INDEX IF NOT EXISTS bookings_phone_idx ON bookings (customer_phone)`;
    await ensureCinemaHalls(sql);
    await ensureOtpTable(sql);
    console.log('3D halls (Screens 2 and 3) ready.');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('Database setup failed:', err);
  process.exit(1);
});
