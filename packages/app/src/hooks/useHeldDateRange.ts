import { useState } from 'react';

const MAX_DRIFT_MS = 15 * 60 * 1000;
const DRIFT_FRACTION = 200;

/**
 * Keep a relative range still while the clock moves it by less than a visible
 * amount. Live updates would otherwise restart a long scan on every tick.
 */
export function useHeldDateRange(
  range: [Date, Date],
  scope: string,
  enabled: boolean,
): [Date, Date] {
  const [held, setHeld] = useState({ range, scope });
  const [from, to] = range.map(date => date.getTime());
  const [heldFrom, heldTo] = held.range.map(date => date.getTime());
  const duration = to - from;
  const drift = to - heldTo;
  const isSameRange = from === heldFrom && to === heldTo;
  const keep =
    held.scope === scope &&
    (isSameRange ||
      (enabled &&
        Math.abs(duration - (heldTo - heldFrom)) < 1000 &&
        drift >= 0 &&
        drift < Math.min(MAX_DRIFT_MS, duration / DRIFT_FRACTION)));
  if (!keep) setHeld({ range, scope });
  return keep ? held.range : range;
}
