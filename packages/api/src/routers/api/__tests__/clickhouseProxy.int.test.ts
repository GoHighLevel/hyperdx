import { randomUUID } from 'crypto';
import http from 'http';
import { setTimeout } from 'timers/promises';
import { createClient } from '@clickhouse/client';

import * as config from '@/config';

import { getLoggedInAgent, getServer } from '@/fixtures';
import Connection from '@/models/connection';

// Use the real proxy instead of the blanket mock in jest.setup.ts; the int
// jest config transpiles it (see jest.int.config.js).
jest.unmock('http-proxy-middleware');

type CapturedRequest = {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
};

/**
 * Pins /clickhouse-proxy body forwarding: text/plain re-injection and the
 * raw-stream passthrough of multipart/form-data bodies, which
 * `@clickhouse/client-web` emits when query params exceed its URL budget
 * (regression context: ClickHouse support-escalation #8482).
 *
 * Known-latent cases (charset-suffixed JSON, urlencoded) are not covered;
 * tracked in https://github.com/hyperdxio/hyperdx/issues/2942.
 */
describe('clickhouse-proxy body forwarding', () => {
  const server = getServer();

  let upstream: http.Server;
  let upstreamUrl: string;
  let captured: CapturedRequest[] = [];

  beforeAll(async () => {
    await server.start();

    upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        captured.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks),
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [] }));
      });
    });
    await new Promise<void>(resolve => upstream.listen(0, resolve));
    const address = upstream.address();
    if (address == null || typeof address === 'string') {
      throw new Error('Expected upstream server to listen on a TCP port');
    }
    upstreamUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    captured = [];
  });

  afterEach(async () => {
    await server.clearDBs();
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      upstream.close(err => (err ? reject(err) : resolve())),
    );
    await server.stop();
  });

  const createConnection = async (teamId: string) => {
    const connection = await Connection.create({
      team: teamId,
      name: 'Upstream Echo',
      host: upstreamUrl,
      username: 'default',
      password: '',
    });
    return connection._id.toString();
  };

  it('forwards a text/plain SQL body verbatim', async () => {
    const { agent, team } = await getLoggedInAgent(server);
    const connectionId = await createConnection(team._id.toString());

    const sql = 'SELECT count() FROM system.tables FORMAT JSON';
    await agent
      .post(
        '/clickhouse-proxy/?query_id=test-text&cancel_http_readonly_queries_on_client_close=0',
      )
      .set('x-hyperdx-connection-id', connectionId)
      .set('Content-Type', 'text/plain')
      .send(sql)
      .expect(200);

    expect(captured).toHaveLength(1);
    expect(captured[0].body.toString()).toBe(sql);
    const { searchParams } = new URL(captured[0].url ?? '', upstreamUrl);
    expect(
      searchParams.get('cancel_http_readonly_queries_on_client_close'),
    ).toBe('1');
    expect(searchParams.get('readonly')).toBe('2');
    // Connection credentials are attached server-side.
    expect(captured[0].headers['x-clickhouse-user']).toBe('default');
  });

  it('preserves admin write access', async () => {
    const { agent, team } = await getLoggedInAgent(server);
    const connectionId = await createConnection(team._id.toString());

    await agent
      .post('/clickhouse-proxy/')
      .set('x-hyperdx-connection-id', connectionId)
      .type('text/plain')
      .send('INSERT INTO example VALUES (1)')
      .expect(200);

    const { searchParams } = new URL(captured[0].url ?? '', upstreamUrl);
    expect(searchParams.has('readonly')).toBe(false);
  });

  it('forwards a large multipart/form-data body byte-for-byte (unparsed stream passthrough)', async () => {
    const { agent, team } = await getLoggedInAgent(server);
    const connectionId = await createConnection(team._id.toString());

    // Mirror the client's multipart output: a `query` part plus one
    // `param_*` part per bound parameter, past the 4096-byte URL budget.
    const boundary = '----clickhouse-js-test-boundary';
    const parts: string[] = [
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="query"\r\n\r\n` +
        `SELECT Key FROM rollup WHERE Key IN ({p0:String}) FORMAT JSON\r\n`,
    ];
    for (let i = 0; i < 120; i++) {
      parts.push(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="param_HYPERDX_PARAM_${i}"\r\n\r\n` +
          `some.rather.long.map.attribute.key.number.${i}\r\n`,
      );
    }
    parts.push(`--${boundary}--\r\n`);
    const body = parts.join('');
    expect(Buffer.byteLength(body)).toBeGreaterThan(4096);

    await agent
      .post('/clickhouse-proxy/?query_id=test-multipart')
      .set('x-hyperdx-connection-id', connectionId)
      .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
      .send(body)
      .expect(200);

    expect(captured).toHaveLength(1);
    expect(captured[0].headers['content-type']).toBe(
      `multipart/form-data; boundary=${boundary}`,
    );
    expect(captured[0].body.toString()).toBe(body);
    expect(captured[0].headers['content-length']).toBe(
      String(Buffer.byteLength(body)),
    );
  });

  it('removes a superseded long-range query from ClickHouse after the client disconnects', async () => {
    const credentials = {
      email: 'cancellation@example.com',
      password: 'CancellationTest1!',
    };
    const { agent, team } = await getLoggedInAgent(server, credentials);
    const login = await agent
      .post('/login/password')
      .send(credentials)
      .expect(303);
    const cookies: string[] = login.headers['set-cookie'];
    const cookie = cookies.map(value => value.split(';', 1)[0]).join('; ');
    const connection = await Connection.create({
      team: team._id.toString(),
      name: 'Test ClickHouse',
      host: config.CLICKHOUSE_HOST,
      username: config.CLICKHOUSE_USER,
      password: config.CLICKHOUSE_PASSWORD,
    });
    const client = createClient({
      url: config.CLICKHOUSE_HOST,
      username: config.CLICKHOUSE_USER,
      password: config.CLICKHOUSE_PASSWORD,
    });
    const controlId = randomUUID();
    const previousId = randomUUID();
    const sql = `SELECT sum(number + sleepEachRow(0.001))
      FROM numbers(25000)
      WHERE toDateTime(number) BETWEEN toDateTime(0) AND toDateTime(86400)
      SETTINGS max_block_size = 1000, max_threads = 1`;
    const isActive = async (queryId: string) => {
      const result = await client.query({
        query:
          'SELECT count() AS active FROM system.processes WHERE query_id = {id:String}',
        query_params: { id: queryId },
        format: 'JSONEachRow',
      });
      const [row] = await result.json<{ active: string }>();
      return Number(row?.active) === 1;
    };
    const waitForState = async (queryId: string, active: boolean) => {
      const start = Date.now();
      while ((await isActive(queryId)) !== active) {
        if (Date.now() - start >= 5000) {
          throw new Error(
            `Expected query ${queryId} to be ${active ? 'active' : 'gone'}`,
          );
        }
        await setTimeout(50);
      }
      return Date.now() - start;
    };
    const control = new AbortController();
    const controlQuery = client
      .query({
        query: sql,
        query_id: controlId,
        abort_signal: control.signal,
        clickhouse_settings: {
          readonly: '2',
          cancel_http_readonly_queries_on_client_close: 0,
        },
      })
      .catch(error => {
        if (!control.signal.aborted) throw error;
      });
    const previous = new AbortController();
    const proxyUrl = `http://127.0.0.1:${config.PORT}/clickhouse-proxy/`;
    try {
      await waitForState(controlId, true);
      control.abort();
      await controlQuery;
      await setTimeout(750);
      expect(await isActive(controlId)).toBe(true);

      const previousQuery = new Promise<void>((resolve, reject) => {
        const request = http.request(
          `${proxyUrl}?query_id=${previousId}`,
          {
            method: 'POST',
            headers: {
              cookie,
              'x-hyperdx-connection-id': connection.id,
              'content-type': 'text/plain',
              'content-length': Buffer.byteLength(sql),
            },
            signal: previous.signal,
          },
          response => {
            response.resume();
            response.on('end', resolve);
          },
        );
        request.on('error', reject);
        request.end(sql);
      });
      const outcome = previousQuery.catch((error: unknown) => error);
      await waitForState(previousId, true);
      previous.abort();
      const replacement = agent
        .post('/clickhouse-proxy/')
        .set('x-hyperdx-connection-id', connection.id)
        .type('text/plain')
        .send('SELECT 1')
        .expect(200)
        .then(response => response);
      expect(await outcome).toHaveProperty('code', 'ABORT_ERR');
      const stoppedInMs = await waitForState(previousId, false);
      expect(stoppedInMs).toBeLessThan(5000);
      console.log(
        `Cancellation proof: control active at 750 ms; proxied query gone after ${stoppedInMs} ms`,
      );

      await replacement;
    } finally {
      control.abort();
      previous.abort();
      await client.command({
        query: 'KILL QUERY WHERE query_id IN ({ids:Array(String)}) SYNC',
        query_params: { ids: [controlId, previousId] },
      });
      await client.close();
    }
  }, 20000);

  it('rejects requests without a connection id header', async () => {
    const { agent } = await getLoggedInAgent(server);

    await agent
      .post('/clickhouse-proxy/?query_id=test-no-conn')
      .set('Content-Type', 'text/plain')
      .send('SELECT 1')
      .expect(400);

    expect(captured).toHaveLength(0);
  });
});
