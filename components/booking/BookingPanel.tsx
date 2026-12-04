'use client';

/**
 * Find-my-seats + checkout for the 2D seat map.
 * The recommender asks the server for the best adjacent block; booking goes
 * through the same transactional API as the 3D cinema, then opens the ticket.
 */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Seat, SeatGroup } from '@/types';
import { formatPaise } from '@/lib/utils/money';
import { rememberBooking } from '@/components/tickets/DeviceBookings';

export default function BookingPanel({
  showId,
  seats,
  onPick,
  defaultPhone,
}: {
  showId: string;
  defaultPhone?: string;
  seats: Seat[];
  onPick: (ids: string[]) => void;
}) {
  const router = useRouter();
  const [size, setSize] = useState(2);
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());

  const suggest = async () => {
    setHint('');
    const res = await fetch(`/api/shows/${showId}/suggest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ groupSize: size }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setHint(data?.error?.message ?? "Couldn't find seats.");
    const best: SeatGroup[] = data.groups?.length ? data.groups.slice(0, 1) : data.fallback ?? [];
    const ids = best.flatMap((g) => g.seats.map((s) => s.id));
    if (ids.length) onPick(ids);
    setHint(data.message ?? '');
  };

  const book = async (form: FormData) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          showId,
          seatIds: seats.map((s) => s.id),
          customerName: form.get('name'),
          customerPhone: form.get('phone'),
          idempotencyKey: key.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error?.message ?? 'Booking failed. Please try again.');
        key.current = crypto.randomUUID();
        router.refresh();
        return;
      }
      rememberBooking(data.booking.code);
      router.push(`/ticket/${data.booking.code}`);
    } catch {
      setError('Network error. Nothing was booked — try again.');
    } finally {
      setBusy(false);
    }
  };

  const total = seats.reduce((n, s) => n + s.pricePaise, 0);

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-lg border border-slate-300 p-4">
        <h2 className="text-base font-semibold">Find seats together</h2>
        <div className="mt-2 flex items-end gap-2">
          <label className="text-sm">
            People
            <select value={size} onChange={(e) => setSize(Number(e.target.value))} className="ml-2 rounded border border-slate-300 px-2 py-1">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={suggest} className="rounded-full bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white">
            Find best seats
          </button>
        </div>
        {hint && <p role="status" className="mt-2 text-sm text-slate-600">{hint}</p>}
      </div>

      {seats.length > 0 && (
        <form action={book} className="space-y-2 rounded-lg border border-slate-300 p-4">
          <h2 className="text-base font-semibold">Checkout</h2>
          <label className="block text-sm">
            Name
            <input name="name" required maxLength={80} autoComplete="name" className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
          </label>
          <label className="block text-sm">
            Phone
            <input name="phone" required defaultValue={defaultPhone} inputMode="tel" autoComplete="tel" className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
          </label>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <button disabled={busy} className="w-full rounded-full bg-teal-700 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
            {busy ? 'Booking…' : `Book ${seats.length} seat${seats.length === 1 ? '' : 's'} · ${formatPaise(total)}`}
          </button>
        </form>
      )}
    </div>
  );
}
