/**
 * Keeps the demo bookable forever by topping up future shows.
 *
 * Shows sit on fixed 3-hour slots (00:00, 03:00, 06:00 … UTC). Each slot's
 * title and price are derived from its timestamp alone, so two requests topping
 * up at the same moment insert IDENTICAL rows — and the existing unique index
 * on (hall_id, starts_at) lets exactly one of them land. The same pattern that
 * prevents double booking prevents double shows.
 */
import type postgres from 'postgres';

import { MOVIES } from '../movies';

const SLOT_MS = 3 * 3_600_000;
const MIN_LEAD_MS = 60 * 60_000; // never create a show starting within the hour
export const UPCOMING_SHOWS = 4;
/** How many days ahead the date picker can book. */
export const SCHEDULE_DAYS = 5;
/**
 * 3-hour UTC slots that land at sensible Bangalore times:
 * 06/09/12/15/18 UTC = 11:30 AM, 2:30 PM, 5:30 PM, 8:30 PM, 11:30 PM IST.
 */
const SHOW_HOURS_UTC = new Set([6, 9, 12, 15, 18]);

/** Each screen runs the programme from a different starting point, so one slot shows three different films. */
const HALL_OFFSET: Record<string, number> = { 'Hall 1': 0, 'Screen 2': 2, 'Screen 3': 4 };

export function upcomingSlots(now = Date.now(), count = UPCOMING_SHOWS): Date[] {
  const first = Math.ceil((now + MIN_LEAD_MS) / SLOT_MS) * SLOT_MS;
  return Array.from({ length: count }, (_, i) => new Date(first + i * SLOT_MS));
}

/** Every bookable show time for the next SCHEDULE_DAYS days. */
export function scheduleSlots(now = Date.now(), days = SCHEDULE_DAYS): Date[] {
  return upcomingSlots(now, days * 8).filter((d) => SHOW_HOURS_UTC.has(d.getUTCHours()));
}

/** Title and price derive from the timestamp alone, so concurrent top-ups insert identical rows. */
export function programmeFor(slot: Date, hall = 'Hall 1') {
  const i = Math.floor(slot.getTime() / SLOT_MS) + (HALL_OFFSET[hall] ?? 0);
  const movie = MOVIES[i % MOVIES.length];
  return { title: movie.title, price: movie.pricePaise };
}

export function showRows(hallId: string, hall: string, now = Date.now()) {
  return scheduleSlots(now).map((slot) => ({
    hall_id: hallId,
    title: programmeFor(slot, hall).title,
    starts_at: slot,
    base_price_paise: programmeFor(slot, hall).price,
    is_active: true,
  }));
}

/** Ensures the coming days are fully scheduled in Screen 1. Safe to call concurrently. */
export async function ensureUpcomingShows(sql: postgres.Sql | postgres.TransactionSql): Promise<number> {
  const [hall] = await sql<{ id: string }[]>`SELECT id FROM halls WHERE name = 'Hall 1'`;
  if (!hall) return 0;

  const inserted = await sql`
    INSERT INTO shows ${sql(showRows(hall.id, 'Hall 1'))}
    ON CONFLICT (hall_id, starts_at) DO NOTHING
    RETURNING id
  `;
  return inserted.length;
}
