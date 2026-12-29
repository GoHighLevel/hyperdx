import { filtersToQuery, parseQuery } from '@hyperdx/common-utils/dist/filters';
import type {
  Filter,
  ToolbarSearchTerm,
} from '@hyperdx/common-utils/dist/types';

import { toQuotedClickHouseKeyExpression } from './DBSearchPageFilters/utils';
import {
  buildToolbarSearchTerm,
  getToolbarSearchTerm,
  sameToolbarSearchTerm,
} from './toolbarSearchTerm';

export type SearchFilterPin = {
  field: string;
  value: string | boolean;
  columnType: string;
  excluded: boolean;
  paused?: boolean;
  term?: ToolbarSearchTerm;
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
    if (
      pin.paused ||
      fields.get(pin.term?.column ?? pin.field) !== pin.columnType
    )
      return [];
    if (pin.term) {
      const term = pin.term;
      if (
        existing.some(filter => {
          const candidate = getToolbarSearchTerm(filter);
          return candidate && sameToolbarSearchTerm(candidate, term);
        })
      )
        return [];
      return [buildToolbarSearchTerm(term, pin.columnType)];
    }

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
