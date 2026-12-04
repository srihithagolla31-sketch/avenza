'use client';

/**
 * Date strip + screen filter + poster cards. Every upcoming show arrives with
 * the page, so switching date or screen is instant: no server round trip.
 */
import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { Show } from '@/types';
import { formatPaise } from '@/lib/utils/money';
import { istDate, movieFor, screenName } from '@/lib/movies';

const CINEMA_HALLS = new Set(['Screen 2', 'Screen 3']);
const tz = { timeZone: 'Asia/Kolkata' } as const;
const time = new Intl.DateTimeFormat('en-IN', { ...tz, hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat('en-IN', { ...tz, weekday: 'short' });
const dayNum = new Intl.DateTimeFormat('en-IN', { ...tz, day: 'numeric' });
const month = new Intl.DateTimeFormat('en-IN', { ...tz, month: 'short' });
const longDate = new Intl.DateTimeFormat('en-IN', { ...tz, weekday: 'long', day: 'numeric', month: 'long' });

export default function ShowBrowser({ shows }: { shows: Show[] }) {
  const dates = useMemo(() => {
    const m = new Map<string, Date>();
    for (const s of shows) {
      const k = istDate(s.startsAt);
      if (!m.has(k)) m.set(k, new Date(s.startsAt));
    }
    return [...m.entries()];
  }, [shows]);
  const screens = useMemo(() => [...new Set(shows.map((s) => s.hallName))].sort(), [shows]);

  const [date, setDate] = useState(dates[0]?.[0] ?? '');
  const [screen, setScreen] = useState<string | null>(null);
  const today = istDate(new Date());

  const visible = shows.filter((s) => istDate(s.startsAt) === date && (!screen || s.hallName === screen));

  const chip = (active: boolean) =>
    `rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors duration-200 ${active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 text-slate-700 hover:border-slate-500'}`;

  return (
    <>
      <div role="tablist" aria-label="Choose a date" className="scroll-smooth-x mt-6 flex gap-2 overflow-x-auto pb-1">
        {dates.map(([k, d]) => {
          const active = k === date;
          return (
            <button
              key={k}
              role="tab"
              aria-selected={active}
              onClick={() => setDate(k)}
              className={`flex w-16 shrink-0 flex-col items-center rounded-xl border py-2 transition-all duration-200 ${active ? 'border-teal-700 bg-teal-700 text-white shadow-md' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-500'}`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wide">{k === today ? 'Today' : weekday.format(d)}</span>
              <span className="text-xl font-bold leading-tight">{dayNum.format(d)}</span>
              <span className="text-[11px] uppercase">{month.format(d)}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap gap-2" aria-label="Filter by screen">
        <button className={chip(screen === null)} aria-pressed={screen === null} onClick={() => setScreen(null)}>All screens</button>
        {screens.map((h) => (
          <button key={h} className={chip(screen === h)} aria-pressed={screen === h} onClick={() => setScreen(h)}>
            {screenName(h)}
          </button>
        ))}
      </div>

      <h2 className="mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500">
        {date ? longDate.format(new Date(`${date}T12:00:00+05:30`)) : ''} · {visible.length} show{visible.length === 1 ? '' : 's'}
      </h2>

      {visible.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-6 text-slate-600">No shows on this date for this screen.</p>
      ) : (
        <ul key={`${date}|${screen}`} className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((show, i) => {
            const movie = movieFor(show.title);
            const href = CINEMA_HALLS.has(show.hallName) ? `/movies?show=${show.id}` : `/show/${show.id}`;
            return (
              <li key={show.id} className="animate-panel-in" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                <Link
                  href={href}
                  className="group relative block aspect-[16/10] overflow-hidden rounded-xl bg-slate-900 text-white shadow-sm ring-1 ring-slate-900/10 transition-shadow duration-300 hover:shadow-xl"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={movie.poster}
                    alt=""
                    loading={i < 6 ? 'eager' : 'lazy'}
                    decoding="async"
                    style={{ objectPosition: movie.focus }}
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 will-change-transform group-hover:scale-105"
                  />
                  <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/45 to-black/10" />
                  <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold backdrop-blur-sm">
                    {screenName(show.hallName)}
                  </span>
                  <span className="absolute inset-x-0 bottom-0 p-4">
                    <span className="block text-lg font-semibold leading-tight drop-shadow">{show.title}</span>
                    <span className="mt-0.5 block text-xs text-slate-300">
                      {movie.certificate} · {movie.runtime} · {movie.language} · {movie.genre}
                    </span>
                    <span className="mt-2 flex items-end justify-between gap-2 text-sm">
                      <span>
                        <span className="font-semibold text-teal-300">{time.format(new Date(show.startsAt))}</span>
                        <span className="text-slate-300"> · {weekday.format(new Date(show.startsAt))} {dayNum.format(new Date(show.startsAt))} {month.format(new Date(show.startsAt))}</span>
                      </span>
                      <span className="text-right text-xs text-slate-300">
                        From {formatPaise(show.basePricePaise)}
                        <br />
                        {show.seatsRemaining === 0 ? 'Sold out' : `${show.seatsRemaining} seats left`}
                      </span>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
