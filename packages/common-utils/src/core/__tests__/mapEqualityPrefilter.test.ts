import { collectMapEqualityValues } from '@/core/mapEqualityPrefilter';

describe('collectMapEqualityValues', () => {
  it.each([
    ["json_payload['message'] = 'x y'", ['x y']],
    ["((`json_payload`['message'] = 'x y'))", ['x y']],
    [
      "json_payload['a'] = 'first' AND (json_payload['b'] = 'second' AND status = 1)",
      ['first', 'second'],
    ],
    [
      "json_payload['a'] = 'first' AND (json_payload['b'] = 'second' OR status = 1)",
      ['first'],
    ],
    ["json_payload['a'] = 'same' AND json_payload['b'] = 'same'", ['same']],
    ["json_payload['ip'] = '192.168.1.2'", ['192.168.1.2']],
    ["json_payload['ip'] = '2001:db8::1'", ['2001:db8::1']],
    ["json_payload['message'] = 'a_B.c-d:e f'", ['a_B.c-d:e f']],
    ["json_payload['message'] = '  word  '", ['  word  ']],
    [
      `json_payload['message'] = '${Array(50).fill('word').join(' ')}'`,
      [Array(50).fill('word').join(' ')],
    ],
  ])('collects safe conjuncts from %s', (condition, expected) => {
    expect(collectMapEqualityValues(condition, 'json_payload')).toEqual(
      expected,
    );
  });

  it('accepts a backquoted configured column', () => {
    expect(
      collectMapEqualityValues("json_payload['k'] = 'word'", '`json_payload`'),
    ).toEqual(['word']);
  });

  it.each([
    "json_payload['a'] = 'first' OR json_payload['b'] = 'second'",
    "NOT (json_payload['a'] = 'first')",
    "NOT json_payload['a'] = 'first'",
    "if(json_payload['a'] = 'first', 1, 0)",
    "json_payload['a'] IN ('first')",
    "json_payload['a'] != 'first'",
    "json_payload['a'] <> 'first'",
    "json_payload['a'] > 'first'",
    "(json_payload['a'] = 'first') = 0",
    "0 = (json_payload['a'] = 'first')",
    "other['a'] = 'first'",
    "t.json_payload['a'] = 'first'",
    "json_payload[1] = 'first'",
    "json_payload['a']['b'] = 'first'",
    "json_payload['a'] = concat('first', 'second')",
    "'first' = json_payload['a']",
    "json_payload['a'] = 'path/to/file'",
    "json_payload['a'] = 'a%word'",
    "json_payload['a'] = 'a\\nb'",
    "json_payload['a'] = 'café'",
    "json_payload['a'] = '1.0'",
    "json_payload['a'] = ' 1 '",
    "json_payload['a'] = '-1.5'",
    "json_payload['a'] = '1e3'",
    "json_payload['a'] = '0xFF'",
    "json_payload['a'] = 'Infinity'",
    "json_payload['a'] = ''",
    "json_payload['a'] = ' _.:-- '",
    "json_payload['a'] = 'word' AND (",
    "json_payload['a'] = 'word'; SELECT 1",
    `json_payload['a'] = '${Array(51).fill('word').join(' ')}'`,
  ])('rejects %s', condition => {
    expect(collectMapEqualityValues(condition, 'json_payload')).toEqual([]);
  });
});
