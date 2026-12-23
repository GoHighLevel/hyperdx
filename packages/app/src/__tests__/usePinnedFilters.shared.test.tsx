import React from 'react';
import { notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';

import { hdxServer } from '@/api';
import { usePinnedFilters } from '@/searchFilters';

jest.mock('@mantine/notifications', () => ({
  notifications: { show: jest.fn() },
}));
jest.mock('@/api', () => ({ __esModule: true, hdxServer: jest.fn() }));
jest.mock('@/config', () => ({
  ...jest.requireActual('@/config'),
  IS_LOCAL_MODE: false,
}));
jest.mock('@/usePermissions', () => ({
  usePermissions: () => ({ canManageShared: true }),
}));
jest.mock('@/usePersonalPinnedFilters', () => ({
  usePersonalPinnedFilters: () => ({ fields: [], filters: {} }),
}));

type Saved = { fields: string[]; filters: Record<string, string[]> };

function setup(initial: Saved) {
  let saved = initial;
  let failing = false;
  const releases: VoidFunction[] = [];
  const respond = (_url: string, options?: { json?: unknown }) => ({
    json: async () => {
      if (!options) return { team: { id: 't', ...saved } };
      await new Promise<void>(resolve => releases.push(resolve));
      if (failing) throw new Error('offline');
      saved = options.json as Saved; // eslint-disable-line @typescript-eslint/no-unsafe-type-assertion
      return saved;
    },
  });
  (hdxServer as jest.Mock).mockImplementation(respond); // eslint-disable-line @typescript-eslint/no-unsafe-type-assertion
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { result } = renderHook(() => usePinnedFilters('source1'), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return {
    result,
    releases,
    getSaved: () => saved,
    fail: () => {
      failing = true;
    },
  };
}

describe('shared filter changes', () => {
  it('keeps the first removal when a second one follows during its save', async () => {
    const { result, releases, getSaved } = setup({
      fields: ['deployment_name', 'pod_name', 'log_level'],
      filters: {},
    });
    await waitFor(() =>
      expect(result.current.sharedPins.fields).toHaveLength(3),
    );

    act(() => result.current.toggleSharedFieldPin('deployment_name'));
    await waitFor(() => expect(releases).toHaveLength(1));
    act(() => result.current.toggleSharedFieldPin('pod_name'));
    await act(async () => releases[0]());
    act(() => result.current.toggleSharedFieldPin('container_name'));
    await waitFor(() => expect(releases).toHaveLength(2));
    await act(async () => releases[1]());

    await waitFor(() =>
      expect(getSaved().fields).toEqual(['log_level', 'container_name']),
    );
    expect(result.current.sharedPins.fields).toEqual([
      'log_level',
      'container_name',
    ]);
  });

  it('removes a field that is shared only through its values', async () => {
    const { result, releases, getSaved } = setup({
      fields: [],
      filters: { pod_name: ['api-1'] },
    });
    await waitFor(() =>
      expect(result.current.isSharedFieldPinned('pod_name')).toBe(true),
    );
    act(() => result.current.toggleSharedFieldPin('pod_name'));
    await waitFor(() => expect(releases).toHaveLength(1));
    await act(async () => releases[0]());
    await waitFor(() =>
      expect(getSaved()).toMatchObject({ fields: [], filters: {} }),
    );
  });

  it('reports a failed save and returns to the saved list', async () => {
    const { result, releases, fail } = setup({
      fields: ['pod_name'],
      filters: {},
    });
    await waitFor(() =>
      expect(result.current.sharedPins.fields).toHaveLength(1),
    );
    fail();
    act(() => result.current.toggleSharedFieldPin('pod_name'));
    expect(result.current.sharedPins.fields).toEqual([]);
    await waitFor(() => expect(releases).toHaveLength(1));
    await act(async () => releases[0]());
    await waitFor(() => expect(notifications.show).toHaveBeenCalled());
    expect(result.current.sharedPins.fields).toEqual(['pod_name']);
  });
});
