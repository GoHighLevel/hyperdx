import { format } from 'date-fns';

/** "Nov 30, 11:45 PM - Dec 1, 12:10 AM", with seconds only when they matter. */
export function formatSearchRange(
  range: readonly [Date, Date],
  { isUTC, timeFormat }: { isUTC: boolean; timeFormat: '12h' | '24h' },
): string {
  const hasSeconds = range.some(date => date.getSeconds() !== 0);
  const time = `${timeFormat === '24h' ? 'HH:mm' : 'h:mm'}${hasSeconds ? ':ss' : ''}${timeFormat === '24h' ? '' : ' a'}`;
  return range
    .map(date =>
      format(
        isUTC
          ? new Date(date.getTime() + date.getTimezoneOffset() * 60_000)
          : date,
        `MMM d, ${time}`,
      ),
    )
    .join(' - ');
}

export function getTimeZoneBadge(isUTC: boolean, date: Date): string {
  if (isUTC) return 'UTC';
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  // Browsers only shorten this one to "GMT+5:30".
  if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta') return 'IST';
  return (
    new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
      .formatToParts(date)
      .find(part => part.type === 'timeZoneName')?.value ?? ''
  );
}
