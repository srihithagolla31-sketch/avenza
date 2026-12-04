import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import DeviceBookings from '@/components/tickets/DeviceBookings';
import { bookingHistory, bookingsForPhone, type HistoryItem } from '@/lib/services/historyService';
import { formatPaise } from '@/lib/utils/money';
import { AppError } from '@/lib/validation/errors';
import { currentUser, prettyPhone } from '@/lib/auth/otp';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'My tickets — Avenza' };

const input = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2';

/** Ticket lookup by code, and full booking history by phone + one code. */
export default async function MyTickets({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; phone?: string; proof?: string }>;
}) {
  const { code, phone, proof } = await searchParams;
  if (code?.trim()) redirect(`/ticket/${encodeURIComponent(code.trim().toUpperCase())}`);

  const user = await currentUser();
  let history: HistoryItem[] | null = null;
  let error = '';
  if (user) {
    history = await bookingsForPhone(user);
  } else if (phone && proof) {
    try {
      history = await bookingHistory(phone, proof);
    } catch (e) {
      error = e instanceof AppError ? e.message : 'Something went wrong. Please try again.';
    }
  }

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="text-xl font-semibold">My tickets</h1>
      {user ? (
        <p className="mt-1 text-sm text-slate-600">Logged in as <b>{prettyPhone(user)}</b>. Every booking on this number is below.</p>
      ) : (
        <p className="mt-2 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">
          <Link href="/login?next=/tickets" className="font-semibold underline">Log in with your mobile</Link> to see all your bookings on any device.
        </p>
      )}

      <form className="mt-4 space-y-3" action="/tickets">
        <h2 className="text-base font-semibold">Open one ticket</h2>
        <label className="block text-sm">
          Booking code
          <input name="code" required placeholder="AV-7K4QX2" className={`${input} font-mono uppercase`} />
        </label>
        <button className="rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800">Show ticket</button>
      </form>

      <DeviceBookings />

      {!user && (
      <form className="mt-10 space-y-3 border-t border-slate-200 pt-6" action="/tickets">
        <h2 className="text-base font-semibold">All bookings on my phone number</h2>
        <p className="text-sm text-slate-600">Enter your phone number and any one booking code you received, to prove it’s you.</p>
        <label className="block text-sm">
          Phone
          <input name="phone" required inputMode="tel" defaultValue={phone} className={input} />
        </label>
        <label className="block text-sm">
          Any booking code
          <input name="proof" required defaultValue={proof} placeholder="AV-7K4QX2" className={`${input} font-mono uppercase`} />
        </label>
        <button className="rounded-full bg-slate-900 px-5 py-2 text-sm font-semibold text-white">Show my bookings</button>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      </form>
      )}

      {history && (
        <section className="mt-6" aria-label="Booking history">
          <h2 className="text-base font-semibold">{history.length} booking{history.length === 1 ? '' : 's'}</h2>
          <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
            {history.map((b) => (
              <li key={b.code} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div>
                  <p className="font-semibold">{b.title}</p>
                  <p className="text-slate-600">
                    {new Date(b.startsAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} · {b.seats} · {formatPaise(b.totalPaise)}
                    {b.status === 'cancelled' ? ' · cancelled' : ''}
                  </p>
                </div>
                <Link href={`/ticket/${b.code}`} className="font-mono text-teal-700 underline">{b.code}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
