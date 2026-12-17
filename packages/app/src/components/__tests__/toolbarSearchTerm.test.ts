import { FilterSchema } from '@hyperdx/common-utils/dist/types';

import { buildToolbarSearchTerm } from '@/components/toolbarSearchTerm';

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
