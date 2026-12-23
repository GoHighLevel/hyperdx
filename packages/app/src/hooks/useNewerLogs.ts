import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ColumnMetaType } from '@hyperdx/common-utils/dist/clickhouse';
import type { ChartConfigWithOptTimestamp } from '@hyperdx/common-utils/dist/types';

import { resolveRowTimestampAnchor } from '@/utils/rowTimestamps';

import { orderedLogConfig } from './useLiveLogQuery';
import { rowKey } from './useLiveLogQuery.helpers';
import useOffsetPaginatedQuery from './useOffsetPaginatedQuery';

type Row = Record<string, unknown>;

export type NewerLogs = {
  /** Newest first, to show above the rows of the search itself. */
  rows: Row[];
  status: 'idle' | 'loading' | 'none' | 'error';
  load: () => void;
};

type Request = {
  from: Date;
  until: Date;
  /** Rows already on screen at the instant `from`, which the query repeats. */
  boundary: string[];
};

type State = {
  scope: string;
  /** Rows from finished requests, newest first. */
  settled: Row[];
  request?: Request;
  /** How many rows of the current request are on screen. */
  shown: number;
  pending: boolean;
  foundNone: boolean;
};

/**
 * Loads logs written after a newest-first search ran, one page per request.
 *
 * Each request reads forward from the newest log on screen, not from the end of
 * the searched range: logs reach ClickHouse seconds after they are written, so
 * the last seconds of the range are often still empty when the search runs.
 */
export function useNewerLogs(
  config: ChartConfigWithOptTimestamp,
  {
    enabled,
    queryKeyPrefix,
    searchRows,
    meta,
    timestampValueExpression,
  }: {
    enabled: boolean;
    queryKeyPrefix: string;
    searchRows: Row[];
    meta: ColumnMetaType[] | undefined;
    timestampValueExpression: string | undefined;
  },
): NewerLogs {
  const scope = JSON.stringify([queryKeyPrefix, config]);
  const [state, setState] = useState<State>(() => createState(scope));
  const current = state.scope === scope ? state : createState(scope);
  if (current !== state) setState(current);
  const { settled, request, shown, pending, foundNone } = current;

  const newerConfig = useMemo(
    () => ({
      ...orderedLogConfig(config, 'ASC'),
      dateRange: request
        ? ([request.from, request.until] satisfies [Date, Date])
        : config.dateRange,
    }),
    [config, request],
  );
  const { data, isFetching, isError, hasNextPage, fetchNextPage } =
    useOffsetPaginatedQuery(newerConfig, {
      enabled: enabled && request != null,
      queryKeyPrefix: `${queryKeyPrefix}:newer`,
    });
  const fetched = useMemo(
    () =>
      data && request ? withoutBoundary(data.data, request.boundary) : null,
    [data, request],
  );

  useEffect(() => {
    if (!pending || isFetching) return;
    if (isError) {
      setState(previous => ({ ...previous, pending: false }));
      return;
    }
    if (!fetched) return;
    if (fetched.length === shown && hasNextPage) {
      void fetchNextPage({ cancelRefetch: false });
      return;
    }
    setState(previous => ({
      ...previous,
      pending: false,
      shown: fetched.length,
      foundNone: fetched.length === shown,
    }));
  }, [
    pending,
    isFetching,
    isError,
    fetched,
    shown,
    hasNextPage,
    fetchNextPage,
  ]);

  const rows = useMemo(
    () =>
      enabled ? [...(fetched ?? []).slice(0, shown).reverse(), ...settled] : [],
    [enabled, fetched, shown, settled],
  );

  const load = useCallback(() => {
    if (!enabled || pending) return;
    if (request && hasNextPage && !isError) {
      setState(previous => ({ ...previous, pending: true }));
      return;
    }
    const timeOf = (row: Row) =>
      resolveRowTimestampAnchor({ timestampValueExpression, row, meta });
    const onScreen = [...rows, ...searchRows];
    const from = onScreen.length ? timeOf(onScreen[0]) : config.dateRange[0];
    if (!from) {
      console.warn('Cannot load newer logs: the newest row has no timestamp');
      return;
    }
    const older = onScreen.findIndex(
      row => timeOf(row)?.getTime() !== from.getTime(),
    );
    const boundary = onScreen
      .slice(0, older === -1 ? undefined : older)
      .map(rowKey);
    setState(previous => ({
      ...previous,
      settled: rows,
      // eslint-disable-next-line no-restricted-syntax
      request: { from, until: new Date(), boundary },
      shown: 0,
      pending: true,
    }));
  }, [
    enabled,
    pending,
    request,
    hasNextPage,
    isError,
    rows,
    searchRows,
    meta,
    timestampValueExpression,
    config.dateRange,
  ]);

  const status = pending
    ? 'loading'
    : isError
      ? 'error'
      : foundNone
        ? 'none'
        : 'idle';
  return useMemo(() => ({ rows, status, load }), [rows, status, load]);
}

function createState(scope: string): State {
  return { scope, settled: [], shown: 0, pending: false, foundNone: false };
}

/** Removes one row per boundary entry, so genuinely repeated logs still show. */
function withoutBoundary(rows: Row[], boundary: string[]): Row[] {
  const remaining = new Map<string, number>();
  boundary.forEach(key => remaining.set(key, (remaining.get(key) ?? 0) + 1));
  return rows.filter(row => {
    if (remaining.size === 0) return true;
    const key = rowKey(row);
    const count = remaining.get(key);
    if (count == null) return true;
    if (count === 1) remaining.delete(key);
    else remaining.set(key, count - 1);
    return false;
  });
}
