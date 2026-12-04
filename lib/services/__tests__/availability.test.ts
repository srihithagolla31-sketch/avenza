/**
 * Phase 3 — the availability service against real Postgres.
 *
 * Bookings here are written straight into the tables, independent of the
 * booking service, so these tests check the read path on its own.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from '@/lib/db/client';
import { getAvailability, listShows } from '../availability';
import { clearBookings, firstShowId, secondShowId, seatIds } from '../../../test/helpers';
import { AppError } from '@/lib/validation/errors';
import { ensureUpcomingShows, programmeFor, scheduleSlots, upcomingSlots } from '@/lib/db/upcomingShows';

async function bookDirectly(showId: string, labels: string[], status: 'active' | 'cancelled' = 'active') {
  const ids = await seatIds(labels);
  const [booking] = await sql<{ id: string }[]>`
    INSERT INTO bookings (code, show_id, customer_name, customer_phone, total_paise, status, idempotency_key)
    VALUES (${'AV-T' + Math.random().toString(36).slice(2, 8).toUpperCase()}, ${showId}, 'Test', '9000000000', 0, ${status}, gen_random_uuid())
    RETURNING id
  `;
  for (const seatId of ids) {
    await sql`
      INSERT INTO booking_seats (booking_id, show_id, seat_id, price_paise, status)
      VALUES (${booking.id}, ${showId}, ${seatId}, 0, ${status})
    `;
  }
  return booking.id;
}

function statusOf(availability: Awaited<ReturnType<typeof getAvailability>>, label: string) {
  for (const row of availability.rows) {
    for (const seat of row.seats) {
      if (`${seat.rowLabel}${seat.seatNumber}` === label) return seat.status;
    }
  }
  throw new Error(`seat ${label} not in payload`);
}

beforeEach(clearBookings);
afterAll(() => sql.end());

describe('getAvailability', () => {
  it('TC-01: returns all 200 seats grouped into 10 ordered rows', async () => {
    const a = await getAvailability(await firstShowId());

    expect(a.totalSeats).toBe(200);
    expect(a.rows).toHaveLength(10);
    expect(a.rows.map((r) => r.rowLabel)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K']);
    for (const row of a.rows) {
      expect(row.seats).toHaveLength(20);
      expect(row.seats.map((s) => s.positionIndex)).toEqual([...Array(20).keys()]);
    }
  });

  it('marks seeded blocked seats as blocked and counts them out of availability', async () => {
    const a = await getAvailability(await firstShowId());

    expect(statusOf(a, 'C1')).toBe('blocked');
    expect(statusOf(a, 'C2')).toBe('blocked');
    expect(statusOf(a, 'K20')).toBe('blocked');
    expect(a.availableSeats).toBe(197);
  });

  it('a booked seat reads as booked; a cancelled one reads as available again', async () => {
    const show = await firstShowId();
    await bookDirectly(show, ['F8', 'F9']);
    await bookDirectly(show, ['G1'], 'cancelled');

    const a = await getAvailability(show);
    expect(statusOf(a, 'F8')).toBe('booked');
    expect(statusOf(a, 'F9')).toBe('booked');
    expect(statusOf(a, 'G1')).toBe('available');
    expect(a.availableSeats).toBe(195);
  });

  it('seat state is per show: booked for one show, free for the next', async () => {
    const show1 = await firstShowId();
    const show2 = await secondShowId();
    await bookDirectly(show1, ['A5']);

    expect(statusOf(await getAvailability(show1), 'A5')).toBe('booked');
    expect(statusOf(await getAvailability(show2), 'A5')).toBe('available');
  });

  it("a live hold is 'held' to others and 'available' to the session that owns it", async () => {
    const show = await firstShowId();
    const [seatId] = await seatIds(['D10']);
    await sql`
      INSERT INTO seat_holds (show_id, seat_id, session_id, expires_at)
      VALUES (${show}, ${seatId}, 'session-alice', now() + interval '5 minutes')
    `;

    expect(statusOf(await getAvailability(show), 'D10')).toBe('held');
    expect(statusOf(await getAvailability(show, 'session-bob'), 'D10')).toBe('held');
    expect(statusOf(await getAvailability(show, 'session-alice'), 'D10')).toBe('available');
  });

  it('an expired hold is ignored on read — no cleanup job needed', async () => {
    const show = await firstShowId();
    const [seatId] = await seatIds(['D11']);
    await sql`
      INSERT INTO seat_holds (show_id, seat_id, session_id, expires_at)
      VALUES (${show}, ${seatId}, 'session-alice', now() - interval '1 second')
    `;

    expect(statusOf(await getAvailability(show, 'session-bob'), 'D11')).toBe('available');
  });

  it('prices come from category × base price, in integer paise', async () => {
    const a = await getAvailability(await firstShowId());
    const base = a.show.basePricePaise;
    const priceOf = (label: string) =>
      a.rows.flatMap((r) => r.seats).find((s) => `${s.rowLabel}${s.seatNumber}` === label)!.pricePaise;

    expect(priceOf('A1')).toBe(base); // standard
    expect(priceOf('E1')).toBe(Math.round(base * 1.4)); // premium
    expect(priceOf('H1')).toBe(Math.round(base * 1.8)); // recliner
    expect(Number.isInteger(priceOf('E1'))).toBe(true);
  });

  it('TC-17: an unknown or malformed show ID is a 404, never a 500', async () => {
    const random = '00000000-0000-4000-8000-000000000000';
    for (const id of [random, 'not-a-uuid', "'; DROP TABLE seats; --"]) {
      const err = (await getAvailability(id).catch((e: unknown) => e)) as AppError;
      expect(err).toBeInstanceOf(AppError);
      expect(err.code).toBe('SHOW_NOT_FOUND');
      expect(err.status).toBe(404);
    }
    // And the seats table survived the injection attempt.
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM seats`;
    expect(n).toBe(200);
  });
});

describe('listShows', () => {
  it('lists the schedule soonest first, with a live seats-remaining count', async () => {
    const before = await listShows();
    expect(before).toHaveLength(scheduleSlots().length);
    const times = before.map((s) => Date.parse(s.startsAt));
    expect([...times].sort((x, y) => x - y)).toEqual(times);
    expect(before[0].seatsRemaining).toBe(197);

    await bookDirectly(before[0].id, ['F1', 'F2', 'F3']);
    const after = await listShows();
    expect(after[0].seatsRemaining).toBe(194);
    expect(after[1].seatsRemaining).toBe(197);
  });

  it('every seeded show starts in the future, so all of them are bookable', async () => {
    for (const show of await listShows()) {
      expect(Date.parse(show.startsAt)).toBeGreaterThan(Date.now());
    }
  });
});

describe('rolling shows (keeps a deployed demo bookable forever)', () => {
  it('slots are always at least an hour ahead and 3 hours apart', () => {
    const now = Date.parse('2026-12-03T14:59:00Z');
    const slots = upcomingSlots(now);
    expect(slots[0].toISOString()).toBe('2026-12-03T18:00:00.000Z');
    expect(slots.map((d) => d.getUTCHours())).toEqual([18, 21, 0, 3]);
  });

  it('schedules five days of shows at Bangalore-friendly times', () => {
    const slots = scheduleSlots(Date.parse('2026-12-03T00:00:00Z'));
    expect(slots).toHaveLength(25);
    const ist = slots.map((d) => d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }));
    expect(new Set(ist).size).toBe(5);
  });

  it('three screens show three different films in the same slot', () => {
    const slot = new Date('2026-12-03T15:00:00Z');
    const titles = ['Hall 1', 'Screen 2', 'Screen 3'].map((h) => programmeFor(slot, h).title);
    expect(new Set(titles).size).toBe(3);
  });

  it('20 concurrent top-ups create each show exactly once', async () => {
    await Promise.all(Array.from({ length: 20 }, () => ensureUpcomingShows(sql)));
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM shows WHERE starts_at > now()`;
    expect(n).toBe(scheduleSlots().length);
  });

  it('past shows are hidden from the list, and the top-up replaces them', async () => {
    const [{ id }] = await sql<{ id: string }[]>`
      INSERT INTO shows (hall_id, title, starts_at, base_price_paise)
      SELECT hall_id, 'Yesterday', now() - interval '1 day', 25000 FROM shows LIMIT 1
      RETURNING id
    `;
    try {
      const shows = await listShows();
      expect(shows.map((s) => s.id)).not.toContain(id);
      expect(shows.every((s) => Date.parse(s.startsAt) > Date.now())).toBe(true);
    } finally {
      await sql`DELETE FROM shows WHERE id = ${id}`;
    }
  });
});
