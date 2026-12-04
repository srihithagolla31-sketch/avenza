import { listShows } from '@/lib/services/availability';
import { sql } from '@/lib/db/client';
import { ensureUpcomingShows } from '@/lib/db/upcomingShows';
import { ensureCinemaHalls } from '@/lib/db/cinemaHall';
import { CITY, THEATRE, THEATRE_ADDRESS } from '@/lib/movies';
import ShowBrowser from '@/components/home/ShowBrowser';

export const dynamic = 'force-dynamic';

export default async function ShowListPage() {
  // Top up future shows so a long-running demo never runs out of bookable
  // shows. Idempotent and race-safe (see upcomingShows.ts); a failure here
  // must never stop the page from listing what already exists.
  await Promise.all([ensureUpcomingShows(sql), ensureCinemaHalls(sql)]).catch((err) => console.error('show top-up failed', err));
  const shows = await listShows();

  return (
    <section aria-labelledby="shows-heading">
      <p className="flex items-center gap-1.5 text-sm font-medium text-teal-700">
        <span aria-hidden="true">📍</span> {CITY}
      </p>
      <h1 id="shows-heading" className="mt-1 text-2xl font-semibold tracking-tight">
        {THEATRE}
      </h1>
      <p className="mt-1 text-slate-600">{THEATRE_ADDRESS} · pick a date, a screen and a show. Tell us how many of you there are and we&apos;ll find seats together.</p>

      {shows.length === 0 ? (
        <p className="mt-8 rounded-lg border border-dashed border-slate-300 p-6 text-slate-600">No shows are scheduled right now.</p>
      ) : (
        <ShowBrowser shows={shows} />
      )}
    </section>
  );
}
