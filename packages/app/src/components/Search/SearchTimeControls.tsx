import { useMemo } from 'react';
import { ActionIcon, Box, Flex, Tooltip } from '@mantine/core';
import {
  IconArrowBarToRight,
  IconBroadcast,
  IconChevronLeft,
  IconChevronRight,
} from '@tabler/icons-react';

import { TimePicker } from '@/components/TimePicker';

import { getTimeZoneBadge } from './searchTimeLabel';

import styles from './SearchTimeControls.module.scss';

type SearchTimeControlsProps = {
  inputValue: string;
  setInputValue: (value: string) => void;
  dateRange: [Date, Date];
  isUTC: boolean;
  /** The window ends now, so there is nothing later to move to. */
  isRelative: boolean;
  isLive: boolean;
  /** Live updates only apply to the results view. */
  showLive: boolean;
  onSearch: (range: string) => void;
  onRelativeSearch: (rangeMs: number) => void;
  onFixedRange: (start: Date, end: Date) => void;
  onJumpToNow: () => void;
  onLiveChange: (isLive: boolean) => void;
};

export function SearchTimeControls({
  inputValue,
  setInputValue,
  dateRange,
  isUTC,
  isRelative,
  isLive,
  showLive,
  onSearch,
  onRelativeSearch,
  onFixedRange,
  onJumpToNow,
  onLiveChange,
}: SearchTimeControlsProps) {
  const [start, end] = dateRange;
  const move = (direction: 1 | -1) => {
    const shift = direction * (end.getTime() - start.getTime());
    onFixedRange(
      new Date(start.getTime() + shift),
      new Date(end.getTime() + shift),
    );
  };
  const trackedRange = useMemo(
    () => ({ isRelative, dateRange, onSelect: onFixedRange }),
    [isRelative, dateRange, onFixedRange],
  );

  return (
    <Flex gap="xs" align="center" style={{ minWidth: 0 }}>
      <div className={styles.group} data-testid="search-time-range">
        <Tooltip label="Backward">
          <ActionIcon
            data-testid="time-range-back"
            aria-label="Move time range backward"
            variant="subtle"
            size={28}
            onClick={() => move(-1)}
          >
            <IconChevronLeft size={16} />
          </ActionIcon>
        </Tooltip>
        <Box style={{ minWidth: 0 }}>
          <TimePicker
            data-testid="time-picker"
            inputValue={inputValue}
            setInputValue={setInputValue}
            onSearch={onSearch}
            onRelativeSearch={onRelativeSearch}
            isLiveMode={isLive}
            trackedRange={trackedRange}
            badge={
              <span className={styles.badge}>
                {getTimeZoneBadge(isUTC, end)}
              </span>
            }
            width={`calc(${Math.max(inputValue.length, 12)}ch + 90px)`}
            size="xs"
          />
        </Box>
        <Tooltip label="Jump to now">
          <ActionIcon
            data-testid="time-range-now"
            aria-label="Jump to now"
            variant="subtle"
            size={28}
            onClick={onJumpToNow}
          >
            <IconArrowBarToRight size={16} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Forward">
          <ActionIcon
            data-testid="time-range-forward"
            aria-label="Move time range forward"
            variant="subtle"
            size={28}
            disabled={isRelative}
            onClick={() => move(1)}
          >
            <IconChevronRight size={16} />
          </ActionIcon>
        </Tooltip>
      </div>
      {showLive && (
        <Tooltip label={isLive ? 'Stop stream' : 'Stream logs'}>
          <ActionIcon
            data-testid="live-updates-button"
            aria-label={isLive ? 'Stop streaming logs' : 'Stream logs'}
            aria-pressed={isLive}
            variant={isLive ? 'primary' : 'secondary'}
            size="input-xs"
            w={40}
            onClick={() => onLiveChange(!isLive)}
          >
            <IconBroadcast size={18} />
          </ActionIcon>
        </Tooltip>
      )}
    </Flex>
  );
}
