import { createClient as createWebClient } from '@clickhouse/client-web';

import { ClickhouseClient as BrowserClient } from '@/clickhouse/browser';
import { ClickhouseClient as NodeClient } from '@/clickhouse/node';

const options = {
  host: 'http://localhost:8123',
  username: 'default',
  password: '',
};

class TestNodeClient extends NodeClient {
  settings = jest.fn(async () => ({}));
  protected async processClickhouseSettings() {
    return this.settings();
  }
  nativeClient() {
    return this.getClient();
  }
}
class TestBrowserClient extends BrowserClient {
  settings = jest.fn(async () => ({}));
  constructor(fetch?: typeof globalThis.fetch, abortSignal?: AbortSignal) {
    super({ ...options, abortSignal });
    this.client = createWebClient({ url: options.host, fetch });
  }
  protected async processClickhouseSettings() {
    return this.settings();
  }
  nativeClient() {
    return this.getClient();
  }
}

for (const [name, create] of [
  [
    'node',
    (abortSignal?: AbortSignal) =>
      new TestNodeClient({ ...options, abortSignal }),
  ],
  [
    'browser',
    (abortSignal?: AbortSignal) =>
      new TestBrowserClient(undefined, abortSignal),
  ],
] as const) {
  describe(`${name} query cancellation`, () => {
    it('cancels metadata reads through the owning request signal', async () => {
      const controller = new AbortController();
      const client = create(controller.signal);
      const dispatch = jest.fn(
        async (_input: { abort_signal?: AbortSignal }) => ({
          json: async () => ({ data: [] }),
        }),
      );
      Object.assign(client.nativeClient(), { query: dispatch });
      await client.query({
        query: 'SELECT name FROM system.settings',
        shouldSkipApplySettings: true,
      });
      const signal = dispatch.mock.calls[0][0].abort_signal;
      controller.abort(new Error('search replaced'));
      expect(signal?.aborted).toBe(true);
      await expect(
        client.query({ query: 'SELECT 1', shouldSkipApplySettings: true }),
      ).rejects.toThrow('search replaced');
      expect(dispatch).toHaveBeenCalledTimes(1);
      await client.close();
    });

    it('does not reopen a closed client after metadata discovery finishes', async () => {
      const client = create();
      const dispatch = jest.fn();
      Object.assign(client.nativeClient(), { query: dispatch });
      let finish!: () => void;
      const pending = new Promise<void>(resolve => {
        finish = resolve;
      });
      client.settings.mockImplementation(async () => {
        await pending;
        return {};
      });
      const result = client.query({ query: 'SELECT 1' });
      const rejected = expect(result).rejects.toThrow(
        'ClickHouse client is closed',
      );
      await client.close();
      finish();
      await rejected;
      await expect(
        client.query({ query: 'SELECT 2', shouldSkipApplySettings: true }),
      ).rejects.toThrow('ClickHouse client is closed');
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('does not dispatch a query cancelled during settings discovery', async () => {
      const client = create();
      const dispatch = jest.fn(async () => {
        throw new Error('unexpected network request');
      });
      Object.assign(client.nativeClient(), { query: dispatch });
      let finish!: () => void;
      const settings = new Promise<void>(resolve => {
        finish = resolve;
      });
      client.settings.mockImplementation(async () => {
        await settings;
        return {};
      });
      const controller = new AbortController();
      const result = client.query({
        query: 'SELECT 1',
        abort_signal: controller.signal,
      });
      const reason = new Error('superseded');
      const rejected = expect(result).rejects.toBe(reason);
      controller.abort(reason);
      finish();
      await rejected;
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('does not start settings discovery for a pre-aborted request', async () => {
      const client = create();
      const dispatch = jest.fn();
      Object.assign(client.nativeClient(), { query: dispatch });
      const controller = new AbortController();
      const reason = new Error('superseded');
      controller.abort(reason);
      await expect(
        client.query({ query: 'SELECT 1', abort_signal: controller.signal }),
      ).rejects.toBe(reason);
      expect(client.settings).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
    });
  });
}

it('aborts every browser fetch sharing a superseded search signal', async () => {
  const fetchSignals: AbortSignal[] = [];
  const fetch = jest.fn<
    ReturnType<typeof globalThis.fetch>,
    Parameters<typeof globalThis.fetch>
  >(async (url, init) => {
    if (!init?.signal) throw new Error('Missing fetch signal');
    expect(new URL(String(url)).searchParams.get('readonly')).toBe('2');
    const signal = init.signal;
    fetchSignals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
    });
  });
  const client = new TestBrowserClient(fetch);
  const previous = new AbortController();
  const dispatched = [1, 2, 3].map(id =>
    client.query({
      query: `SELECT ${id}`,
      abort_signal: previous.signal,
      connectionId: 'test-connection',
    }),
  );
  const completion = Promise.allSettled(dispatched);
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(fetchSignals).toHaveLength(3);
  } finally {
    previous.abort();
  }
  expect(fetchSignals.filter(signal => signal.aborted)).toHaveLength(3);
  expect((await completion).every(result => result.status === 'rejected')).toBe(
    true,
  );
});
