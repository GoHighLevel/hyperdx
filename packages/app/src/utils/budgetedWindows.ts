export type ScanWindow = {
  dateRange: [Date, Date];
  dateRangeEndInclusive?: boolean;
};

export type ScanPauseReason = 'budget' | 'error';

export type ScanStep<T> = {
  chunk: T;
  /** Everything from this instant to the end of the range has been counted. */
  countedFrom: Date;
  isComplete: boolean;
};

const MAX_MERGED_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;
const FAST_WINDOW_MS = 2_000;
const SLOW_WINDOW_MS = 5_000;

/** Limits that a smaller scan can avoid, unlike invalid SQL or auth errors. */
export function isScanLimitError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /memory.limit|time.?out|time.limit|too.many.rows|limit.exceeded/i.test(
      error.message,
    )
  );
}

function mergeWindows(newestFirst: ScanWindow[]): ScanWindow {
  const newest = newestFirst[0];
  const oldest = newestFirst[newestFirst.length - 1];
  return {
    dateRange: [oldest.dateRange[0], newest.dateRange[1]],
    dateRangeEndInclusive: newest.dateRangeEndInclusive,
  };
}

function takeWindows(
  windows: ScanWindow[],
  from: number,
  count: number,
): ScanWindow[] {
  const batch = windows.slice(from, from + count);
  const end = batch[0].dateRange[1].getTime();
  return batch.filter(
    (window, index) =>
      index === 0 ||
      end - window.dateRange[0].getTime() <= MAX_MERGED_WINDOW_MS,
  );
}

/**
 * Scan contiguous newest-first windows one query at a time, joining windows
 * while queries are fast. Stops between queries once the budget is spent, so a
 * long range can start on its own without committing the server to all of it.
 */
export async function* scanWithinBudget<T>({
  windows,
  budgetMs,
  signal,
  run,
}: {
  windows: ScanWindow[];
  budgetMs: number;
  signal: AbortSignal;
  run: (window: ScanWindow) => Promise<T>;
}): AsyncGenerator<ScanStep<T>, void> {
  const startedAt = performance.now();
  let next = 0;
  let batchSize = 1;
  while (next < windows.length) {
    if (signal.aborted) return;
    const batch = takeWindows(windows, next, batchSize);
    const queryStartedAt = performance.now();
    let chunk: T;
    try {
      chunk = await run(mergeWindows(batch));
    } catch (error) {
      if (!signal.aborted && batch.length > 1 && isScanLimitError(error)) {
        batchSize = Math.max(1, Math.floor(batch.length / 2));
        continue;
      }
      throw error;
    }
    next += batch.length;
    yield {
      chunk,
      countedFrom: batch[batch.length - 1].dateRange[0],
      isComplete: next >= windows.length,
    };
    if (performance.now() - startedAt >= budgetMs) return;
    const elapsed = performance.now() - queryStartedAt;
    if (elapsed < FAST_WINDOW_MS) batchSize = batch.length * 4;
    else if (elapsed > SLOW_WINDOW_MS)
      batchSize = Math.max(1, Math.floor(batch.length / 2));
  }
}
