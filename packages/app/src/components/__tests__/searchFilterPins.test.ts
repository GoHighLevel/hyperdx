import { buildPinnedSearchFilters } from '@/components/searchFilterPins';

const fields = new Map([['path', 'String']]);
const pin = {
  field: 'path',
  value: '/share',
  columnType: 'String',
  excluded: false,
};

describe('buildPinnedSearchFilters', () => {
  it('applies only compatible enabled filters', () => {
    const retained = buildPinnedSearchFilters(
      [
        pin,
        { ...pin, field: 'unknown' },
        { ...pin, columnType: 'UInt64' },
        { ...pin, value: '/paused', paused: true },
        { ...pin, value: '/private', excluded: true },
      ],
      fields,
      [],
    );
    expect(retained).toEqual([
      { type: 'sql', condition: "path IN ('/share')" },
      { type: 'sql', condition: "path NOT IN ('/private')" },
    ]);
  });

  it('avoids duplicating a selection already in the search', () => {
    expect(
      buildPinnedSearchFilters([pin], fields, [
        { type: 'sql', condition: "path IN ('/share', '/other')" },
      ]),
    ).toEqual([]);
  });
});
