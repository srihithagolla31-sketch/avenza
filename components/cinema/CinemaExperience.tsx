'use client';

/**
 * Movie booking flow, following the reference video:
 *   map    → 2D seat map: pick seats
 *   view   → 3D: camera flies into your seat; details panel on the right
 *   ticket → confirmation card with a QR code
 *
 * Backed by the real engine: live availability (polled), server-side pricing,
 * transactional booking with idempotency, and a real scannable QR code.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Seat, SeatRow } from '@/types';
import { nextPosition, type GridPosition, type NavKey } from '@/components/seat-map/navigation';
import { MOVIE as BASE_MOVIE, rupees } from './cinemaLayout';
import { movieFor, screenName } from '@/lib/movies';
import QRCode from 'qrcode';
import { rememberBooking } from '@/components/tickets/DeviceBookings';
import type { CinemaScene } from './CinemaScene';

type Stage = 'map' | 'view' | 'ticket';
const MAX_SEATS = 8;
type MovieInfo = typeof BASE_MOVIE & { poster: string };
const MovieCtx = createContext<MovieInfo>({ ...BASE_MOVIE, poster: '' });
const useMovie = () => useContext(MovieCtx);
const NAV = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/** API seats use UUIDs; the 3D scene and the map use labels like "A5". */
function toLabelRows(rows: SeatRow[]): { rows: SeatRow[]; uuid: Map<string, string> } {
  const uuid = new Map<string, string>();
  const out = rows.map((r) => ({
    ...r,
    seats: r.seats.map((s) => {
      const label = `${s.rowLabel}${s.seatNumber}`;
      uuid.set(label, s.id);
      return { ...s, id: label };
    }),
  }));
  return { rows: out, uuid };
}

const newKey = () => crypto.randomUUID();

/** One id per browser tab: who owns a seat hold. */
function tabSession(): string {
  try {
    let id = sessionStorage.getItem('avenza-session');
    if (!id) sessionStorage.setItem('avenza-session', (id = newKey()));
    return id;
  } catch {
    return newKey();
  }
}

export default function CinemaExperience({ showId, startsAt, title, hall, defaultPhone }: { showId: string; startsAt: string; title: string; hall: string; defaultPhone?: string }) {
  const MOVIE = useMemo<MovieInfo>(() => {
    const m = movieFor(title);
    return { ...BASE_MOVIE, title: m.title, rating: m.certificate, runtime: m.runtime, screen: screenName(hall), poster: m.poster };
  }, [title, hall]);
  const showtime = useMemo(
    () =>
      new Date(startsAt).toLocaleString('en-IN', {
        weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
      }),
    [startsAt],
  );
  const [rows, setRows] = useState<SeatRow[]>([]);
  const uuidByLabel = useRef(new Map<string, string>());
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [viewing, setViewing] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>('map');
  const [code, setCode] = useState('');
  const [booked, setBooked] = useState<{ seats: string[]; total: number }>({ seats: [], total: 0 });
  const [announcement, setAnnouncement] = useState('');
  const [webgl, setWebgl] = useState(true);
  const [busy, setBusy] = useState(false);
  const [bookError, setBookError] = useState('');
  const idemKey = useRef(newKey());
  const session = useRef('');
  const [holdUntil, setHoldUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const headers = () => {
    if (!session.current) session.current = tabSession();
    return { 'content-type': 'application/json', 'x-session-id': session.current };
  };

  const mount = useRef<HTMLDivElement>(null);
  const scene = useRef<CinemaScene | null>(null);
  const lastRaw = useRef('');

  const seatsById = useMemo(() => new Map(rows.flatMap((r) => r.seats).map((s) => [s.id, s])), [rows]);
  const chosen = selected.map((id) => seatsById.get(id)!).filter(Boolean);
  const total = chosen.reduce((n, s) => n + s.pricePaise, 0);

  /** Live availability from the server. Polled, so other people's bookings appear within seconds. */
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/shows/${showId}/seats`, { cache: 'no-store', headers: headers() });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { rows: SeatRow[] };
      const raw = JSON.stringify(data.rows);
      if (raw === lastRaw.current) return setLoadError(''); // nothing changed: no re-render
      lastRaw.current = raw;
      const mapped = toLabelRows(data.rows);
      uuidByLabel.current = mapped.uuid;
      setRows(mapped.rows);
      setLoadError('');
      // Drop any selected seat someone else just took.
      setSelected((sel) => sel.filter((id) => mapped.rows.some((r) => r.seats.some((s) => s.id === id && s.status === 'available'))));
    } catch {
      setLoadError("Couldn't load seats. Retrying…");
    }
  }, [showId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const hasRows = rows.length > 0;
  useEffect(() => {
    if (!hasRows) return;
    let cancelled = false;
    import('./CinemaScene')
      .then(({ CinemaScene }) => {
        if (cancelled || !mount.current) return;
        try {
          scene.current = new CinemaScene(mount.current, rows, MOVIE);
        } catch {
          setWebgl(false);
        }
      })
      .catch(() => setWebgl(false));
    return () => {
      cancelled = true;
      scene.current?.dispose();
      scene.current = null;
    };
    // The room is built once; later availability changes only recolour seats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRows]);

  useEffect(() => scene.current?.setStates(rows, new Set(selected)), [rows, selected]);

  const toggle = (seat: Seat) => {
    if (seat.status !== 'available') return setAnnouncement(`${seat.id} is already taken.`);
    if (selected.includes(seat.id)) {
      setSelected(selected.filter((x) => x !== seat.id));
      return setAnnouncement(`${seat.id} removed.`);
    }
    if (selected.length >= MAX_SEATS) return setAnnouncement(`You can pick up to ${MAX_SEATS} seats.`);
    setSelected([...selected, seat.id]);
    setAnnouncement(`${seat.id} selected.`);
  };

  /** Hold the selection for 5 minutes while the customer checks out. */
  const holdAndView = async (id: string) => {
    setBookError('');
    try {
      const res = await fetch('/api/holds', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ showId, seatIds: selected.map((l) => uuidByLabel.current.get(l)) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error?.message ?? "Couldn't reserve those seats.";
        setAnnouncement(msg);
        await load();
        setFlash(msg);
        return;
      }
      setHoldUntil(new Date(data.expiresAt).getTime());
      viewFrom(id);
    } catch {
      setFlash('Network error — try again.');
    }
  };
  const [flash, setFlash] = useState('');

  const release = () => {
    setHoldUntil(null);
    fetch(`/api/holds?showId=${showId}`, { method: 'DELETE', headers: headers() }).catch(() => {});
  };

  const viewFrom = (id: string) => {
    setFlash('');
    setViewing(id);
    setStage('view');
    setBookError('');
    scene.current?.setActive(true);
    scene.current?.flyToSeat(id);
    setAnnouncement(`View from seat ${id}.`);
  };

  const backToMap = () => {
    release();
    setStage('map');
    scene.current?.setActive(false);
    scene.current?.toOverview();
  };

  /** Real booking: the server re-checks every seat inside one transaction. */
  const book = async (customerName: string, customerPhone: string) => {
    setBusy(true);
    setBookError('');
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          showId,
          seatIds: selected.map((l) => uuidByLabel.current.get(l)),
          customerName,
          customerPhone,
          idempotencyKey: idemKey.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error?.message ?? 'Booking failed. Please try again.';
        setBookError(msg);
        setAnnouncement(msg);
        idemKey.current = newKey();
        await load();
        return;
      }
      setCode(data.booking.code);
      rememberBooking(data.booking.code);
      setBooked({ seats: [...selected], total: data.booking.totalPaise ?? total });
      setHoldUntil(null);
      setStage('ticket');
      setAnnouncement('Booking confirmed.');
      idemKey.current = newKey();
      load();
    } catch {
      setBookError('Network error. Your seats were not booked — try again.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (holdUntil === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [holdUntil]);

  useEffect(() => {
    if (holdUntil !== null && stage === 'view' && now >= holdUntil) {
      setHoldUntil(null);
      setStage('map');
      scene.current?.setActive(false);
    scene.current?.toOverview();
      setFlash('Your 5-minute hold expired. The seats were released — pick again.');
      load();
    }
  }, [now, holdUntil, stage, load]);

  const secondsLeft = holdUntil === null ? null : Math.min(300, Math.max(0, Math.ceil((holdUntil - now) / 1000)));

  const done = () => {
    setSelected([]);
    setViewing(null);
    setStage('map');
    scene.current?.setActive(false);
    scene.current?.toOverview();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage === 'view') backToMap();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  return (
    <MovieCtx.Provider value={MOVIE}>
    <div className="fixed inset-0 overflow-hidden bg-[#05060a] text-slate-100">
      <div
        ref={mount}
        aria-hidden="true"
        className={`absolute inset-0 transition-opacity duration-700 ${stage === 'view' ? 'opacity-100' : 'opacity-0'}`}
      />

      <header className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-4 py-3 sm:px-6">
        <p className="text-sm font-semibold tracking-tight">
          Avenza <span className="text-teal-300">Cinemas</span> <span className="font-normal text-slate-400">· Bangalore</span>
        </p>
        <p className="text-right text-xs text-slate-400">
          {MOVIE.title} · {showtime}
        </p>
      </header>

      {stage === 'map' && !hasRows && (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">{loadError || 'Loading seats…'}</p>
      )}
      {stage === 'map' && hasRows && (
        <SeatMapPanel rows={rows} selected={selected} onToggle={toggle} chosen={chosen} total={total} onView={holdAndView} flash={flash} />
      )}

      {stage === 'view' && viewing && (
        <ViewPanel
          defaultPhone={defaultPhone}
          chosen={chosen}
          viewing={viewing}
          total={total}
          onSwitch={viewFrom}
          onBack={backToMap}
          onBook={book}
          busy={busy}
          error={bookError}
          showtime={showtime}
          secondsLeft={secondsLeft}
          webgl={webgl}
        />
      )}

      {stage === 'ticket' && <Ticket code={code} seats={booked.seats} total={booked.total} showtime={showtime} onDone={done} />}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
    </MovieCtx.Provider>
  );
}

/* ------------------------------------------------------------------ map */

function SeatMapPanel({
  rows,
  selected,
  onToggle,
  chosen,
  total,
  onView,
  flash,
}: {
  rows: SeatRow[];
  selected: string[];
  onToggle: (s: Seat) => void;
  chosen: Seat[];
  total: number;
  onView: (id: string) => void;
  flash: string;
}) {
  const MOVIE = useMovie();
  const [pos, setPos] = useState<GridPosition>({ row: 0, col: 0 });
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const scroller = useRef<HTMLDivElement>(null);
  // On narrow screens the map scrolls sideways; start centred, not at the left wall.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!NAV.has(e.key)) return;
    e.preventDefault();
    const id = (e.target as HTMLElement).dataset.seat;
    const from = id ? findPos(rows, id) ?? pos : pos;
    const next = nextPosition(rows, from, e.key as NavKey, e.ctrlKey || e.metaKey);
    setPos(next);
    buttons.current.get(rows[next.row].seats[next.col].id)?.focus();
  };

  return (
    <main className="animate-panel-in absolute inset-0 flex flex-col items-center overflow-y-auto px-3 pb-36 pt-36">
      <h1 className="text-lg font-semibold">Choose your seats</h1>
      {flash && (
        <p role="alert" className="mt-2 rounded-lg bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200">
          {flash}
        </p>
      )}
      <p className="mt-1 text-xs text-slate-400">
        {MOVIE.screen} · {MOVIE.format} · {MOVIE.rating}
      </p>

      {/* curved screen pill */}
      <div className="mt-6 w-full max-w-xl" aria-hidden="true">
        <div className="mx-auto h-3 w-4/5 rounded-[50%] border-t-4 border-slate-200/80 shadow-[0_-12px_30px_-8px_rgba(147,197,253,0.6)]" />
        <p className="mt-1 text-center text-[10px] font-semibold uppercase tracking-[0.4em] text-slate-400">Screen</p>
      </div>

      <div ref={scroller} className="mt-6 w-full max-w-full overflow-x-auto">
        <div role="grid" aria-label="Cinema seats" onKeyDown={onKeyDown} className="mx-auto flex w-max flex-col gap-2 px-2">
          {rows.map((row, r) => (
            <div role="row" key={row.rowLabel} className="flex items-center gap-1.5">
              <span role="rowheader" className="w-5 text-center text-xs text-slate-500">
                {row.rowLabel}
              </span>
              {row.seats.map((seat, c) => {
                const isSel = selected.includes(seat.id);
                const taken = seat.status !== 'available';
                return (
                  <div role="gridcell" key={seat.id} className={seat.aisleAfter ? 'mr-4 sm:mr-6' : undefined}>
                    <button
                      ref={(el) => {
                        if (el) buttons.current.set(seat.id, el);
                      }}
                      type="button"
                      data-seat={seat.id}
                      tabIndex={pos.row === r && pos.col === c ? 0 : -1}
                      onFocus={() => setPos({ row: r, col: c })}
                      onClick={() => onToggle(seat)}
                      aria-pressed={taken ? undefined : isSel}
                      aria-disabled={taken || undefined}
                      aria-label={`Row ${seat.rowLabel} seat ${seat.seatNumber}, ${seat.category === 'recliner' ? 'Recliner' : 'Standard'}, ${rupees(seat.pricePaise)}, ${taken ? 'taken' : isSel ? 'selected' : 'available'}`}
                      className={`h-8 w-8 rounded-t-lg rounded-b-sm text-[10px] font-semibold transition sm:h-9 sm:w-9 ${
                        taken
                          ? 'cursor-not-allowed bg-[#7a1c28] text-[#e7a0aa]'
                          : isSel
                            ? 'bg-teal-400 text-slate-950 shadow-[0_0_14px_rgba(45,212,191,0.7)]'
                            : seat.category === 'recliner'
                              ? 'border border-amber-300/50 bg-slate-700/70 text-slate-300 hover:bg-slate-600'
                              : 'border border-slate-500/50 bg-slate-800 text-slate-400 hover:bg-slate-700'
                      }`}
                    >
                      {taken ? '✕' : isSel ? '✓' : seat.seatNumber}
                    </button>
                  </div>
                );
              })}
              <span aria-hidden="true" className="w-5 text-center text-xs text-slate-500">
                {row.rowLabel}
              </span>
            </div>
          ))}
        </div>
      </div>

      <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-slate-400">
        <li className="flex items-center gap-1.5"><span className="h-4 w-4 rounded border border-slate-500/50 bg-slate-800" />Available</li>
        <li className="flex items-center gap-1.5"><span className="h-4 w-4 rounded bg-teal-400" />Selected</li>
        <li className="flex items-center gap-1.5"><span className="flex h-4 w-4 items-center justify-center rounded bg-[#7a1c28] text-[9px] text-[#e7a0aa]">✕</span>Taken</li>
        <li className="flex items-center gap-1.5"><span className="h-4 w-4 rounded border border-amber-300/50 bg-slate-700/70" />Recliner {rupees(42000)}</li>
        <li>Standard {rupees(25000)}</li>
      </ul>

      <div className="fixed inset-x-0 bottom-0 border-t border-white/10 bg-[#090b12]/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {chosen.length ? chosen.map((s) => s.id).join(', ') : 'No seats selected'}
            </p>
            <p className="text-xs text-slate-400">{chosen.length ? `${chosen.length} × · ${rupees(total)}` : 'Tap a seat to pick it'}</p>
          </div>
          <button
            type="button"
            disabled={!chosen.length}
            onClick={() => onView(chosen[0].id)}
            className="rounded-full bg-teal-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-teal-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            View from seat
          </button>
        </div>
      </div>
    </main>
  );
}

function findPos(rows: SeatRow[], id: string): GridPosition | null {
  for (let r = 0; r < rows.length; r++) {
    const c = rows[r].seats.findIndex((s) => s.id === id);
    if (c !== -1) return { row: r, col: c };
  }
  return null;
}

/* ------------------------------------------------------------------ view */

function ViewPanel({
  chosen,
  viewing,
  total,
  onSwitch,
  onBack,
  onBook,
  busy,
  error,
  showtime,
  secondsLeft,
  webgl,
  defaultPhone,
}: {
  chosen: Seat[];
  viewing: string;
  total: number;
  onSwitch: (id: string) => void;
  onBack: () => void;
  onBook: (name: string, phone: string) => void;
  secondsLeft: number | null;
  busy: boolean;
  error: string;
  showtime: string;
  webgl: boolean;
  defaultPhone?: string;
}) {
  const MOVIE = useMovie();
  return (
    <>
      <button
        type="button"
        onClick={onBack}
        className="absolute left-4 top-24 z-10 rounded-full border border-white/15 bg-black/55 px-3.5 py-1.5 text-xs font-medium backdrop-blur hover:bg-black/75 sm:left-6"
      >
        ← Seat map
      </button>
      {!webgl && (
        <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-slate-400">
          The 3D view needs WebGL, which isn't available in this browser.
        </p>
      )}
      <aside
        aria-label="Booking details"
        className="animate-slide-in absolute inset-x-3 bottom-3 rounded-2xl border border-white/10 bg-[#0b0e16]/90 p-4 shadow-2xl backdrop-blur sm:inset-x-auto sm:bottom-auto sm:right-6 sm:top-1/2 sm:w-72 sm:-translate-y-1/2 sm:p-5"
      >
        <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-teal-300">Now viewing</p>
        {secondsLeft !== null && (
          <p className="mt-1 text-xs text-amber-300" aria-live="off">
            Seats held for you · {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
          </p>
        )}
        <h2 className="mt-1 text-lg font-semibold">{MOVIE.title}</h2>
        <p className="text-xs text-slate-400">
          {showtime} · {MOVIE.screen} · {MOVIE.runtime}
        </p>
        <p className="mt-4 text-[10px] uppercase tracking-[0.2em] text-slate-500">Your seats — tap to look from each</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chosen.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSwitch(s.id)}
              aria-pressed={s.id === viewing}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold ${s.id === viewing ? 'bg-teal-400 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
            >
              {s.id}
            </button>
          ))}
        </div>
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-400">{chosen.length} ticket{chosen.length === 1 ? '' : 's'}</dt>
            <dd>{rupees(total)}</dd>
          </div>
          <div className="flex justify-between text-slate-400">
            <dt>Format</dt>
            <dd>{MOVIE.format}</dd>
          </div>
        </dl>
        <form
          className="mt-4 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            onBook(String(f.get('name') ?? ''), String(f.get('phone') ?? ''));
          }}
        >
          <label className="block text-xs text-slate-400">
            Name
            <input name="name" required maxLength={80} autoComplete="name" className="mt-1 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-100" />
          </label>
          <label className="block text-xs text-slate-400">
            Phone
            <input name="phone" required defaultValue={defaultPhone} inputMode="tel" autoComplete="tel" placeholder="98765 43210" className="mt-1 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-100" />
          </label>
          {error && (
            <p role="alert" className="text-xs text-rose-300">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || chosen.length === 0}
            className="w-full rounded-full bg-teal-400 py-2.5 text-sm font-semibold text-slate-950 hover:bg-teal-300 disabled:opacity-60"
          >
            {busy ? 'Booking…' : `Book ${chosen.length} seat${chosen.length === 1 ? '' : 's'} · ${rupees(total)}`}
          </button>
        </form>
      </aside>
    </>
  );
}

/* ------------------------------------------------------------------ ticket */

function Ticket({ code, seats, total, showtime, onDone }: { code: string; seats: string[]; total: number; showtime: string; onDone: () => void }) {
  const MOVIE = useMovie();
  return (
    <main className="animate-panel-in absolute inset-0 flex items-center justify-center overflow-y-auto p-4">
      <div className="w-full max-w-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-teal-400/15 text-2xl text-teal-300" aria-hidden="true">
          ✓
        </div>
        <h1 className="text-center text-xl font-semibold">You're booked</h1>
        <p className="mt-1 text-center text-xs text-slate-400">Show this at the entrance</p>

        <section aria-label="Ticket" className="mt-5 overflow-hidden rounded-2xl border border-white/10 bg-[#0d1119]">
          <div className="p-5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-teal-300">{MOVIE.format}</p>
            <h2 className="mt-1 text-lg font-semibold">{MOVIE.title}</h2>
            <p className="text-xs text-slate-400">
              {showtime} · {MOVIE.screen}
            </p>
          </div>
          <div className="relative border-t border-dashed border-white/15">
            <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-[#05060a]" />
            <span className="absolute -right-3 -top-3 h-6 w-6 rounded-full bg-[#05060a]" />
          </div>
          <div className="flex gap-4 p-5">
            <QrCode value={code} />
            <dl className="min-w-0 flex-1 space-y-2 text-sm">
              <div>
                <dt className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Seats</dt>
                <dd className="font-semibold">{seats.join(', ')}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Total</dt>
                <dd className="font-semibold">{rupees(total)}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Booking</dt>
                <dd className="font-mono font-semibold">{code}</dd>
              </div>
            </dl>
          </div>
        </section>
        <a href={`/ticket/${code}`} className="mt-2 block text-center text-xs text-teal-300 underline">Open your ticket page (bookmark it)</a>
        <button
          type="button"
          onClick={onDone}
          className="mt-4 w-full rounded-full bg-teal-400 py-2.5 text-sm font-semibold text-slate-950 hover:bg-teal-300"
        >
          Done
        </button>
      </div>
    </main>
  );
}

/** A real, scannable QR code encoding the booking code. */
function QrCode({ value }: { value: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setSvg).catch(() => setSvg(''));
  }, [value]);
  return (
    <div
      role="img"
      aria-label={`QR code for booking ${value}`}
      className="h-24 w-24 shrink-0 rounded-md bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
