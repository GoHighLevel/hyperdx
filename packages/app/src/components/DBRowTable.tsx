import React, {
  memo,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import cx from 'classnames';
import { formatDistance } from 'date-fns';
import { isString, omit } from 'lodash';
import curry from 'lodash/curry';
import ms from 'ms';
import { useHotkeys } from 'react-hotkeys-hook';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  chSqlToAliasMap,
  ClickHouseQueryError,
  ColumnMetaType,
  convertCHDataTypeToJSType,
  extractColumnReferencesFromKey,
  isJSDataTypeJSONStringifiable,
  JSDataType,
} from '@hyperdx/common-utils/dist/clickhouse';
import {
  isTimestampExpressionInFirstOrderBy,
  splitAndTrimWithBracket,
} from '@hyperdx/common-utils/dist/core/utils';
import {
  DENOISE_NOISE_THRESHOLD,
  DENOISE_SAMPLE_SIZE,
} from '@hyperdx/common-utils/dist/drain';
import {
  BuilderChartConfigWithDateRange,
  SelectList,
  SourceKind,
  TSource,
} from '@hyperdx/common-utils/dist/types';
import {
  Box,
  Button,
  Flex,
  Group,
  Modal,
  Popover,
  Text,
  Tooltip as MantineTooltip,
  UnstyledButton,
  VisuallyHidden,
} from '@mantine/core';
import {
  IconCode,
  IconDownload,
  IconRefresh,
  IconRotateClockwise,
  IconSettings,
  IconTextWrap,
  IconTextWrapDisabled,
} from '@tabler/icons-react';
import { FetchNextPageOptions, useQuery } from '@tanstack/react-query';
import {
  ColumnDef,
  ColumnResizeMode,
  flexRender,
  getCoreRowModel,
  Row as TableRow,
  SortingState,
  TableOptions,
  useReactTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';

import api from '@/api';
import { useChartSyncId } from '@/chartSync';
import LatestDataRefresh from '@/components/LatestDataRefresh';
import LogRangeFooter from '@/components/LogRangeFooter';
import LogScrollButtons, {
  LogEdgeNavigation,
} from '@/components/LogScrollButtons';
import NewerLogsBar from '@/components/NewerLogsBar';
import { searchChartConfigDefaults } from '@/defaults';
import {
  useAliasMapFromChartConfig,
  useRenderedSqlChartConfig,
} from '@/hooks/useChartConfig';
import { useCsvExport } from '@/hooks/useCsvExport';
import { useNotifyInitialResultsReady } from '@/hooks/useInitialResultsGate';
import { useLiveInspectionRows } from '@/hooks/useLiveInspectionRows';
import useLiveLogQuery, {
  chronologicalLogConfig,
  isDescendingLogConfig,
} from '@/hooks/useLiveLogQuery';
import useLogScrollLoad from '@/hooks/useLogScrollLoad';
import { useColumns, useTableMetadata } from '@/hooks/useMetadata';
import { type NewerLogs, useNewerLogs } from '@/hooks/useNewerLogs';
import { useGroupedPatterns } from '@/hooks/usePatterns';
import useRowWhere, {
  INTERNAL_ROW_FIELDS,
  RowWhereResult,
  WithClause,
} from '@/hooks/useRowWhere';
import { useSearchViewPreference } from '@/hooks/useSearchViewPreference';
import { useTableSearch } from '@/hooks/useTableSearch';
import {
  getDisplayedTimestampValueExpression,
  getLevelExpression,
  useSource,
} from '@/source';
import {
  MIN_COLUMN_WIDTH,
  MIN_LAST_COLUMN_WIDTH,
  UNDEFINED_WIDTH,
} from '@/tableUtils';
import { FormatTime } from '@/useFormatTime';
import { usePermissions } from '@/usePermissions';
import { useUserPreferences } from '@/useUserPreferences';
import {
  getChartColorInfo,
  getLogLevelClass,
  logLevelColor,
  usePrevious,
} from '@/utils';
import { getTimestampValueSelects } from '@/utils/rowTimestamps';

import ChartErrorState, {
  ChartErrorStateVariant,
} from './charts/ChartErrorState';
import DBRowTableFieldWithPopover from './DBTable/DBRowTableFieldWithPopover';
import DBRowTableRowButtons from './DBTable/DBRowTableRowButtons';
import TableHeader from './DBTable/TableHeader';
import {
  highlightText,
  TableSearchInput,
  TableSearchMatchIndicator,
} from './DBTable/TableSearchInput';
import LiveSummaryContent from './LogSummaryDemo/LiveSummaryContent';
import LogRowTraceButton from './LogSummaryDemo/LogRowTraceButton';
import { resolveSeverity } from './LogSummaryDemo/resolveSeverity';
import SummaryFieldPicker from './LogSummaryDemo/SummaryFieldPicker';
import { summaryProjection } from './LogSummaryDemo/summaryProjection';
import { useSummaryFields } from './LogSummaryDemo/useSummaryFields';
import { TraceSidePanelSelection } from './Search/DirectTraceSidePanel';
import { SQLPreview } from './ChartSQLPreview';
import { CsvExportButton } from './CsvExportButton';
import { RowSidePanelContext } from './DBRowSidePanel';
import {
  createExpandButtonColumn,
  ExpandedLogRow,
  useExpandableRows,
} from './ExpandableRowTable';
import LogLevel from './LogLevel';
import RowsSkeleton from './RowsSkeleton';

import summaryStyles from './LogSummaryDemo/LiveSummaryContent.module.scss';
import styles from '@styles/LogTable.module.scss';

type Row = Record<string, any> & { duration: number };
type AccessorFn = (row: Row, column: string) => any;

const SPECIAL_VALUES = {
  not_available: 'NULL',
};
const ACCESSOR_MAP: Record<string, AccessorFn> = {
  duration: row =>
    row.duration >= 0 ? row.duration : SPECIAL_VALUES.not_available,
  default: (row, column) => row[column],
};

const MAX_SCROLL_FETCH_LINES = 1000;
const MAX_CELL_LENGTH = 500;
const MAX_CELL_LENGTH_WRAPPED = 50_000;

const getRowId = (row: Record<string, any>): string =>
  row[INTERNAL_ROW_FIELDS.ID];

function retrieveColumnValue(column: string, row: Row): any {
  const accessor = ACCESSOR_MAP[column] ?? ACCESSOR_MAP.default;
  return accessor(row, column);
}

function getResolvedColumnSize(
  column: string,
  opts: {
    aliasMap?: Record<string, string>;
    columnTypeMap: Map<string, { _type: JSDataType | null }>;
    logLevelColumn?: string;
    columnSizeStorage: Record<string, number>;
  },
): number {
  if (column === opts.logLevelColumn) return 32;
  const columnId = opts.aliasMap?.[column] ? `"${column}"` : column;
  const stored = opts.columnSizeStorage[columnId];
  if (stored != null) return stored;
  const jsType = opts.columnTypeMap.get(column)?._type;
  if (jsType === JSDataType.Date) return 190;
  return 150;
}

function inferLogLevelColumn(rows: Record<string, any>[]) {
  const MAX_ROWS_TO_INSPECT = 100;
  const levelCounts: Record<string, number> = {};
  const inspectRowCount = Math.min(rows.length, MAX_ROWS_TO_INSPECT);
  for (let i = 0; i < inspectRowCount; i++) {
    const row = rows[i];
    Object.keys(row).forEach(key => {
      const value = row[key];
      if (
        (value?.length || 0) > 0 &&
        (value?.length || 0) < 512 && // avoid inspecting long strings
        isString(value) &&
        getLogLevelClass(value) != null
      ) {
        levelCounts[key] = (levelCounts[key] ?? 0) + 1;
      }
    });
  }

  let maxCount = 0;
  let maxKey = '';
  for (const [key, count] of Object.entries(levelCounts)) {
    if (count > maxCount) {
      maxCount = count;
      maxKey = key;
    }
  }

  if (maxCount > 0) {
    return maxKey;
  }

  return undefined;
}

const PatternTrendChartTooltip = () => {
  return null;
};

const PatternTrendChart = ({
  data,
  dateRange,
  color,
}: {
  data: { bucket: string; count: number }[];
  dateRange: [Date, Date];
  color?: string;
}) => {
  const syncId = useChartSyncId();
  return (
    <div
      // Hack, recharts will release real fix soon https://github.com/recharts/recharts/issues/172
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          top: 0,
        }}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            width={500}
            height={300}
            data={data}
            syncId={syncId}
            syncMethod="value"
            margin={{ top: 4, left: 0, right: 4, bottom: 0 }}
          >
            <XAxis
              dataKey={'bucket'}
              domain={[
                dateRange[0].getTime() / 1000,
                dateRange[1].getTime() / 1000,
              ]}
              interval="preserveStartEnd"
              scale="time"
              type="number"
              // tickFormatter={tick =>
              //   format(new Date(tick * 1000), 'MMM d HH:mm')
              // }
              tickFormatter={() => ''}
              minTickGap={50}
              tick={{ fontSize: 12, fontFamily: 'IBM Plex Mono, monospace' }}
            />
            <YAxis
              width={40}
              minTickGap={25}
              tickFormatter={(value: number) =>
                new Intl.NumberFormat('en-US', {
                  notation: 'compact',
                  compactDisplay: 'short',
                }).format(value)
              }
              tick={{ fontSize: 12, fontFamily: 'IBM Plex Mono, monospace' }}
            />
            <Bar
              isAnimationActive={false}
              dataKey="count"
              stackId="a"
              // `getChartColorInfo()` resolves a CSS var via
              // `getComputedStyle(document.documentElement)` and is
              // invoked once per row render. Kept inline (instead of
              // hoisted into a memo) because memoizing would either
              // require a stable theme-class subscription this
              // component doesn't already have, or risk a stale
              // value on theme toggle. The per-row cost is acceptable:
              // pattern rows render in a virtualized list and the
              // `getComputedStyle` read is sub-microsecond. Revisit
              // if this surfaces in a profile.
              fill={color || getChartColorInfo()}
              maxBarSize={24}
            />
            <Tooltip content={<PatternTrendChartTooltip />} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

const SqlModal = ({
  opened,
  onClose,
  config,
}: {
  opened: boolean;
  onClose: () => void;
  config: BuilderChartConfigWithDateRange;
}) => {
  const { data: sql, isLoading: isLoadingSql } = useRenderedSqlChartConfig(
    config,
    {
      queryKey: ['SqlModal', config],
      placeholderData: prev => prev ?? '', // Avoid flicker when query changes (eg. when in live mode)
      enabled: opened,
    },
  );

  return (
    <Modal opened={opened} onClose={onClose} title="Generated SQL" size="auto">
      {sql ? (
        <SQLPreview data={sql} enableCopy={true} />
      ) : isLoadingSql ? (
        <div className="text-center my-2">
          <div className="d-inline-block me-2">
            <IconRefresh size={14} className="spin-animate" />
          </div>
          Loading SQL...
        </div>
      ) : (
        <div className="text-center my-2">No SQL available</div>
      )}
    </Modal>
  );
};

export const RawLogTable = memo(
  ({
    tableId,
    displayedColumns,
    fetchNextPage,
    hasNextPage,
    highlightedLineId,
    isLive,
    loadOnScroll = false,
    loadingPaused = false,
    refreshedUntil,
    jumpToLatest,
    jumpToStart,
    edgeNavigation,
    latestInRange,
    isLoading,
    rows,
    generateRowId,
    onRowDetailsClick,
    onScroll,
    newerLogs,
    onSettingsClick,
    wrapLines = false,
    columnNameMap,
    dedupRows,
    isError,
    error,
    errorVariant = 'inline',
    columnTypeMap,
    dateRange,
    loadingDate,
    config,
    onChildModalOpen,
    renderRowDetails,
    onOpenTrace,
    rowMeta,
    source,
    onExpandedRowsChange,
    collapseAllRows,
    enableSorting = false,
    onSortingChange,
    sortOrder,
    showExpandButton = true,
    getRowWhere,
    variant = 'default',
    onRemoveColumn,
  }: {
    wrapLines?: boolean;
    displayedColumns: string[];
    onSettingsClick?: () => void;
    rows: Record<string, any>[];
    isLoading?: boolean;
    fetchNextPage?: (options?: FetchNextPageOptions | undefined) => any;
    onRowDetailsClick: (row: Record<string, any>) => void;
    generateRowId: (row: Record<string, any>) => RowWhereResult;
    hasNextPage?: boolean;
    highlightedLineId?: string;
    onScroll?: (scrollTop: number) => void;
    newerLogs?: NewerLogs;
    isLive?: boolean;
    loadOnScroll?: boolean;
    loadingPaused?: boolean;
    refreshedUntil?: number;
    jumpToLatest?: () => void;
    jumpToStart?: () => void;
    edgeNavigation?: LogEdgeNavigation;
    latestInRange?: boolean;
    tableId?: string;
    columnNameMap?: Record<string, string>;
    dedupRows?: boolean;
    columnTypeMap: Map<string, { _type: JSDataType | null }>;

    isError?: boolean;
    error?: ClickHouseQueryError | Error;
    errorVariant?: ChartErrorStateVariant;
    dateRange?: [Date, Date];
    loadingDate?: Date;
    config?: BuilderChartConfigWithDateRange;
    onChildModalOpen?: (open: boolean) => void;
    source?: TSource;
    onOpenTrace?: (selection: TraceSidePanelSelection) => void;
    rowMeta?: ColumnMetaType[];
    onExpandedRowsChange?: (hasExpandedRows: boolean) => void;
    collapseAllRows?: boolean;
    showExpandButton?: boolean;
    renderRowDetails?: (row: {
      id: string;
      aliasWith?: WithClause[];
      [key: string]: any;
    }) => React.ReactNode;
    enableSorting?: boolean;
    sortOrder?: SortingState;
    onSortingChange?: (v: SortingState | null) => void;
    getRowWhere?: (row: Record<string, any>) => RowWhereResult;
    variant?: DBRowTableVariant;
    onRemoveColumn?: (column: string) => void;
  }) => {
    const { canManageShared } = usePermissions();
    const summaryMode = source?.kind === SourceKind.Log && showExpandButton;
    const [
      summaryFields,
      setSummaryFields,
      availableSummaryFields,
      removeSummaryField,
      resetSummaryFields,
    ] = useSummaryFields(source?.id);
    const summaryTimeColumn =
      displayedColumns.find(
        column => columnTypeMap.get(column)?._type === JSDataType.Date,
      ) ?? displayedColumns.find(column => /^(timestamp|time)$/i.test(column));
    const incomingRows = useMemo(() => {
      const lIds = new Set();
      const returnedRows = dedupRows
        ? rows.filter(l => {
            const rowWhereResult = generateRowId(l);
            if (lIds.has(rowWhereResult.where)) {
              return false;
            }
            lIds.add(rowWhereResult.where);
            return true;
          })
        : rows;

      return returnedRows.map(r => {
        const rowWhereResult = generateRowId(r);
        return {
          ...r,
          [INTERNAL_ROW_FIELDS.ID]: rowWhereResult.where,
          [INTERNAL_ROW_FIELDS.ALIAS_WITH]: rowWhereResult.aliasWith,
        };
      });
    }, [rows, dedupRows, generateRowId]);

    const inspectionScope = JSON.stringify([
      source?.id,
      tableId,
      config && omit(config, ['dateRange']),
    ]);
    const {
      rows: dedupedRows,
      holdRow,
      releaseRow,
      clearRows,
      hasHeldRows,
    } = useLiveInspectionRows({
      rows: incomingRows,
      getRowId,
      scope: inspectionScope,
      enabled: isLive === true,
    });

    const _onRowExpandClick = useCallback(
      (row: Record<string, any>) => {
        onRowDetailsClick?.(row);
      },
      [onRowDetailsClick],
    );

    const {
      userPreferences: { isUTC, logFontSize = 10, timeFormat },
    } = useUserPreferences();

    const [columnSizeStorage, setColumnSizeStorage] = useSearchViewPreference<
      Record<string, number>
    >(`${tableId}-column-sizes`, {}, true, 'log-table-column-sizes');

    //once the user has scrolled within 500px of the bottom of the table, fetch more data if there is any
    const FETCH_NEXT_PAGE_PX = 500;

    //we need a reference to the scrolling element for logic down below
    const [tableContainerRef, setTableContainerRef] =
      useState<HTMLDivElement | null>(null);
    const tableContainerRefCallback = useCallback(
      (node: HTMLDivElement): (() => void) => {
        if (node) {
          setTableContainerRef(node);
        }
        return () => {
          setTableContainerRef(null);
        };
      },
      [],
    );

    const [containerWidth, setContainerWidth] = useState(0);
    useEffect(() => {
      if (!tableContainerRef) return;
      setContainerWidth(tableContainerRef.clientWidth);
      const observer = new ResizeObserver(entries => {
        for (const entry of entries) {
          setContainerWidth(entry.contentRect.width);
        }
      });
      observer.observe(tableContainerRef);
      return () => observer.disconnect();
    }, [tableContainerRef]);

    // Get the alias map from the config so we resolve correct column ids
    const { data: aliasMap } = useAliasMapFromChartConfig(config);

    // Chronological live logs follow the bottom; other tables retain their order.
    const prevIsLive = usePrevious(isLive);
    useEffect(() => {
      if (
        !loadOnScroll &&
        isLive &&
        prevIsLive === false &&
        tableContainerRef != null
      ) {
        tableContainerRef.scrollTop = 0;
      }
    }, [loadOnScroll, isLive, prevIsLive, tableContainerRef]);
    const scrollScope = JSON.stringify([inspectionScope, dateRange]);
    useEffect(() => {
      if (loadOnScroll && tableContainerRef) tableContainerRef.scrollTop = 0;
    }, [scrollScope, loadOnScroll, tableContainerRef]);
    const scrollLoad = useLogScrollLoad({
      enabled: loadOnScroll,
      blocked: isLoading === true || loadingPaused,
      canLoad: !!(hasNextPage || isLive || isError),
      load: () => fetchNextPage?.({ cancelRefetch: false }),
    });

    const logLevelColumn = useMemo(() => {
      return inferLogLevelColumn(dedupedRows);
    }, [dedupedRows]);

    // Reorder presentation only; query fields and CSV values keep their original order.
    const tableColumns = useMemo(() => {
      if (!logLevelColumn || !displayedColumns.includes(logLevelColumn)) {
        return displayedColumns;
      }
      const reordered = displayedColumns.filter(
        column => column !== logLevelColumn,
      );
      const timestampIndex = reordered.findIndex(
        column => columnTypeMap.get(column)?._type === JSDataType.Date,
      );
      reordered.splice(Math.max(timestampIndex, 0), 0, logLevelColumn);
      return reordered;
    }, [displayedColumns, logLevelColumn, columnTypeMap]);

    const { csvData, maxRows, isLimited } = useCsvExport(
      dedupedRows,
      displayedColumns.map(col => ({
        dataKey: col,
        displayName: columnNameMap?.[col] ?? col,
      })),
    );

    // Expandable rows functionality
    const {
      expandedRows,
      toggleRowExpansion: toggleExpanded,
      collapseAllRows: collapseExpanded,
    } = useExpandableRows(onExpandedRowsChange);
    const toggleRowExpansion = useCallback(
      (id: string) => {
        if (expandedRows[id]) releaseRow(id);
        else holdRow(id);
        toggleExpanded(id);
      },
      [expandedRows, holdRow, releaseRow, toggleExpanded],
    );
    const collapseRows = useCallback(() => {
      clearRows();
      collapseExpanded();
    }, [clearRows, collapseExpanded]);
    const previousInspectionScope = usePrevious(inspectionScope);
    useEffect(() => {
      if (
        previousInspectionScope != null &&
        previousInspectionScope !== inspectionScope
      ) {
        collapseRows();
      }
    }, [previousInspectionScope, inspectionScope, collapseRows]);

    // Effect to collapse all rows when requested by parent
    useEffect(() => {
      if (collapseAllRows) {
        collapseRows();
      }
    }, [collapseAllRows, collapseRows]);

    // Find within page functionality using custom hook
    const tableSearch = useTableSearch({
      rows: dedupedRows,
      searchableColumns: displayedColumns,
      debounceMs: 300,
    });

    const columnSizeOpts = useMemo(
      () => ({
        aliasMap,
        columnTypeMap,
        logLevelColumn,
        columnSizeStorage: canManageShared ? columnSizeStorage : {},
      }),
      [
        aliasMap,
        columnTypeMap,
        logLevelColumn,
        columnSizeStorage,
        canManageShared,
      ],
    );

    // Reserve spare space for the message even when it isn't the final column.
    // Other tables retain their usual last-column layout.
    const messageColumn =
      displayedColumns.find(
        column =>
          source &&
          'bodyExpression' in source &&
          source.bodyExpression &&
          (column === source.bodyExpression ||
            aliasMap?.[column] === source.bodyExpression),
      ) ??
      displayedColumns.find(column =>
        /^(log|log_message|message|body)$/i.test(column),
      );
    const growingColumn = messageColumn ?? displayedColumns.at(-1);
    const growingColumnWidth = useMemo(() => {
      if (displayedColumns.length === 0) return MIN_LAST_COLUMN_WIDTH;

      const lastCol = growingColumn!;
      const lastColId = columnSizeOpts.aliasMap?.[lastCol]
        ? `"${lastCol}"`
        : lastCol;
      const storedLast = columnSizeOpts.columnSizeStorage[lastColId];

      if (storedLast != null) {
        return Math.max(MIN_LAST_COLUMN_WIDTH, storedLast);
      }

      const expandWidth = showExpandButton ? 32 : 0;
      const nonLastSum = displayedColumns
        .filter(column => column !== growingColumn)
        .reduce(
          (total, column) =>
            total + getResolvedColumnSize(column, columnSizeOpts),
          0,
        );
      return Math.max(
        messageColumn ? 360 : MIN_LAST_COLUMN_WIDTH,
        containerWidth - nonLastSum - expandWidth,
      );
    }, [
      displayedColumns,
      columnSizeOpts,
      showExpandButton,
      containerWidth,
      growingColumn,
      messageColumn,
    ]);

    const [wrapLinesEnabled, setWrapLinesEnabled] =
      useSearchViewPreference<boolean>(
        `${tableId}-wrap-lines`,
        summaryMode || wrapLines,
        true,
        'log-table-wrap-lines',
      );

    const columns = useMemo<ColumnDef<any>[]>(
      () => [
        ...(showExpandButton
          ? [
              createExpandButtonColumn(
                expandedRows,
                toggleRowExpansion,
                highlightedLineId,
              ),
            ]
          : []),
        ...(tableColumns.map(column => {
          const jsColumnType = columnTypeMap.get(column)?._type;
          const isDate = jsColumnType === JSDataType.Date;
          return {
            meta: {
              column,
              jsColumnType,
            },
            // If the column is an alias, wrap in quotes.
            id: aliasMap?.[column] ? `"${column}"` : column,
            // TODO: add support for sorting on Dynamic JSON fields
            enableSorting: jsColumnType !== JSDataType.Dynamic,
            ...(column === logLevelColumn
              ? { enableResizing: false, minSize: 32, maxSize: 32 }
              : {}),
            accessorFn: curry(retrieveColumnValue)(column), // Columns can contain '.' and will not work with accessorKey
            header:
              column === logLevelColumn
                ? () => <VisuallyHidden>Severity</VisuallyHidden>
                : `${columnNameMap?.[column] ?? column}${isDate ? (isUTC ? ' (UTC)' : ' (Local)') : ''}`,
            cell: info => {
              const value = info.getValue<any>(); // This can be any type realistically (numbers, strings, etc.)

              if (column === '__hdx_pattern_trend') {
                return (
                  <div style={{ height: 50, width: '100%' }}>
                    <PatternTrendChart
                      data={value.data}
                      dateRange={value.dateRange}
                      color={logLevelColor(info.row.original.level)}
                    />
                  </div>
                );
              }

              if (isDate) {
                const date = new Date(value);
                return (
                  <span className="text-muted">
                    <FormatTime value={date} format="withMs" />
                  </span>
                );
              }

              const strValue = typeof value === 'string' ? value : `${value}`;

              if (column === logLevelColumn) {
                return (
                  <LogLevel
                    level={strValue}
                    iconOnly
                    style={{
                      fontSize: 'inherit',
                      color: ['info', 'warn', 'error'].includes(
                        getLogLevelClass(strValue) ?? '',
                      )
                        ? 'color-mix(in srgb, var(--log-severity-color) 75%, var(--color-text) 25%)'
                        : 'var(--color-text-muted)',
                    }}
                  />
                );
              }

              const maxLen = wrapLinesEnabled
                ? MAX_CELL_LENGTH_WRAPPED
                : MAX_CELL_LENGTH;
              const truncatedStrValue =
                strValue.length > maxLen
                  ? `${strValue.slice(0, maxLen)}...`
                  : strValue;

              // Apply search highlighting if there's a search query
              // Use React Table's row index which corresponds to dedupedRows index
              const isCurrentMatch =
                !!tableSearch.searchQuery &&
                tableSearch.matchIndices.length > 0 &&
                tableSearch.matchIndices[tableSearch.currentMatchIndex] ===
                  info.row.index;

              const displayValue = tableSearch.searchQuery
                ? highlightText(truncatedStrValue, tableSearch.searchQuery, {
                    isCurrentMatch,
                  })
                : truncatedStrValue;

              return (
                <span
                  className={cx({
                    [styles.serviceValue]:
                      /^(deployment_name|service_name|service\.name)$/i.test(
                        column,
                      ),
                    'text-muted': value === SPECIAL_VALUES.not_available,
                  })}
                >
                  {displayValue}
                </span>
              );
            },
            size:
              column === growingColumn
                ? growingColumnWidth
                : getResolvedColumnSize(column, columnSizeOpts),
          };
        }) as ColumnDef<any>[]),
      ],
      [
        isUTC,
        highlightedLineId,
        tableColumns,
        columnSizeOpts,
        columnNameMap,
        columnTypeMap,
        logLevelColumn,
        expandedRows,
        toggleRowExpansion,
        showExpandButton,
        aliasMap,
        growingColumn,
        growingColumnWidth,
        wrapLinesEnabled,
        tableSearch.searchQuery,
        tableSearch.matchIndices,
        tableSearch.currentMatchIndex,
      ],
    );

    //called on scroll and possibly on mount to fetch more data as the user scrolls and reaches bottom of table
    const fetchMoreOnBottomReached = useCallback(
      (containerRefElement?: HTMLDivElement | null) => {
        if (containerRefElement && !loadOnScroll) {
          const { scrollHeight, scrollTop, clientHeight } = containerRefElement;
          if (
            scrollHeight - scrollTop - clientHeight < FETCH_NEXT_PAGE_PX &&
            !isLoading &&
            !isError &&
            hasNextPage
          ) {
            // Cancel refetch is important to ensure we wait for the last fetch to finish
            fetchNextPage?.({ cancelRefetch: false });
          }
        }
      },
      [fetchNextPage, isLoading, isError, hasNextPage, loadOnScroll],
    );

    //a check on mount and after a fetch to see if the table is already scrolled to the bottom and immediately needs to fetch more data
    useEffect(() => {
      fetchMoreOnBottomReached(tableContainerRef);
    }, [fetchMoreOnBottomReached, tableContainerRef]);

    const reactTableProps = useMemo((): TableOptions<any> => {
      //TODO: fix any
      const onColumnSizingChange = (updaterOrValue: any) => {
        const state =
          updaterOrValue instanceof Function
            ? updaterOrValue(columnSizeStorage)
            : updaterOrValue;
        setColumnSizeStorage({ ...columnSizeStorage, ...state });
      };

      const initReactTableProps = {
        data: dedupedRows,
        columns,
        getCoreRowModel: getCoreRowModel(),
        // debugTable: true,
        enableSorting,
        manualSorting: true,
        onSortingChange: v => {
          if (typeof v === 'function') {
            const newSortVal = v(sortOrder ?? []);
            onSortingChange?.(newSortVal ?? null);
          } else {
            onSortingChange?.(v ?? null);
          }
        },
        state: {
          sorting: sortOrder ?? [],
        },
        defaultColumn: {
          minSize: MIN_COLUMN_WIDTH,
        },
        enableColumnResizing: canManageShared,
        columnResizeMode: 'onChange' as ColumnResizeMode,
      } satisfies TableOptions<any>;

      const columnSizeProps = {
        state: {
          sorting: sortOrder ?? [],
          columnSizing: columnSizeStorage,
        },
        onColumnSizingChange: onColumnSizingChange,
      };

      return tableId && canManageShared
        ? { ...initReactTableProps, ...columnSizeProps }
        : initReactTableProps;
    }, [
      columns,
      dedupedRows,
      tableId,
      sortOrder,
      enableSorting,
      onSortingChange,
      columnSizeStorage,
      setColumnSizeStorage,
      canManageShared,
    ]);

    const table = useReactTable(reactTableProps);

    // Sum actual column widths to derive a pixel min-width for the table.
    // This enables horizontal scrolling when the viewport is narrower than
    // the total column widths.
    const tableMinWidth = useMemo(() => {
      const EXPAND_COLUMN_SIZE = 32;
      const expandWidth = showExpandButton ? EXPAND_COLUMN_SIZE : 0;
      return (
        expandWidth +
        displayedColumns.reduce((total, column) => {
          const size = getResolvedColumnSize(column, columnSizeOpts);
          if (column === growingColumn) {
            return (
              total +
              Math.max(messageColumn ? 360 : MIN_LAST_COLUMN_WIDTH, size)
            );
          }
          return total + size;
        }, 0)
      );
    }, [
      displayedColumns,
      columnSizeOpts,
      showExpandButton,
      growingColumn,
      messageColumn,
    ]);

    const { rows: _rows } = table.getRowModel();

    // Position-based keys remount expanded details when live logs arrive.
    // An occurrence suffix also keeps genuinely identical rows distinct.
    const virtualRowKeys = useMemo(() => {
      const occurrences = new Map<string, number>();
      return _rows.map(row => {
        const id = getRowId(row.original);
        const occurrence = occurrences.get(id) ?? 0;
        occurrences.set(id, occurrence + 1);
        return JSON.stringify([source?.id, id, occurrence]);
      });
    }, [_rows, source?.id]);

    const rowVirtualizer = useVirtualizer({
      count: _rows.length,
      getItemKey: useCallback(index => virtualRowKeys[index], [virtualRowKeys]),
      // count: hasNextPage ? allRows.length + 1 : allRows.length,
      getScrollElement: useCallback(
        () => tableContainerRef,
        [tableContainerRef],
      ),
      estimateSize: useCallback(
        () => Math.ceil(logFontSize * 1.5) + 6,
        [logFontSize],
      ),
      overscan: 30,
      paddingEnd: loadOnScroll ? 0 : 20,
    });

    const items = rowVirtualizer.getVirtualItems();

    // Newer logs go above the ones on screen; move with them so the line being
    // read stays where it is.
    const lastWheelAtRef = useRef(0);
    const firstRowKeyRef = useRef<string | undefined>(undefined);
    const keepsPlace = newerLogs != null;
    useLayoutEffect(() => {
      const previousFirst = firstRowKeyRef.current;
      firstRowKeyRef.current = virtualRowKeys[0];
      if (!keepsPlace || !previousFirst || !tableContainerRef) return;
      const added = virtualRowKeys.indexOf(previousFirst);
      if (added <= 0) return;
      // This render already measured some of the new rows. Reading the total
      // applies those heights; the cached positions are still estimates.
      rowVirtualizer.getTotalSize();
      tableContainerRef.scrollTop =
        (rowVirtualizer.scrollOffset ?? 0) +
        (rowVirtualizer.measurementsCache[added]?.start ?? 0);
    }, [virtualRowKeys, keepsPlace, tableContainerRef, rowVirtualizer]);
    useEffect(() => {
      rowVirtualizer.measure();
    }, [logFontSize, rowVirtualizer]);
    const totalSize = rowVirtualizer.getTotalSize();

    const [paddingTop, paddingBottom] = useMemo(
      () =>
        items.length > 0
          ? [
              Math.max(0, items[0].start - rowVirtualizer.options.scrollMargin),
              Math.max(0, totalSize - items[items.length - 1].end),
            ]
          : [0, 0],
      [items, rowVirtualizer.options.scrollMargin, totalSize],
    );

    // Scroll to log id if it's not in window yet
    const [scrolledToHighlightedLine, setScrolledToHighlightedLine] =
      useState(false);
    const [showSql, setShowSql] = useState(false);

    const handleSqlModalOpen = (open: boolean) => {
      setShowSql(open);
      onChildModalOpen?.(open);
    };

    // Scroll to current match (only when explicitly navigating)
    // Fixed: Properly synchronized scroll flag with state updates
    useEffect(() => {
      if (!tableSearch.shouldScrollToMatch) {
        return;
      }

      if (
        tableSearch.matchIndices.length > 0 &&
        rowVirtualizer &&
        tableSearch.currentMatchIndex < tableSearch.matchIndices.length &&
        tableSearch.searchQuery.trim()
      ) {
        const matchRowIndex =
          tableSearch.matchIndices[tableSearch.currentMatchIndex];
        const matchedRow = dedupedRows[matchRowIndex];

        if (matchedRow) {
          // Find the corresponding row in the react-table rows
          const tableRowIndex = _rows.findIndex(
            row => getRowId(row.original) === getRowId(matchedRow),
          );

          if (tableRowIndex !== -1) {
            // Use requestAnimationFrame to ensure DOM is ready
            requestAnimationFrame(() => {
              rowVirtualizer.scrollToIndex(tableRowIndex, {
                align: 'center',
              });
              // Clear the flag after scrolling completes
              tableSearch.clearShouldScrollToMatch();
            });
          } else {
            // Row not found in virtual list, clear flag
            tableSearch.clearShouldScrollToMatch();
          }
        } else {
          // No matched row, clear flag
          tableSearch.clearShouldScrollToMatch();
        }
      } else {
        // Conditions not met, clear flag
        tableSearch.clearShouldScrollToMatch();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      tableSearch.shouldScrollToMatch,
      tableSearch.currentMatchIndex,
      tableSearch.matchIndices,
      tableSearch.searchQuery,
      tableSearch.clearShouldScrollToMatch,
      rowVirtualizer,
      _rows,
      dedupedRows,
    ]);

    useEffect(() => {
      if (
        scrolledToHighlightedLine ||
        !highlightedLineId ||
        rowVirtualizer == null
      ) {
        return;
      }

      const rowIdx = dedupedRows.findIndex(
        l => getRowId(l) === highlightedLineId,
      );
      if (rowIdx == -1 && highlightedLineId) {
        if (
          !loadOnScroll &&
          dedupedRows.length < MAX_SCROLL_FETCH_LINES &&
          !isLoading &&
          !isError &&
          hasNextPage
        ) {
          fetchNextPage?.({ cancelRefetch: false });
        }
      } else {
        setScrolledToHighlightedLine(true);
        if (
          rowVirtualizer.getVirtualItems().find(l => l.index === rowIdx) == null
        ) {
          rowVirtualizer.scrollToIndex(rowIdx, {
            align: 'center',
          });
        }
      }
    }, [
      dedupedRows,
      highlightedLineId,
      fetchNextPage,
      rowVirtualizer,
      scrolledToHighlightedLine,
      isLoading,
      isError,
      hasNextPage,
      loadOnScroll,
    ]);

    const shiftHighlightedLineId = useCallback(
      (shift: number) => {
        if (highlightedLineId == null) {
          return;
        }

        const newIndex =
          dedupedRows.findIndex(l => getRowId(l) === highlightedLineId) + shift;

        if (newIndex < 0 || newIndex >= dedupedRows.length) {
          return;
        }

        const newLine = dedupedRows[newIndex];

        _onRowExpandClick(newLine);
      },
      [highlightedLineId, _onRowExpandClick, dedupedRows],
    );

    useHotkeys(['ArrowRight', 'ArrowDown', 'j'], e => {
      e.preventDefault();
      shiftHighlightedLineId(1);
    });
    useHotkeys(['ArrowLeft', 'ArrowUp', 'k'], e => {
      e.preventDefault();
      shiftHighlightedLineId(-1);
    });

    const getCsvFilename = useCallback(() => {
      // eslint-disable-next-line no-restricted-syntax
      const timestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, '-')
        .slice(0, 19);
      return `hyperdx_search_results_${timestamp}.csv`;
    }, []);

    return (
      <Flex direction="column" h="100%">
        {isLive && <LatestDataRefresh until={refreshedUntil} />}
        {!loadOnScroll && hasHeldRows && (
          <Text size="xs" c="dimmed" px="sm" py={4}>
            Expanded logs stay in place until you close them. Live updates
            continue.
          </Text>
        )}
        {newerLogs && (
          <NewerLogsBar status={newerLogs.status} onLoad={newerLogs.load} />
        )}
        <Box pos="relative" style={{ flex: 1, minHeight: 0 }}>
          {/* Find within page search bar - floating on top right */}
          <TableSearchInput
            searchQuery={tableSearch.inputValue}
            onSearchChange={tableSearch.handleSearchChange}
            matchIndices={tableSearch.matchIndices}
            currentMatchIndex={tableSearch.currentMatchIndex}
            onPreviousMatch={tableSearch.handlePreviousMatch}
            onNextMatch={tableSearch.handleNextMatch}
            isVisible={tableSearch.isSearchVisible}
            onVisibilityChange={tableSearch.setIsSearchVisible}
            containerRef={tableContainerRef}
          />
          <div
            data-testid="search-results-table"
            style={
              { '--log-font-size': `${logFontSize}px` } as React.CSSProperties
            }
            className={cx(styles.tableWrapper, {
              [styles.muted]: variant === 'muted',
            })}
            tabIndex={loadOnScroll ? 0 : undefined}
            aria-label={loadOnScroll ? 'Chronological log results' : undefined}
            {...scrollLoad.handlers}
            onWheel={e => {
              scrollLoad.handlers.onWheel(e);
              const isNewGesture = e.timeStamp - lastWheelAtRef.current > 250;
              lastWheelAtRef.current = e.timeStamp;
              if (
                isNewGesture &&
                e.deltaY < 0 &&
                e.currentTarget.scrollTop === 0
              ) {
                newerLogs?.load();
              }
            }}
            onScroll={e => {
              if (e.target !== e.currentTarget) return;
              scrollLoad.handlers.onScroll(e);
              fetchMoreOnBottomReached(e.target as HTMLDivElement);

              if (e.target != null) {
                const { scrollTop } = e.target as HTMLDivElement;
                onScroll?.(scrollTop);
              }
            }}
            ref={tableContainerRefCallback}
            // Fixes flickering scroll bar: https://github.com/TanStack/virtual/issues/426#issuecomment-1403438040
            // style={{ overflowAnchor: 'none' }}
          >
            {config && (
              <SqlModal
                opened={showSql}
                onClose={() => handleSqlModalOpen(false)}
                config={config}
              />
            )}
            <table
              className={styles.table}
              style={{
                minWidth: summaryMode ? 0 : tableMinWidth,
                width: summaryMode ? '100%' : undefined,
                ...(summaryMode && {
                  '--log-summary-time-width':
                    timeFormat === '24h' ? '19ch' : '22ch',
                }),
              }}
              id={tableId}
            >
              {summaryMode && (
                <colgroup>
                  <col style={{ width: 24 }} />
                  <col />
                </colgroup>
              )}
              <thead className={styles.tableHead}>
                {summaryMode && (
                  <tr>
                    <th aria-label="Expand log" />
                    <th style={{ paddingInline: 0 }}>
                      <div
                        className={cx(
                          summaryStyles.content,
                          summaryStyles.heading,
                        )}
                      >
                        <span aria-hidden="true" />
                        <span className={summaryStyles.headingLabel}>Time</span>
                        <Group
                          justify="space-between"
                          gap="xs"
                          className={summaryStyles.flow}
                        >
                          <span className={summaryStyles.headingLabel}>
                            Summary
                          </span>
                          <Group gap="xs">
                            {loadOnScroll && (
                              <LogScrollButtons
                                container={tableContainerRef}
                                disabled={
                                  jumpToLatest
                                    ? loadingPaused || !!isLoading
                                    : _rows.length === 0
                                }
                                beforeScroll={scrollLoad.cancelIntent}
                                onJumpToStart={jumpToStart}
                                onJumpToLatest={jumpToLatest}
                                navigation={edgeNavigation}
                              />
                            )}
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              onClick={() =>
                                setWrapLinesEnabled(value => !value)
                              }
                            >
                              {wrapLinesEnabled ? 'Single line' : 'Wrap lines'}
                            </Button>
                            <CsvExportButton
                              data={csvData}
                              filename={getCsvFilename}
                            >
                              <IconDownload size={16} />
                            </CsvExportButton>
                            <Popover
                              position="bottom-end"
                              width={340}
                              withinPortal
                            >
                              <Popover.Target>
                                <Button size="compact-xs" variant="secondary">
                                  Add fields
                                </Button>
                              </Popover.Target>
                              <Popover.Dropdown
                                style={{ maxHeight: '75vh', overflowY: 'auto' }}
                              >
                                <SummaryFieldPicker
                                  fields={summaryFields}
                                  setFields={setSummaryFields}
                                  availableFields={availableSummaryFields}
                                  onRemoveField={removeSummaryField}
                                  onReset={resetSummaryFields}
                                />
                              </Popover.Dropdown>
                            </Popover>
                          </Group>
                        </Group>
                      </div>
                    </th>
                  </tr>
                )}
                {!summaryMode &&
                  displayedColumns.length > 0 &&
                  table.getHeaderGroups().map(headerGroup => (
                    <tr key={headerGroup.id}>
                      {headerGroup.headers.map(header => {
                        const isLast =
                          (header.column.columnDef.meta as { column?: string })
                            ?.column === growingColumn;
                        return (
                          <TableHeader
                            key={header.id}
                            header={header}
                            isLast={isLast}
                            onRemoveColumn={
                              canManageShared &&
                              onRemoveColumn &&
                              (header.column.columnDef.meta as any)?.column
                                ? () => {
                                    onRemoveColumn(
                                      (header.column.columnDef.meta as any)
                                        ?.column,
                                    );
                                  }
                                : undefined
                            }
                            lastItemButtons={
                              <Group
                                gap={8}
                                mr={8}
                                wrap="nowrap"
                                align="center"
                              >
                                {canManageShared &&
                                  tableId &&
                                  Object.keys(columnSizeStorage).length > 0 && (
                                    <UnstyledButton
                                      onClick={() => setColumnSizeStorage({})}
                                      title="Reset Column Widths"
                                      display="flex"
                                    >
                                      <MantineTooltip label="Reset Column Widths">
                                        <IconRotateClockwise size={16} />
                                      </MantineTooltip>
                                    </UnstyledButton>
                                  )}
                                {config && (
                                  <UnstyledButton
                                    onClick={() => handleSqlModalOpen(true)}
                                    title="Show Generated SQL"
                                    tabIndex={0}
                                    display="flex"
                                  >
                                    <MantineTooltip label="Show Generated SQL">
                                      <IconCode size={16} />
                                    </MantineTooltip>
                                  </UnstyledButton>
                                )}
                                <UnstyledButton
                                  onClick={() =>
                                    setWrapLinesEnabled(prev => !prev)
                                  }
                                  title={`${wrapLinesEnabled ? 'Disable' : 'Enable'}  Wrap Lines`}
                                  display="flex"
                                >
                                  <MantineTooltip
                                    label={`${wrapLinesEnabled ? 'Disable' : 'Enable'} Wrap Lines`}
                                  >
                                    {wrapLinesEnabled ? (
                                      <IconTextWrapDisabled size={16} />
                                    ) : (
                                      <IconTextWrap size={16} />
                                    )}
                                  </MantineTooltip>
                                </UnstyledButton>

                                <CsvExportButton
                                  data={csvData}
                                  filename={getCsvFilename}
                                  className="fs-6"
                                >
                                  <MantineTooltip
                                    label={`Download Table as CSV (max ${maxRows.toLocaleString()} rows)${isLimited ? ' - data truncated' : ''}`}
                                  >
                                    <IconDownload size={16} />
                                  </MantineTooltip>
                                </CsvExportButton>
                                {canManageShared && onSettingsClick != null && (
                                  <UnstyledButton
                                    onClick={() => onSettingsClick()}
                                    title="Settings"
                                    display="flex"
                                  >
                                    <MantineTooltip label="Settings">
                                      <IconSettings size={16} />
                                    </MantineTooltip>
                                  </UnstyledButton>
                                )}
                              </Group>
                            }
                          />
                        );
                      })}
                    </tr>
                  ))}
              </thead>
              <tbody>
                {paddingTop > 0 && (
                  <tr>
                    <td
                      colSpan={summaryMode ? 2 : columns.length}
                      style={{ height: `${paddingTop}px` }}
                    />
                  </tr>
                )}
                {items.map(virtualRow => {
                  const row = _rows[virtualRow.index] as TableRow<any>;
                  const rowId = getRowId(row.original);
                  const isExpanded = expandedRows[rowId] ?? false;

                  return (
                    <React.Fragment key={virtualRow.key}>
                      <tr
                        data-severity={getLogLevelClass(
                          summaryMode
                            ? resolveSeverity(row.original, logLevelColumn)
                                .level
                            : logLevelColumn
                              ? String(
                                  retrieveColumnValue(
                                    logLevelColumn,
                                    row.original,
                                  ) ?? '',
                                )
                              : undefined,
                        )}
                        data-testid={`table-row-${rowId}`}
                        className={cx(styles.tableRow, {
                          [styles.tableRow__selected]:
                            highlightedLineId && highlightedLineId === rowId,
                        })}
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                      >
                        {/* Expand button cell */}
                        {showExpandButton && (
                          <td
                            className="align-top overflow-hidden"
                            style={{ width: summaryMode ? '24px' : '40px' }}
                          >
                            {flexRender(
                              row.getVisibleCells()[0].column.columnDef.cell,
                              row.getVisibleCells()[0].getContext(),
                            )}
                          </td>
                        )}

                        {/* Content columns grouped back to preserve row hover/click */}
                        <td
                          className="align-top overflow-hidden p-0"
                          style={summaryMode ? { padding: 0 } : undefined}
                          colSpan={
                            summaryMode
                              ? 1
                              : columns.length - (showExpandButton ? 1 : 0)
                          }
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            className={cx(styles.rowContentButton, {
                              [styles.isWrapped]: wrapLinesEnabled,
                              [styles.isTruncated]: !wrapLinesEnabled,
                            })}
                            onClick={event => {
                              if (window.getSelection()?.toString()) return;
                              if (
                                (event.target as HTMLElement).closest(
                                  'button, a, input',
                                )
                              )
                                return;
                              if (showExpandButton && renderRowDetails) {
                                toggleRowExpansion(rowId);
                              } else {
                                _onRowExpandClick(row.original);
                              }
                            }}
                            onKeyDown={event => {
                              if (event.target !== event.currentTarget) return;
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                event.currentTarget.click();
                              }
                            }}
                            aria-expanded={
                              showExpandButton && renderRowDetails
                                ? isExpanded
                                : undefined
                            }
                            aria-label={
                              showExpandButton && renderRowDetails
                                ? 'Toggle log details'
                                : 'View details for log entry'
                            }
                          >
                            {summaryMode ? (
                              <LiveSummaryContent
                                traceAction={
                                  <LogRowTraceButton
                                    row={row.original}
                                    timestampValueExpression={
                                      source?.timestampValueExpression
                                    }
                                    meta={rowMeta}
                                    timeColumn={summaryTimeColumn}
                                    onOpenTrace={onOpenTrace}
                                  />
                                }
                                row={row.original}
                                fields={summaryFields}
                                timeColumn={summaryTimeColumn}
                                levelColumn={logLevelColumn}
                                messageColumn={messageColumn}
                                container={tableContainerRef}
                                wrap={wrapLinesEnabled}
                              />
                            ) : (
                              row
                                .getVisibleCells()
                                .slice(showExpandButton ? 1 : 0) // Skip expand
                                .map(cell => {
                                  const columnCustomClassName = (
                                    cell.column.columnDef.meta as any
                                  )?.className;
                                  const columnSize = cell.column.getSize();
                                  const cellValue = cell.getValue<any>();

                                  return (
                                    <div
                                      key={cell.id}
                                      className={cx(
                                        'flex-shrink-0 overflow-hidden position-relative',
                                        columnCustomClassName,
                                      )}
                                      style={{
                                        width:
                                          columnSize === UNDEFINED_WIDTH
                                            ? 0
                                            : `${columnSize}px`,
                                        flex:
                                          columnSize === UNDEFINED_WIDTH
                                            ? '1 1 0'
                                            : 'none',
                                        minWidth:
                                          columnSize === UNDEFINED_WIDTH
                                            ? MIN_LAST_COLUMN_WIDTH
                                            : undefined,
                                      }}
                                    >
                                      <div
                                        className={styles.fieldTextContainer}
                                      >
                                        <DBRowTableFieldWithPopover
                                          key={cell.id}
                                          cellValue={cellValue}
                                          wrapLinesEnabled={wrapLinesEnabled}
                                          tableContainerRef={tableContainerRef}
                                          columnName={
                                            (cell.column.columnDef.meta as any)
                                              ?.column
                                          }
                                          isChart={
                                            (cell.column.columnDef.meta as any)
                                              ?.column === '__hdx_pattern_trend'
                                          }
                                        >
                                          {flexRender(
                                            cell.column.columnDef.cell,
                                            cell.getContext(),
                                          )}
                                        </DBRowTableFieldWithPopover>
                                      </div>
                                    </div>
                                  );
                                })
                            )}
                            {/* Row-level copy buttons */}
                            {getRowWhere && (
                              <DBRowTableRowButtons
                                row={row.original}
                                getRowWhere={getRowWhere}
                                sourceId={source?.id}
                                isWrapped={wrapLinesEnabled}
                                onToggleWrap={() =>
                                  setWrapLinesEnabled(!wrapLinesEnabled)
                                }
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                      {showExpandButton && isExpanded && (
                        <ExpandedLogRow
                          columnsLength={summaryMode ? 2 : columns.length}
                          virtualKey={virtualRow.key.toString()}
                          source={source}
                          rowId={rowId}
                          measureElement={rowVirtualizer.measureElement}
                          virtualIndex={virtualRow.index}
                        >
                          {renderRowDetails?.({
                            id: rowId,
                            aliasWith:
                              row.original[INTERNAL_ROW_FIELDS.ALIAS_WITH],
                            ...row.original,
                          })}
                        </ExpandedLogRow>
                      )}
                    </React.Fragment>
                  );
                })}
                {(!loadOnScroll ||
                  isError ||
                  (dedupedRows.length === 0 && !isLoading)) && (
                  <tr>
                    <td colSpan={summaryMode ? 2 : columns.length}>
                      <div
                        className={cx(
                          'rounded fs-7 d-flex align-items-center justify-content-center mt-3',
                          // Errors render the shared ChartErrorState, which carries
                          // its own styling/alignment; drop the muted background and
                          // centered text so it matches the error state of other
                          // chart types.
                          { 'bg-muted text-center': !isError },
                        )}
                      >
                        {isLoading ? (
                          <div
                            className={cx('my-3', {
                              'w-100': dedupedRows.length === 0,
                            })}
                          >
                            <div className="d-inline-block">
                              <IconRefresh size={14} className="spin-animate" />
                            </div>{' '}
                            {loadingDate != null && (
                              <>
                                Searched <FormatTime value={loadingDate} />.{' '}
                              </>
                            )}
                            Loading results
                            {dateRange?.[0] != null &&
                            dateRange?.[1] != null ? (
                              <>
                                {' '}
                                across{' '}
                                {formatDistance(
                                  dateRange?.[1],
                                  dateRange?.[0],
                                )}{' '}
                                {'('}
                                <FormatTime
                                  value={dateRange?.[0]}
                                  format="withYear"
                                />{' '}
                                to{' '}
                                <FormatTime
                                  value={dateRange?.[1]}
                                  format="withYear"
                                />
                                {')'}
                              </>
                            ) : null}
                            ...
                            {dedupedRows.length === 0 && <RowsSkeleton />}
                          </div>
                        ) : isError && error ? (
                          <ChartErrorState
                            error={error}
                            variant={errorVariant}
                          />
                        ) : hasNextPage == false &&
                          isLoading == false &&
                          dedupedRows.length > 0 ? (
                          <div className="my-3">End of Results</div>
                        ) : hasNextPage == false &&
                          isLoading == false &&
                          dedupedRows.length === 0 ? (
                          <div
                            className="my-3"
                            data-testid="db-row-table-no-results"
                          >
                            No results found.
                            <Text mt="sm">
                              Try checking the query explainer in the search bar
                              if there are any search syntax issues.
                            </Text>
                            {dateRange?.[0] != null &&
                            dateRange?.[1] != null ? (
                              <Text mt="sm">
                                Searched Time Range:{' '}
                                {formatDistance(dateRange?.[1], dateRange?.[0])}{' '}
                                {'('}
                                <FormatTime
                                  value={dateRange?.[0]}
                                  format="withYear"
                                />{' '}
                                to{' '}
                                <FormatTime
                                  value={dateRange?.[1]}
                                  format="withYear"
                                />
                                {')'}
                              </Text>
                            ) : null}
                          </div>
                        ) : (
                          <div />
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {paddingBottom > 0 && (
                  <tr>
                    <td
                      colSpan={summaryMode ? 2 : columns.length}
                      style={{ height: `${paddingBottom}px` }}
                    />
                  </tr>
                )}
                {loadOnScroll && (
                  <tr>
                    <td
                      colSpan={summaryMode ? 2 : columns.length}
                      style={{ padding: 0 }}
                    >
                      <LogRangeFooter
                        dateRange={dateRange}
                        rows={rows}
                        timestampColumn={summaryTimeColumn}
                        latestInRange={latestInRange}
                        navigation={edgeNavigation}
                        checkedUntil={refreshedUntil}
                        hasNextPage={hasNextPage}
                        isLive={isLive}
                        loading={isLoading}
                        paused={loadingPaused}
                        failed={isError}
                        onLoad={scrollLoad.request}
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {/* Match indicator on the right side */}
          <TableSearchMatchIndicator
            searchQuery={tableSearch.searchQuery}
            matchIndices={tableSearch.matchIndices}
            currentMatchIndex={tableSearch.currentMatchIndex}
            dedupedRows={dedupedRows}
            tableRows={_rows}
            getRowId={getRowId}
            onMatchClick={tableSearch.handleMatchClick}
          />
        </Box>
      </Flex>
    );
  },
);

export function appendSelectWithAdditionalKeys(
  select: SelectList,
  primaryKeys: string,
  partitionKey: string,
  extraKeys: string[] = [],
): { select: SelectList; additionalKeysLength: number } {
  // Include both the raw key expressions (e.g. toStartOfFiveMinutes(Timestamp))
  // and the extracted column references (e.g. Timestamp). The raw expressions
  // are needed so the row WHERE clause can filter on PK expressions directly.
  const partitionKeyArr = extractColumnReferencesFromKey(partitionKey);
  const primaryKeyArr = extractColumnReferencesFromKey(primaryKeys);
  const rawPartitionExprs = splitAndTrimWithBracket(partitionKey);
  const rawPrimaryExprs = splitAndTrimWithBracket(primaryKeys);
  const allKeys = new Set([
    ...partitionKeyArr,
    ...primaryKeyArr,
    ...rawPartitionExprs,
    ...rawPrimaryExprs,
    ...extraKeys,
  ]);
  if (typeof select === 'string') {
    const selectSplit = splitAndTrimWithBracket(select);
    const selectColumns = new Set(selectSplit);
    const additionalKeys = [...allKeys].filter(k => !selectColumns.has(k));
    return {
      select: [...selectColumns, ...additionalKeys].join(','),
      additionalKeysLength: additionalKeys.length,
    };
  } else {
    const additionalKeys = [...allKeys].map(k => ({ valueExpression: k }));
    return {
      select: [...select, ...additionalKeys],
      additionalKeysLength: additionalKeys.length,
    };
  }
}

function getSelectLength(select: SelectList): number {
  if (typeof select === 'string') {
    return select.split(',').filter(s => s.trim().length > 0).length;
  } else {
    return select.length;
  }
}

export function useConfigWithAdditionalSelect(
  config: BuilderChartConfigWithDateRange,
  sourceId?: string,
) {
  return useConfigWithAdditionalSelectResult(config, sourceId).data;
}

export function useConfigWithAdditionalSelectResult(
  config: BuilderChartConfigWithDateRange,
  sourceId?: string,
) {
  const { data: summarySource } = useSource({ id: sourceId });
  const [summaryFields] = useSummaryFields(sourceId);
  const tableMetadataQuery = useTableMetadata({
    databaseName: config.from.databaseName,
    tableName: config.from.tableName,
    connectionId: config.connection,
  });
  const tableMetadata = tableMetadataQuery.data;

  // Only check for row-ID columns for row-level queries (sourceId present).
  // Skip for aggregate queries (e.g. patterns) where extra keys are irrelevant.
  const { data: columns } = useColumns(
    {
      databaseName: config.from.databaseName,
      tableName: config.from.tableName,
      connectionId: config.connection,
    },
    { enabled: !!sourceId },
  );

  const primaryKey = tableMetadata?.primary_key;
  const partitionKey = tableMetadata?.partition_key;

  const data = useMemo(() => {
    if (primaryKey == null || partitionKey == null) {
      return undefined;
    }

    let extraKeys: string[] = [];

    if (sourceId) {
      const engineFull = tableMetadata?.engine_full ?? '';

      const hasBlockColumns =
        engineFull.includes('enable_block_number_column = 1') &&
        engineFull.includes('enable_block_offset_column = 1');

      if (hasBlockColumns) {
        extraKeys = ['_block_number', '_block_offset'];
      } else if (columns?.some(c => c.name === '__hdx_id')) {
        extraKeys = ['__hdx_id'];
      }
    }

    const { select, additionalKeysLength } = appendSelectWithAdditionalKeys(
      config.select,
      primaryKey,
      partitionKey,
      [
        ...extraKeys,
        ...(summarySource?.kind === SourceKind.Log
          ? [
              ...summaryProjection(
                columns ?? [],
                summaryFields.flatMap(field => field.paths),
              ),
              ...(summarySource.traceIdExpression?.trim()
                ? [`${summarySource.traceIdExpression} AS __hdx_trace_id`]
                : []),
              `${getDisplayedTimestampValueExpression(summarySource)} AS __hdx_timestamp`,
              ...getTimestampValueSelects(
                summarySource.timestampValueExpression,
              ).map(
                ({ valueExpression, alias }) =>
                  `${valueExpression} AS ${alias}`,
              ),
            ]
          : []),
      ],
    );

    // When block columns are available, the PK + partition + block columns
    // uniquely identify a row. Compute the full set of key column names
    // (both raw expressions like toStartOfFiveMinutes(Timestamp) and bare
    // column references like Timestamp, ServiceName) so the row WHERE clause
    // can use only these, avoiding expensive index loading on large columns
    // like Body.
    const hasBlockColumns =
      extraKeys.includes('_block_number') &&
      extraKeys.includes('_block_offset');

    const rowKeyColumns = hasBlockColumns
      ? new Set([
          ...splitAndTrimWithBracket(partitionKey),
          ...splitAndTrimWithBracket(primaryKey),
          ...extractColumnReferencesFromKey(partitionKey),
          ...extractColumnReferencesFromKey(primaryKey),
          ...extraKeys,
        ])
      : undefined;

    return { ...config, select, additionalKeysLength, rowKeyColumns };
  }, [
    primaryKey,
    partitionKey,
    config,
    tableMetadata,
    columns,
    sourceId,
    summarySource,
    summaryFields,
  ]);
  const error = useMemo(
    () =>
      data
        ? null
        : (tableMetadataQuery.error ??
          (tableMetadataQuery.isSuccess
            ? new Error(
                'Unable to prepare search: table metadata is unavailable',
              )
            : null)),
    [data, tableMetadataQuery.error, tableMetadataQuery.isSuccess],
  );
  return { data, error, isPending: tableMetadataQuery.isPending === true };
}

function selectColumnMapWithoutAdditionalKeys(
  selectMeta: ColumnMetaType[] | undefined,
  additionalKeysLength: number | undefined,
): Map<
  string,
  {
    _type: JSDataType | null;
  }
> {
  if (selectMeta == null || additionalKeysLength == null) {
    return new Map();
  }
  const sm = selectMeta.slice(0, selectMeta.length - additionalKeysLength);

  return new Map(
    sm?.map(c => [
      c.name,
      {
        ...c,
        _type: convertCHDataTypeToJSType(c.type),
      },
    ]),
  );
}

export type DBRowTableVariant = 'default' | 'muted';

const NO_ROWS: Record<string, unknown>[] = [];

function DBSqlRowTableComponent({
  config,
  sourceId,
  onError,
  onRowDetailsClick,
  highlightedLineId,
  enabled = true,
  isLive = false,
  inspectionActive = false,
  queryKeyPrefix,
  onScroll,
  canLoadNewer = false,
  denoiseResults = false,
  onChildModalOpen,
  onExpandedRowsChange,
  collapseAllRows,
  showExpandButton = true,
  renderRowDetails,
  onOpenTrace,
  onSortingChange,
  initialSortBy,
  variant = 'default',
  enableSmallFirstWindow,
  tableId,
  errorVariant,
  onResolvedColumnsChange,
  onInitialResultsReady,
}: {
  config: BuilderChartConfigWithDateRange;
  sourceId?: string;
  onRowDetailsClick?: (
    rowWhere: RowWhereResult,
    row: Record<string, any>,
  ) => void;
  highlightedLineId?: string;
  queryKeyPrefix?: string;
  enabled?: boolean;
  isLive?: boolean;
  inspectionActive?: boolean;
  onOpenTrace?: (selection: TraceSidePanelSelection) => void;
  renderRowDetails?: (r: {
    id: string;
    aliasWith?: WithClause[];
    [key: string]: unknown;
  }) => React.ReactNode;
  onScroll?: (scrollTop: number, isShowingPreviousRange: boolean) => void;
  /** The range ends at the time of the search, so later logs may exist. */
  canLoadNewer?: boolean;
  onInitialResultsReady?: () => void;
  onError?: (error: Error | ClickHouseQueryError) => void;
  denoiseResults?: boolean;
  onChildModalOpen?: (open: boolean) => void;
  onExpandedRowsChange?: (hasExpandedRows: boolean) => void;
  collapseAllRows?: boolean;
  showExpandButton?: boolean;
  initialSortBy?: SortingState;
  onSortingChange?: (v: SortingState | null) => void;
  variant?: DBRowTableVariant;
  enableSmallFirstWindow?: boolean;
  tableId?: string;
  errorVariant?: ChartErrorStateVariant;
  onResolvedColumnsChange?: (meta: ColumnMetaType[]) => void;
}) {
  const { data: me } = api.useMe();
  const { data: source } = useSource({ id: sourceId });
  const [hasExpandedLogs, setHasExpandedLogs] = useState(false);
  const loadingPaused = hasExpandedLogs || inspectionActive;
  const onExpansionChange = useCallback(
    (expanded: boolean) => {
      setHasExpandedLogs(expanded);
      onExpandedRowsChange?.(expanded);
    },
    [onExpandedRowsChange],
  );
  const { toggleColumn, displayedColumns: contextDisplayedColumns } =
    use(RowSidePanelContext);

  const [orderBy, setOrderBy] = useState<SortingState[number] | null>(
    initialSortBy?.[0] ?? null,
  );

  const orderByArray = useMemo(() => (orderBy ? [orderBy] : []), [orderBy]);

  const _onSortingChange = useCallback(
    (v: SortingState | null) => {
      onSortingChange?.(v);
      setOrderBy(v?.[0] ?? null);
    },
    [setOrderBy, onSortingChange],
  );

  const prevSourceId = usePrevious(sourceId);
  useEffect(() => {
    if (prevSourceId && prevSourceId !== sourceId) {
      _onSortingChange(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);

  // Sync local orderBy state with initialSortBy when it changes
  // (e.g., when loading a saved search)
  const prevInitialSortBy = usePrevious(initialSortBy);
  useEffect(() => {
    const currentSort = initialSortBy?.[0] ?? null;
    const prevSort = prevInitialSortBy?.[0] ?? null;

    // Only sync if initialSortBy actually changed (not orderBy)
    // We don't include orderBy in deps to avoid infinite loop
    if (JSON.stringify(currentSort) !== JSON.stringify(prevSort)) {
      setOrderBy(currentSort);
    }
  }, [initialSortBy, prevInitialSortBy]);

  const mergedConfigObj = useMemo(() => {
    const base = {
      ...searchChartConfigDefaults(me?.team),
      ...config,
    };
    if (orderByArray.length) {
      base.orderBy = orderByArray.map(o => {
        return {
          valueExpression: o.id,
          ordering: o.desc ? 'DESC' : 'ASC',
        };
      });
    }
    return source?.kind === SourceKind.Log &&
      isTimestampExpressionInFirstOrderBy(base)
      ? (chronologicalLogConfig(base) as BuilderChartConfigWithDateRange)
      : base;
  }, [me, config, orderByArray, source?.kind]);

  const {
    data: mergedConfig,
    error: preparationError,
    isPending: isPreparing,
  } = useConfigWithAdditionalSelectResult(mergedConfigObj, sourceId);

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetching: isFetchingRows,
    isError: isRowsError,
    error: rowsError,
    isPlaceholderData,
    refreshedUntil,
    retainedRowsDropped,
    jumpToLatest,
    jumpToStart,
    edgeNavigation,
    latestInRange,
  } = useLiveLogQuery(mergedConfig ?? config, {
    enabled:
      enabled && mergedConfig != null && getSelectLength(config.select) > 0,
    isLive:
      isLive &&
      source?.kind === SourceKind.Log &&
      isTimestampExpressionInFirstOrderBy(mergedConfigObj),
    paused: loadingPaused,
    manualNavigation:
      source?.kind === SourceKind.Log &&
      isTimestampExpressionInFirstOrderBy(mergedConfigObj),
    fallbackIsLive: isLive,
    queryKeyPrefix,
    enableSmallFirstWindow,
  });
  const newerLogsEnabled =
    canLoadNewer &&
    !isLive &&
    data != null &&
    // An empty search is only settled once every older window was read.
    (data.data.length > 0 || (!isFetchingRows && !hasNextPage)) &&
    mergedConfig != null &&
    source?.kind === SourceKind.Log &&
    isTimestampExpressionInFirstOrderBy(mergedConfigObj) &&
    isDescendingLogConfig(mergedConfigObj);
  const newerLogs = useNewerLogs(mergedConfig ?? config, {
    enabled: newerLogsEnabled,
    queryKeyPrefix: queryKeyPrefix ?? '',
    searchRows: data?.data ?? NO_ROWS,
    meta: data?.meta,
    timestampValueExpression: source?.timestampValueExpression,
  });
  const isFetching = isFetchingRows || (enabled && isPreparing);
  const error = preparationError ?? rowsError;
  const isError = preparationError != null || isRowsError;

  useNotifyInitialResultsReady(data, {
    isFetching,
    hasNextPage,
    isPlaceholderData,
    isError,
    onReady: onInitialResultsReady,
  });

  // The first N columns are the select columns from the user
  // We can't use names as CH may rewrite the names
  // We have to do the subtraction here because the select length can
  // differ from returned columns (eg. SELECT *)
  // we have to subtract the additional key length as the pk merging
  // can dedup the columns between the user select and pk
  const columnMap = useMemo(() => {
    return selectColumnMapWithoutAdditionalKeys(
      data?.meta,
      mergedConfig?.additionalKeysLength,
    );
  }, [data, mergedConfig]);

  const columns = useMemo(() => Array.from(columnMap.keys()), [columnMap]);

  // CH may rewrite column names in the result set (e.g. expression formatting),
  // so we cannot rely on string matching between CH column names and SELECT expressions.
  // Instead, use position-based mapping: columns[i] (CH name) corresponds to
  // contextDisplayedColumns[i] (the original SELECT expression), since both arrays
  // are ordered by the user's SELECT list.
  const onRemoveColumnFromTable = useCallback(
    (chColumnName: string) => {
      if (!toggleColumn || !contextDisplayedColumns) return;

      const colIdx = columns.indexOf(chColumnName);
      if (colIdx >= 0 && colIdx < contextDisplayedColumns.length) {
        toggleColumn(contextDisplayedColumns[colIdx]);
        return;
      }

      // Fallback: direct match
      if (contextDisplayedColumns.includes(chColumnName)) {
        toggleColumn(chColumnName);
        return;
      }

      // Alias match: find the SELECT expression that ends with "AS chColumnName"
      const exprWithAlias = contextDisplayedColumns.find(expr =>
        expr.trim().toLowerCase().endsWith(` as ${chColumnName.toLowerCase()}`),
      );
      if (exprWithAlias) {
        toggleColumn(exprWithAlias);
      } else {
        console.warn(
          'onRemoveColumnFromTable: could not find SELECT expr for',
          chColumnName,
        );
      }
    },
    [toggleColumn, contextDisplayedColumns, columns],
  );

  // FIXME: do this on the db side ?
  // Or, the react-table should render object-type cells as JSON.stringify
  const objectTypeColumns = useMemo(() => {
    return columns.filter(c => {
      const columnType = columnMap.get(c)?._type;
      return isJSDataTypeJSONStringifiable(columnType);
    });
  }, [columns, columnMap]);
  const processedRows = useMemo(() => {
    const rows = [...newerLogs.rows, ...(data?.data ?? [])];
    return rows.map(row => {
      const newRow = { ...row };
      objectTypeColumns.forEach(c => {
        if (columnMap.get(c)?._type === JSDataType.JSON) {
          // special rule for json
          // for json {SomePath: /c}, CH will return {SomePath: \/c}
          // add this to make sure md5 get correct result
          newRow[c] = JSON.stringify(row[c]).replace(/\//g, '\\/');
        } else {
          newRow[c] = JSON.stringify(row[c]);
        }
      });
      return newRow;
    });
  }, [data, newerLogs.rows, objectTypeColumns, columnMap]);

  const aliasMap = useMemo(
    () => chSqlToAliasMap(data?.chSql ?? { sql: '', params: {} }),
    [data],
  );

  const getRowWhere = useRowWhere({
    meta: data?.meta,
    aliasMap,
    primaryKeyColumns: mergedConfig?.rowKeyColumns,
  });

  const _onRowDetailsClick = useCallback(
    (row: Record<string, any>) => {
      return onRowDetailsClick?.(getRowWhere(row), row);
    },
    [onRowDetailsClick, getRowWhere],
  );

  useEffect(() => {
    if (isError && onError && error) {
      onError(error);
    }
  }, [isError, onError, error]);

  // Surface the result-set column types upward.
  // `data?.meta` keeps a stable identity per query result.
  useEffect(() => {
    if (data?.meta != null && data.meta.length > 0) {
      onResolvedColumnsChange?.(data.meta);
    }
  }, [data?.meta, onResolvedColumnsChange]);

  const patternColumn = columns[columns.length - 1];
  const groupedPatterns = useGroupedPatterns({
    config,
    samples: DENOISE_SAMPLE_SIZE,
    bodyValueExpression: patternColumn ?? '',
    levelExpression: getLevelExpression(source),
    totalCount: undefined,
    enabled: denoiseResults,
  });
  const noisyPatterns = useQuery({
    queryKey: ['noisy-patterns', config],
    queryFn: async () => {
      return Object.values(groupedPatterns.data).filter(
        p =>
          p.count / (groupedPatterns.sampledRowCount ?? 1) >
          DENOISE_NOISE_THRESHOLD,
      );
    },
    enabled:
      denoiseResults &&
      groupedPatterns.data != null &&
      Object.values(groupedPatterns.data).length > 0 &&
      groupedPatterns.miner != null,
  });
  const noisyPatternIds = useMemo(() => {
    return noisyPatterns.data?.map(p => p.id) ?? [];
  }, [noisyPatterns.data]);

  const denoisedRows = useQuery({
    queryKey: [
      'denoised-rows',
      config,
      denoiseResults,
      // Only include processed rows if denoising is enabled
      // This helps prevent the queryKey from getting extremely large
      // and causing memory issues, when it's not used.
      ...(denoiseResults ? [processedRows] : []),
      noisyPatternIds,
      patternColumn,
    ],
    queryFn: async () => {
      if (!denoiseResults) {
        return [];
      }
      // No noisy patterns, so no need to denoise
      if (noisyPatternIds.length === 0) {
        return processedRows;
      }

      const matchedLogs = await groupedPatterns.miner?.matchLogs(
        processedRows.map(row => row[patternColumn]),
      );
      return processedRows.filter((row, i) => {
        const match = matchedLogs?.[i];
        return !noisyPatternIds.includes(`${match}`);
      });
    },
    placeholderData: (previousData, previousQuery) => {
      // If it's the same search, but new data, return the previous data while we load
      if (
        previousQuery?.queryKey?.[0] === 'denoised-rows' &&
        previousQuery?.queryKey?.[1] === config
      ) {
        return previousData;
      }
      return undefined;
    },
    gcTime: isLive ? ms('30s') : ms('5m'), // more aggressive gc for live data, since it can end up holding lots of data
    enabled:
      denoiseResults &&
      noisyPatterns.isSuccess &&
      processedRows.length > 0 &&
      groupedPatterns.miner != null,
  });

  const isLoading = denoiseResults
    ? isFetching ||
      denoisedRows.isFetching ||
      noisyPatterns.isFetching ||
      groupedPatterns.isLoading
    : isFetching;

  const loadingDate =
    data?.window?.direction === 'ASC'
      ? data?.window?.endTime
      : data?.window?.startTime;

  return (
    <>
      {denoiseResults && (
        <Box mb="xxs" px="sm">
          <Text fw="bold" fz="xs" mb="xxs">
            Removed Noisy Event Patterns
          </Text>
          <Box mah={100} style={{ overflow: 'auto' }}>
            {noisyPatterns.data?.map(p => (
              <Text fz="xs" key={p.id}>
                {p.pattern}
              </Text>
            ))}
            {noisyPatternIds.length === 0 && (
              <Text fz="xs">No noisy patterns found</Text>
            )}
          </Box>
        </Box>
      )}
      {retainedRowsDropped > 0 && (
        <Text size="xs" c="dimmed" px="sm" py={4}>
          Showing the most recent 5,000 loaded logs. Narrow the time range or
          filters to inspect earlier entries.
        </Text>
      )}
      <RawLogTable
        isLive={isLive}
        loadOnScroll={
          source?.kind === SourceKind.Log &&
          isTimestampExpressionInFirstOrderBy(mergedConfigObj) &&
          !isDescendingLogConfig(mergedConfigObj)
        }
        loadingPaused={loadingPaused}
        refreshedUntil={refreshedUntil}
        jumpToLatest={jumpToLatest}
        jumpToStart={jumpToStart}
        edgeNavigation={edgeNavigation}
        latestInRange={latestInRange}
        wrapLines={false}
        displayedColumns={columns}
        highlightedLineId={highlightedLineId}
        rows={denoiseResults ? (denoisedRows?.data ?? []) : processedRows}
        renderRowDetails={renderRowDetails}
        onOpenTrace={onOpenTrace}
        rowMeta={data?.meta}
        isLoading={isLoading}
        fetchNextPage={fetchNextPage}
        // onPropertySearchClick={onPropertySearchClick}
        hasNextPage={hasNextPage}
        onRowDetailsClick={_onRowDetailsClick}
        onScroll={scrollTop => onScroll?.(scrollTop, isPlaceholderData)}
        newerLogs={newerLogsEnabled ? newerLogs : undefined}
        generateRowId={getRowWhere}
        isError={isError}
        error={error ?? undefined}
        errorVariant={errorVariant}
        columnTypeMap={columnMap}
        dateRange={config.dateRange}
        loadingDate={loadingDate}
        config={mergedConfigObj}
        onChildModalOpen={onChildModalOpen}
        source={source}
        onExpandedRowsChange={onExpansionChange}
        collapseAllRows={collapseAllRows}
        showExpandButton={showExpandButton}
        enableSorting
        onSortingChange={_onSortingChange}
        sortOrder={orderByArray}
        getRowWhere={getRowWhere}
        variant={variant}
        onRemoveColumn={toggleColumn ? onRemoveColumnFromTable : undefined}
        tableId={tableId}
      />
    </>
  );
}
export const DBSqlRowTable = memo(DBSqlRowTableComponent);
