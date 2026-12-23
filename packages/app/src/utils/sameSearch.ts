import { ChartConfigWithOptDateRange } from '@hyperdx/common-utils/dist/types';

const MIN_OVERLAP = 0.9;

/**
 * Whether two configs are one search whose window only slid, as live updates
 * do. Results for any other search or range would be wrong to keep on screen.
 */
export function isSameSlidingSearch(
  previous: ChartConfigWithOptDateRange | undefined,
  next: ChartConfigWithOptDateRange,
): boolean {
  if (!previous?.dateRange || !next.dateRange) return false;
  const [from, to] = next.dateRange.map(date => date.getTime());
  const [previousFrom, previousTo] = previous.dateRange.map(date =>
    date.getTime(),
  );
  const duration = to - from;
  if (Math.abs(duration - (previousTo - previousFrom)) > 1000) return false;
  if (Math.abs(to - previousTo) > duration * (1 - MIN_OVERLAP)) return false;
  const shape = (config: ChartConfigWithOptDateRange) =>
    JSON.stringify({ ...config, dateRange: undefined, granularity: undefined });
  return shape(previous) === shape(next);
}
