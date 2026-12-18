import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';

import ChartErrorState from '@/components/charts/ChartErrorState';

jest.mock('@/components/ChartSQLPreview', () => ({ SQLPreview: () => null }));

it('bounds oversized errors in the chart consumer', () => {
  render(
    <MantineProvider>
      <ChartErrorState
        error={new Error('x'.repeat(1_000_000))}
        variant="inline"
      />
    </MantineProvider>,
  );
  const preview = screen.getByRole('region', {
    name: 'Error text (truncated)',
  });
  expect(preview.textContent!.length).toBe(20_000);
  expect(
    screen.getByRole('button', { name: 'Download full text' }),
  ).toBeTruthy();
});
