import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getAvailability } from '@/lib/services/availability';
import { AppError } from '@/lib/validation/errors';
import SeatPicker from '@/components/booking/SeatPicker';
import { movieFor, screenName } from '@/lib/movies';
import { currentUser } from '@/lib/auth/otp';

export const dynamic = 'force-dynamic';

const when = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

export default async function ShowPage({ params }: { params: Promise<{ showId: string }> }) {
  const { showId } = await params;

  let availability;
  try {
    availability = await getAvailability(showId);
  } catch (err) {
    if (err instanceof AppError && err.code === 'SHOW_NOT_FOUND') notFound();
    throw err;
  }

  const { show } = availability;
  const movie = movieFor(show.title);
  return (
    <>
      <Link href="/" className="text-sm text-slate-700 underline-offset-4 hover:underline">
        ← All shows
      </Link>
      <div className="animate-panel-in relative mt-2 overflow-hidden rounded-xl bg-slate-900 text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={movie.poster} alt="" style={{ objectPosition: movie.focus }} className="absolute inset-0 h-full w-full object-cover" />
        <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/60 to-black/20" />
        <div className="relative flex min-h-[9rem] flex-col justify-end p-5">
          <h1 className="text-2xl font-semibold tracking-tight">{show.title}</h1>
          <p className="mt-1 text-sm text-slate-300">
            {movie.certificate} · {movie.runtime} · {movie.language} · {movie.genre}
          </p>
          <p className="mt-1 text-slate-100">
            {when.format(new Date(show.startsAt))} · {screenName(show.hallName)} · Avenza Cinemas, Bangalore ·{' '}
            <span data-testid="seats-left">{availability.availableSeats} seats left</span>
          </p>
        </div>
      </div>
      <SeatPicker availability={availability} defaultPhone={(await currentUser()) ?? undefined} />
    </>
  );
}
