import { createClient as createWebClient } from '@clickhouse/client-web';

import { ClickhouseClient as BrowserClient } from '@/clickhouse/browser';
import { ClickhouseClient } from '@/clickhouse/node';
class TestClient extends ClickhouseClient {
  nativeClient() {
    return this.getClient();
  }
}
const cacheError = () =>
  Object.assign(new Error('Cache overflow conflict'), {
    code: '731',
    type: 'QUERY_CACHE_USED_WITH_NON_THROW_OVERFLOW_MODE',
  });
function setup() {
  const client = new TestClient({ host: 'http://localhost:8123' });
  const result = { success: true };
  const dispatch = jest.fn(async (_props: unknown) => result);
  Object.assign(client.nativeClient(), { query: dispatch });
  return { client, result, dispatch };
}
describe('query cache compatibility', () => {
  it('retries once, preserving filters, budgets and overflow modes', async () => {
    const { client, result, dispatch } = setup();
    dispatch.mockRejectedValueOnce(cacheError());
    const props = {
      query:
        "SELECT * FROM logs WHERE container_name='api' LIMIT 50 SETTINGS use_query_cache=1, timeout_overflow_mode='break'",
      clickhouse_settings: {
        max_execution_time: 5,
      },
    };
    await expect(client.query(props)).resolves.toBe(result);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls[1][0]).toMatchObject({
      query: props.query.replace('use_query_cache=1', 'use_query_cache=0'),
      clickhouse_settings: {
        use_query_cache: 0,
        max_execution_time: 5,
      },
    });
    expect(props.query).toContain('use_query_cache=1');
    expect(props.clickhouse_settings).not.toHaveProperty('use_query_cache');
  });
  it('overrides inherited caching without an inline setting', async () => {
    const { client, dispatch } = setup();
    dispatch.mockRejectedValueOnce(cacheError());
    await client.query({ query: 'SELECT 1' });
    expect(dispatch.mock.calls[1][0]).toMatchObject({
      query: 'SELECT 1',
      clickhouse_settings: { use_query_cache: 0 },
    });
  });
  it('leaves successful cached queries alone', async () => {
    const { client, dispatch } = setup();
    await client.query({ query: 'SELECT 1 SETTINGS use_query_cache=1' });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0]).toMatchObject({
      query: 'SELECT 1 SETTINGS use_query_cache=1',
    });
  });
  it('does not retry other errors', async () => {
    const { client, dispatch } = setup();
    const error = Object.assign(new Error('memory limit'), { code: '241' });
    dispatch.mockRejectedValueOnce(error);
    await expect(client.query({ query: 'SELECT 1' })).rejects.toMatchObject({
      cause: error,
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('never loops on a repeated cache conflict', async () => {
    const { client, dispatch } = setup();
    const error = cacheError();
    dispatch.mockRejectedValue(error);
    await expect(client.query({ query: 'SELECT 1' })).rejects.toMatchObject({
      cause: error,
    });
    expect(dispatch).toHaveBeenCalledTimes(2);
  });
  it('does not retry a cancelled request', async () => {
    const { client, dispatch } = setup();
    const controller = new AbortController();
    const reason = new Error('superseded');
    dispatch.mockImplementationOnce(async () => {
      controller.abort(reason);
      throw cacheError();
    });
    await expect(
      client.query({ query: 'SELECT 1', abort_signal: controller.signal }),
    ).rejects.toBe(reason);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('query cache recovery edge cases', () => {
  it('honors the cache override while skipping recursive settings discovery', async () => {
    const { client, dispatch } = setup();
    dispatch.mockRejectedValueOnce(cacheError());
    await client.query({ query: 'SELECT 1', shouldSkipApplySettings: true });
    expect(dispatch.mock.calls[1][0]).toMatchObject({
      clickhouse_settings: { use_query_cache: 0 },
    });
  });
  it('preserves the existing readonly-setting recovery before cache recovery', async () => {
    const { client, dispatch } = setup();
    dispatch
      .mockRejectedValueOnce(
        Object.assign(new Error('max_rows_to_read is readonly'), {
          type: 'READONLY',
        }),
      )
      .mockRejectedValueOnce(cacheError());
    await client.query({
      query: 'SELECT 1',
      clickhouse_settings: { max_rows_to_read: '100' },
    });
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect(dispatch.mock.calls[2][0]).toMatchObject({
      clickhouse_settings: { use_query_cache: 0 },
    });
  });
  it('does not retry unsupported inline expressions', async () => {
    const { client, dispatch } = setup();
    dispatch.mockRejectedValueOnce(cacheError());
    await expect(
      client.query({ query: 'SELECT 1 SETTINGS use_query_cache=if(1,1,0)' }),
    ).rejects.toMatchObject({
      cause: { type: 'QUERY_CACHE_USED_WITH_NON_THROW_OVERFLOW_MODE' },
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

class TestBrowserClient extends BrowserClient {
  constructor() {
    super({
      host: 'http://localhost:8123',
      customLogger: {
        trace: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      },
    });
    this.client = createWebClient({ url: 'http://localhost:8123' });
  }
  nativeClient() {
    return this.getClient();
  }
}
describe('browser query cache recovery', () => {
  it.each([false, true])(
    'recovers with bootstrap mode %s',
    async shouldSkipApplySettings => {
      const client = new TestBrowserClient();
      const result = { success: true };
      const dispatch = jest
        .fn(async () => result)
        .mockRejectedValueOnce(cacheError());
      Object.assign(client.nativeClient(), { query: dispatch });
      await expect(
        client.query({
          query: 'SELECT 1 SETTINGS use_query_cache=1',
          shouldSkipApplySettings,
          queryId: 'same-request',
        }),
      ).resolves.toBe(result);
      expect(dispatch).toHaveBeenCalledTimes(2);
      expect(dispatch).toHaveBeenLastCalledWith(
        expect.objectContaining({
          query: 'SELECT 1 SETTINGS use_query_cache=0',
          query_id: 'same-request',
          clickhouse_settings: expect.objectContaining({ use_query_cache: 0 }),
        }),
      );
    },
  );
});

describe('partial-result cache policy', () => {
  it.each([
    'read_overflow_mode',
    'read_overflow_mode_leaf',
    'group_by_overflow_mode',
    'sort_overflow_mode',
    'result_overflow_mode',
    'timeout_overflow_mode',
    'timeout_overflow_mode_leaf',
    'set_overflow_mode',
    'join_overflow_mode',
    'transfer_overflow_mode',
    'distinct_overflow_mode',
  ])('bypasses cache before dispatch for %s', async name => {
    const { client, dispatch } = setup();
    await client.query({
      query: 'SELECT 1 SETTINGS use_query_cache=1',
      clickhouse_settings: { [name]: 'break', max_execution_time: 5 },
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'SELECT 1 SETTINGS use_query_cache=0',
        clickhouse_settings: expect.objectContaining({
          [name]: 'break',
          max_execution_time: 5,
          use_query_cache: 0,
        }),
      }),
    );
  });
  it('preserves caching with throw modes', async () => {
    const { client, dispatch } = setup();
    await client.query({
      query: 'SELECT 1 SETTINGS use_query_cache=1',
      clickhouse_settings: { result_overflow_mode: 'throw' },
    });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'SELECT 1 SETTINGS use_query_cache=1',
        clickhouse_settings: expect.objectContaining({
          result_overflow_mode: 'throw',
        }),
      }),
    );
  });
});
