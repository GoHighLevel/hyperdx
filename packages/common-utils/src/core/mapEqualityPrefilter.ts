import { Parser } from 'node-sql-parser';

import { unquoteIdentifier } from '@/core/metadata';
import { HAS_ALL_TOKENS_CHUNK_SIZE } from '@/queryParser';

/** Collect necessary Map equalities without rewriting the original SQL. */
export function collectMapEqualityValues(
  condition: string,
  mapColumn: string,
): string[] {
  const values = new Set<string>();
  const column = unquoteIdentifier(mapColumn);

  const collect = (node: unknown): void => {
    if (
      node == null ||
      typeof node !== 'object' ||
      !('type' in node) ||
      node.type !== 'binary_expr' ||
      !('operator' in node) ||
      !('left' in node) ||
      !('right' in node)
    ) {
      return;
    }
    if (node.operator === 'AND') {
      collect(node.left);
      collect(node.right);
      return;
    }
    if (node.operator !== '=') return;

    const { left, right } = node;
    if (
      left == null ||
      typeof left !== 'object' ||
      !('type' in left) ||
      left.type !== 'column_ref' ||
      !('table' in left) ||
      left.table != null ||
      !('column' in left) ||
      left.column == null ||
      typeof left.column !== 'object' ||
      !('expr' in left.column) ||
      left.column.expr == null ||
      typeof left.column.expr !== 'object' ||
      !('value' in left.column.expr) ||
      left.column.expr.value !== column ||
      !('array_index' in left) ||
      !Array.isArray(left.array_index) ||
      left.array_index.length !== 1
    ) {
      return;
    }
    const index = left.array_index[0]?.index;
    if (
      index?.type !== 'single_quote_string' ||
      typeof index.value !== 'string' ||
      right == null ||
      typeof right !== 'object' ||
      !('type' in right) ||
      right.type !== 'single_quote_string' ||
      !('value' in right) ||
      typeof right.value !== 'string'
    ) {
      return;
    }

    const value = right.value;
    // Numeric JSON spellings need not survive Map conversion (e.g. 1.0 -> 1).
    if (
      /^[A-Za-z0-9 _.:-]+$/.test(value) &&
      /[A-Za-z0-9]/.test(value) &&
      Number.isNaN(Number(value)) &&
      (value.match(/[A-Za-z0-9]+/g)?.length ?? 0) <= HAS_ALL_TOKENS_CHUNK_SIZE
    ) {
      values.add(value);
    }
  };

  try {
    const ast = new Parser().astify(`SELECT 1 FROM t WHERE ${condition}`, {
      database: 'Postgresql',
    });
    if (Array.isArray(ast) || ast.type !== 'select') return [];
    collect(ast.where);
    return [...values];
  } catch {
    // Unsupported SQL must retain its original filtering semantics.
    return [];
  }
}
