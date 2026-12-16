import { filtersToQuery, parseQuery } from '@hyperdx/common-utils/dist/filters';
import type { Filter } from '@hyperdx/common-utils/dist/types';

import { toQuotedClickHouseKeyExpression } from './DBSearchPageFilters/utils';

export type SearchFilterPin = {
  field: string;
  value: string | boolean;
  columnType: string;
  excluded: boolean;
  paused?: boolean;
};

export function buildPinnedSearchFilters(
  pins: SearchFilterPin[],
  fields: ReadonlyMap<string, string>,
  existing: Filter[],
): Filter[] {
  if (pins.length === 0) return [];
  const knownColumns = new Set(fields.keys());
  const existingSelections = parseQuery(existing).filters;

  return pins.flatMap(pin => {
    if (pin.paused || fields.get(pin.field) !== pin.columnType) return [];

    const field = toQuotedClickHouseKeyExpression(pin.field, knownColumns);
    const selection = existingSelections[field];
    const polarity = pin.excluded ? 'excluded' : 'included';
    if (selection?.[polarity].has(pin.value)) return [];

    return filtersToQuery({
      [field]: {
        included: new Set(pin.excluded ? [] : [pin.value]),
        excluded: new Set(pin.excluded ? [pin.value] : []),
      },
    });
  });
}
