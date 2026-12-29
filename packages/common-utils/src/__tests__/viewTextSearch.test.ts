import { getPassthroughViewTables } from '@/core/viewTextSearch';

describe('getPassthroughViewTables', () => {
  it('resolves static UNION ALL branches with identical passthrough projections', () => {
    expect(
      getPassthroughViewTables(
        'SELECT timestamp, raw_log FROM logs.a UNION ALL SELECT timestamp, raw_log FROM logs.b',
      ),
    ).toEqual({
      columns: ['timestamp', 'raw_log'],
      tables: [
        { database: 'logs', table: 'a' },
        { database: 'logs', table: 'b' },
      ],
    });
  });

  it.each([
    'SELECT * FROM logs.a',
    'SELECT lower(raw_log) AS raw_log FROM logs.a',
    'SELECT raw_log AS message FROM logs.a',
    'SELECT raw_log FROM logs.a UNION ALL SELECT other FROM logs.b',
    'SELECT timestamp, raw_log FROM logs.a UNION ALL SELECT raw_log, timestamp FROM logs.b',
    'SELECT raw_log FROM logs.a UNION SELECT raw_log FROM logs.b',
    'SELECT raw_log FROM logs.a JOIN logs.b ON a.id = b.id',
    "SELECT raw_log FROM merge(logs, 'a.*')",
    'SELECT raw_log FROM (SELECT raw_log FROM logs.a) x',
    'WITH a AS (SELECT raw_log FROM logs.b) SELECT raw_log FROM a',
    'SELECT raw_log FROM logs.a LIMIT 10',
    'SELECT DISTINCT raw_log FROM logs.a',
    'SELECT raw_log FROM logs.a; SELECT raw_log FROM logs.b',
    'not sql',
  ])('conservatively rejects unsupported lineage: %s', sql => {
    expect(getPassthroughViewTables(sql)).toBeUndefined();
  });

  it('bounds the number of branches', () => {
    const sql = Array.from(
      { length: 17 },
      (_, i) => `SELECT raw_log FROM logs.t${i}`,
    ).join(' UNION ALL ');
    expect(getPassthroughViewTables(sql)).toBeUndefined();
  });

  it('allows quoted identifiers, table aliases and a single static branch', () => {
    expect(
      getPassthroughViewTables('SELECT a."raw_log" FROM "logs"."events" a'),
    ).toEqual({
      columns: ['raw_log'],
      tables: [{ database: 'logs', table: 'events' }],
    });
    expect(
      getPassthroughViewTables('SELECT raw_log FROM events')?.tables,
    ).toEqual([{ database: undefined, table: 'events' }]);
  });

  it.each([
    '',
    ' '.repeat(128_001),
    'SELECT raw_log, raw_log FROM logs.a',
    'SELECT b.raw_log FROM logs.a',
    'SELECT raw_log FROM logs.a UNION ALL SELECT raw_log, timestamp FROM logs.b',
  ])('rejects ambiguous projections and oversized input', sql => {
    expect(getPassthroughViewTables(sql)).toBeUndefined();
  });
});
