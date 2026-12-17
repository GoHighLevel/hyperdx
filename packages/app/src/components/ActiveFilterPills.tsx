import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BuilderChartConfigWithDateRange,
  ToolbarSearchTerm,
} from '@hyperdx/common-utils/dist/types';
import {
  ActionIcon,
  Autocomplete,
  Button,
  Flex,
  FlexProps,
  Popover,
  Select,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconCheck,
  IconCopy,
  IconFilter,
  IconFilterX,
  IconPinned,
  IconPlus,
  IconX,
} from '@tabler/icons-react';

import { useGetKeyValues } from '@/hooks/useMetadata';
import type { FilterStateHook } from '@/searchFilters';
import { useFormatTime } from '@/useFormatTime';
import {
  CLIPBOARD_ERROR_MESSAGE,
  copyTextToClipboard,
} from '@/utils/clipboard';

import type { SearchFilterPin } from './searchFilterPins';
import { sameToolbarSearchTerm, toolbarSearchField } from './toolbarSearchTerm';

const MAX_VISIBLE_PILLS = 8;
// Cap the value list fetched for the in-pill value picker.
const VALUE_EDIT_LIMIT = 50;

// Stable identity so a caller that omits the prop doesn't invalidate the
// flattenFilters useMemo on every render.
const EMPTY_DATE_TIME_COLUMNS: ReadonlyMap<string, string> = new Map();

type FormatTime = ReturnType<typeof useFormatTime>;

type PillItem = {
  field: string;
  value: string;
  type: 'included' | 'excluded' | 'range';
  rawValue?: string | boolean;
  // Display-only label for the pill (e.g. a DateTime value formatted to the
  // user's locale/timezone). The raw `value`/`rawValue` are kept intact for
  // SQL generation, value editing, copy, and the URL round-trip.
  displayValue?: string;
  paused?: boolean;
  pin?: SearchFilterPin;
  outsideSearch?: boolean;
  term?: ToolbarSearchTerm;
};

function sameValue(a: PillItem, b: PillItem) {
  if (a.term || b.term)
    return !!(a.term && b.term && sameToolbarSearchTerm(a.term, b.term));
  return a.field === b.field && a.type === b.type && a.rawValue === b.rawValue;
}

function samePin(a: SearchFilterPin, b: SearchFilterPin) {
  return (
    sameValue(pinPill(a), pinPill(b)) &&
    a.value === b.value &&
    a.excluded === b.excluded &&
    a.columnType === b.columnType
  );
}

function termPill(term: ToolbarSearchTerm): PillItem {
  return {
    field: toolbarSearchField(term),
    value: term.value,
    rawValue: term.value,
    type:
      term.operator === 'exclude' || term.operator === 'notContains'
        ? 'excluded'
        : 'included',
    term,
  };
}

function pinPill(pin: SearchFilterPin): PillItem {
  return {
    ...(pin.term
      ? termPill(pin.term)
      : {
          field: pin.field,
          value: String(pin.value),
          rawValue: pin.value,
          type: pin.excluded ? 'excluded' : 'included',
        }),
    paused: pin.paused,
    pin,
  };
}

function flattenFilters(
  filters: FilterStateHook['filters'],
  {
    dateTimeColumns,
    formatTime,
  }: { dateTimeColumns: ReadonlyMap<string, string>; formatTime: FormatTime },
): PillItem[] {
  const pills: PillItem[] = [];

  const formatDisplayValue = (field: string, val: string | boolean) =>
    dateTimeColumns.has(field) && typeof val === 'string'
      ? formatTime(val, { format: 'withMs' })
      : undefined;

  for (const [field, state] of Object.entries(filters)) {
    for (const val of state.included) {
      pills.push({
        field,
        value: String(val),
        type: 'included',
        rawValue: val,
        displayValue: formatDisplayValue(field, val),
      });
    }
    for (const val of state.excluded) {
      pills.push({
        field,
        value: String(val),
        type: 'excluded',
        rawValue: val,
        displayValue: formatDisplayValue(field, val),
      });
    }
    if (state.range != null) {
      pills.push({
        field,
        value: `${state.range.min} – ${state.range.max}`,
        type: 'range',
      });
    }
  }
  return pills;
}

const pillStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '1px 6px',
  borderRadius: 3,
  fontSize: 11,
  lineHeight: '18px',
  cursor: 'default',
  whiteSpace: 'nowrap' as const,
  maxWidth: 'min(540px, 100%)',
  overflow: 'hidden',
};

function FilterPill({
  pill,
  isInvalid,
  invalidReason,
  chartConfig,
  onRemove,
  onTogglePolarity,
  onReplaceValue,
  onTogglePause,
  onTogglePin,
}: {
  pill: PillItem;
  isInvalid?: boolean;
  invalidReason?: string;
  chartConfig: BuilderChartConfigWithDateRange;
  onRemove: () => void;
  onTogglePolarity: () => void;
  onReplaceValue: (value: string) => void;
  onTogglePause: () => void;
  onTogglePin?: () => void;
}) {
  const isExcluded = pill.type === 'excluded';
  const operator =
    pill.term?.operator === 'contains'
      ? ' contains '
      : pill.term?.operator === 'notContains'
        ? ' does not contain '
        : isExcluded
          ? ' != '
          : pill.type === 'range'
            ? ': '
            : ' = ';

  // A range pill has no single value to copy or flip, and an unapplied filter
  // (column missing on the active source) can only be removed. Both keep the
  // plain remove-only pill; only included/excluded pills open the action menu.
  const isEditable = pill.type !== 'range' && !isInvalid;
  const polarityLabel =
    pill.term?.operator === 'contains'
      ? 'Does not contain'
      : pill.term?.operator === 'notContains'
        ? 'Contains'
        : isExcluded
          ? 'Include'
          : 'Exclude';

  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  // Draft of the value being typed in the picker. Free text is allowed (the
  // field may not have this value in the sampled data yet), so we track what
  // the user types and only commit it on submit/blur. It starts empty (the
  // current value shows as a placeholder) so the full suggestion list is
  // visible on open instead of being filtered down to just the current value.
  const [draftValue, setDraftValue] = useState('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    return () => clearTimeout(copyTimerRef.current);
  }, []);

  // Reset the draft each time the menu opens so reopening on a different
  // pill (or after a replace) starts from a clean, unfiltered list.
  useEffect(() => {
    setDraftValue('');
  }, [pill.value, opened]);

  // The picker lists values to switch this pill to, so it must not be scoped
  // by the active query or by the pill's own filter. Reusing chartConfig
  // verbatim only ever returns values already matching the current filters, so
  // an included pill would list just its own value. Clear where + filters to
  // list all of the field's values in range, like the sidebar facet list's
  // default "Show All Values" behavior.
  const valueChartConfig = useMemo(
    () => ({ ...chartConfig, where: '', filters: [] }),
    [chartConfig],
  );

  // Fetch the field's values for the in-pill value picker, only while the
  // menu is open (and never for range / not-applied pills).
  const { data: keyValues, isFetching: isFetchingValues } = useGetKeyValues(
    {
      chartConfig: valueChartConfig,
      keys: [pill.field],
      limit: VALUE_EDIT_LIMIT,
    },
    { enabled: opened && isEditable && !pill.term },
  );
  const valueOptions = useMemo(
    () => Array.from(new Set([pill.value, ...(keyValues?.[0]?.value ?? [])])),
    [keyValues, pill.value],
  );

  const label = pill.displayValue ?? pill.value;
  const tooltipLabel = isInvalid
    ? (invalidReason ??
      `Filter not applied: "${pill.field}" isn't a column on the current source. It will reapply if you switch back.`)
    : `${pill.field}${operator}${label}`;

  const showDangerAccent = isExcluded && !isInvalid && !pill.paused;

  // Commit the typed/picked value, but only when it actually differs from the
  // current one (avoids a redundant query on blur with no change).
  const commitValue = (value: string) => {
    const trimmed = value.trim();
    if (trimmed && trimmed !== pill.value) {
      onReplaceValue(trimmed);
    }
    setOpened(false);
  };

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(pill.value);
    if (!ok) {
      notifications.show({ color: 'red', message: CLIPBOARD_ERROR_MESSAGE });
      return;
    }
    setCopied(true);
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
  };

  const pillWithTooltip = (
    <Tooltip
      label={tooltipLabel}
      openDelay={300}
      multiline
      maw={280}
      disabled={isEditable && opened}
    >
      <span
        data-testid={`active-filter-pill-${pill.field}`}
        data-invalid={isInvalid ? 'true' : undefined}
        data-paused={pill.paused || undefined}
        onClick={isEditable ? () => setOpened(o => !o) : undefined}
        style={{
          ...pillStyle,
          cursor: isEditable ? 'pointer' : 'default',
          backgroundColor: isInvalid
            ? 'transparent'
            : isExcluded
              ? 'var(--mantine-color-red-light)'
              : 'var(--color-bg-hover)',
          border: isInvalid
            ? '1px dashed var(--color-border-emphasis)'
            : '1px solid transparent',
          opacity: isInvalid || pill.paused ? 0.75 : 1,
        }}
      >
        <UnstyledButton
          component={isEditable ? 'button' : 'span'}
          type={isEditable ? 'button' : undefined}
          aria-expanded={isEditable ? opened : undefined}
          style={{ display: 'flex', gap: 4, alignItems: 'center', minWidth: 0 }}
        >
          {pill.pin && (
            <IconPinned
              size={12}
              aria-label="Pinned"
              style={{ flexShrink: 0 }}
            />
          )}
          <Text
            span
            size="xxs"
            c="dimmed"
            fw={500}
            truncate
            style={{ maxWidth: 100, flexShrink: 0 }}
          >
            {pill.field}
          </Text>
          <Text
            span
            size="xxs"
            c={showDangerAccent ? 'red' : 'dimmed'}
            style={{ flexShrink: 0 }}
          >
            {operator}
          </Text>
          <Text
            span
            size="xxs"
            fw={500}
            truncate
            td={isInvalid || pill.paused ? 'line-through' : undefined}
          >
            {label}
          </Text>
          {pill.paused && (
            <Text span size="xxs" c="dimmed">
              Paused
            </Text>
          )}
        </UnstyledButton>
        <ActionIcon
          size={14}
          variant="subtle"
          color="gray"
          onClick={e => {
            // Keep the one-click remove without also toggling the action menu.
            e.stopPropagation();
            onRemove();
          }}
          style={{
            flexShrink: 0,
            marginLeft: 2,
            color: showDangerAccent
              ? 'var(--mantine-color-red-light-color)'
              : undefined,
          }}
          aria-label="Remove filter"
        >
          <IconX size={9} />
        </ActionIcon>
      </span>
    </Tooltip>
  );

  if (!isEditable) {
    return pillWithTooltip;
  }

  return (
    <Popover
      position="bottom-start"
      withArrow
      shadow="md"
      radius="sm"
      opened={opened}
      onChange={setOpened}
    >
      <Popover.Target>{pillWithTooltip}</Popover.Target>
      <Popover.Dropdown p={6}>
        <Autocomplete
          size="xs"
          w={220}
          mb={6}
          data={valueOptions}
          value={draftValue}
          onChange={setDraftValue}
          // Picking a suggestion commits immediately.
          onOptionSubmit={commitValue}
          onKeyDown={e => {
            if (e.key !== 'Enter') {
              return;
            }
            // If the user is keyboard-navigating the dropdown, an option is
            // highlighted (Mantine marks it with [data-combobox-selected]).
            // Let the combobox handle Enter natively so it submits that option
            // via onOptionSubmit. Only commit free text when no option is
            // highlighted, so a typed value not in the list still applies.
            // Scope the lookup to this input's own listbox (via aria-controls)
            // rather than the whole document, so another open combobox on the
            // page can't make us swallow Enter here.
            const listId = e.currentTarget.getAttribute('aria-controls');
            const list = listId ? document.getElementById(listId) : null;
            const hasHighlightedOption = !!list?.querySelector(
              '[data-combobox-selected]',
            );
            if (!hasHighlightedOption) {
              e.preventDefault();
              commitValue(draftValue);
            }
          }}
          comboboxProps={{ withinPortal: false }}
          placeholder={isFetchingValues ? 'Loading values...' : pill.value}
          aria-label="Change filter value"
        />
        <Flex gap={4} align="center" wrap="wrap">
          <Button
            type="button"
            size="compact-xs"
            variant="subtle"
            onClick={() => {
              onTogglePause();
              setOpened(false);
            }}
          >
            {pill.paused ? 'Resume filter' : 'Pause filter'}
          </Button>
          {onTogglePin && (
            <Button
              type="button"
              size="compact-xs"
              variant="subtle"
              onClick={() => {
                onTogglePin();
                setOpened(false);
              }}
            >
              {pill.pin ? 'Unpin filter' : 'Pin across searches'}
            </Button>
          )}

          <Tooltip label={copied ? 'Copied' : 'Copy value'}>
            <ActionIcon
              size="sm"
              variant="subtle"
              color="gray"
              onClick={handleCopy}
              aria-label="Copy value"
            >
              {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            </ActionIcon>
          </Tooltip>
          <Tooltip label={polarityLabel}>
            <ActionIcon
              size="sm"
              variant="subtle"
              color="gray"
              onClick={() => {
                onTogglePolarity();
                setOpened(false);
              }}
              aria-label={polarityLabel}
            >
              {isExcluded ? (
                <IconFilter size={14} />
              ) : (
                <IconFilterX size={14} />
              )}
            </ActionIcon>
          </Tooltip>
        </Flex>
      </Popover.Dropdown>
    </Popover>
  );
}

function AddFilter({
  fields,
  onAdd,
}: {
  fields: ReadonlyMap<string, string>;
  onAdd: (term: ToolbarSearchTerm) => void;
}) {
  const [opened, setOpened] = useState(false);
  const [field, setField] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [operator, setOperator] =
    useState<ToolbarSearchTerm['operator']>('include');
  const [pathInput, setPathInput] = useState('');
  const columnType = field ? (fields.get(field) ?? '') : '';
  const allowPath =
    /^(?:JSON|Map\(|(?:(?:Nullable|LowCardinality)\()*String)/.test(columnType);
  const isJson = columnType.startsWith('JSON');
  const isSubstring = operator === 'contains' || operator === 'notContains';
  const searchWholeJson = isJson && isSubstring;
  const requirePath = columnType.startsWith('Map(') || (isJson && !isSubstring);
  const path =
    allowPath && pathInput.trim()
      ? pathInput.split('.').map(key => key.trim())
      : [];
  const validPath = (!requirePath || path.length > 0) && path.every(Boolean);
  const options = useMemo(() => [...fields.keys()].sort(), [fields]);
  const valid =
    field != null && fields.has(field) && value.trim() !== '' && validPath;
  const apply = () => {
    if (!valid) return;
    onAdd({ column: field, path, operator, value });
    setOpened(false);
    setValue('');
  };

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      shadow="md"
      trapFocus
    >
      <Popover.Target>
        <Button
          size="compact-xs"
          variant="subtle"
          type="button"
          leftSection={<IconPlus size={13} />}
          disabled={options.length === 0}
          onClick={() => setOpened(!opened)}
        >
          Add filter
        </Button>
      </Popover.Target>
      <Popover.Dropdown w={260}>
        <Select
          label="Field"
          data={options}
          value={field}
          onChange={next => {
            setField(next);
            setPathInput('');
          }}
          searchable
          size="xs"
          comboboxProps={{ withinPortal: false }}
        />
        {allowPath && (
          <TextInput
            label="JSON or map field path"
            placeholder="request.path"
            description={
              searchWholeJson
                ? 'Leave blank to search keys and values'
                : undefined
            }
            required={requirePath}
            value={pathInput}
            onChange={event => setPathInput(event.currentTarget.value)}
            size="xs"
            mt="xs"
          />
        )}
        <Select
          label="Operator"
          data={[
            { value: 'include', label: 'Include' },
            { value: 'exclude', label: 'Exclude' },
            { value: 'contains', label: 'Contains' },
            { value: 'notContains', label: 'Does not contain' },
          ]}
          value={operator}
          onChange={next => {
            if (
              next === 'include' ||
              next === 'exclude' ||
              next === 'contains' ||
              next === 'notContains'
            )
              setOperator(next);
          }}
          allowDeselect={false}
          size="xs"
          mt="xs"
          comboboxProps={{ withinPortal: false }}
        />
        <TextInput
          label="Value"
          value={value}
          onChange={event => setValue(event.currentTarget.value)}
          size="xs"
          mt="xs"
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              apply();
            }
          }}
        />
        <Button
          type="button"
          variant="primary"
          size="compact-xs"
          mt="sm"
          disabled={!valid}
          onClick={apply}
        >
          Apply filter
        </Button>
      </Popover.Dropdown>
    </Popover>
  );
}

const NO_PINS: SearchFilterPin[] = [];
const NO_TERMS: ToolbarSearchTerm[] = [];

export const ActiveFilterPills = memo(function ActiveFilterPills({
  searchFilters,
  invalidFields,
  invalidFieldReason,
  chartConfig,
  dateTimeColumns = EMPTY_DATE_TIME_COLUMNS,
  fields,
  pins = NO_PINS,
  toolbarTerms = NO_TERMS,
  onToolbarTermChange,
  onClearToolbarTerms,
  onPinsChange,
  ...flexProps
}: {
  searchFilters: FilterStateHook;
  fields?: ReadonlyMap<string, string>;
  pins?: SearchFilterPin[];
  toolbarTerms?: ToolbarSearchTerm[];
  onToolbarTermChange?: (
    previous: ToolbarSearchTerm | undefined,
    next?: ToolbarSearchTerm,
  ) => void;
  onClearToolbarTerms?: () => void;
  onPinsChange?: (
    update: (previous: SearchFilterPin[]) => SearchFilterPin[],
  ) => void;
  /**
   * Map of DateTime/Date column name → ClickHouse type. Their pill values are
   * formatted to the user's locale/timezone for display, matching the results
   * table, while the underlying raw value is preserved for SQL/editing/copy.
   */
  dateTimeColumns?: ReadonlyMap<string, string>;
  /**
   * Field names whose filters are present in state but not applied to the
   * current query (e.g. column doesn't exist on the active source). These
   * render in a muted, strikethrough, dashed-border style and are preserved
   * so the user can switch back without losing their selection.
   */
  invalidFields?: Set<string>;
  /**
   * Optional tooltip override for invalid pills. Receives the field name and
   * returns the tooltip text.
   */
  invalidFieldReason?: (field: string) => string;
  /**
   * Chart config for the active source. Passed to useGetKeyValues so the
   * in-pill value picker can list the field's values.
   */
  chartConfig: BuilderChartConfigWithDateRange;
} & FlexProps) {
  const {
    filters,
    setFilterValue,
    replaceFilterValue,
    clearFilter,
    clearAllFilters,
  } = searchFilters;

  const formatTime = useFormatTime();
  const [paused, setPaused] = useState<PillItem[]>([]);
  const pills = useMemo(() => {
    const active = [
      ...flattenFilters(filters, { dateTimeColumns, formatTime }),
      ...toolbarTerms.map(termPill),
    ];
    const retained = paused.filter(
      pill => !active.some(other => sameValue(pill, other)),
    );
    for (const pin of pins) {
      const candidate = pinPill(pin);
      const local = active.find(pill => sameValue(pill, candidate));
      if (
        local &&
        fields?.get(pin.term?.column ?? pin.field) === pin.columnType
      ) {
        local.pin = pin;
      } else {
        retained.push({ ...candidate, outsideSearch: true });
      }
    }
    return [...active, ...retained];
  }, [
    filters,
    dateTimeColumns,
    formatTime,
    paused,
    pins,
    fields,
    toolbarTerms,
  ]);
  const [expanded, setExpanded] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    return () => clearTimeout(confirmTimerRef.current);
  }, []);

  const changePin = (pin: SearchFilterPin, change?: Partial<SearchFilterPin>) =>
    onPinsChange?.(previous =>
      previous.flatMap(item =>
        !samePin(item, pin) ? [item] : change ? [{ ...item, ...change }] : [],
      ),
    );

  const removeSelection = (pill: PillItem) => {
    if (pill.outsideSearch || pill.paused) return;
    if (pill.term) onToolbarTermChange?.(pill.term);
    else if (pill.type === 'range') clearFilter(pill.field);
    else if (pill.rawValue != null) {
      setFilterValue(
        pill.field,
        pill.rawValue,
        pill.type === 'excluded' ? 'exclude' : undefined,
      );
    }
  };

  const handleRemove = (pill: PillItem) => {
    if (pill.pin) changePin(pill.pin);
    if (pill.paused)
      setPaused(previous => previous.filter(item => !sameValue(item, pill)));
    removeSelection(pill);
  };

  const handleAdd = (
    field: string,
    value: string | boolean,
    excluded: boolean,
  ) => {
    const selection = filters[field];
    if (!(excluded ? selection?.excluded : selection?.included)?.has(value)) {
      setFilterValue(field, value, excluded ? 'exclude' : 'include');
    }
  };

  const handlePause = (pill: PillItem) => {
    if (pill.rawValue == null) return;
    if (pill.pin) {
      changePin(pill.pin, { paused: !pill.paused });
      if (!pill.paused) removeSelection(pill);
    } else if (pill.paused) {
      setPaused(previous => previous.filter(item => !sameValue(item, pill)));
      if (pill.term) onToolbarTermChange?.(undefined, pill.term);
      else handleAdd(pill.field, pill.rawValue, pill.type === 'excluded');
    } else {
      setPaused(previous => [...previous, { ...pill, paused: true }]);
      removeSelection(pill);
    }
  };

  const handlePin = (pill: PillItem) => {
    const columnType = fields?.get(pill.term?.column ?? pill.field);
    if (!columnType || pill.rawValue == null) return;
    if (pill.pin) {
      changePin(pill.pin);
      if (pill.outsideSearch) {
        if (pill.paused)
          setPaused(previous => [
            ...previous,
            { ...pill, pin: undefined, outsideSearch: false },
          ]);
        else if (pill.term) onToolbarTermChange?.(undefined, pill.term);
        else handleAdd(pill.field, pill.rawValue, pill.type === 'excluded');
      }
      return;
    }
    if (pill.paused)
      setPaused(previous => previous.filter(item => !sameValue(item, pill)));
    const pin = {
      field: pill.field,
      value: pill.rawValue,
      excluded: pill.type === 'excluded',
      columnType,
      paused: pill.paused,
      term: pill.term,
    };
    onPinsChange?.(previous =>
      previous.some(item => samePin(item, pin)) ? previous : [...previous, pin],
    );
  };

  const replaceTerm = (pill: PillItem, next: ToolbarSearchTerm) => {
    if (pill.pin)
      changePin(pill.pin, {
        term: next,
        value: next.value,
        excluded: termPill(next).type === 'excluded',
      });
    if (pill.paused && !pill.pin) {
      setPaused(previous =>
        previous.map(item =>
          sameValue(item, pill) ? { ...termPill(next), paused: true } : item,
        ),
      );
    } else if (!pill.outsideSearch) {
      onToolbarTermChange?.(pill.term, next);
    }
  };

  const handleTogglePolarity = (pill: PillItem) => {
    if (pill.term) {
      const inverse = {
        include: 'exclude',
        exclude: 'include',
        contains: 'notContains',
        notContains: 'contains',
      } as const;
      replaceTerm(pill, {
        ...pill.term,
        operator: inverse[pill.term.operator],
      });
      return;
    }
    if (pill.rawValue == null) return;
    const excluded = pill.type === 'excluded';
    if (pill.pin) changePin(pill.pin, { excluded: !excluded });
    if (pill.paused && !pill.pin) {
      setPaused(previous =>
        previous.map(item =>
          sameValue(item, pill)
            ? { ...item, type: excluded ? 'included' : 'excluded' }
            : item,
        ),
      );
    } else if (!pill.outsideSearch) {
      setFilterValue(
        pill.field,
        pill.rawValue,
        excluded ? 'include' : 'exclude',
      );
    }
  };

  const handleReplaceValue = (pill: PillItem, newValue: string) => {
    if (pill.term) {
      replaceTerm(pill, { ...pill.term, value: newValue });
      return;
    }
    if (pill.rawValue == null) return;
    const excluded = pill.type === 'excluded';
    if (pill.pin) changePin(pill.pin, { value: newValue });
    if (pill.paused && !pill.pin) {
      setPaused(previous =>
        previous.map(item =>
          sameValue(item, pill)
            ? {
                ...item,
                rawValue: newValue,
                value: newValue,
                displayValue: undefined,
              }
            : item,
        ),
      );
    } else if (!pill.outsideSearch) {
      replaceFilterValue(
        pill.field,
        pill.rawValue,
        newValue,
        excluded ? 'exclude' : 'include',
      );
    }
  };

  const handleClearAll = useCallback(() => {
    if (!confirmClear) {
      setConfirmClear(true);
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = setTimeout(() => setConfirmClear(false), 2000);
      return;
    }
    onClearToolbarTerms?.();
    clearAllFilters();
    setPaused([]);
    onPinsChange?.(() => []);
    setConfirmClear(false);
    clearTimeout(confirmTimerRef.current);
  }, [confirmClear, clearAllFilters, onPinsChange, onClearToolbarTerms]);

  if (pills.length === 0 && !fields) {
    return null;
  }

  const visiblePills = expanded ? pills : pills.slice(0, MAX_VISIBLE_PILLS);
  const hiddenCount = pills.length - MAX_VISIBLE_PILLS;

  return (
    <Flex gap={4} px="sm" wrap="wrap" align="center" {...flexProps}>
      {visiblePills.map((pill, i) => {
        const incompatiblePin =
          !!pill.pin &&
          fields?.get(pill.term?.column ?? pill.field) !== pill.pin.columnType;
        const isInvalid =
          incompatiblePin || (invalidFields?.has(pill.field) ?? false);
        return (
          <FilterPill
            key={`${pill.field}-${pill.type}-${pill.value}-${i}`}
            pill={pill}
            isInvalid={isInvalid}
            invalidReason={
              incompatiblePin
                ? 'Pinned filter is unavailable on this source.'
                : isInvalid
                  ? invalidFieldReason?.(pill.field)
                  : undefined
            }
            chartConfig={chartConfig}
            onRemove={() => handleRemove(pill)}
            onTogglePolarity={() => handleTogglePolarity(pill)}
            onReplaceValue={value => handleReplaceValue(pill, value)}
            onTogglePause={() => handlePause(pill)}
            onTogglePin={
              onPinsChange &&
              fields?.has(pill.term?.column ?? pill.field) &&
              pill.type !== 'range'
                ? () => handlePin(pill)
                : undefined
            }
          />
        );
      })}
      {fields && (
        <AddFilter
          fields={fields}
          onAdd={term => {
            if (
              term.path.length ||
              term.operator === 'contains' ||
              term.operator === 'notContains'
            ) {
              onToolbarTermChange?.(undefined, term);
            } else {
              handleAdd(term.column, term.value, term.operator === 'exclude');
            }
          }}
        />
      )}
      {!expanded && hiddenCount > 0 && (
        <Text
          size="xxs"
          c="dimmed"
          style={{ cursor: 'pointer' }}
          td="underline"
          onClick={() => setExpanded(true)}
        >
          +{hiddenCount} more
        </Text>
      )}
      {expanded && hiddenCount > 0 && (
        <Text
          size="xxs"
          c="dimmed"
          style={{ cursor: 'pointer' }}
          td="underline"
          onClick={() => setExpanded(false)}
        >
          Show less
        </Text>
      )}
      {pills.length >= 2 && (
        <Text
          size="xxs"
          c={confirmClear ? 'red.4' : 'dimmed'}
          style={{ cursor: 'pointer' }}
          td="underline"
          onClick={handleClearAll}
          onMouseLeave={() => setConfirmClear(false)}
        >
          {confirmClear ? 'Confirm clear all?' : 'Clear all'}
        </Text>
      )}
    </Flex>
  );
});
