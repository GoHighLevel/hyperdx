import { act, renderHook } from '@testing-library/react';

import {
  useInitialResultsGate,
  useNotifyInitialResultsReady,
} from '@/hooks/useInitialResultsGate';

it('releases independent background queries after first results and resets for a new search', () => {
  const { result, rerender } = renderHook(
    ({ scope }) => useInitialResultsGate(scope, true),
    { initialProps: { scope: 'billing-30m' } },
  );
  expect(result.current.ready).toBe(false);
  const staleCallback = result.current.markReady;
  act(() => result.current.markReady());
  expect(result.current.ready).toBe(true);
  rerender({ scope: 'contacts-30m' });
  expect(result.current.ready).toBe(false);
  act(() => staleCallback());
  expect(result.current.ready).toBe(false);
  act(() => result.current.markReady());
  act(() => staleCallback());
  expect(result.current.ready).toBe(true);
});

it('does not gate other search types', () => {
  const { result } = renderHook(() => useInitialResultsGate('traces', false));
  expect(result.current.ready).toBe(true);
});

it('signals streamed rows before completion, but waits on an empty in-flight page', () => {
  const onReady = jest.fn();
  const { rerender } = renderHook(
    ({ hasRows, isFetching }) =>
      useNotifyInitialResultsReady(
        { data: hasRows ? [{}] : [] },
        {
          isFetching,
          hasNextPage: true,
          isPlaceholderData: false,
          isError: false,
          onReady,
        },
      ),
    { initialProps: { hasRows: false, isFetching: true } },
  );
  expect(onReady).not.toHaveBeenCalled();
  rerender({ hasRows: true, isFetching: true });
  expect(onReady).toHaveBeenCalledTimes(1);
});
it('releases a successful exhausted empty range and rejects placeholders and errors', () => {
  const onReady = jest.fn();
  const { rerender } = renderHook(
    ({ placeholder, error }) =>
      useNotifyInitialResultsReady(
        { data: [] },
        {
          isFetching: false,
          hasNextPage: false,
          isPlaceholderData: placeholder,
          isError: error,
          onReady,
        },
      ),
    { initialProps: { placeholder: true, error: false } },
  );
  expect(onReady).not.toHaveBeenCalled();
  rerender({ placeholder: false, error: true });
  expect(onReady).not.toHaveBeenCalled();
  rerender({ placeholder: false, error: false });
  expect(onReady).toHaveBeenCalledTimes(1);
});
it('does not signal a failed request without any data', () => {
  const onReady = jest.fn();
  renderHook(() =>
    useNotifyInitialResultsReady(undefined, {
      isFetching: false,
      hasNextPage: false,
      isPlaceholderData: false,
      isError: true,
      onReady,
    }),
  );
  expect(onReady).not.toHaveBeenCalled();
});

it('keeps analytics gated across empty windows until a row arrives', () => {
  const { result, rerender } = renderHook(
    ({ rows, isFetching, hasNextPage }) => {
      const gate = useInitialResultsGate('historical-logs', true);
      const options = {
        isFetching,
        hasNextPage,
        isPlaceholderData: false,
        isError: false,
        onReady: gate.markReady,
      };
      useNotifyInitialResultsReady({ data: rows }, options);
      return gate.ready;
    },
    {
      initialProps: {
        rows: [] as unknown[],
        isFetching: false,
        hasNextPage: true,
      },
    },
  );

  expect(result.current).toBe(false);
  rerender({ rows: [], isFetching: true, hasNextPage: true });
  expect(result.current).toBe(false);
  rerender({ rows: [], isFetching: false, hasNextPage: true });
  expect(result.current).toBe(false);
  rerender({ rows: [{}], isFetching: true, hasNextPage: true });
  expect(result.current).toBe(true);
});

it('releases analytics when the entire selected range finishes empty', () => {
  const onReady = jest.fn();
  const { rerender } = renderHook(
    ({ isFetching, hasNextPage }) => {
      const options = {
        isFetching,
        hasNextPage,
        isPlaceholderData: false,
        isError: false,
        onReady,
      };
      useNotifyInitialResultsReady({ data: [] }, options);
    },
    { initialProps: { isFetching: false, hasNextPage: true } },
  );

  expect(onReady).not.toHaveBeenCalled();
  rerender({ isFetching: true, hasNextPage: false });
  expect(onReady).not.toHaveBeenCalled();
  rerender({ isFetching: false, hasNextPage: false });
  expect(onReady).toHaveBeenCalledTimes(1);
});
