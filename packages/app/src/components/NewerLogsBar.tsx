import { Button } from '@mantine/core';
import { IconArrowUp } from '@tabler/icons-react';

import type { NewerLogs } from '@/hooks/useNewerLogs';

const LABELS: Record<NewerLogs['status'], string> = {
  idle: 'Scroll up or click to load newer logs',
  loading: 'Loading newer logs…',
  none: 'No newer logs yet. Scroll up or click to check again',
  error: 'Could not load newer logs. Click to retry',
};

export default function NewerLogsBar({
  status,
  onLoad,
}: {
  status: NewerLogs['status'];
  onLoad: () => void;
}) {
  return (
    <Button
      data-testid="load-newer-logs"
      variant="subtle"
      size="compact-xs"
      fullWidth
      style={{ flexShrink: 0 }}
      leftSection={<IconArrowUp size={14} />}
      disabled={status === 'loading'}
      onClick={onLoad}
    >
      {LABELS[status]}
    </Button>
  );
}
