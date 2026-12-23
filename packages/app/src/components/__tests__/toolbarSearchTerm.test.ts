import { FilterSchema } from '@hyperdx/common-utils/dist/types';

import {
  buildToolbarSearchTerm,
  parseToolbarPath,
} from '@/components/toolbarSearchTerm';

describe('toolbar substring filters', () => {
  it('matches a literal substring without interpreting wildcard characters', () => {
    const filter = buildToolbarSearchTerm(
      {
        column: 'container_name',
        path: [],
        operator: 'contains',
        value: "index-worker_%*'x",
      },
      'String',
    );
    expect(FilterSchema.parse(filter)).toEqual(filter);
    expect(filter.condition).toBe(
      "positionCaseInsensitiveUTF8(ifNull(toString(`container_name`), ''), 'index-worker_%*\\'x') > 0",
    );
  });

  it('resolves nested native JSON, serialized JSON, and map keys', () => {
    const input = {
      column: 'payload',
      path: ['request', 'path'],
      operator: 'notContains' as const,
      value: 'index-worker',
    };
    expect(buildToolbarSearchTerm(input, 'JSON').condition).toContain(
      '`payload`.`request`.`path`',
    );
    expect(buildToolbarSearchTerm(input, 'String').condition).toContain(
      "JSONExtractString(`payload`, 'request', 'path')",
    );
    expect(
      buildToolbarSearchTerm(input, 'Map(String, String)').condition,
    ).toContain("`payload`['request.path']");
    expect(buildToolbarSearchTerm(input, 'JSON').condition).toMatch(/ = 0$/);
  });
});

describe('toolbar filter paths', () => {
  it('keeps escaped dots inside one key and drops a pasted column prefix', () => {
    const path = parseToolbarPath(
      'json_payload.payload\\.headers\\.source',
      'json_payload',
    );
    expect(path).toEqual(['payload.headers.source']);
    expect(
      buildToolbarSearchTerm(
        {
          column: 'json_payload',
          path,
          operator: 'include',
          value: 'MOBILE_USER',
        },
        'Map(String, String)',
      ).condition,
    ).toBe(
      "ifNull(toString(`json_payload`['payload.headers.source']), '') = 'MOBILE_USER'",
    );
  });

  it('splits unescaped dots into nested keys', () => {
    expect(parseToolbarPath(' request . path ', 'payload')).toEqual([
      'request',
      'path',
    ]);
    expect(parseToolbarPath('', 'payload')).toEqual([]);
  });
});
