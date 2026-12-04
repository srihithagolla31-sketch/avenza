import type { Metadata } from 'next';
import Link from 'next/link';
import CinemaExperience from '@/components/cinema/CinemaExperience';
import { sql } from '@/lib/db/client';
import { cinemaShow, cinemaShows } from '@/lib/db/cinemaHall';
import { istDate, screenName } from '@/lib/movies';
import { currentUser } from '@/lib/auth/otp';

export const metadata: Metadata = { title: 'Avenza Cinemas, Bangalore — choose your seats' };
export const dynamic = 'force-dynamic';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/** 3D movie booking (Screens 2 and 3), backed by the real booking engine, with a date and showtime picker. */
export default async function MoviesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show: wanted } = await searchParams;
  const shows = await cinemaShows(sql);
  if (shows.length === 0) return <p className="p-8 text-center">No upcoming shows right now.</p>;
  const show = (wanted && (shows.find((s) => s.id === wanted) ?? (await cinemaShow(sql, wanted)))) || shows[0];

  // Same film, other times: first one per date for the date strip, all of the chosen date for the time strip.
  const sameFilm = shows.filter((s) => s.title === show.title);
  const date = istDate(show.startsAt);
  const dates = [...new Map(sameFilm.map((s) => [istDate(s.startsAt), s])).values()];
  const times = sameFilm.filter((s) => istDate(s.startsAt) === date);

  const chip = (active: boolean) =>
    `whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition-colors duration-200 ${active ? 'bg-teal-400 text-slate-950' : 'text-slate-300 hover:bg-white/10'}`;

  return (
    <>
      <CinemaExperience key={show.id} showId={show.id} startsAt={show.startsAt} title={show.title} hall={show.hall} defaultPhone={(await currentUser()) ?? undefined} />
      <nav aria-label="Dates and showtimes" className="fixed top-11 left-1/2 z-20 flex max-w-[95vw] -translate-x-1/2 flex-col items-center gap-1">
        <div className="scroll-smooth-x flex max-w-full gap-1 overflow-x-auto rounded-full border border-white/10 bg-black/70 p-1 backdrop-blur">
          {dates.map((s) => (
            <Link key={s.id} href={`/movies?show=${s.id}`} scroll={false} aria-current={istDate(s.startsAt) === date ? 'date' : undefined} className={chip(istDate(s.startsAt) === date)}>
              {day(s.startsAt)}
            </Link>
          ))}
        </div>
        <div className="scroll-smooth-x flex max-w-full gap-1 overflow-x-auto rounded-full border border-white/10 bg-black/70 p-1 backdrop-blur">
          {times.map((s) => (
            <Link key={s.id} href={`/movies?show=${s.id}`} scroll={false} aria-current={s.id === show.id ? 'true' : undefined} className={chip(s.id === show.id)}>
              {time(s.startsAt)} · {screenName(s.hall).split(' · ')[0]}
            </Link>
          ))}
        </div>
      </nav>
    </>
  );
}
