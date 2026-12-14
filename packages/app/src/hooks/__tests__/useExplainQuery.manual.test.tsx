import React from 'react';
import { ChartConfigWithOptDateRange } from '@hyperdx/common-utils/dist/types';
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';

import { useExplainQuery } from '@/hooks/useExplainQuery';

const mockQuery = jest.fn();
jest.mock('@/clickhouse', () => ({
  useClickhouseClient: () => ({ query: mockQuery }),
}));
jest.mock('@/source', () => ({
  useSource: () => ({ data: { querySettings: undefined }, isLoading: false }),
}));
jest.mock('@/hooks/useMetadata', () => ({
  useMetadataWithSettings: () => ({}),
}));
jest.mock('@hyperdx/common-utils/dist/core/renderChartConfig', () => ({
  renderChartConfig: async () => ({ sql: 'SELECT 1', params: {} }),
}));

const config: ChartConfigWithOptDateRange = {
  configType: 'sql',
  connection: 'test-connection',
  source: 'test-source',
  sqlTemplate: 'SELECT 1',
};
const manualOptions = {
  enabled: false,
  placeholderData: undefined,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
};
let client: QueryClient;
function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ json: async () => [{ rows: 123 }] });
});
afterEach(() => {
  client.clear();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

it('does not send an estimate until explicitly requested', async () => {
  const { result } = renderHook(
    () => ({ ...useExplainQuery(config, manualOptions) }),
    {
      wrapper,
    },
  );
  await act(async () => {});
  expect(mockQuery).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.refetch();
  });
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(mockQuery).toHaveBeenCalledWith(
    expect.objectContaining({
      query: 'EXPLAIN ESTIMATE SELECT 1',
      connectionId: 'test-connection',
      abort_signal: expect.any(AbortSignal),
    }),
  );
  await waitFor(() => expect(result.current.data).toEqual([{ rows: 123 }]));
});

it('does not repeat estimates on focus, reconnect or a changed search', async () => {
  const { result, rerender } = renderHook(
    ({ currentConfig }) => ({
      ...useExplainQuery(currentConfig, manualOptions),
    }),
    { wrapper, initialProps: { currentConfig: config } },
  );
  await act(async () => {
    await result.current.refetch();
  });
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  });
  expect(mockQuery).toHaveBeenCalledTimes(1);
  rerender({ currentConfig: { ...config, source: 'other-source' } });
  await act(async () => {});
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(result.current.data).toBeUndefined();
});

it('does not automatically retry a failed manual request', async () => {
  mockQuery.mockRejectedValue(new Error('estimate failed'));
  const { result } = renderHook(
    () => ({ ...useExplainQuery(config, manualOptions) }),
    {
      wrapper,
    },
  );
  await act(async () => {
    await result.current.refetch();
  });
  await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

it('preserves automatic estimates for existing enabled validation callers', async () => {
  renderHook(() => useExplainQuery(config, { enabled: true }), { wrapper });
  await waitFor(() => expect(mockQuery).toHaveBeenCalledTimes(1));
});
