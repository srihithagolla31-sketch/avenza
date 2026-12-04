/**
 * Booking history without accounts: a customer proves who they are with their
 * phone number plus ANY one booking code issued to it, then sees every booking
 * on that number. A phone number alone is never enough.
 */
import { sql } from '@/lib/db/client';
import { AppError } from '@/lib/validation/errors';
import { bookingCodeSchema, parse } from '@/lib/validation/schemas';

const normalise = (p: string) => p.replace(/[\s()-]/g, '');

export interface HistoryItem {
  code: string;
  title: string;
  startsAt: string;
  seats: string;
  totalPaise: number;
  status: string;
}

export async function bookingHistory(rawPhone: string, rawCode: string): Promise<HistoryItem[]> {
  const code = parse(bookingCodeSchema, rawCode);
  const phone = normalise(rawPhone);
  if (!/^\+?\d{10,15}$/.test(phone)) throw new AppError('VALIDATION_FAILED', 'Enter a valid phone number.');
  const [proof] = await sql`SELECT 1 FROM bookings WHERE code = ${code} AND customer_phone = ${phone}`;
  if (!proof) throw new AppError('BOOKING_NOT_FOUND', "That phone number and booking code don't match.");

  const rows = await sql<{ code: string; title: string; starts_at: Date; seats: string; total_paise: number; status: string }[]>`
    SELECT b.code, s.title, s.starts_at, b.total_paise, b.status,
      (SELECT string_agg(st.row_label || st.seat_number, ', ' ORDER BY st.row_index, st.position_index)
         FROM booking_seats bs JOIN seats st ON st.id = bs.seat_id WHERE bs.booking_id = b.id) AS seats
    FROM bookings b JOIN shows s ON s.id = b.show_id
    WHERE b.customer_phone = ${phone}
    ORDER BY s.starts_at DESC LIMIT 50`;
  return rows.map((r) => ({
    code: r.code, title: r.title, startsAt: r.starts_at.toISOString(), seats: r.seats, totalPaise: r.total_paise, status: r.status,
  }));
}

/** Every booking on a signed-in phone number. The OTP login is the proof, so no booking code is needed. */
export async function bookingsForPhone(e164: string): Promise<HistoryItem[]> {
  const last10 = e164.replace(/\D/g, '').slice(-10);
  const rows = await sql<{ code: string; title: string; starts_at: Date; seats: string; total_paise: number; status: string }[]>`
    SELECT b.code, s.title, s.starts_at, b.total_paise, b.status,
      (SELECT string_agg(st.row_label || st.seat_number, ', ' ORDER BY st.row_index, st.position_index)
         FROM booking_seats bs JOIN seats st ON st.id = bs.seat_id WHERE bs.booking_id = b.id) AS seats
    FROM bookings b JOIN shows s ON s.id = b.show_id
    WHERE right(regexp_replace(b.customer_phone, ${'[^0-9]'}, '', 'g'), 10) = ${last10}
    ORDER BY s.starts_at DESC LIMIT 50`;
  return rows.map((r) => ({
    code: r.code, title: r.title, startsAt: r.starts_at.toISOString(), seats: r.seats, totalPaise: r.total_paise, status: r.status,
  }));
}
