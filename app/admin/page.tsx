import type { Metadata } from 'next';
import Link from 'next/link';
import { screenName } from '@/lib/movies';
import { sql } from '@/lib/db/client';
import { formatPaise } from '@/lib/utils/money';
import { adminConfigured, isAdmin } from '@/lib/admin/auth';
import { smsConfigured } from '@/lib/notify/sms';
import { adminCancel, checkIn, createHall, createShow, login, logout, toggleShow } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Organizer dashboard — Avenza', robots: { index: false } };

const ist = (d: Date) =>
  d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ error?: string; msg?: string }> }) {
  const { error, msg } = await searchParams;

  if (!adminConfigured()) {
    return (
      <p className="max-w-lg text-sm">
        The organizer dashboard is off. Set an <code>ADMIN_KEY</code> environment variable (12+ characters) in Vercel and
        redeploy to turn it on.
      </p>
    );
  }

  if (!(await isAdmin())) {
    return (
      <form action={login} className="mx-auto max-w-xs space-y-3">
        <h1 className="text-xl font-semibold">Organizer sign-in</h1>
        {error && <p role="alert" className="text-sm text-rose-700">That key is wrong.</p>}
        <label className="block text-sm">
          Admin key
          <input name="key" type="password" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button className="rounded-full bg-slate-900 px-5 py-2 text-sm font-semibold text-white">Sign in</button>
      </form>
    );
  }

  const halls = await sql<{ id: string; name: string; seats: number }[]>`
    SELECT h.id, h.name, count(st.id)::int AS seats FROM halls h JOIN seats st ON st.hall_id = h.id AND NOT st.is_blocked
    GROUP BY h.id ORDER BY h.name`;
  const shows = await sql<{ id: string; title: string; starts_at: Date; hall: string; is_active: boolean; sold: number; capacity: number; revenue: number }[]>`
    SELECT s.id, s.title, s.starts_at, h.name AS hall, s.is_active,
      (SELECT count(*)::int FROM booking_seats bs WHERE bs.show_id = s.id AND bs.status = 'active') AS sold,
      (SELECT count(*)::int FROM seats st WHERE st.hall_id = s.hall_id AND NOT st.is_blocked) AS capacity,
      (SELECT coalesce(sum(b.total_paise), 0)::int FROM bookings b WHERE b.show_id = s.id AND b.status = 'active') AS revenue
    FROM shows s JOIN halls h ON h.id = s.hall_id
    WHERE s.starts_at > now() - interval '3 hours' ORDER BY s.starts_at LIMIT 40`;
  const bookings = await sql<{ code: string; customer_name: string; customer_phone: string; total_paise: number; status: string; title: string; created_at: Date; checked_in_at: Date | null; seats: string }[]>`
    SELECT b.code, b.customer_name, b.customer_phone, b.total_paise, b.status, s.title, b.created_at, b.checked_in_at,
      (SELECT string_agg(st.row_label || st.seat_number, ', ' ORDER BY st.row_index, st.position_index)
         FROM booking_seats bs JOIN seats st ON st.id = bs.seat_id WHERE bs.booking_id = b.id) AS seats
    FROM bookings b JOIN shows s ON s.id = b.show_id ORDER BY b.created_at DESC LIMIT 30`;

  const totalRevenue = shows.reduce((n, s) => n + s.revenue, 0);
  const totalSold = shows.reduce((n, s) => n + s.sold, 0);

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Organizer dashboard</h1>
        <form action={logout}><button className="text-sm underline">Sign out</button></form>
      </div>
      <p className="text-sm text-slate-600">
        SMS confirmations: {smsConfigured() ? <b className="text-teal-800">on (Twilio)</b> : <b>off</b>}
        {!smsConfigured() && ' — add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM in Vercel to turn them on.'}
      </p>
      {msg && <p role="status" className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">{msg}</p>}

      <section className="grid grid-cols-3 gap-3">
        {[['Upcoming shows', String(shows.length)], ['Tickets sold', String(totalSold)], ['Revenue', formatPaise(totalRevenue)]].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-slate-200 p-4">
            <p className="text-xs uppercase tracking-wider text-slate-500">{k}</p>
            <p className="mt-1 text-2xl font-semibold">{v}</p>
          </div>
        ))}
      </section>

      <section>
        <h2 className="text-lg font-semibold">Check in a ticket</h2>
        <form action={checkIn} className="mt-3 flex gap-3">
          <label className="sr-only" htmlFor="ci">Booking code</label>
          <input id="ci" name="code" required placeholder="AV-7K4QX2 (or scan the QR into this box)" className="w-80 rounded-lg border border-slate-300 px-3 py-2 font-mono uppercase" />
          <button className="rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white">Check in</button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Each ticket admits once. Cancelled or reused tickets are rejected.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Add a show</h2>
        <form action={createShow} className="mt-3 grid gap-3 sm:grid-cols-5">
          <label className="text-sm sm:col-span-2">Title<input name="title" required maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Hall
            <select name="hallId" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
              {halls.map((h) => <option key={h.id} value={h.id}>{h.name} ({h.seats} seats)</option>)}
            </select>
          </label>
          <label className="text-sm">Starts (IST)<input name="startsAt" type="datetime-local" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Base price ₹<input name="priceRupees" type="number" min={1} defaultValue={250} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <button className="rounded-full bg-slate-900 px-5 py-2 text-sm font-semibold text-white sm:col-span-5 sm:justify-self-start">Create show</button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Premium seats are charged 1.4× and recliners 1.8× the base price.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Add a hall (seat map)</h2>
        <form action={createHall} className="mt-3 grid gap-3 sm:grid-cols-4">
          <label className="text-sm">Name<input name="name" required maxLength={60} placeholder="Auditorium 2" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Rows<input name="rows" type="number" min={1} max={24} defaultValue={10} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Seats per row<input name="perRow" type="number" min={1} max={40} defaultValue={16} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Aisle after seat numbers<input name="aisles" placeholder="4, 12" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Premium from row #<input name="premiumFrom" type="number" min={0} max={24} defaultValue={0} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Recliners from row #<input name="reclinerFrom" type="number" min={0} max={24} defaultValue={0} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="text-sm">Blocked seats<input name="blocked" placeholder="A1, C7" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 uppercase" /></label>
          <label className="text-sm">Wheelchair seats<input name="accessible" placeholder="J1, J16" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 uppercase" /></label>
          <button className="rounded-full bg-slate-900 px-5 py-2 text-sm font-semibold text-white sm:col-span-4 sm:justify-self-start">Create hall</button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Rows are lettered A, B, C… (skipping I and O). 0 means no premium or recliner rows. Then add shows to the new hall above.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Shows</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Show</th><th>Hall</th><th>Starts</th><th>Sold</th><th>Revenue</th><th></th></tr></thead>
            <tbody>
              {shows.map((s) => (
                <tr key={s.id} className="border-t border-slate-100">
                  <td className="py-2 font-medium">{s.title}</td>
                  <td>{screenName(s.hall)}</td>
                  <td>{ist(s.starts_at)}</td>
                  <td>{s.sold}/{s.capacity}</td>
                  <td>{formatPaise(s.revenue)}</td>
                  <td className="space-x-3 text-right">
                    <Link href={s.hall === 'Screen 2' || s.hall === 'Screen 3' ? `/movies?show=${s.id}` : `/show/${s.id}`} className="underline">Open</Link>
                    <form action={toggleShow} className="inline">
                      <input type="hidden" name="showId" value={s.id} />
                      <button className="underline">{s.is_active ? 'Hide' : 'Publish'}</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Recent bookings</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Code</th><th>Customer</th><th>Show</th><th>Seats</th><th>Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.code} className="border-t border-slate-100">
                  <td className="py-2 font-mono"><Link href={`/ticket/${b.code}`} className="underline">{b.code}</Link></td>
                  <td>{b.customer_name}<span className="block text-xs text-slate-500">{b.customer_phone}</span></td>
                  <td>{b.title}</td>
                  <td>{b.seats}</td>
                  <td>{formatPaise(b.total_paise)}</td>
                  <td>{b.checked_in_at ? 'checked in' : b.status}</td>
                  <td className="text-right">
                    {b.status === 'active' && (
                      <form action={adminCancel}>
                        <input type="hidden" name="code" value={b.code} />
                        <button className="text-rose-700 underline">Cancel</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
