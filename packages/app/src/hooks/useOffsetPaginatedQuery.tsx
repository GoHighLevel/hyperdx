import { useMemo } from 'react';
import { omit } from 'lodash';
import ms from 'ms';
import type {
  ClickHouseSettings,
  ResponseJSON,
  Row,
} from '@hyperdx/common-utils/dist/clickhouse';
import {
  ChSql,
  ClickHouseQueryError,
  ColumnMetaType,
} from '@hyperdx/common-utils/dist/clickhouse';
import { Metadata } from '@hyperdx/common-utils/dist/core/metadata';
import { renderChartConfig } from '@hyperdx/common-utils/dist/core/renderChartConfig';
import {
  isFirstOrderByAscending,
  isTimestampExpressionInFirstOrderBy,
} from '@hyperdx/common-utils/dist/core/utils';
import {
  isBuilderChartConfig,
  isPromqlChartConfig,
  isRawSqlChartConfig,
} from '@hyperdx/common-utils/dist/guards';
import { getSearchQueryTraits } from '@hyperdx/common-utils/dist/queryParser';
import {
  ChartConfigWithOptTimestamp,
  TSource,
} from '@hyperdx/common-utils/dist/types';
import {
  QueryClient,
  QueryFunction,
  useInfiniteQuery,
  useQueryClient,
} from '@tanstack/react-query';

import api from '@/api';
import { getClickhouseClient } from '@/clickhouse';
import { MAX_TABLE_ROWS } from '@/HDXMultiSeriesTableChart';
import { useLastSuccessfulQueryTime } from '@/hooks/useLastSuccessfulQueryTime';
import { useMetadataWithSettings } from '@/hooks/useMetadata';
import { useMVOptimizationExplanation } from '@/hooks/useMVOptimizationExplanation';
import { withMetadataRequest } from '@/metadata';
import { useSource } from '@/source';
import {
  generateTimeWindowsAscending,
  generateTimeWindowsDescending,
  getLogSearchWindowDurations,
  TimeWindow,
} from '@/utils/searchWindows';

type TQueryKey = readonly [
  string,
  ChartConfigWithOptTimestamp,
  number | undefined,
];

function queryKeyFn(
  prefix: string,
  config: ChartConfigWithOptTimestamp,
  queryTimeout?: number,
): TQueryKey {
  return [prefix, config, queryTimeout];
}

type TPageParam = {
  windowIndex: number;
  offset: number;
};

type TQueryFnData = {
  data: Record<string, any>[];
  meta: ColumnMetaType[];
  chSql: ChSql;
  window: TimeWindow;
};

type TData = {
  pages: TQueryFnData[];
  pageParams: TPageParam[];
};

type QueryMeta = {
  queryClient: QueryClient;
  hasPreviousQueries: boolean;
  smallFirstPage: boolean;
  windowDurationsSeconds: number[];
  metadata: Metadata;
  optimizedConfig?: ChartConfigWithOptTimestamp;
  source: TSource | undefined;
};

// Get time window from page param
function getTimeWindowFromPageParam(
  config: ChartConfigWithOptTimestamp,
  pageParam: TPageParam,
  windowDurationsSeconds: number[],
): TimeWindow {
  const [startDate, endDate] = config.dateRange;
  const windows =
    isBuilderChartConfig(config) && isFirstOrderByAscending(config.orderBy)
      ? generateTimeWindowsAscending(startDate, endDate, windowDurationsSeconds)
      : generateTimeWindowsDescending(
          startDate,
          endDate,
          windowDurationsSeconds,
        );
  const window = windows[pageParam.windowIndex];
  if (window == null) {
    throw new Error('Invalid time window for page param');
  }
  return window;
}

// Calculate next page param based on current results and window
function getNextPageParam(
  lastPage: TQueryFnData | null,
  allPages: TQueryFnData[],
  config: ChartConfigWithOptTimestamp,
  windowDurationsSeconds: number[],
): TPageParam | undefined {
  // Pagination is not supported for raw SQL or PromQL tables since they may not be ordered at all.
  if (
    lastPage == null ||
    isRawSqlChartConfig(config) ||
    isPromqlChartConfig(config)
  ) {
    return undefined;
  }

  const [startDate, endDate] = config.dateRange;
  const windows = isFirstOrderByAscending(config.orderBy)
    ? generateTimeWindowsAscending(startDate, endDate, windowDurationsSeconds)
    : generateTimeWindowsDescending(startDate, endDate, windowDurationsSeconds);
  const currentWindow = lastPage.window;

  // Calculate total results from all pages in current window
  const currentWindowPages = allPages.filter(
    p => p.window.windowIndex === currentWindow.windowIndex,
  );
  const currentWindowResults = currentWindowPages.reduce(
    (sum, page) => sum + page.data.length,
    0,
  );

  // If we have results in the current window, continue paginating within it
  if (lastPage.data.length > 0) {
    return {
      windowIndex: currentWindow.windowIndex,
      offset: currentWindowResults,
    };
  }

  // If no more results in current window, move to next window (if windowing is being used)
  const shouldUseWindowing =
    isBuilderChartConfig(config) && isTimestampExpressionInFirstOrderBy(config);
  const nextWindowIndex = currentWindow.windowIndex + 1;
  if (shouldUseWindowing && nextWindowIndex < windows.length) {
    return {
      windowIndex: nextWindowIndex,
      offset: 0,
    };
  }

  return undefined;
}

const queryFn: QueryFunction<TQueryFnData, TQueryKey, TPageParam> = async ({
  queryKey,
  pageParam,
  signal,
  meta,
}) => {
  if (meta == null) {
    throw new Error('Query missing client meta');
  }

  const {
    queryClient,
    windowDurationsSeconds,
    metadata,
    hasPreviousQueries,
    smallFirstPage,
    optimizedConfig,
    source,
  } = meta as QueryMeta;

  const cachedBeforeStreaming = queryClient.getQueryData<TData>(queryKey);
  const isRefreshingCachedPage =
    cachedBeforeStreaming?.pageParams.some(
      page =>
        page.windowIndex === pageParam.windowIndex &&
        page.offset === pageParam.offset,
    ) ?? false;

  // Only stream incrementally if this is a fresh query with no previous
  // response or if it's a paginated query
  // otherwise we'll flicker the UI with streaming data
  const isStreamingIncrementally =
    !isRefreshingCachedPage &&
    (!hasPreviousQueries || pageParam.offset > 0 || pageParam.windowIndex > 0);

  const queryTimeout = queryKey[2];

  const rawConfig = queryKey[1];
  const config = optimizedConfig ?? rawConfig;

  // Get the time window for this page
  const shouldUseWindowing =
    isBuilderChartConfig(config) && isTimestampExpressionInFirstOrderBy(config);
  const timeWindow = shouldUseWindowing
    ? getTimeWindowFromPageParam(config, pageParam, windowDurationsSeconds)
    : {
        startTime: config.dateRange[0],
        endTime: config.dateRange[1],
        windowIndex: 0,
        direction: 'DESC' as const,
      };

  // Create config with windowed date range
  const windowedConfig = isBuilderChartConfig(config)
    ? {
        ...config,
        dateRange: [timeWindow.startTime, timeWindow.endTime] as [Date, Date],
        limit: {
          limit:
            smallFirstPage && shouldUseWindowing && pageParam.offset === 0
              ? Math.min(config.limit?.limit ?? 50, 50)
              : config.limit?.limit,
          offset: pageParam.offset,
        },
      }
    : config;

  // Create abort signal from timeout if provided
  const abortController = new AbortController();
  const cancel = () => abortController.abort(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  const deadline = queryTimeout
    ? setTimeout(
        () => abortController.abort(new Error('Search query timed out')),
        queryTimeout * 1000,
      )
    : undefined;
  const clickhouseClient = getClickhouseClient({
    queryTimeout,
    abortSignal: abortController.signal,
    isolateMetadataRequests: true,
  });

  try {
    abortController.signal.throwIfAborted();
    const [query, existingMaxResultRowsSetting] = await withMetadataRequest(
      metadata,
      abortController.signal,
      scopedMetadata =>
        Promise.all([
          renderChartConfig(
            windowedConfig,
            scopedMetadata,
            source?.querySettings,
          ),
          isRawSqlChartConfig(config)
            ? scopedMetadata.getSetting({
                settingName: 'max_result_rows',
                connectionId: config.connection,
              })
            : Promise.resolve(undefined),
        ]),
    );
    abortController.signal.throwIfAborted();
    const clickHouseSettings: ClickHouseSettings = {};
    if (isRawSqlChartConfig(config)) {
      // Readonly = 2 means the query is readonly but can still specify query settings.
      clickHouseSettings.readonly = '2';

      const maxResultRows =
        existingMaxResultRowsSetting != null &&
        Number(existingMaxResultRowsSetting) > 0
          ? Math.min(Number(existingMaxResultRowsSetting), MAX_TABLE_ROWS)
          : MAX_TABLE_ROWS;

      // result_overflow_mode=break will prevent an error when the result set exceeds max_result_rows,
      // and instead just return the first max_result_rows rows.
      clickHouseSettings.max_result_rows = String(maxResultRows);
      clickHouseSettings.result_overflow_mode = 'break';
    }

    const resultSet =
      await clickhouseClient.query<'JSONCompactEachRowWithNamesAndTypes'>({
        query: query.sql,
        query_params: query.params,
        format: 'JSONCompactEachRowWithNamesAndTypes',
        abort_signal: abortController.signal,
        connectionId: config.connection,
        clickhouse_settings: clickHouseSettings,
      });

    const stream = resultSet.stream();

    const reader = stream.getReader();

    const headerRows: Row<unknown[], 'JSONCompactEachRowWithNamesAndTypes'>[] =
      [];

    if (isStreamingIncrementally) {
      queryClient.setQueryData<TData>(queryKey, (oldData): TData => {
        const EMPTY_PAGE: TQueryFnData = {
          data: [],
          meta: [],
          chSql: { sql: '', params: {} },
          window: timeWindow,
        };
        if (
          oldData == null ||
          (pageParam.offset === 0 && pageParam.windowIndex === 0)
        ) {
          return {
            pages: [EMPTY_PAGE],
            pageParams: [pageParam],
          };
        }

        return {
          pages: [...oldData.pages, EMPTY_PAGE],
          pageParams: [...oldData.pageParams, pageParam],
        };
      });
    }

    const queryResultMeta: NonNullable<ResponseJSON['meta']> = [];
    // Buffer for all data rows for the current query
    const queryResultData: Record<string, unknown>[] = [];

    async function read(): Promise<void> {
      const { done, value } = await reader.read();

      if (done || value == null) {
        return;
      }

      if (queryResultMeta.length === 0) {
        headerRows.push(...value);
      }

      if (queryResultMeta.length > 0 || headerRows.length >= 2) {
        let dataRows = value;
        if (queryResultMeta.length === 0) {
          const names = headerRows[0].json<string[]>();
          const values = headerRows[1].json<string[]>();

          if (names.length !== values.length) {
            throw new Error(
              'Invalid JSONCompactEachRowWithNamesAndTypes header rows',
            );
          }

          for (let i = 0; i < names.length; i++) {
            queryResultMeta.push({
              name: names[i],
              type: values[i],
            });
          }

          dataRows = headerRows.slice(2);
          headerRows.length = 0;
        }

        const rowObjs: Record<string, unknown>[] = [];
        for (let i = 0; i < dataRows.length; i++) {
          const rowArr = dataRows[i].json();
          const rowObj: Record<string, unknown> = {};
          for (let j = 0; j < rowArr.length; j++) {
            rowObj[queryResultMeta[j].name] = rowArr[j];
          }

          rowObjs.push(rowObj);
          queryResultData.push(rowObj);
        }

        if (isStreamingIncrementally) {
          queryClient.setQueryData<TData>(queryKey, oldData => {
            if (oldData == null) {
              return {
                pages: [
                  {
                    data: rowObjs,
                    meta: queryResultMeta,
                    chSql: query,
                    window: timeWindow,
                  },
                ],
                pageParams: [pageParam],
              };
            }

            const oldPages = oldData.pages.slice(0, -1);
            const page = oldData.pages[oldData.pages.length - 1];

            return {
              pages: [
                ...oldPages,
                {
                  ...page,
                  data: [...(page.data ?? []), ...rowObjs],
                  meta: queryResultMeta,
                  chSql: query,
                  window: timeWindow,
                },
              ],
              pageParams: oldData.pageParams,
            };
          });
        }
      }

      return await read();
    }

    function deleteProgressCache() {
      queryClient.setQueryData<TData>(queryKey, oldData => {
        if (oldData == null) {
          return;
        }

        return {
          pages: oldData.pages.slice(0, -1),
          pageParams: oldData.pageParams.slice(0, -1),
        };
      });
    }

    try {
      await read();
    } catch (e) {
      if (isStreamingIncrementally) {
        if (
          pageParam.offset === 0 &&
          pageParam.windowIndex === 0 &&
          cachedBeforeStreaming
        ) {
          queryClient.setQueryData(queryKey, cachedBeforeStreaming);
        } else {
          deleteProgressCache();
        }
      }
      throw e;
    } finally {
      reader.releaseLock?.();
    }

    if (!isStreamingIncrementally) {
      return {
        data: queryResultData,
        meta: queryResultMeta,
        chSql: query,
        window: timeWindow,
      };
    }

    // Clear out in-progress page and return full page result from cache
    const cachedQueryData = queryClient.getQueryData<TData>(queryKey);
    if (cachedQueryData == null) {
      throw new Error('Data not found in cache');
    }
    const { pages } = cachedQueryData;
    const lastPage = pages[pages.length - 1];

    deleteProgressCache();

    return lastPage;
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
    signal.removeEventListener('abort', cancel);
    void clickhouseClient
      .close()
      .catch(error => console.warn('Unable to close search client', error));
  }
};

function flattenPages(pages: TQueryFnData[]) {
  return pages.flatMap(p => p.data);
}

function flattenData(data: TData | undefined): TQueryFnData | null {
  if (data == null || data.pages.length === 0) {
    return null;
  }

  return {
    meta: data.pages[0].meta,
    data: flattenPages(data.pages),
    chSql: data.pages[0].chSql,
    window: data.pages[data.pages.length - 1].window,
  };
}

export default function useOffsetPaginatedQuery(
  config: ChartConfigWithOptTimestamp,
  {
    isLive,
    enabled = true,
    queryKeyPrefix = '',
    enableSmallFirstWindow,
    gcTime,
  }: {
    isLive?: boolean;
    enabled?: boolean;
    queryKeyPrefix?: string;
    enableSmallFirstWindow?: boolean;
    gcTime?: number;
  } = {},
) {
  const { data: meData, isLoading: isLoadingMe } = api.useMe();
  const key = queryKeyFn(queryKeyPrefix, config, meData?.team?.queryTimeout);
  const queryClient = useQueryClient();
  const metadata = useMetadataWithSettings();
  const matchedQueries = queryClient.getQueriesData<TData>({
    queryKey: [queryKeyPrefix, omit(config, ['dateRange'])],
  });
  // TODO: Check that the time ranges overlap
  const hasPreviousQueries =
    isLive === true && matchedQueries.some(([_, data]) => data != null);

  const queryTraits =
    isBuilderChartConfig(config) &&
    config.whereLanguage === 'lucene' &&
    typeof config.where === 'string' &&
    getSearchQueryTraits(config.where, [
      'trace_id',
      'TraceId',
      'traceId',
      'request_id',
      'requestId',
      'RequestId',
    ]);
  const windowDurationsSeconds = getLogSearchWindowDurations(
    enableSmallFirstWindow === true,
    !!queryTraits && queryTraits.hasKeyword,
    !!queryTraits && queryTraits.hasExactId,
  );

  const builderConfig = isBuilderChartConfig(config) ? config : undefined;
  const { data: mvOptimizationData, isLoading: isLoadingMVOptimization } =
    useMVOptimizationExplanation(builderConfig, {
      enabled: !!enabled && !!builderConfig,
      placeholderData: undefined,
    });

  const { data: source, isLoading: isSourceLoading } = useSource({
    id: config.source,
  });

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isError,
    error,
    isLoading,
    isPlaceholderData,
  } = useInfiniteQuery<
    TQueryFnData,
    Error | ClickHouseQueryError,
    TData,
    TQueryKey,
    TPageParam
  >({
    queryKey: key,
    placeholderData: (prev: TData | undefined) => {
      // Only preserve previous query in live mode
      return isLive ? prev : undefined;
    },
    enabled:
      enabled && !isLoadingMe && !isLoadingMVOptimization && !isSourceLoading,
    initialPageParam: { windowIndex: 0, offset: 0 } as TPageParam,
    getNextPageParam: (lastPage, allPages) => {
      return getNextPageParam(
        lastPage,
        allPages,
        config,
        windowDurationsSeconds,
      );
    },
    staleTime: Infinity, // TODO: Pick a correct time
    meta: {
      queryClient,
      hasPreviousQueries,
      smallFirstPage: enableSmallFirstWindow === true,
      windowDurationsSeconds,
      metadata,
      optimizedConfig: mvOptimizationData?.optimizedConfig,
      source,
    } satisfies QueryMeta,
    queryFn,
    gcTime: gcTime ?? (isLive ? ms('30s') : ms('5m')), // more aggressive gc for live data, since it can end up holding lots of data
    retry: 1,
    refetchOnWindowFocus: false,
    maxPages: isLive ? 5 : undefined, // Limit number of pages kept in cache for live data
  });

  const flattenedData = useMemo(() => flattenData(data), [data]);
  const refreshedUntil = useLastSuccessfulQueryTime({
    queryIdentity: JSON.stringify([
      queryKeyPrefix,
      omit(config, ['dateRange']),
    ]),
    completedUntil: data?.pages.length
      ? Math.max(...data.pages.map(page => page.window.endTime.getTime()))
      : undefined,
    isFetching,
    isError,
    isPlaceholderData,
  });

  return {
    refreshedUntil,
    isPlaceholderData,
    isError,
    error,
    data: flattenedData,
    fetchNextPage,
    hasNextPage,
    isFetching: isFetching || isLoadingMe || isLoadingMVOptimization,
    isLoading: isLoading || isLoadingMe || isLoadingMVOptimization,
  };
}
