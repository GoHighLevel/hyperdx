import { Group, Skeleton, Stack } from '@mantine/core';

const LABEL_WIDTHS = [52, 38, 61, 45, 57, 34];

/** Placeholder rows shaped like a label with its count. */
export function FilterSkeleton({
  rows,
  label,
}: {
  rows: number;
  label: string;
}) {
  return (
    <Stack gap={12} px={6} py={6} role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <Group key={index} justify="space-between" wrap="nowrap">
          <Skeleton
            height={9}
            width={`${LABEL_WIDTHS[index % LABEL_WIDTHS.length]}%`}
          />
          <Skeleton height={9} width={36} />
        </Group>
      ))}
    </Stack>
  );
}
