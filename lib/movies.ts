/**
 * Now showing at Avenza Cinemas, Bangalore. Display data only: the database
 * stores a show's title, and everything here is looked up by that title.
 */
export const CITY = 'Bangalore';
export const THEATRE = 'Avenza Cinemas';
export const THEATRE_ADDRESS = 'Indiranagar, Bangalore';

export interface Movie {
  title: string;
  poster: string;
  /** CSS object-position, so the important part of a poster stays in frame. */
  focus: string;
  certificate: string;
  runtime: string;
  language: string;
  genre: string;
  pricePaise: number;
}

export const MOVIES: Movie[] = [
  { title: 'Avengers: Doomsday', poster: '/posters/avengers-doomsday.jpg', focus: 'center 45%', certificate: 'UA 13+', runtime: '2h 40m', language: 'English', genre: 'Action · Sci-Fi', pricePaise: 35000 },
  { title: 'Dune: Part Two', poster: '/posters/dune-part-two.jpg', focus: 'center 30%', certificate: 'UA 13+', runtime: '2h 46m', language: 'English', genre: 'Sci-Fi · Adventure', pricePaise: 30000 },
  { title: 'Interstellar', poster: '/posters/interstellar.jpg', focus: 'center 35%', certificate: 'UA 7+', runtime: '2h 49m', language: 'English', genre: 'Sci-Fi · Drama', pricePaise: 25000 },
  { title: 'Eetha', poster: '/posters/eetha.jpg', focus: 'center 40%', certificate: 'UA 13+', runtime: '2h 30m', language: 'Hindi', genre: 'Musical · Drama', pricePaise: 25000 },
  { title: 'Ramayana: Rise of a Legend', poster: '/posters/ramayana.jpg', focus: 'center 30%', certificate: 'UA 7+', runtime: '2h 55m', language: 'Hindi', genre: 'Mythology · Epic', pricePaise: 32000 },
  { title: 'Spider-Man: Brand New Day', poster: '/posters/spider-man-brand-new-day.jpg', focus: 'center 35%', certificate: 'UA 13+', runtime: '2h 20m', language: 'English', genre: 'Action · Adventure', pricePaise: 30000 },
];

const FALLBACK: Movie = { ...MOVIES[2] };

export function movieFor(title: string): Movie {
  return MOVIES.find((m) => m.title === title) ?? { ...FALLBACK, title };
}

/**
 * Named screens. Hall rows keep their original names ('Hall 1', 'Screen 3')
 * so existing deployments and bookings are untouched; this is the label people see.
 */
const SCREEN_NAMES: Record<string, string> = {
  'Hall 1': 'Screen 1 · IMAX Laser',
  'Screen 2': 'Screen 2 · Luxe Recliners',
  'Screen 3': 'Screen 3 · Dolby Atmos',
};

export function screenName(hall: string): string {
  return SCREEN_NAMES[hall] ?? hall;
}

/** YYYY-MM-DD of an instant, in Bangalore time. */
export function istDate(d: Date | string): string {
  return new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}
