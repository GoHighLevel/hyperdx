import { Y_AXIS_WIDTH } from '@/HDXMultiSeriesTimeChart';

import styles from '@styles/SearchTimeline.module.scss';

const PLACEHOLDER_BARS = 60;

/** Holds the timeline's place before the first bars, without implying values. */
export default function TimelineSkeleton() {
  return (
    <div
      className={styles.skeleton}
      style={{ paddingInlineStart: Y_AXIS_WIDTH }}
      role="status"
      aria-label="Counting matching logs"
      data-testid="timeline-skeleton"
    >
      {Array.from({ length: PLACEHOLDER_BARS }, (_, index) => (
        <span key={index} style={{ animationDelay: `${-index * 40}ms` }} />
      ))}
    </div>
  );
}
