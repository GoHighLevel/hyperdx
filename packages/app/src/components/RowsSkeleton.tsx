import styles from '@styles/SearchTimeline.module.scss';

const MESSAGE_WIDTHS = [72, 54, 88, 63, 47, 80, 58, 69, 91, 50, 76, 61];

/** Placeholder log rows; the caller's text announces the loading state. */
export default function RowsSkeleton() {
  return (
    <div className="mt-3" aria-hidden data-testid="rows-skeleton">
      {MESSAGE_WIDTHS.map((width, index) => (
        <div key={index} className={styles.rowSkeleton}>
          <span />
          <span />
          <span />
          <span style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}
