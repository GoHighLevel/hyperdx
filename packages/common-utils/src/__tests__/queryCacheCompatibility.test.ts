import { disableInlineQueryCache } from '@/clickhouse/queryCacheCompatibility';

describe('disableInlineQueryCache', () => {
  it.each([
    ['SELECT 1', 'SELECT 1'],
    [
      'SELECT 1 SETTINGS use_query_cache = 1',
      'SELECT 1 SETTINGS use_query_cache = 0',
    ],
    [
      "SELECT 1 SETTINGS use_query_cache='true', max_threads=2;",
      'SELECT 1 SETTINGS use_query_cache=0, max_threads=2;',
    ],
    [
      'SELECT 1 SETTINGS use_query_cache={cache:Bool} FORMAT JSON',
      'SELECT 1 SETTINGS use_query_cache=0 FORMAT JSON',
    ],
    [
      'SELECT 1 SETTINGS `use_query_cache`=true',
      'SELECT 1 SETTINGS `use_query_cache`=0',
    ],
    [
      "SELECT 'SETTINGS use_query_cache=1' AS message",
      "SELECT 'SETTINGS use_query_cache=1' AS message",
    ],
    [
      'SELECT use_query_cache=1 FROM logs',
      'SELECT use_query_cache=1 FROM logs',
    ],
    [
      'SELECT settings, use_query_cache=1 FROM logs',
      'SELECT settings, use_query_cache=1 FROM logs',
    ],
    [
      'SELECT 1 -- SETTINGS use_query_cache=1',
      'SELECT 1 -- SETTINGS use_query_cache=1',
    ],
    [
      'SELECT 1 /* outer /* SETTINGS use_query_cache=1 */ comment */',
      'SELECT 1 /* outer /* SETTINGS use_query_cache=1 */ comment */',
    ],
    [
      'SELECT $$SETTINGS use_query_cache=1$$',
      'SELECT $$SETTINGS use_query_cache=1$$',
    ],
    [
      'SELECT $tag$SETTINGS use_query_cache=1$tag$',
      'SELECT $tag$SETTINGS use_query_cache=1$tag$',
    ],
    [
      'SELECT * FROM (SELECT 1 SETTINGS use_query_cache=1) SETTINGS use_query_cache=1',
      'SELECT * FROM (SELECT 1 SETTINGS use_query_cache=0) SETTINGS use_query_cache=0',
    ],
    [
      'SELECT 1 SETTINGS use_query_cache /* key */ = /* value */ 1',
      'SELECT 1 SETTINGS use_query_cache /* key */ = /* value */ 0',
    ],
  ])('edits only SETTINGS in %s', (sql, expected) => {
    expect(disableInlineQueryCache(sql)).toBe(expected);
  });
  it.each([
    "SELECT 'it\\'s SETTINGS use_query_cache=1' SETTINGS use_query_cache=1",
    "SELECT 'escaped '' SETTINGS use_query_cache=1' SETTINGS use_query_cache=1",
    'SELECT 1 SETTINGS use_query_cache=1 # use_query_cache=1',
  ])('preserves escaped literals and trailing comments: %s', sql => {
    const expected = sql.replace(
      /SETTINGS use_query_cache=1(?= #|$)/,
      'SETTINGS use_query_cache=0',
    );
    expect(disableInlineQueryCache(sql)).toBe(expected);
  });

  it.each([
    "SELECT 'unterminated",
    'SELECT /* unterminated',
    'SELECT $tag$unterminated',
    'SELECT 1 SETTINGS use_query_cache=1.0',
  ])('declines uncertain SQL: %s', sql => {
    expect(disableInlineQueryCache(sql)).toBeUndefined();
  });

  it('bounds SQL analysis', () => {
    expect(disableInlineQueryCache(' '.repeat(128001))).toBeUndefined();
  });

  it('declines unsupported expressions', () => {
    expect(
      disableInlineQueryCache('SELECT 1 SETTINGS use_query_cache=if(1,1,0)'),
    ).toBeUndefined();
  });
});
