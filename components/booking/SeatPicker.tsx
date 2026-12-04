'use client';

/**
 * Owns the client-side selection for one show.
 *
 * Selection is an INTENTION, held only in this component's memory. Nothing
 * here touches the server; a refresh discards it, and that is correct — it was
 * never a reservation.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { Availability, Seat } from '@/types';
import SeatMap from '@/components/seat-map/SeatMap';
import SeatLegend from '@/components/seat-map/SeatLegend';
import ScreenIndicator from '@/components/seat-map/ScreenIndicator';
import SelectionSummary from './SelectionSummary';
import BookingPanel from './BookingPanel';
import { AnnouncerProvider, useAnnounce } from '@/components/ui/Announcer';
import { MAX_SEATS_PER_BOOKING } from '@/lib/allocation/findAdjacentGroups';
import { rupeesInWords } from '@/components/seat-map/seatLabel';

export default function SeatPicker({ availability, defaultPhone }: { availability: Availability; defaultPhone?: string }) {
  return (
    <AnnouncerProvider>
      <Picker availability={availability} defaultPhone={defaultPhone} />
    </AnnouncerProvider>
  );
}

function Picker({ availability, defaultPhone }: { availability: Availability; defaultPhone?: string }) {
  const announce = useAnnounce();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());

  const seatsById = useMemo(() => {
    const m = new Map<string, Seat>();
    for (const row of availability.rows) for (const seat of row.seats) m.set(seat.id, seat);
    return m;
  }, [availability]);

  // Display order: row, then position — not click order.
  const selectedSeats = useMemo(
    () =>
      [...selected]
        .map((id) => seatsById.get(id)!)
        .filter(Boolean)
        .sort((a, b) => a.rowIndex - b.rowIndex || a.positionIndex - b.positionIndex),
    [selected, seatsById],
  );

  const describeTotal = (ids: ReadonlySet<string>) => {
    const total = [...ids].reduce((sum, id) => sum + (seatsById.get(id)?.pricePaise ?? 0), 0);
    return `${ids.size} seat${ids.size === 1 ? '' : 's'} chosen, total ${rupeesInWords(total)}.`;
  };

  // The latest selection, readable from stable callbacks. Announcing from
  // inside a state updater would be a side effect React may run twice.
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const onToggle = useCallback(
    (seat: Seat) => {
      const prev = selectedRef.current;
      const next = new Set(prev);
      const name = `${seat.rowLabel}${seat.seatNumber}`;
      if (next.has(seat.id)) {
        next.delete(seat.id);
        announce(`${name} removed. ${describeTotal(next)}`);
      } else {
        if (next.size >= MAX_SEATS_PER_BOOKING) {
          announce(`You can book up to ${MAX_SEATS_PER_BOOKING} seats at a time.`, 'assertive');
          return;
        }
        next.add(seat.id);
        announce(`${name} selected. ${describeTotal(next)}`);
      }
      selectedRef.current = next;
      setSelected(next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [announce, seatsById],
  );

  const onUnavailable = useCallback(
    (seat: Seat) => {
      const name = `Row ${seat.rowLabel} seat ${seat.seatNumber}`;
      announce(
        seat.status === 'booked'
          ? `${name} is already booked.`
          : `${name} is being booked by someone else right now.`,
        'polite',
      );
    },
    [announce],
  );

  const onClear = useCallback(() => {
    setSelected(new Set());
    announce('Selection cleared.');
  }, [announce]);

  // grid-cols-1 is minmax(0, 1fr), not "auto". An auto column grows to fit
  // the 1000px-wide map, which on a phone widens the whole layout viewport and
  // zooms the page out. minmax(0, …) lets the map scroll instead. Two columns
  // only from xl: below 1280px the side panel leaves too little room for the hall.
  return (
    <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0">
        <p id="map-help" className="mb-3 text-sm text-slate-600">
          Use arrow keys to move between seats, Enter or Space to select, Escape to clear.
        </p>
        {/* `relative` makes this the containing block for absolutely positioned
            descendants (screen-reader-only labels), so they are clipped by the
            scroller instead of stretching the whole page sideways. */}
        <div className="relative overflow-x-auto pb-3" data-testid="map-scroller">
          <div className="inline-block min-w-full px-1 pt-1">
            <ScreenIndicator />
            <SeatMap
              rows={availability.rows}
              selected={selected}
              onToggle={onToggle}
              onUnavailable={onUnavailable}
              onClear={onClear}
              describedBy="map-help"
            />
          </div>
        </div>
        <div className="mt-4">
          <SeatLegend basePricePaise={availability.show.basePricePaise} />
        </div>
      </div>

      <aside className="xl:sticky xl:top-4 xl:self-start">
        <SelectionSummary seats={selectedSeats} onRemove={onToggle} onClear={onClear} />
        <BookingPanel
          showId={availability.show.id}
          defaultPhone={defaultPhone}
          seats={selectedSeats}
          onPick={(ids) => {
            const next = new Set(ids);
            selectedRef.current = next;
            setSelected(next);
            announce(`Best seats selected. ${describeTotal(next)}`);
          }}
        />
      </aside>
    </div>
  );
}
