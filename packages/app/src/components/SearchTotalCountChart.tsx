import { useEffect, useMemo } from 'react';
import {
  filterColumnMetaByType,
  JSDataType,
  ResponseJSON,
} from '@hyperdx/common-utils/dist/clickhouse';
import {
  BuilderChartConfigWithDateRange,
  ChartConfigWithOptDateRange,
} from '@hyperdx/common-utils/dist/types';
import { Button, Group, Text } from '@mantine/core';

import api from '@/api';
import { convertToTimeChartConfig } from '@/ChartUtils';
import { useQueriedChartConfig } from '@/hooks/useChartConfig';
import { useFormatTime } from '@/useFormatTime';
import { isSameSlidingSearch } from '@/utils/sameSearch';

function inferCountColumn(meta: ResponseJSON['meta'] | undefined): string {
  if (!meta) return 'count()';
  if (meta.find(col => col.name === 'count()')) {
    return 'count()';
  }

  // The column may be named differently, particularly when using Materialized Views.
  return (
    filterColumnMetaByType(meta, [JSDataType.Number])?.[0].name ?? 'count()'
  );
}

export function useSearchTotalCount(
  config: BuilderChartConfigWithDateRange,
  queryKeyPrefix: string,
  {
    disableQueryChunking,
    enableParallelQueries,
    chunkTimeBudgetMs,
    enabled = true,
  }: {
    enabled?: boolean;
    disableQueryChunking?: boolean;
    enableParallelQueries?: boolean;
    chunkTimeBudgetMs?: number;
  } = {},
) {
  const { data: me, isLoading: isLoadingMe } = api.useMe();

  // queriedConfig, queryKey, and enableQueryChunking match DBTimeChart so that react query can de-dupe these queries.
  const queriedConfig = useMemo(
    () => convertToTimeChartConfig(config),
    [config],
  );
  const {
    data: totalCountData,
    isLoading,
    isError,
    error,
    isPlaceholderData,
    refetch,
  } = useQueriedChartConfig(queriedConfig, {
    queryKey: [
      queryKeyPrefix,
      queriedConfig,
      'chunked',
      {
        disableQueryChunking,
        enableParallelQueries,
        parallelizeWhenPossible: me?.team?.parallelizeWhenPossible,
      },
    ],
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
    // Live updates keep the last total instead of flashing a loading state.
    placeholderData: (previous, previousQuery) =>
      isSameSlidingSearch(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
        previousQuery?.queryKey[1] as ChartConfigWithOptDateRange | undefined,
        queriedConfig,
      )
        ? previous
        : undefined,
    enableQueryChunking: true,
    chunkTimeBudgetMs,
    enableParallelQueries:
      enableParallelQueries && me?.team?.parallelizeWhenPossible,
    enabled: enabled && !isLoadingMe,
  });

  const isTotalCountComplete = !!totalCountData?.isComplete;

  const totalCount = useMemo(() => {
    const countColumn = inferCountColumn(totalCountData?.meta);
    return totalCountData?.data?.reduce(
      (p: number, v: any) => p + Number.parseInt(v[countColumn]),
      0,
    );
  }, [totalCountData]);

  return {
    totalCount,
    isLoading,
    isError,
    error,
    isTotalCountComplete,
    isPlaceholderData,
    countedFrom: totalCountData?.countedFrom,
    pauseReason: totalCountData?.pauseReason,
    refetch,
  };
}

export default function SearchTotalCountChart({
  config,
  queryKeyPrefix,
  disableQueryChunking,
  enableParallelQueries,
  chunkTimeBudgetMs,
  onFirstCount,
  enabled = true,
}: {
  config: BuilderChartConfigWithDateRange;
  queryKeyPrefix: string;
  enabled?: boolean;
  disableQueryChunking?: boolean;
  enableParallelQueries?: boolean;
  chunkTimeBudgetMs?: number;
  /** Called once part of the current range has been counted. */
  onFirstCount?: () => void;
}) {
  const formatTime = useFormatTime();
  const {
    totalCount,
    isLoading,
    isError,
    isTotalCountComplete,
    isPlaceholderData,
    countedFrom,
    pauseReason,
    refetch,
  } = useSearchTotalCount(config, queryKeyPrefix, {
    disableQueryChunking,
    enableParallelQueries,
    chunkTimeBudgetMs,
    enabled,
  });

  const hasCount =
    !isPlaceholderData && (isTotalCountComplete || countedFrom != null);
  useEffect(() => {
    if (hasCount) onFirstCount?.();
  }, [hasCount, onFirstCount]);

  const isPartial = !isTotalCountComplete && countedFrom != null;

  return (
    <Group gap="xs" wrap="nowrap">
      <Text
        data-testid="search-total-count"
        size="xs"
        lh="normal"
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {isError ? (
          'Count unavailable'
        ) : !enabled ||
          isLoading ||
          totalCount == null ||
          (!isTotalCountComplete && !isPartial) ? (
          <span className="effect-pulse">Counting results…</span>
        ) : isPartial && totalCount === 0 ? (
          'No matches yet'
        ) : (
          `${isPartial ? '≥ ' : ''}${totalCount.toLocaleString()} Results`
        )}
      </Text>
      {isPartial && !isError && (
        <Text size="xs" lh="normal" c="var(--color-text-muted)" role="status">
          {pauseReason === 'error'
            ? 'Counting stopped at '
            : pauseReason
              ? 'Counted back to '
              : 'Counting back · reached '}
          {formatTime(countedFrom, { format: 'short' })}
        </Text>
      )}
      {(isError || (isPartial && pauseReason)) && (
        <Button
          variant="secondary"
          size="compact-xs"
          onClick={() => void refetch()}
        >
          {isError || pauseReason === 'error' ? 'Retry' : 'Continue counting'}
        </Button>
      )}
    </Group>
  );
}
