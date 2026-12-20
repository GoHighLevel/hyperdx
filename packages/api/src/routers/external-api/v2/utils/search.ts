import { getMetadata } from '@hyperdx/common-utils/dist/core/metadata';
import { buildSearchChartConfig } from '@hyperdx/common-utils/dist/core/searchChartConfig';
import {
  getFirstTimestampValueExpression,
  splitAndTrimWithBracket,
} from '@hyperdx/common-utils/dist/core/utils';
import type {
  ChartConfigWithDateRange,
  QuerySettings,
  TSource,
} from '@hyperdx/common-utils/dist/types';
import {
  DisplayType,
  isLogSource,
  isTraceSource,
} from '@hyperdx/common-utils/dist/types';

import { ClickhouseClient } from '@/clickhouse';
import { SEARCH_TIMEOUT_SECONDS } from '@/config';
import { getConnectionById } from '@/controllers/connection';
import { getSource } from '@/controllers/sources';
import logger from '@/utils/logger';
import type { ExternalDashboardSearchRequestConfig } from '@/utils/zod';

export function getSearchTimeoutSeconds(querySettings?: QuerySettings) {
  const sourceSeconds = Number(
    querySettings?.find(s => s.setting === 'max_execution_time')?.value,
  );
  return Number.isFinite(sourceSeconds) && sourceSeconds > 0
    ? Math.min(sourceSeconds, SEARCH_TIMEOUT_SECONDS)
    : SEARCH_TIMEOUT_SECONDS;
}

/** Bound rendering, metadata reads and execution; never return a timed-out scan as empty. */
export async function runSearchQuery(
  client: ClickhouseClient,
  input: Parameters<ClickhouseClient['queryChartConfig']>[0],
) {
  const timeoutSeconds = getSearchTimeoutSeconds(input.querySettings);
  if (
    input.querySettings?.some(
      s =>
        /^(read|group_by|sort|result|timeout|set|join|transfer|distinct)_overflow_mode(_leaf)?$/.test(
          s.setting,
        ) && s.value !== 'throw',
    )
  ) {
    await client.close();
    throw new Error(
      'Search requires throwing overflow modes to avoid presenting an incomplete scan as complete. Review the source query settings.',
    );
  }
  const controller = new AbortController();
  const signal = input.opts?.abort_signal
    ? AbortSignal.any([controller.signal, input.opts.abort_signal])
    : controller.signal;
  const deadline = setTimeout(
    () =>
      controller.abort(
        new Error(`Search exceeded its ${timeoutSeconds}s execution budget`),
      ),
    timeoutSeconds * 1000 + 2000,
  );
  deadline.unref();
  let closing: Promise<void> | undefined;
  const closeClient = () => {
    closing ??= client.close().catch(err => {
      logger.warn({ err }, 'Unable to close search ClickHouse client');
    });
    return closing;
  };
  let rejectAbort: (reason: unknown) => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  const cancel = () => {
    rejectAbort(signal.reason);
    void closeClient();
  };
  signal.addEventListener('abort', cancel, { once: true });
  const querySettings = [...(input.querySettings ?? [])];
  const executionSetting = querySettings.findIndex(
    s => s.setting === 'max_execution_time',
  );
  const setting = {
    setting: 'max_execution_time',
    value: String(timeoutSeconds),
  };
  if (executionSetting >= 0) querySettings[executionSetting] = setting;
  else querySettings.push(setting);
  try {
    signal.throwIfAborted();
    const execution = client.queryChartConfig({
      ...input,
      querySettings,
      opts: {
        ...input.opts,
        abort_signal: signal,
        clickhouse_settings: {
          ...input.opts?.clickhouse_settings,
          max_execution_time: timeoutSeconds,
          timeout_overflow_mode: 'throw',
        },
      },
    });
    const result = await Promise.race([execution, aborted]);
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', cancel);
    void closeClient();
  }
}

export type SearchErrorCode = 'SOURCE_NOT_FOUND' | 'CONNECTION_NOT_FOUND';

type SearchError = {
  isError: true;
  code: SearchErrorCode;
  message: string;
};

type SearchResults = {
  isError: false;
  data: Record<string, unknown>[];
};

// Mirrors `optimizeDefaultOrderBy` + `useDefaultOrderBy` from DBSearchPage.tsx.
// Uses `source.orderByExpression` when set, otherwise derives an ORDER BY string
// from the source's timestamp expressions.
//
// The UI version also folds in `tableMetadata.sorting_key` (fetched from CH) to
// pick up extra timestamp-like columns from the table's sort key. We skip that
// step here to avoid an extra CH round-trip on the critical path. Sources that
// need the full sorting-key-aware behaviour should set `orderByExpression`.
function resolveSearchOrderBy(source: TSource): string {
  const explicit =
    isLogSource(source) || isTraceSource(source)
      ? source.orderByExpression?.trim()
      : undefined;
  if (explicit) return explicit;

  const timestampExpr = source.timestampValueExpression ?? '';
  const displayedExpr =
    isLogSource(source) || isTraceSource(source)
      ? source.displayedTimestampValueExpression?.trim()
      : undefined;

  const timestampParts = splitAndTrimWithBracket(timestampExpr);
  const candidates = displayedExpr
    ? [...timestampParts, displayedExpr]
    : [...timestampParts];

  const seen = new Set<string>();
  const orderByParts: string[] = [];
  for (const key of candidates) {
    if (!seen.has(key)) {
      seen.add(key);
      orderByParts.push(key);
    }
  }

  if (orderByParts.length === 0) {
    orderByParts.push(
      getFirstTimestampValueExpression(timestampExpr) ?? 'Timestamp',
    );
  }

  return orderByParts.length > 1
    ? `(${orderByParts.join(', ')}) DESC`
    : `${orderByParts[0]} DESC`;
}

export async function runSearchConfig({
  teamId,
  config,
  startDate,
  endDate,
  maxResults,
  offset,
  abortSignal,
}: {
  teamId: string;
  config: ExternalDashboardSearchRequestConfig;
  startDate: Date;
  endDate: Date;
  maxResults: number;
  offset: number;
  abortSignal?: AbortSignal;
}): Promise<SearchResults | SearchError> {
  const source = await getSource(teamId, config.sourceId);
  if (!source) {
    return {
      isError: true,
      code: 'SOURCE_NOT_FOUND',
      message: `Source not found: ${config.sourceId}`,
    };
  }

  const connection = await getConnectionById(
    teamId,
    source.connection.toString(),
    true,
  );
  if (!connection) {
    return {
      isError: true,
      code: 'CONNECTION_NOT_FOUND',
      message: `Connection not found for source: ${config.sourceId}`,
    };
  }

  const requestTimeout =
    getSearchTimeoutSeconds(source.querySettings) * 1000 + 2000;

  const clickhouseClient = new ClickhouseClient({
    host: connection.host,
    username: connection.username,
    password: connection.password,
    requestTimeout,
    isolateMetadataRequests: true,
  });

  const searchBase = buildSearchChartConfig(source, {
    where: typeof config.where === 'string' ? config.where : '',
    whereLanguage: config.whereLanguage ?? 'lucene',
    select: config.select ?? null,
    displayType: DisplayType.Search,
    orderBy: config.orderBy?.trim() || resolveSearchOrderBy(source),
    dateRange: [startDate, endDate],
  });

  const chartConfig: ChartConfigWithDateRange = {
    ...searchBase,
    connection: source.connection.toString(),
    limit: { limit: maxResults, offset },
  } as ChartConfigWithDateRange;

  const metadata = getMetadata(clickhouseClient);
  const result = await runSearchQuery(clickhouseClient, {
    config: chartConfig,
    metadata,
    querySettings: source.querySettings,
    opts: { abort_signal: abortSignal },
  });

  if (
    result == null ||
    typeof result !== 'object' ||
    !('data' in result) ||
    !Array.isArray((result as { data: unknown }).data)
  ) {
    throw new Error('Unexpected ClickHouse response shape: missing data array');
  }

  return {
    isError: false,
    data: (result as { data: unknown[] }).data as Record<string, unknown>[],
  };
}
