import { SourceKind } from '@hyperdx/common-utils/dist/types';
import { renderHook } from '@testing-library/react';

import {
  useConfigWithAdditionalSelect,
  useConfigWithAdditionalSelectResult,
} from '@/components/DBRowTable';

let mockKind = SourceKind.Log;
let mockMetadataError: Error | null = null;
let mockMetadataPending = false;
jest.mock('@/source', () => ({
  ...jest.requireActual('@/source'),
  useSource: () => ({
    data: {
      id: 'logs',
      kind: mockKind,
      timestampValueExpression: 'EventDate, EventTime',
      displayedTimestampValueExpression: 'EventTime',
      traceIdExpression: "json_payload['trace_id']",
    },
  }),
}));
jest.mock('../LogSummaryDemo/useSummaryFields', () => ({
  useSummaryFields: () => [[]],
}));
jest.mock('@/hooks/useMetadata', () => ({
  useTableMetadata: () => ({
    data:
      mockMetadataError || mockMetadataPending
        ? undefined
        : { primary_key: 'EventDate, EventTime', partition_key: 'EventDate' },
    error: mockMetadataError,
    isPending: mockMetadataPending,
    isSuccess: !mockMetadataError && !mockMetadataPending,
  }),
  useColumns: () => ({
    data: [
      { name: 'EventDate' },
      { name: 'EventTime' },
      { name: 'json_payload' },
    ],
  }),
}));

const config = {
  select: 'EventTime, log',
  from: { databaseName: 'test', tableName: 'logs' },
  connection: 'connection',
  where: '',
  timestampValueExpression: 'EventDate, EventTime',
  dateRange: [new Date(0), new Date(1000)] as [Date, Date],
};

afterEach(() => {
  mockMetadataError = null;
  mockMetadataPending = false;
});

it('keeps prerequisite failures distinct from an empty search', () => {
  mockMetadataError = new Error('Table metadata unavailable');
  const { result } = renderHook(() =>
    useConfigWithAdditionalSelectResult(config, 'logs'),
  );
  expect(result.current.data).toBeUndefined();
  expect(result.current.error).toBe(mockMetadataError);
  expect(result.current.isPending).toBe(false);
});

it('exposes pending prerequisites until row configuration can be prepared', () => {
  mockMetadataPending = true;
  const { result, rerender } = renderHook(() =>
    useConfigWithAdditionalSelectResult(config, 'logs'),
  );
  expect(result.current.isPending).toBe(true);
  expect(result.current.data).toBeUndefined();
  mockMetadataPending = false;
  rerender();
  expect(result.current.isPending).toBe(false);
  expect(result.current.data?.select).toContain('__hdx_timestamp');
});

it('fetches configured trace and precise timestamps without requiring a selected Trace ID chip', () => {
  mockKind = SourceKind.Log;
  const { result } = renderHook(() =>
    useConfigWithAdditionalSelect(config, 'logs'),
  );
  expect(result.current?.select).toContain(
    "json_payload['trace_id'] AS __hdx_trace_id",
  );
  expect(result.current?.select).toContain('EventTime AS __hdx_timestamp');
  expect(result.current?.select).toContain(
    'EventDate AS __hdx_timestamp_value_0',
  );
  expect(result.current?.select).toContain(
    'EventTime AS __hdx_timestamp_value_1',
  );
  expect(result.current?.additionalKeysLength).toBe(6);
});

it('does not append log trace projections to a non-log table', () => {
  mockKind = SourceKind.Trace;
  const { result } = renderHook(() =>
    useConfigWithAdditionalSelect(config, 'traces'),
  );
  expect(result.current?.select).not.toContain('__hdx_trace_id');
});
