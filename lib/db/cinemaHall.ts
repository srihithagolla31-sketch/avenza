/**
 * "Screen 3" — the hall behind the 3D movie experience at /movies.
 *
 * Same shape as the 3D model: 8 rows (A–H) x 14 seats, aisles after seats 3
 * and 11, recliners in the back two rows. Created once, never dropped, and
 * topped up with upcoming "Night Signal" shows so the demo is always bookable.
 * Safe to call concurrently: both inserts are ON CONFLICT DO NOTHING.
 */
import type postgres from 'postgres';
import { showRows } from './upcomingShows';

export const CINEMA_HALL = 'Screen 3';
/** Halls with the 3D-modelled layout. Each gets its own programme. */
export const CINEMA_HALLS = ['Screen 2', 'Screen 3'];
const ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const PER_ROW = 14;
const AISLE_AFTER_POSITIONS = [2, 10]; // 0-based → after seats 3 and 11

type Sql = postgres.Sql | postgres.TransactionSql;

/** Ensures every 3D hall exists and is scheduled; returns their ids. */
export async function ensureCinemaHalls(sql: Sql): Promise<string[]> {
  const ids: string[] = [];
  for (const name of CINEMA_HALLS) ids.push(await ensureCinemaHall(sql, name));
  return ids;
}

export async function ensureCinemaHall(sql: Sql, name = CINEMA_HALL): Promise<string> {
  let [hall] = await sql<{ id: string }[]>`SELECT id FROM halls WHERE name = ${name}`;
  if (!hall) {
    [hall] = await sql<{ id: string }[]>`
      INSERT INTO halls (name, screen_label, row_count, seats_per_row)
      VALUES (${name}, 'SCREEN', ${ROWS.length}, ${PER_ROW})
      RETURNING id`;
    const seats = ROWS.flatMap((row, r) =>
      Array.from({ length: PER_ROW }, (_, p) => ({
        hall_id: hall.id,
        row_label: row,
        row_index: r,
        seat_number: p + 1,
        position_index: p,
        category: r >= ROWS.length - 2 ? 'recliner' : 'standard',
        is_blocked: false,
        is_accessible: false,
        aisle_after: AISLE_AFTER_POSITIONS.includes(p),
      })),
    );
    await sql`INSERT INTO seats ${sql(seats)}`;
  }

  const shows = showRows(hall.id, name);
  await sql`INSERT INTO shows ${sql(shows)} ON CONFLICT (hall_id, starts_at) DO NOTHING`;
  return hall.id;
}

/** A bookable show in a 3D hall, or null. */
export async function cinemaShow(sql: Sql, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await sql<{ id: string; starts_at: Date; title: string; hall: string }[]>`
    SELECT s.id, s.starts_at, s.title, h.name AS hall FROM shows s JOIN halls h ON h.id = s.hall_id
    WHERE s.id = ${id} AND s.is_active AND s.starts_at > now() AND h.name IN ${sql(CINEMA_HALLS)}`;
  return row ? { id: row.id, title: row.title, hall: row.hall, startsAt: row.starts_at.toISOString() } : null;
}

/** All bookable 3D-hall shows, soonest first. */
export async function cinemaShows(sql: Sql) {
  await ensureCinemaHalls(sql);
  const rows = await sql<{ id: string; starts_at: Date; title: string; hall: string }[]>`
    SELECT s.id, s.starts_at, s.title, h.name AS hall FROM shows s JOIN halls h ON h.id = s.hall_id
    WHERE h.name IN ${sql(CINEMA_HALLS)} AND s.is_active AND s.starts_at > now()
    ORDER BY s.starts_at, h.name`;
  return rows.map((r) => ({ id: r.id, title: r.title, hall: r.hall, startsAt: r.starts_at.toISOString() }));
}
