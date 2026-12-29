import SqlString from 'sqlstring';
import { splitLuceneField } from '@hyperdx/common-utils/dist/queryParser';
import type {
  Filter,
  ToolbarSearchTerm,
} from '@hyperdx/common-utils/dist/types';

export function toolbarSearchField(
  term: Pick<ToolbarSearchTerm, 'column' | 'path'>,
) {
  return [term.column, ...term.path].join('.');
}

/**
 * Users paste field names copied from the search bar, so honor lucene `\.`
 * escapes and drop a leading `<column>.` prefix.
 */
export function parseToolbarPath(input: string, column: string): string[] {
  const path = input.trim()
    ? splitLuceneField(input.trim()).map(key => key.trim())
    : [];
  return path.length > 1 && path[0] === column ? path.slice(1) : path;
}

export function getToolbarSearchTerm(
  filter: Filter,
): ToolbarSearchTerm | undefined {
  return filter.type === 'sql' ? filter.toolbarTerm : undefined;
}

export function buildToolbarSearchTerm(
  term: ToolbarSearchTerm,
  columnType: string,
) {
  const column = SqlString.escapeId(term.column, true);
  let expression = column;
  if (term.path.length) {
    if (columnType.startsWith('JSON')) {
      expression = [
        column,
        ...term.path.map(key => SqlString.escapeId(key, true)),
      ].join('.');
    } else if (columnType.startsWith('Map(')) {
      expression = `${column}[${SqlString.escape(term.path.join('.'))}]`;
    } else {
      const args = [
        column,
        ...term.path.map(key => SqlString.escape(key)),
      ].join(', ');
      expression = `if(JSONType(${args}) = 'String', JSONExtractString(${args}), JSONExtractRaw(${args}))`;
    }
  }
  const text = `ifNull(toString(${expression}), '')`;
  const value = SqlString.escape(term.value);
  const condition =
    term.operator === 'contains' || term.operator === 'notContains'
      ? `positionCaseInsensitiveUTF8(${text}, ${value}) ${term.operator === 'contains' ? '>' : '='} 0`
      : `${text} ${term.operator === 'include' ? '=' : '!='} ${value}`;
  return { type: 'sql' as const, condition, toolbarTerm: term };
}

export function sameToolbarSearchTerm(
  a: ToolbarSearchTerm,
  b: ToolbarSearchTerm,
) {
  return (
    a.column === b.column &&
    a.operator === b.operator &&
    a.value === b.value &&
    a.path.length === b.path.length &&
    a.path.every((key, index) => key === b.path[index])
  );
}
