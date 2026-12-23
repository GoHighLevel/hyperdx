import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cx from 'classnames';
import {
  TableMetadata,
  tcFromSource,
} from '@hyperdx/common-utils/dist/core/metadata';
import { FilterState } from '@hyperdx/common-utils/dist/filters';
import {
  BuilderChartConfigWithDateRange,
  SourceKind,
} from '@hyperdx/common-utils/dist/types';
import {
  Accordion,
  ActionIcon,
  Box,
  Button,
  Center,
  Checkbox,
  Collapse,
  Divider,
  Flex,
  Group,
  Loader,
  MantineStyleProps,
  NumberInput,
  ScrollArea,
  Stack,
  Tabs,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowBarToLeft,
  IconChartBar,
  IconChartBarOff,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconFilterOff,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconShadow,
  IconSitemap,
  IconX,
} from '@tabler/icons-react';

import { IS_CLICKHOUSE_BUILD } from '@/config';
import {
  useColumns,
  useGetValueCounts,
  useGetValuesDistribution,
  useJsonColumns,
  useTableMetadata,
} from '@/hooks/useMetadata';
import useResizable from '@/hooks/useResizable';
import { useStableCallback } from '@/hooks/useStableCallback';
import {
  FilterStateHook,
  IS_ROOT_SPAN_COLUMN_NAME,
  usePinnedFilters,
} from '@/searchFilters';
import { useSource } from '@/source';
import { useDeveloperUI } from '@/useDeveloperUI';
import { usePermissions } from '@/usePermissions';
import { logLevelColor, useLocalStorage } from '@/utils';

import {
  FILTER_NAV_ATTRIBUTE,
  handleFilterKeyDown,
} from './DBSearchPageFilters/filterKeyboardNav';
import { FilterSettingsPanel } from './DBSearchPageFilters/FilterSettingsPopover';
import { FilterSkeleton } from './DBSearchPageFilters/FilterSkeleton';
import { useFetchFacets } from './DBSearchPageFilters/hooks';
import { NestedFilterGroup } from './DBSearchPageFilters/NestedFilterGroup';
import {
  PinShareIndicator,
  PinShareMenu,
} from './DBSearchPageFilters/PinShareMenu';
import { SharedFiltersSection } from './DBSearchPageFilters/SharedFilters';
import {
  GroupExpansionMemory,
  useGroupExpansion,
} from './DBSearchPageFilters/useGroupExpansion';
import {
  filterKeyPath,
  getFilterStateEntry,
  groupFacetsByBaseName,
  toQuotedClickHouseKeyExpression,
} from './DBSearchPageFilters/utils';
import SummaryFieldButton from './LogSummaryDemo/SummaryFieldButton';
import FilterLogCount from './FilterLogCount';

import resizeStyles from '@styles/ResizablePanel.module.scss';
import classes from '@styles/SearchPage.module.scss';

/* The initial number of values per filter to render */
const INITIAL_MAX_VALUES_DISPLAYED = 10;

/* The maximum number of values per filter to render at once after loading more */
const SHOW_MORE_MAX_VALUES_DISPLAYED = 50;

// This function will clean json string attributes specifically. It will turn a string like
// 'toString(ResourceAttributes.`hdx`.`sdk`.`version`)' into 'ResourceAttributes.hdx.sdk.version'.
export function cleanedFacetName(key: string): string {
  return filterKeyPath(key)
    .join('.')
    .replace(/`([^`]+)`/g, '$1');
}

export function mergeJsonFacets(
  facets: { key: string; value: (string | boolean)[] }[],
  jsonColumns: string[],
) {
  const mergedFacets = new Map<
    string,
    { key: string; value: (string | boolean)[] }
  >();
  for (const facet of facets) {
    const key = normalizeJsonFacetKey(facet.key, jsonColumns);
    const existing = mergedFacets.get(key);
    if (!existing) {
      mergedFacets.set(key, { key, value: [...facet.value] });
      continue;
    }
    for (const value of facet.value) {
      if (!existing.value.includes(value)) existing.value.push(value);
    }
  }
  return Array.from(mergedFacets.values());
}

export function normalizeJsonFacetKey(key: string, jsonColumns: string[]) {
  return jsonColumns.some(column => key.startsWith(`${column}.`))
    ? `toString(${key})`
    : key;
}

/** Value-level pin callbacks and state (personal + shared). */
type ValuePinHandlers = {
  onPinClick: (value: string | boolean) => void;
  isPinned: (value: string | boolean) => boolean;
  onSharedPinClick?: (value: string | boolean) => void;
  isSharedPinned?: (value: string | boolean) => boolean;
};

/** Field/group-level pin callbacks and state (personal + shared). */
type FieldPinHandlers = {
  onFieldPinClick?: VoidFunction;
  isFieldPinned?: boolean;
  onToggleSharedFieldPin?: VoidFunction;
  isSharedFieldPinned?: boolean;
};

type FilterCheckboxProps = {
  columnName: string;
  label: string;
  value?: 'included' | 'excluded' | false;
  pinned: boolean;
  sharedPinned?: boolean;
  onChange?: (checked: boolean) => void;
  onClickOnly?: VoidFunction;
  onClickExclude?: VoidFunction;
  onClickPin: VoidFunction;
  onClickSharedPin?: VoidFunction;
  className?: string;
  percentage?: number;
  isPercentageLoading?: boolean;
  showLogCounts?: boolean;
  logCount?: string;
  isCountLoading?: boolean;
  isCountPartial?: boolean;
  countError?: boolean;
  countedTo?: number;
  /** This value's count relative to the largest in the field, from 0 to 1. */
  countShare?: number;
  severityColor?: string;
};

const TextButton = ({
  onClick,
  label,
  ms,
  display,
  'data-testid': dataTestId,
}: {
  onClick?: VoidFunction;
  label: React.ReactNode;
  ms?: MantineStyleProps['ms'];
  display?: MantineStyleProps['display'];
  'data-testid'?: string;
}) => {
  return (
    <UnstyledButton
      display={display}
      onClick={onClick}
      className={classes.textButton}
      data-testid={dataTestId}
    >
      <Text size="xxs" lh={1} ms={ms}>
        {label}
      </Text>
    </UnstyledButton>
  );
};

type FilterPercentageProps = {
  percentage: number;
  isLoading?: boolean;
  'data-testid'?: string;
};

const FilterPercentage = ({
  percentage,
  isLoading,
  'data-testid': dataTestId,
}: FilterPercentageProps) => {
  const formattedPercentage =
    percentage < 1
      ? `<1%`
      : percentage >= 99.5
        ? `>99%`
        : `~${Math.round(percentage)}%`;

  return (
    <Text
      size="xs"
      className={isLoading ? 'effect-pulse' : ''}
      data-testid={dataTestId}
    >
      {formattedPercentage}
    </Text>
  );
};

const FilterCheckbox = ({
  columnName,
  value,
  label,
  pinned,
  sharedPinned,
  onChange,
  onClickOnly,
  onClickExclude,
  onClickPin,
  onClickSharedPin,
  className,
  percentage,
  isPercentageLoading,
  showLogCounts,
  logCount,
  isCountLoading,
  isCountPartial,
  countError,
  countedTo,
  countShare,
  severityColor,
}: FilterCheckboxProps) => {
  const [pinMenuOpened, setPinMenuOpened] = useState(false);
  const testIdPrefix = `filter-checkbox-${columnName}-${label}`;
  const isPinnedAny = pinned || sharedPinned;
  return (
    <div
      className={cx(classes.filterCheckbox, className)}
      data-testid={testIdPrefix}
      // Keep actions visible while pin menu is open
      style={
        pinMenuOpened
          ? { backgroundColor: 'var(--color-bg-surface)' }
          : undefined
      }
    >
      {showLogCounts && countShare != null && (
        <span
          className={classes.countShare}
          style={{ width: `${countShare * 100}%` }}
          aria-hidden
        />
      )}
      <Group
        gap={8}
        onClick={() => onChange?.(!value)}
        style={{ minWidth: 0 }}
        wrap="nowrap"
      >
        <Checkbox
          checked={!!value}
          aria-label={label}
          size={13 as any}
          onChange={() => {
            // taken care by the onClick in the group
          }}
          indeterminate={value === 'excluded'}
          data-testid={`${testIdPrefix}-input`}
          {...{ [FILTER_NAV_ATTRIBUTE]: 'value' }}
        />
        {severityColor && (
          <span
            className={classes.severityDot}
            style={{ backgroundColor: severityColor }}
            aria-hidden
          />
        )}
        <Tooltip
          openDelay={label.length > 22 ? 0 : 1500}
          label={label}
          position="right"
          withArrow
          fz="xxs"
          color="gray"
        >
          <Group
            w="100%"
            gap="xs"
            wrap="nowrap"
            justify="space-between"
            pe={'4px'}
            miw={0}
          >
            <Text
              size="xs"
              c={
                value === 'excluded'
                  ? 'var(--color-text-danger)'
                  : 'var(--color-text)'
              }
              truncate="end"
              flex={1}
              title={label}
            >
              {label || <span className="fst-italic">(empty)</span>}
            </Text>
          </Group>
        </Tooltip>
      </Group>
      <div
        className={classes.filterActions}
        style={pinMenuOpened ? { display: 'flex' } : undefined}
      >
        {onClickOnly && (
          <TextButton
            onClick={onClickOnly}
            label="Only"
            data-testid={`${testIdPrefix}-only`}
          />
        )}
        {onClickExclude && (
          <TextButton
            onClick={onClickExclude}
            label="Exclude"
            data-testid={`${testIdPrefix}-exclude`}
          />
        )}
        <PinShareMenu
          personalPinned={pinned}
          sharedPinned={sharedPinned ?? false}
          onTogglePersonalPin={onClickPin}
          onToggleSharedPin={onClickSharedPin}
          size={12}
          onChange={setPinMenuOpened}
          data-testid={`${testIdPrefix}-pin`}
          aria-label={isPinnedAny ? 'Unpin value' : 'Pin value'}
        />
      </div>
      <Group
        className={classes.filterNumbers}
        gap="xs"
        wrap="nowrap"
        justify="flex-end"
        onClick={() => onChange?.(!value)}
      >
        {showLogCounts && (
          <FilterLogCount
            count={logCount}
            loading={isCountLoading}
            partial={isCountPartial}
            error={countError}
            countedTo={countedTo}
            testId={`filter-count-${columnName}-${label}`}
          />
        )}
        {percentage != null && (
          <FilterPercentage
            percentage={percentage}
            isLoading={isPercentageLoading}
            data-testid={`filter-distribution-${columnName}-${label}`}
          />
        )}
      </Group>
      <PinShareIndicator
        personalPinned={pinned}
        sharedPinned={sharedPinned ?? false}
        data-testid={
          sharedPinned
            ? `${testIdPrefix}-pin-shared`
            : `${testIdPrefix}-pin-pinned`
        }
      />
    </div>
  );
};

const FilterRangeDisplay = ({
  range,
  onRangeChange,
}: {
  name: string;
  range: { min: number; max: number };
  onClearClick: VoidFunction;
  onRangeChange?: (range: { min: number; max: number }) => void;
}) => {
  const [localMin, setLocalMin] = useState(range.min);
  const [localMax, setLocalMax] = useState(range.max);

  const handleMinChange = (value: number | string) => {
    const numValue = typeof value === 'string' ? parseFloat(value) : value;
    if (!isNaN(numValue)) {
      setLocalMin(numValue);
      if (onRangeChange) {
        onRangeChange({ min: numValue, max: localMax });
      }
    }
  };

  const handleMaxChange = (value: number | string) => {
    const numValue = typeof value === 'string' ? parseFloat(value) : value;
    if (!isNaN(numValue)) {
      setLocalMax(numValue);
      if (onRangeChange) {
        onRangeChange({ min: localMin, max: numValue });
      }
    }
  };

  return (
    <Stack gap={8} px="xs" mb="xs">
      <Group gap={4} wrap="nowrap">
        <NumberInput
          size="xs"
          placeholder="Min"
          value={localMin}
          onChange={handleMinChange}
          styles={{ input: { fontSize: '11px' } }}
          flex={1}
          hideControls
        />
        <Text size="xs" c="dimmed">
          to
        </Text>
        <NumberInput
          size="xs"
          placeholder="Max"
          value={localMax}
          onChange={handleMaxChange}
          styles={{ input: { fontSize: '11px' } }}
          flex={1}
          hideControls
        />
      </Group>
    </Stack>
  );
};

type SelectedValues = {
  included: Set<string | boolean>;
  excluded: Set<string | boolean>;
  range?: { min: number; max: number };
};

export type FilterGroupProps = GroupExpansionMemory & {
  queryEnabled?: boolean;
  summarySourceId?: string;
  name: string;
  options: { value: string | boolean; label: string }[];
  optionsLoading?: boolean;
  selectedValues?: SelectedValues;
  onChange: (value: string | boolean) => void;
  onClearClick: VoidFunction;
  onOnlyClick: (value: string | boolean) => void;
  onExcludeClick: (value: string | boolean) => void;
  valuePins: ValuePinHandlers;
  fieldPins?: FieldPinHandlers;
  onColumnToggle?: VoidFunction;
  isColumnDisplayed?: boolean;
  onLoadMore: (key: string) => void;
  loadMoreLoading: boolean;
  hasLoadedMore: boolean;
  onExpand?: VoidFunction;
  isDefaultExpanded?: boolean;
  showFilterCounts?: boolean;
  showLogCounts?: boolean;
  'data-testid'?: string;
  chartConfig: BuilderChartConfigWithDateRange;
  isLive?: boolean;
  onRangeChange?: (range: { min: number; max: number }) => void;
  distributionKey?: string;
  /** Values are log levels, shown with the timeline's colors. */
  isSeverityField?: boolean;
};

/**
 * Inner body of a FilterGroup — only mounted when expanded.
 * All expensive hooks (useGetValuesDistribution, sorting memos, etc.)
 * live here so collapsed groups pay near-zero cost.
 */
const FilterGroupBody = ({
  name,
  options,
  optionsLoading,
  selectedValues,
  onChange,
  onOnlyClick,
  onExcludeClick,
  isPinned,
  onPinClick,
  isSharedPinned,
  onSharedPinClick,
  onLoadMore,
  loadMoreLoading,
  hasLoadedMore,
  chartConfig,
  isLive,
  distributionKey,
  isSeverityField,
  showDistributions,
  showLogCounts,
  onDistributionError,
  onFetchingDistributionChange,
}: {
  name: string;
  options: { value: string | boolean; label: string }[];
  optionsLoading?: boolean;
  selectedValues: SelectedValues;
  onChange: (value: string | boolean) => void;
  onOnlyClick: (value: string | boolean) => void;
  onExcludeClick: (value: string | boolean) => void;
  isPinned: (value: string | boolean) => boolean;
  onPinClick: (value: string | boolean) => void;
  isSharedPinned?: (value: string | boolean) => boolean;
  onSharedPinClick?: (value: string | boolean) => void;
  onLoadMore: (key: string) => void;
  loadMoreLoading: boolean;
  hasLoadedMore: boolean;
  chartConfig: BuilderChartConfigWithDateRange;
  isLive?: boolean;
  distributionKey?: string;
  isSeverityField?: boolean;
  showDistributions: boolean;
  showLogCounts: boolean;
  onDistributionError: () => void;
  onFetchingDistributionChange: (isFetching: boolean) => void;
}) => {
  const [search, setSearch] = useState('');
  // "Show More" button when there's lots of options
  const [shouldShowMore, setShowMore] = useState(false);
  // Track recently moved items for highlight animation
  const [recentlyMoved, setRecentlyMoved] = useState<Set<string | boolean>>(
    new Set(),
  );
  // For live searches, don't refresh percentages when date range changes
  const [dateRange, setDateRange] = useState<[Date, Date]>(
    chartConfig.dateRange,
  );

  useEffect(() => {
    if (!isLive) {
      setDateRange(chartConfig.dateRange);
    }
  }, [chartConfig.dateRange, isLive]);

  const handleSetSearch = useCallback(
    (value: string) => {
      setSearch(value);
      if (value && !hasLoadedMore) {
        onLoadMore(name);
      }
    },
    [hasLoadedMore, name, onLoadMore],
  );

  const {
    data: distributionData,
    isFetching: isFetchingDistribution,
    error: distributionError,
    inspectedRows,
    inspectedFrom,
    inspectedTo,
  } = useGetValuesDistribution(
    {
      chartConfig: { ...chartConfig, dateRange },
      key: distributionKey || name,
      limit: 100, // The 100 most common values are enough to find any values that are present in at least 1% of rows
    },
    {
      enabled: showDistributions,
    },
  );

  useEffect(() => {
    onFetchingDistributionChange(isFetchingDistribution);
  }, [isFetchingDistribution, onFetchingDistributionChange]);

  useEffect(() => {
    if (distributionError) {
      notifications.show({
        color: 'red',
        title: 'Error loading filter distribution',
        message: distributionError?.message,
        autoClose: 5000,
      });
      onDistributionError();
    }
  }, [distributionError, onDistributionError]);

  const totalAppliedFiltersSize =
    selectedValues.included.size +
    selectedValues.excluded.size +
    (selectedValues.range != null ? 1 : 0);

  // Loaded options + any selected options that aren't in the loaded list
  const augmentedOptions = useMemo(() => {
    const selectedSet = new Set([
      ...selectedValues.included,
      ...selectedValues.excluded,
    ]);
    return [
      ...Array.from(selectedSet)
        .filter(value => !options.find(option => option.value === value))
        .map(value => ({ value, label: value.toString() })),
      ...options,
    ];
  }, [options, selectedValues]);

  const countValues = useMemo(
    () => augmentedOptions.map(option => String(option.value)),
    [augmentedOptions],
  );
  const {
    data: logCounts,
    isFetching: isFetchingCounts,
    error: countsError,
    isPartial: isCountsPartial,
    countedTo,
    refetch: refetchCounts,
  } = useGetValueCounts({
    chartConfig,
    key: distributionKey || name,
    values: countValues,
    enabled: showLogCounts,
    isLive,
  });

  const maxLogCount = useMemo(
    () => Math.max(0, ...Array.from(logCounts?.values() ?? [], Number)),
    [logCounts],
  );

  const displayedItemLimit = shouldShowMore
    ? SHOW_MORE_MAX_VALUES_DISPLAYED
    : INITIAL_MAX_VALUES_DISPLAYED;

  // Options matching search, sorted appropriately
  const sortedMatchingOptions = useMemo(() => {
    const matchingOptions = search
      ? augmentedOptions.filter(option =>
          option.label.toLowerCase().includes(search.toLowerCase()),
        )
      : augmentedOptions;

    return matchingOptions.toSorted((a, b) => {
      if (search) {
        return a.label.localeCompare(b.label, undefined, { numeric: true });
      }
      const aPinned = isPinned(a.value);
      const aShared = isSharedPinned?.(a.value) ?? false;
      const aIncluded = selectedValues.included.has(a.value);
      const aExcluded = selectedValues.excluded.has(a.value);
      const bPinned = isPinned(b.value);
      const bShared = isSharedPinned?.(b.value) ?? false;
      const bIncluded = selectedValues.included.has(b.value);
      const bExcluded = selectedValues.excluded.has(b.value);

      // First sort by personal pinned status
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;

      // Then sort by shared pinned status
      if (aShared && !bShared) return -1;
      if (!aShared && bShared) return 1;

      // Then sort by included status
      if (aIncluded && !bIncluded) return -1;
      if (!aIncluded && bIncluded) return 1;

      // Then sort by excluded status
      if (aExcluded && !bExcluded) return -1;
      if (!aExcluded && bExcluded) return 1;

      if (showLogCounts && logCounts) {
        const aCount = BigInt(logCounts.get(String(a.value)) ?? '-1');
        const bCount = BigInt(logCounts.get(String(b.value)) ?? '-1');
        return aCount === bCount
          ? a.label.localeCompare(b.label, undefined, { numeric: true })
          : aCount > bCount
            ? -1
            : 1;
      }

      // Then sort by estimated percentage of rows with this value, if available
      const aPercentage = distributionData?.get(a.value.toString()) ?? 0;
      const bPercentage = distributionData?.get(b.value.toString()) ?? 0;
      if (aPercentage !== bPercentage) {
        return bPercentage - aPercentage;
      }

      // Finally sort alphabetically/numerically
      return a.label.localeCompare(b.label, undefined, { numeric: true });
    });
  }, [
    search,
    augmentedOptions,
    isPinned,
    isSharedPinned,
    selectedValues.included,
    selectedValues.excluded,
    showLogCounts,
    logCounts,
    distributionData,
  ]);

  // The subset of options to be displayed
  const displayedOptions = useMemo(() => {
    return sortedMatchingOptions.length <= displayedItemLimit
      ? sortedMatchingOptions
      : sortedMatchingOptions.slice(0, displayedItemLimit);
  }, [sortedMatchingOptions, displayedItemLimit]);

  // Simple highlight animation when checkbox is checked
  const handleChange = useCallback(
    (value: string | boolean) => {
      // If checking (not unchecking), trigger highlight animation
      const wasIncluded = selectedValues.included.has(value);
      if (!wasIncluded) {
        setRecentlyMoved(prev => new Set(prev).add(value));
        setTimeout(() => {
          setRecentlyMoved(prev => {
            const newSet = new Set(prev);
            newSet.delete(value);
            return newSet;
          });
        }, 600);
      }
      onChange(value);
    },
    [onChange, selectedValues],
  );

  const isLimitingDisplayedItems =
    sortedMatchingOptions.length > displayedOptions.length;

  const showShowMoreButton =
    !search &&
    augmentedOptions.length > INITIAL_MAX_VALUES_DISPLAYED &&
    totalAppliedFiltersSize < augmentedOptions.length;

  return (
    <Stack gap={0}>
      {showDistributions && inspectedRows != null && (
        <Text
          size="xxs"
          px="xs"
          pb={4}
          c="var(--color-text-muted)"
          role="status"
        >
          Distribution of {inspectedRows.toLocaleString()} inspected logs
          {inspectedFrom && inspectedTo
            ? ` · ${inspectedFrom} – ${inspectedTo}`
            : ''}
          {' · Not a full-range estimate'}
        </Text>
      )}
      {showLogCounts &&
        (isFetchingCounts || isCountsPartial || countsError) && (
          <Group gap="xs" px="xs" pb={4}>
            <Text size="xxs" c="var(--color-text-muted)" role="status">
              {countsError
                ? logCounts
                  ? 'Counting stopped · results retained'
                  : 'Counts unavailable'
                : isCountsPartial
                  ? 'Counts so far · counting older logs'
                  : logCounts
                    ? 'Updating counts'
                    : 'Counting matching logs'}
            </Text>
            {countsError && (
              <Button
                variant="secondary"
                size="compact-xs"
                onClick={() => void refetchCounts()}
              >
                Retry counts
              </Button>
            )}
          </Group>
        )}
      {augmentedOptions.length > 5 && (
        <div className="px-2 pb-2">
          <TextInput
            size="xs"
            placeholder="Search values..."
            value={search}
            data-testid={`filter-search-${name}`}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
              handleSetSearch(event.currentTarget.value)
            }
            rightSectionWidth={20}
            rightSection={<IconSearch size={12} stroke={2} />}
            classNames={{
              input: 'ps-0.5',
            }}
          />
        </div>
      )}
      {displayedOptions.map(option => (
        <FilterCheckbox
          key={option.value.toString()}
          columnName={name}
          label={option.label}
          pinned={isPinned(option.value)}
          className={
            recentlyMoved.has(option.value) ? classes.recentlyMoved : ''
          }
          value={
            selectedValues.included.has(option.value)
              ? 'included'
              : selectedValues.excluded.has(option.value)
                ? 'excluded'
                : false
          }
          onChange={() => handleChange(option.value)}
          onClickOnly={() => onOnlyClick(option.value)}
          onClickExclude={() => onExcludeClick(option.value)}
          onClickPin={() => onPinClick(option.value)}
          sharedPinned={isSharedPinned?.(option.value)}
          onClickSharedPin={
            onSharedPinClick ? () => onSharedPinClick(option.value) : undefined
          }
          isPercentageLoading={isFetchingDistribution}
          showLogCounts={showLogCounts}
          logCount={logCounts?.get(String(option.value))}
          isCountLoading={isFetchingCounts}
          isCountPartial={isCountsPartial}
          countError={!!countsError}
          countedTo={countedTo}
          countShare={
            maxLogCount > 0
              ? Number(logCounts?.get(String(option.value)) ?? 0) / maxLogCount
              : undefined
          }
          severityColor={
            isSeverityField ? logLevelColor(option.label) : undefined
          }
          percentage={
            showDistributions && distributionData
              ? (distributionData.get(option.value.toString()) ?? 0)
              : undefined
          }
        />
      ))}
      {optionsLoading ? (
        <FilterSkeleton rows={3} label="Loading values" />
      ) : displayedOptions.length === 0 ? (
        <Group m={6} gap="xs">
          <Text c="dimmed" size="xs">
            No options found
          </Text>
        </Group>
      ) : null}
      {isLimitingDisplayedItems && (shouldShowMore || search) && (
        <Text size="xxs" ms={28} fs="italic">
          Search to see more
        </Text>
      )}
      {loadMoreLoading && (
        <Group m={6} gap="xs">
          <Loader size={12} color="gray" />
          <Text c="dimmed" size="xs">
            Loading more...
          </Text>
        </Group>
      )}
      {showShowMoreButton && (
        <div className="d-flex m-1">
          <TextButton
            data-testid={`filter-show-more-${name}`}
            label={
              shouldShowMore ? (
                <>
                  <IconChevronUp size={12} /> Less
                </>
              ) : (
                <>
                  <IconChevronRight size={12} /> Show more
                </>
              )
            }
            onClick={() => {
              // When show more is clicked, immediately show all and also fetch more from server.
              setShowMore(!shouldShowMore);
              if (!shouldShowMore) {
                onLoadMore?.(name);
              }
            }}
          />
        </div>
      )}
      {onLoadMore &&
        !showShowMoreButton &&
        !shouldShowMore &&
        !hasLoadedMore &&
        !loadMoreLoading && (
          <div className="d-flex m-1">
            <TextButton
              data-testid={`filter-load-more-${name}`}
              display={hasLoadedMore ? 'none' : undefined}
              label={
                <>
                  <IconChevronRight size={12} /> Load more
                </>
              }
              onClick={() => onLoadMore(name)}
            />
          </div>
        )}
    </Stack>
  );
};

type FilterGroupActionsProps = {
  summarySourceId?: string;
  summaryFieldPath: string;
  name: string;
  hasRange: boolean;
  showDistributions: boolean;
  isFetchingDistribution: boolean;
  isColumnDisplayed: boolean;
  isFieldPinned: boolean;
  isSharedFieldPinned: boolean;
  totalAppliedFiltersSize: number;
  toggleShowDistributions: VoidFunction;
  onColumnToggle?: VoidFunction;
  onFieldPinClick: VoidFunction;
  onToggleSharedFieldPin: VoidFunction;
  onClearClick: VoidFunction;
};
function FilterGroupActions({
  summarySourceId,
  summaryFieldPath,
  name,
  hasRange,
  showDistributions,
  isFetchingDistribution,
  isColumnDisplayed,
  isFieldPinned,
  isSharedFieldPinned,
  totalAppliedFiltersSize,
  toggleShowDistributions,
  onColumnToggle,
  onFieldPinClick,
  onToggleSharedFieldPin,
  onClearClick,
}: FilterGroupActionsProps) {
  const { canManageShared } = usePermissions();
  return (
    <Group gap={0} wrap="nowrap">
      {!hasRange && (
        <>
          {canManageShared && (
            <Tooltip
              label={
                showDistributions ? 'Hide Distribution' : 'Show Distribution'
              }
              position="top"
              withArrow
              fz="xxs"
              color="gray"
            >
              <ActionIcon
                size="xs"
                variant="subtle"
                color="gray"
                onClick={toggleShowDistributions}
                data-testid={`toggle-distribution-button-${name}`}
                aria-checked={showDistributions}
                role="checkbox"
              >
                {isFetchingDistribution ? (
                  <Center>
                    <IconRefresh className="spin-animate" size={12} />
                  </Center>
                ) : showDistributions ? (
                  <IconChartBarOff size={14} />
                ) : (
                  <IconChartBar size={14} />
                )}
              </ActionIcon>
            </Tooltip>
          )}
          {summarySourceId && (
            <SummaryFieldButton
              sourceId={summarySourceId}
              path={summaryFieldPath}
            />
          )}
          {!summarySourceId && canManageShared && onColumnToggle && (
            <Tooltip
              label={isColumnDisplayed ? 'Remove Column' : 'Add Column'}
              position="top"
              withArrow
              fz="xxs"
              color="gray"
            >
              <ActionIcon
                size="xs"
                variant="subtle"
                color="gray"
                onClick={onColumnToggle}
                data-testid={`toggle-column-button-${name}`}
              >
                {isColumnDisplayed ? (
                  <IconMinus size={14} />
                ) : (
                  <IconPlus size={14} />
                )}
              </ActionIcon>
            </Tooltip>
          )}
          <PinShareMenu
            personalPinned={isFieldPinned}
            sharedPinned={isSharedFieldPinned}
            onTogglePersonalPin={onFieldPinClick}
            onToggleSharedPin={onToggleSharedFieldPin}
          />
        </>
      )}
      {totalAppliedFiltersSize > 0 && (
        <Tooltip
          label="Clear Filters"
          position="top"
          withArrow
          fz="xxs"
          color="gray"
        >
          <ActionIcon
            size="xs"
            variant="subtle"
            color="gray"
            onClick={onClearClick}
          >
            <IconFilterOff size={14} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}

const voidFunc = () => {};

export const FilterGroup = ({
  summarySourceId,
  name,
  options,
  optionsLoading,
  selectedValues: _selectedValues,
  onChange,
  onClearClick,
  onOnlyClick,
  onExcludeClick,
  valuePins,
  fieldPins,
  onColumnToggle,
  isColumnDisplayed,
  onLoadMore,
  loadMoreLoading,
  hasLoadedMore,
  onExpand,
  isDefaultExpanded,
  rememberedExpanded,
  onExpandedChange,
  showFilterCounts,
  showLogCounts = true,
  queryEnabled = true,
  'data-testid': dataTestId,
  chartConfig,
  isLive,
  distributionKey,
  isSeverityField,
  onRangeChange,
}: FilterGroupProps) => {
  const { isExpanded, setExpanded } = useGroupExpansion({
    isDefaultExpanded,
    rememberedExpanded,
    onExpandedChange,
  });
  const [showDistributions, setShowDistributions] = useState(false);
  const [isFetchingDistribution, setIsFetchingDistribution] = useState(false);
  const hasRequestedInitialValuesRef = useRef(false);

  const selectedValues: SelectedValues = useMemo(
    () => _selectedValues ?? { included: new Set(), excluded: new Set() },
    [_selectedValues],
  );

  const hasRange = selectedValues.range != null;

  const toggleShowDistributions = useCallback(() => {
    if (!showDistributions) {
      onExpand?.();
      setExpanded(true);
    }
    setShowDistributions(!showDistributions);
  }, [onExpand, setExpanded, showDistributions]);

  const onDistributionError = useCallback(() => {
    setShowDistributions(false);
  }, []);

  useEffect(() => {
    if (
      isDefaultExpanded &&
      isExpanded &&
      !hasRequestedInitialValuesRef.current
    ) {
      hasRequestedInitialValuesRef.current = true;
      onExpand?.();
    }
  }, [isDefaultExpanded, isExpanded, onExpand]);

  const totalAppliedFiltersSize =
    selectedValues.included.size +
    selectedValues.excluded.size +
    (hasRange ? 1 : 0);

  const hasOptions = options.length > 0 || totalAppliedFiltersSize > 0;

  // An empty map attribute key (e.g. LogAttributes['']) yields an empty name,
  // which Mantine rejects as an Accordion.Item value and throws during render.
  const displayName = name.trim() ? name : '(empty)';

  return (
    <Accordion
      variant="unstyled"
      chevronPosition="left"
      classNames={{ chevron: classes.chevron }}
      value={isExpanded ? displayName : null}
      onChange={v => {
        const willExpand = v === displayName;
        if (willExpand && !isExpanded) {
          hasRequestedInitialValuesRef.current = true;
          onExpand?.();
        }
        setExpanded(willExpand);
      }}
    >
      <Accordion.Item value={displayName} data-testid={dataTestId}>
        <Stack gap={0}>
          <Center>
            <Accordion.Control
              component={UnstyledButton}
              flex="1"
              p="0"
              pr="xxxs"
              data-testid="filter-group-control"
              {...{ [FILTER_NAV_ATTRIBUTE]: 'field' }}
              style={{ overflow: 'hidden' }}
              classNames={{
                chevron: 'm-0',
                label: 'p-0',
              }}
              className={hasOptions ? '' : 'opacity-50'}
            >
              <Tooltip
                openDelay={displayName.length > 26 ? 0 : 1500}
                label={displayName}
                position="top"
                withArrow
                fz="xxs"
                color="gray"
              >
                <Text size="xs" fw="500" truncate="end">
                  {displayName}
                  {showFilterCounts &&
                    (totalAppliedFiltersSize > 0 || options.length > 0) && (
                      <Text
                        component="span"
                        size="xs"
                        c="dimmed"
                      >{` (${totalAppliedFiltersSize > 0 ? totalAppliedFiltersSize : options.length})`}</Text>
                    )}
                </Text>
              </Tooltip>
            </Accordion.Control>
            <FilterGroupActions
              summarySourceId={summarySourceId}
              summaryFieldPath={cleanedFacetName(distributionKey ?? name)}
              name={name}
              hasRange={hasRange}
              showDistributions={showDistributions}
              isFetchingDistribution={isFetchingDistribution}
              isColumnDisplayed={isColumnDisplayed ?? false}
              isFieldPinned={fieldPins?.isFieldPinned ?? false}
              isSharedFieldPinned={fieldPins?.isSharedFieldPinned ?? false}
              toggleShowDistributions={toggleShowDistributions}
              onColumnToggle={onColumnToggle}
              onFieldPinClick={fieldPins?.onFieldPinClick ?? voidFunc}
              onToggleSharedFieldPin={
                fieldPins?.onToggleSharedFieldPin ?? voidFunc
              }
              totalAppliedFiltersSize={totalAppliedFiltersSize}
              onClearClick={onClearClick}
            />
          </Center>
          <Accordion.Panel
            data-testid="filter-group-panel"
            classNames={{
              content: 'p-0 pt-2',
            }}
          >
            {hasRange && selectedValues.range ? (
              <FilterRangeDisplay
                name={name}
                range={selectedValues.range}
                onClearClick={onClearClick}
                onRangeChange={onRangeChange}
              />
            ) : (
              isExpanded && (
                <FilterGroupBody
                  name={name}
                  options={options}
                  optionsLoading={optionsLoading}
                  selectedValues={selectedValues}
                  onChange={onChange}
                  onOnlyClick={onOnlyClick}
                  onExcludeClick={onExcludeClick}
                  isPinned={valuePins.isPinned}
                  onPinClick={valuePins.onPinClick}
                  isSharedPinned={valuePins.isSharedPinned}
                  onSharedPinClick={valuePins.onSharedPinClick}
                  onLoadMore={onLoadMore}
                  loadMoreLoading={loadMoreLoading}
                  hasLoadedMore={hasLoadedMore}
                  chartConfig={chartConfig}
                  isLive={isLive}
                  distributionKey={distributionKey}
                  isSeverityField={isSeverityField}
                  showDistributions={queryEnabled && showDistributions}
                  showLogCounts={queryEnabled && showLogCounts}
                  onDistributionError={onDistributionError}
                  onFetchingDistributionChange={setIsFetchingDistribution}
                />
              )
            )}
          </Accordion.Panel>
        </Stack>
      </Accordion.Item>
    </Accordion>
  );
};

const DBSearchPageFiltersComponent = ({
  filters: filterState,
  clearFilter,
  setFilterValue: _setFilterValue,
  isLive,
  chartConfig,
  analysisMode,
  setAnalysisMode,
  sourceId,
  showDelta,
  denoiseResults,
  setDenoiseResults,
  setFilterRange,
  onColumnToggle,
  displayedColumns,
  onCollapse,
  enabled = true,
}: {
  enabled?: boolean;
  analysisMode: 'results' | 'delta' | 'pattern';
  setAnalysisMode: (mode: 'results' | 'delta' | 'pattern') => void;
  isLive: boolean;
  chartConfig: BuilderChartConfigWithDateRange;
  sourceId?: string;
  showDelta: boolean;
  denoiseResults: boolean;
  setDenoiseResults: (denoiseResults: boolean) => void;
  setFilterRange: (key: string, range: { min: number; max: number }) => void;
  onColumnToggle?: (column: string) => void;
  displayedColumns?: string[];
  onCollapse?: () => void;
} & FilterStateHook) => {
  const { canManageShared } = usePermissions();
  const developerUI = useDeveloperUI();
  const [filterSearch, setFilterSearch] = useState('');
  const [visibleFieldSearch, setVisibleFieldSearch] = useState('');
  const setFilterValue = useCallback(
    (
      property: string,
      value: string | boolean,
      action?: 'only' | 'exclude' | 'include' | undefined,
    ) => {
      return _setFilterValue(property, value, action);
    },
    [_setFilterValue],
  );
  const { data: source } = useSource({ id: sourceId });
  const severityField =
    source?.kind === SourceKind.Log ? source.severityTextExpression : undefined;
  const sourceTableConnection = tcFromSource(source);
  const { data: jsonColumns } = useJsonColumns(sourceTableConnection);
  const { data: columns } = useColumns({
    databaseName: chartConfig.from.databaseName,
    tableName: chartConfig.from.tableName,
    connectionId: chartConfig.connection,
  });
  // Conditionally backtick-quote facet keys that contain special characters and
  // match known column names, so they can be used in the ClickHouse query to get
  // key values.
  const knownColumns = useMemo(
    () => (columns ? new Set(columns.map(c => c.name)) : new Set<string>()),
    [columns],
  );

  const {
    toggleFilterPin,
    toggleFieldPin,
    isFilterPinned,
    isFieldPinned,
    getPinnedFields,
    pinnedFilters,
    sharedPins,
    toggleSharedFieldPin: toggleStoredSharedFieldPin,
    isSharedFieldPinned: isStoredSharedFieldPinned,
    toggleSharedFilterPin,
    isSharedFilterPinned,
    resetPersonalPins,
    resetSharedFilters,
    hasPersonalPins,
    hasSharedPins,
    rememberFields,
    personalPinsLoaded,
  } = usePinnedFilters(sourceId ?? null);

  // JSON fields can be saved as `json.path` but are listed as `toString(json.path)`.
  const storedSharedKey = useCallback(
    (key: string) =>
      [...sharedPins.fields, ...Object.keys(sharedPins.filters)].find(
        stored => normalizeJsonFacetKey(stored, jsonColumns ?? []) === key,
      ) ?? key,
    [sharedPins, jsonColumns],
  );
  const toggleSharedFieldPin = useCallback(
    (key: string) => toggleStoredSharedFieldPin(storedSharedKey(key)),
    [toggleStoredSharedFieldPin, storedSharedKey],
  );
  const isSharedFieldPinned = useCallback(
    (key: string) => isStoredSharedFieldPinned(storedSharedKey(key)),
    [isStoredSharedFieldPinned, storedSharedKey],
  );

  useEffect(() => {
    const activeFields = Object.entries(filterState)
      .filter(
        ([, filter]) =>
          filter.included.size > 0 ||
          filter.excluded.size > 0 ||
          filter.range != null,
      )
      .map(([field]) => field);
    rememberFields(activeFields);
  }, [filterState, rememberFields, personalPinsLoaded]);
  const [sharedFiltersVisiblePreference, setSharedFiltersVisible] =
    useLocalStorage('hdx-shared-filters-visible', true);
  const isSharedFiltersVisible =
    developerUI.sharedFilters && sharedFiltersVisiblePreference;
  const [showFilterCounts, setShowFilterCounts] = useLocalStorage(
    'hdx-show-filter-counts',
    true,
  );
  const [showLogCounts, setShowLogCounts] = useLocalStorage(
    'hdx-show-matching-log-counts',
    true,
  );
  const [isFiltersExpanded, setFiltersExpanded] = useLocalStorage(
    'hdx-filters-expanded',
    true,
  );
  const [isSharedFiltersExpanded, setSharedFiltersExpanded] = useLocalStorage(
    'hdx-shared-filters-expanded',
    true,
  );
  const [showAllValues, setShowAllValues] = useLocalStorage(
    'hdx-show-all-filter-values',
    false,
  );
  const { size, startResize } = useResizable(16, 'left');

  // Special case for live tail
  const [dateRange, setDateRange] = useState<[Date, Date]>(
    chartConfig.dateRange,
  );

  const { data: tableMetadata } = useTableMetadata(sourceTableConnection);

  const facetScope = JSON.stringify([
    sourceId,
    chartConfig.where,
    chartConfig.whereLanguage,
    chartConfig.filters,
  ]);
  const previousFacetScopeRef = useRef(facetScope);
  useEffect(() => {
    if (!isLive || previousFacetScopeRef.current !== facetScope) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDateRange(chartConfig.dateRange);
    }
    previousFacetScopeRef.current = facetScope;
  }, [chartConfig.dateRange, isLive, facetScope]);

  const refreshLiveFacetRange = useStableCallback(() => {
    if (document.visibilityState === 'visible')
      setDateRange(chartConfig.dateRange);
  });
  useEffect(() => {
    if (!isLive) return;
    const timer = setInterval(refreshLiveFacetRange, 30_000);
    return () => clearInterval(timer);
  }, [isLive, refreshLiveFacetRange]);

  const showRefreshButton = isLive && dateRange !== chartConfig.dateRange;

  const [groupExpansion, setGroupExpansion] = useState<Record<string, boolean>>(
    {},
  );
  const getGroupExpansion = useCallback(
    (key: string): GroupExpansionMemory => {
      const id = `${sourceId ?? ''}:${key}`;
      return {
        rememberedExpanded: groupExpansion[id],
        onExpandedChange: expanded =>
          setGroupExpansion(current => ({ ...current, [id]: expanded })),
      };
    },
    [groupExpansion, sourceId],
  );

  const [expandedFacetKeys, setExpandedFacetKeys] = useState<string[]>([]);
  const handleFacetExpand = useCallback((key: string) => {
    setExpandedFacetKeys(current => [
      key,
      ...current.filter(currentKey => currentKey !== key),
    ]);
  }, []);
  const {
    data: fetchFacetsData,
    isLoading: isFacetsLoading,
    isFetching: isFacetsFetching,
    error,
    loadMoreFacetsForKey,
    loadMoreLoadingKeys,
    extraFacetKeys,
    queriedFields,
  } = useFetchFacets({
    chartConfig,
    sourceId: sourceId ?? null,
    dateRange,
    mode: canManageShared && showAllValues ? 'all' : 'exact',
    filterState,
    expandedFacetKeys,
    enabled,
  });
  const facets = fetchFacetsData.keyValues;
  const availableFacetKeys = fetchFacetsData.facetKeys;
  useEffect(() => {
    if (queriedFields?.length) rememberFields(queriedFields);
  }, [queriedFields, rememberFields, personalPinsLoaded]);

  useEffect(() => {
    if (error) {
      notifications.show({
        color: 'red',
        title: error?.name,
        message: error?.message,
        autoClose: 5000,
      });
    }
  }, [error]);

  // Merge pinned filter values into the queried facets, so that pinned values are always available
  const facetsWithPinnedValues = useMemo(() => {
    const facetsMap = new Map((facets ?? []).map(f => [f.key, f.value]));
    const matchingKeys = new Set(
      [
        ...(availableFacetKeys ?? []),
        ...Object.keys(filterState),
        ...(queriedFields ?? []),
        ...[...facetsMap]
          .filter(([, values]) => values.length > 0)
          .map(([key]) => key),
      ].map(key => normalizeJsonFacetKey(key, jsonColumns ?? [])),
    );
    const mergedKeys = new Set<string>(
      [
        ...facetsMap.keys(),
        ...availableFacetKeys,
        ...Object.keys(pinnedFilters),
        ...getPinnedFields(),
      ].filter(
        key =>
          source?.kind !== 'log' ||
          (canManageShared && showAllValues) ||
          matchingKeys.has(normalizeJsonFacetKey(key, jsonColumns ?? [])),
      ),
    );

    return Array.from(mergedKeys).map(key => {
      const queriedValues = facetsMap.get(key);
      const pinnedValues = pinnedFilters[key];
      const mergedValues = new Set<string | boolean>([
        ...(queriedValues ?? []),
        ...(pinnedValues ?? []),
      ]);

      return { key, value: Array.from(mergedValues) };
    });
  }, [
    facets,
    availableFacetKeys,
    pinnedFilters,
    getPinnedFields,
    filterState,
    queriedFields,
    jsonColumns,
    source?.kind,
    canManageShared,
    showAllValues,
  ]);

  const normalizedFacetsWithPinnedValues = useMemo(
    () => mergeJsonFacets(facetsWithPinnedValues, jsonColumns ?? []),
    [facetsWithPinnedValues, jsonColumns],
  );

  // Build the set of team-pinned fields for the Shared Filters section,
  // so we can avoid duplicating them in the regular Filters list below.
  const sharedFilterKeys = useMemo(() => {
    if (!isSharedFiltersVisible) {
      return new Set<string>();
    }
    return new Set(
      [...sharedPins.fields, ...Object.keys(sharedPins.filters)].map(key =>
        normalizeJsonFacetKey(key, jsonColumns ?? []),
      ),
    );
  }, [isSharedFiltersVisible, sharedPins, jsonColumns]);

  // Build the facet list for the Shared Filters section.
  // For each team-pinned field: merge pinned values with dynamic facet values.
  const sharedFacets = useMemo(() => {
    if (sharedFilterKeys.size === 0) return [];

    const facetMap = new Map(
      normalizedFacetsWithPinnedValues.map(f => [f.key, f.value]),
    );

    return Array.from(sharedFilterKeys).map(key => {
      const teamVals =
        Object.entries(sharedPins.filters).find(
          ([teamKey]) =>
            normalizeJsonFacetKey(teamKey, jsonColumns ?? []) === key,
        )?.[1] ?? [];
      const dynamicValues = facetMap.get(key) ?? [];

      let merged: (string | boolean)[];
      if (teamVals.length > 0) {
        merged = [...teamVals];
        for (const v of dynamicValues) {
          if (!merged.some(existing => existing === v)) {
            merged.push(v);
          }
        }
      } else {
        // Field-only pin — show dynamic values
        merged = [...dynamicValues];
      }

      return { key, value: merged };
    });
  }, [
    sharedFilterKeys,
    normalizedFacetsWithPinnedValues,
    sharedPins,
    jsonColumns,
  ]);

  const shownFacets = useMemo(() => {
    const _facets: { key: string; value: (string | boolean)[] }[] = [];
    for (const facet of normalizedFacetsWithPinnedValues) {
      // Skip fields already shown in the Shared Filters section
      if (sharedFilterKeys.has(facet.key)) {
        continue;
      }

      _facets.push(facet);
    }
    // get remaining filterState that are not in _facets
    const remainingFilterState = Object.keys(filterState).filter(rawKey => {
      const key = normalizeJsonFacetKey(rawKey, jsonColumns ?? []);
      return (
        !_facets.some(facet => facet.key === key) && !sharedFilterKeys.has(key)
      );
    });
    for (const rawKey of remainingFilterState) {
      const key = normalizeJsonFacetKey(rawKey, jsonColumns ?? []);
      _facets.push({
        key,
        value: Array.from(filterState[rawKey].included),
      });
    }

    // prioritize facets that are primary keys
    _facets.sort((a, b) => {
      const aIsPk = isFieldPrimary(tableMetadata, a.key);
      const bIsPk = isFieldPrimary(tableMetadata, b.key);
      return aIsPk && !bIsPk ? -1 : bIsPk && !aIsPk ? 1 : 0;
    });

    // Severity explains the timeline's colors, so it leads the fields.
    _facets.sort(
      (a, b) =>
        Number(b.key === severityField) - Number(a.key === severityField),
    );

    // prioritize facets that are pinned (either personal or shared)
    _facets.sort((a, b) => {
      const aPinned = isFieldPinned(a.key) || isSharedFieldPinned(a.key);
      const bPinned = isFieldPinned(b.key) || isSharedFieldPinned(b.key);
      return aPinned && !bPinned ? -1 : bPinned && !aPinned ? 1 : 0;
    });

    // among pinned, prioritize shared over personal
    _facets.sort((a, b) => {
      const aShared = isSharedFieldPinned(a.key);
      const bShared = isSharedFieldPinned(b.key);
      return aShared && !bShared ? -1 : bShared && !aShared ? 1 : 0;
    });

    // prioritize facets that have checked items
    _facets.sort((a, b) => {
      const aChecked = filterState?.[a.key]?.included.size > 0;
      const bChecked = filterState?.[b.key]?.included.size > 0;
      return aChecked && !bChecked ? -1 : bChecked && !aChecked ? 1 : 0;
    });

    // prioritize facets that have a range
    _facets.sort((a, b) => {
      const aRange = filterState?.[a.key]?.range;
      const bRange = filterState?.[b.key]?.range;
      if (aRange && !bRange) return -1;
      if (!aRange && bRange) return 1;
      return 0;
    });

    return filterSearch
      ? _facets.filter(facet =>
          facet.key.toLowerCase().includes(filterSearch.toLowerCase()),
        )
      : _facets;
  }, [
    normalizedFacetsWithPinnedValues,
    severityField,
    filterState,
    tableMetadata,
    isFieldPinned,
    isSharedFieldPinned,
    jsonColumns,
    sharedFilterKeys,
    filterSearch,
  ]);

  // Check if shared facets have active selections
  const showSharedClearButton = useMemo(
    () =>
      sharedFacets.some(facet => {
        const f = filterState[facet.key];
        return (
          f && (f.included.size > 0 || f.excluded.size > 0 || f.range != null)
        );
      }),
    [sharedFacets, filterState],
  );

  // Check if non-shared facets have active selections
  const showFiltersClearButton = useMemo(
    () =>
      shownFacets.some(facet => {
        const f = filterState[facet.key];
        return (
          f && (f.included.size > 0 || f.excluded.size > 0 || f.range != null)
        );
      }),
    [shownFacets, filterState],
  );

  const clearSharedSelections = useCallback(() => {
    for (const facet of sharedFacets) {
      clearFilter(facet.key);
    }
  }, [sharedFacets, clearFilter]);

  const clearRegularSelections = useCallback(() => {
    for (const facet of shownFacets) {
      clearFilter(facet.key);
    }
  }, [shownFacets, clearFilter]);

  const parentSpanIdExpr =
    source?.kind === SourceKind.Trace
      ? source.parentSpanIdExpression
      : undefined;

  const setRootSpansOnly = useCallback(
    (rootSpansOnly: boolean) => {
      if (!parentSpanIdExpr) return;

      if (rootSpansOnly) {
        if (columns?.some(col => col.name === IS_ROOT_SPAN_COLUMN_NAME)) {
          setFilterValue(IS_ROOT_SPAN_COLUMN_NAME, true, 'only');
        } else {
          setFilterValue(parentSpanIdExpr, '', 'only');
        }
      } else {
        clearFilter(parentSpanIdExpr);
        clearFilter(IS_ROOT_SPAN_COLUMN_NAME);
      }
    },
    [setFilterValue, clearFilter, parentSpanIdExpr, columns],
  );

  const isRootSpansOnly = useMemo(() => {
    if (!parentSpanIdExpr || source?.kind !== SourceKind.Trace) return false;

    const parentSpanIdFilter = filterState?.[parentSpanIdExpr];
    const isRootSpanFilter = filterState?.[IS_ROOT_SPAN_COLUMN_NAME];
    return (
      (parentSpanIdFilter?.included.size === 1 &&
        parentSpanIdFilter?.included.has('')) ||
      (isRootSpanFilter?.included.size === 1 &&
        isRootSpanFilter?.included.has(true))
    );
  }, [filterState, source, parentSpanIdExpr]);

  /**
   * Renders a list of facets as FilterGroup and NestedFilterGroup components.
   * Used for both the Shared Filters section and the regular Filters section.
   */
  const renderFacetList = useCallback(
    (
      facets: { key: string; value: (string | boolean)[] }[],
      options?: { keyPrefix?: string; isDefaultExpanded?: boolean },
    ) => {
      const { keyPrefix = '', isDefaultExpanded: forceExpanded } =
        options ?? {};
      const matchingFacets = visibleFieldSearch.trim()
        ? facets.filter(facet =>
            cleanedFacetName(facet.key)
              .toLowerCase()
              .includes(visibleFieldSearch.trim().toLowerCase()),
          )
        : facets;
      const { grouped, nonGrouped } = groupFacetsByBaseName(matchingFacets);
      if (visibleFieldSearch.trim() && matchingFacets.length === 0) {
        return (
          <Text size="xs" c="dimmed">
            No matching fields in this section
          </Text>
        );
      }

      const makeValuePins = (key: string): ValuePinHandlers => ({
        onPinClick: (value: string | boolean) => toggleFilterPin(key, value),
        isPinned: (value: string | boolean) => isFilterPinned(key, value),
        onSharedPinClick: (value: string | boolean) =>
          toggleSharedFilterPin(key, value),
        isSharedPinned: (value: string | boolean) =>
          isSharedFilterPinned(key, value),
      });

      const makeFieldPins = (key: string): FieldPinHandlers => ({
        onFieldPinClick: () => toggleFieldPin(key),
        isFieldPinned: isFieldPinned(key),
        onToggleSharedFieldPin: () => toggleSharedFieldPin(key),
        isSharedFieldPinned: isSharedFieldPinned(key),
      });

      const renderField = (facet: (typeof nonGrouped)[number]) => {
        const facetSqlKey = toQuotedClickHouseKeyExpression(
          facet.key,
          knownColumns,
        );
        return (
          <FilterGroup
            key={`${keyPrefix}${facet.key}`}
            {...getGroupExpansion(`${keyPrefix}${facet.key}`)}
            summarySourceId={
              source?.kind === SourceKind.Log ? sourceId : undefined
            }
            data-testid={`${keyPrefix}filter-group-${facet.key}`}
            name={cleanedFacetName(facet.key)}
            distributionKey={facetSqlKey}
            isSeverityField={facet.key === severityField}
            showFilterCounts={showFilterCounts}
            showLogCounts={showLogCounts}
            queryEnabled={enabled}
            options={facet.value.map(value => ({
              value,
              label: value.toString(),
            }))}
            optionsLoading={
              isFacetsLoading ||
              (isFacetsFetching &&
                expandedFacetKeys[0] === facet.key &&
                facet.value.length === 0)
            }
            selectedValues={
              getFilterStateEntry(filterState, facet.key) ?? {
                included: new Set(),
                excluded: new Set(),
              }
            }
            onChange={value => setFilterValue(facet.key, value)}
            onClearClick={() => clearFilter(facet.key)}
            onOnlyClick={value => setFilterValue(facet.key, value, 'only')}
            onExcludeClick={value =>
              setFilterValue(facet.key, value, 'exclude')
            }
            valuePins={makeValuePins(facet.key)}
            fieldPins={makeFieldPins(facet.key)}
            onColumnToggle={
              onColumnToggle ? () => onColumnToggle(facetSqlKey) : undefined
            }
            isColumnDisplayed={displayedColumns?.includes(facetSqlKey)}
            onLoadMore={loadMoreFacetsForKey}
            onExpand={() => handleFacetExpand(facet.key)}
            loadMoreLoading={loadMoreLoadingKeys.has(facet.key)}
            hasLoadedMore={extraFacetKeys.has(facet.key)}
            isDefaultExpanded={(() => {
              const entry = getFilterStateEntry(filterState, facet.key);
              return (
                forceExpanded ??
                (isFieldPrimary(tableMetadata, facet.key) ||
                  facet.key === severityField ||
                  isFieldPinned(facet.key) ||
                  isSharedFieldPinned(facet.key) ||
                  (entry != null &&
                    (entry.included.size > 0 ||
                      entry.excluded.size > 0 ||
                      entry.range != null)))
              );
            })()}
            chartConfig={chartConfig}
            isLive={isLive}
            onRangeChange={range => setFilterRange(facet.key, range)}
          />
        );
      };

      return (
        <>
          {nonGrouped
            .filter(facet => facet.key === severityField)
            .map(renderField)}
          {grouped.map(group => (
            <NestedFilterGroup
              key={`${keyPrefix}${group.key}`}
              {...getGroupExpansion(`${keyPrefix}${group.key}`)}
              getChildExpansion={key =>
                getGroupExpansion(`${keyPrefix}${group.key}/${key}`)
              }
              data-testid={`${keyPrefix}nested-filter-group-${group.key}`}
              name={group.key}
              // sqlKey is the canonical (quoted/bracket) SQL form used wherever
              // the key becomes raw SQL (distribution query, "Add column"
              // SELECT); child.key stays clean for the UI.
              childFilters={group.children.map(child => ({
                ...child,
                sqlKey: toQuotedClickHouseKeyExpression(
                  child.key,
                  knownColumns,
                ),
              }))}
              selectedValues={group.children.reduce((acc, child) => {
                acc[child.key] = getFilterStateEntry(
                  filterState,
                  child.key,
                ) ?? {
                  included: new Set(),
                  excluded: new Set(),
                };
                return acc;
              }, {} as FilterState)}
              onChange={(key, value) => setFilterValue(key, value)}
              onClearClick={key => clearFilter(key)}
              onOnlyClick={(key, value) => setFilterValue(key, value, 'only')}
              onExcludeClick={(key, value) =>
                setFilterValue(key, value, 'exclude')
              }
              onPinClick={(key, value) => toggleFilterPin(key, value)}
              isPinned={(key, value) => isFilterPinned(key, value)}
              onSharedPinClick={(key, value) =>
                toggleSharedFilterPin(key, value)
              }
              isSharedPinned={(key, value) => isSharedFilterPinned(key, value)}
              onFieldPinClick={key => toggleFieldPin(key)}
              isFieldPinned={key => isFieldPinned(key)}
              onToggleSharedFieldPin={key => toggleSharedFieldPin(key)}
              isSharedFieldPinned={key => isSharedFieldPinned(key)}
              showFilterCounts={showFilterCounts}
              showLogCounts={showLogCounts}
              queryEnabled={enabled}
              onColumnToggle={onColumnToggle}
              displayedColumns={displayedColumns}
              onLoadMore={loadMoreFacetsForKey}
              onFieldExpand={handleFacetExpand}
              loadingFieldKey={
                isFacetsFetching ? expandedFacetKeys[0] : undefined
              }
              loadMoreLoading={group.children.reduce(
                (acc, child) => {
                  acc[child.key] = loadMoreLoadingKeys.has(child.key);
                  return acc;
                },
                {} as Record<string, boolean>,
              )}
              hasLoadedMore={group.children.reduce(
                (acc, child) => {
                  acc[child.key] = extraFacetKeys.has(child.key);
                  return acc;
                },
                {} as Record<string, boolean>,
              )}
              isDefaultExpanded={
                forceExpanded ??
                group.children.some(child => {
                  const entry = getFilterStateEntry(filterState, child.key);
                  return (
                    (entry &&
                      (entry.included.size > 0 || entry.excluded.size > 0)) ||
                    isFieldPinned(child.key) ||
                    isSharedFieldPinned(child.key)
                  );
                })
              }
              chartConfig={chartConfig}
              isLive={isLive}
            />
          ))}
          {nonGrouped
            .filter(facet => facet.key !== severityField)
            .map(renderField)}
        </>
      );
    },
    [
      filterState,
      setFilterValue,
      clearFilter,
      toggleFilterPin,
      isFilterPinned,
      toggleSharedFilterPin,
      isSharedFilterPinned,
      toggleFieldPin,
      isFieldPinned,
      toggleSharedFieldPin,
      isSharedFieldPinned,
      onColumnToggle,
      displayedColumns,
      loadMoreFacetsForKey,
      handleFacetExpand,
      getGroupExpansion,
      loadMoreLoadingKeys,
      showFilterCounts,
      showLogCounts,
      enabled,
      isFacetsLoading,
      isFacetsFetching,
      expandedFacetKeys,
      chartConfig,
      isLive,
      setFilterRange,
      tableMetadata,
      knownColumns,
      extraFacetKeys,
      visibleFieldSearch,
      severityField,
      source?.kind,
      sourceId,
    ],
  );

  return (
    <Box
      className={classes.filtersPanel}
      style={{ width: `${size}%` }}
      onKeyDownCapture={handleFilterKeyDown}
    >
      <div className={resizeStyles.resizeHandle} onMouseDown={startResize} />
      <ScrollArea
        h="100%"
        scrollbarSize={4}
        scrollbars="y"
        style={{
          display: 'block',
          width: '100%',
          overflow: 'hidden',
        }}
      >
        <Stack gap="sm" p="xs">
          <Flex align="center" justify="space-between">
            <Text size="xxs" c="dimmed" fw="bold">
              {developerUI.analysisMode ? 'Analysis mode' : 'Search options'}
            </Text>
            <Group gap={0}>
              {showRefreshButton && (
                <TextButton
                  label={
                    <IconRefresh
                      size={14}
                      onClick={() => setDateRange(chartConfig.dateRange)}
                    />
                  }
                />
              )}
              <FilterSettingsPanel
                isSharedFiltersVisible={isSharedFiltersVisible}
                onSharedFiltersVisibilityChange={setSharedFiltersVisible}
                showFilterCounts={showFilterCounts}
                showLogCounts={showLogCounts}
                onShowLogCountsChange={setShowLogCounts}
                onShowFilterCountsChange={setShowFilterCounts}
                hasPersonalPins={hasPersonalPins}
                onResetPersonalPins={resetPersonalPins}
                hasSharedPins={canManageShared && hasSharedPins}
                onResetSharedFilters={resetSharedFilters}
                showAllValues={canManageShared && showAllValues}
                onShowAllValuesChange={
                  canManageShared ? setShowAllValues : undefined
                }
              />
              {onCollapse && (
                <Tooltip label="Hide filters" position="bottom">
                  <ActionIcon
                    variant="subtle"
                    size="xs"
                    onClick={onCollapse}
                    aria-label="Hide filters"
                  >
                    <IconArrowBarToLeft size={14} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
          </Flex>
          <TextInput
            size="xs"
            aria-label="Search visible fields"
            placeholder="Search visible fields"
            leftSection={<IconSearch size={14} />}
            value={visibleFieldSearch}
            onChange={event => setVisibleFieldSearch(event.currentTarget.value)}
            rightSection={
              visibleFieldSearch ? (
                <ActionIcon
                  variant="subtle"
                  size="xs"
                  aria-label="Clear field search"
                  onClick={() => setVisibleFieldSearch('')}
                >
                  <IconX size={12} />
                </ActionIcon>
              ) : undefined
            }
          />
          {source?.kind === 'log' && !(canManageShared && showAllValues) && (
            <Text size="xs" c="dimmed">
              Fields from a bounded sample of matching logs. Expand a field to
              load its values.
            </Text>
          )}
          {developerUI.analysisMode && (
            <Tabs
              value={analysisMode}
              onChange={value =>
                setAnalysisMode(value as 'results' | 'delta' | 'pattern')
              }
              orientation="vertical"
              w="100%"
              placement="right"
            >
              <Tabs.List w="100%">
                <Tabs.Tab value="results" size="xs" h="24px">
                  <Text size="xs">Results Table</Text>
                </Tabs.Tab>
                {showDelta && (
                  <Tabs.Tab value="delta" size="xs" h="24px">
                    <Text size="xs">Event Deltas</Text>
                  </Tabs.Tab>
                )}
                {!IS_CLICKHOUSE_BUILD && (
                  <Tabs.Tab value="pattern" size="xs" h="24px">
                    <Text size="xs">Event Patterns</Text>
                  </Tabs.Tab>
                )}
              </Tabs.List>
            </Tabs>
          )}

          {isSharedFiltersVisible && (
            <SharedFiltersSection
              hasSharedFacets={sharedFacets.length > 0}
              opened={isSharedFiltersExpanded}
              onToggle={() =>
                setSharedFiltersExpanded(!isSharedFiltersExpanded)
              }
              showClearButton={showSharedClearButton}
              onClearSelections={clearSharedSelections}
            >
              {renderFacetList(sharedFacets, {
                keyPrefix: 'shared-',
                isDefaultExpanded: true,
              })}
            </SharedFiltersSection>
          )}

          {/* Divider between shared and regular filters */}
          {isSharedFiltersVisible && sharedFacets.length > 0 && (
            <Divider color="dark.4" />
          )}

          {/* Collapsible "Filters" section */}
          {developerUI.filters && (
            <Stack gap="xs">
              <Flex align="center" justify="space-between">
                <UnstyledButton
                  onClick={() => setFiltersExpanded(!isFiltersExpanded)}
                  style={{ flex: 1 }}
                >
                  <Text
                    size="xxs"
                    c="dimmed"
                    fw="bold"
                    className={isFacetsFetching ? 'effect-pulse' : ''}
                  >
                    Filters {isFacetsFetching && '···'}
                  </Text>
                </UnstyledButton>
                <Group gap={0} wrap="nowrap">
                  {showFiltersClearButton && (
                    <Tooltip
                      label="Clear Filters"
                      position="top"
                      withArrow
                      fz="xxs"
                      color="gray"
                    >
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        size="xs"
                        onClick={clearRegularSelections}
                        aria-label="Clear Filters"
                      >
                        <IconFilterOff size={14} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  <UnstyledButton
                    onClick={() => setFiltersExpanded(!isFiltersExpanded)}
                  >
                    <IconChevronDown
                      size={14}
                      color="var(--mantine-color-gray-6)"
                      style={{
                        transition: 'transform 0.2s ease-in-out',
                        transform: isFiltersExpanded
                          ? 'rotate(0deg)'
                          : 'rotate(-90deg)',
                      }}
                    />
                  </UnstyledButton>
                </Group>
              </Flex>
              <Collapse expanded={isFiltersExpanded}>
                <Stack gap="sm">
                  {analysisMode === 'results' && developerUI.denoise && (
                    <Checkbox
                      size={13 as any}
                      checked={denoiseResults}
                      ms="6px"
                      label={
                        <Tooltip
                          openDelay={200}
                          color="gray"
                          position="right"
                          withArrow
                          label="Denoise results will visually remove events matching common event patterns from the results table."
                        >
                          <Text size="xs" mt="-2px" component="div">
                            <Group gap={2}>
                              <IconShadow
                                size={14}
                                style={{
                                  display: 'inline',
                                  verticalAlign: 'middle',
                                }}
                              />
                              Denoise Results
                            </Group>
                          </Text>
                        </Tooltip>
                      }
                      onChange={() => setDenoiseResults(!denoiseResults)}
                    />
                  )}

                  {source?.kind === SourceKind.Trace &&
                    source.parentSpanIdExpression && (
                      <Checkbox
                        size={13 as any}
                        checked={isRootSpansOnly}
                        ms="6px"
                        label={
                          <Tooltip
                            openDelay={200}
                            color="gray"
                            position="right"
                            withArrow
                            label="Only show root spans (spans with no parent span)."
                          >
                            <Text size="xs" mt="-2px" component="div">
                              <Group gap={2}>
                                <IconSitemap
                                  size={14}
                                  style={{
                                    display: 'inline',
                                    verticalAlign: 'middle',
                                  }}
                                />
                                Root Spans Only
                              </Group>
                            </Text>
                          </Tooltip>
                        }
                        onChange={event =>
                          setRootSpansOnly(event.target.checked)
                        }
                      />
                    )}

                  {!enabled || isFacetsLoading
                    ? shownFacets.length === 0 && (
                        <FilterSkeleton rows={8} label="Loading fields" />
                      )
                    : shownFacets.length === 0 && (
                        <Text size="xxs">No filters available</Text>
                      )}
                  {/* Show facets even when loading to ensure pinned filters are visible while loading */}
                  <TextInput
                    size="xs"
                    aria-label="Find a filter"
                    placeholder="Find a filter"
                    value={filterSearch}
                    onChange={event =>
                      setFilterSearch(event.currentTarget.value)
                    }
                  />
                  {renderFacetList(shownFacets)}
                </Stack>
              </Collapse>
            </Stack>
          )}
        </Stack>
      </ScrollArea>
    </Box>
  );
};

function isFieldPrimary(tableMetadata: TableMetadata | undefined, key: string) {
  return tableMetadata?.primary_key?.includes(key);
}
export const DBSearchPageFilters = memo(DBSearchPageFiltersComponent);
