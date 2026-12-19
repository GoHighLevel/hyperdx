import * as SQLParser from 'node-sql-parser';
import { z } from 'zod';

const identifier = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const passthroughColumn = z.object({
  expr: z
    .object({
      type: z.literal('column_ref'),
      table: identifier.nullish(),
      column: z.union([
        identifier,
        z.object({ expr: z.object({ value: identifier }) }),
      ]),
    })
    .strict(),
  as: z.null().optional(),
});
const passthroughSelect = z
  .object({
    type: z.literal('select'),
    with: z.null().optional(),
    options: z.null().optional(),
    distinct: z
      .union([z.null(), z.object({ type: z.null() }).strict()])
      .optional(),
    columns: z.array(passthroughColumn).min(1),
    from: z
      .array(
        z
          .object({
            db: identifier.nullish(),
            table: identifier,
            as: identifier.nullish(),
          })
          .strict(),
      )
      .length(1),
    into: z.object({ position: z.null() }).strict().nullish(),
    where: z.null().optional(),
    groupby: z.null().optional(),
    having: z.null().optional(),
    orderby: z.null().optional(),
    limit: z
      .object({ seperator: z.string(), value: z.array(z.never()).length(0) })
      .strict()
      .nullish(),
    window: z.null().optional(),
    set_op: z.literal('union all').optional(),
    _next: z.unknown().optional(),
  })
  .strict();

/** Only static, identical projections can safely inherit an index expression. */
export function getPassthroughViewTables(selectQuery: string):
  | {
      columns: string[];
      tables: { database: string | undefined; table: string }[];
    }
  | undefined {
  // Bound parsing and metadata fan-out independently of the caller's SQL size.
  if (!selectQuery || selectQuery.length > 128_000) return undefined;
  let ast: unknown;
  try {
    ast = new SQLParser.Parser().astify(selectQuery, {
      database: 'Postgresql',
    });
  } catch {
    // Unsupported ClickHouse syntax must keep the existing search path.
    return undefined;
  }

  const tables: { database: string | undefined; table: string }[] = [];
  let columns: string[] | undefined;
  while (ast != null) {
    if (tables.length >= 16) return undefined;
    const parsed = passthroughSelect.safeParse(ast);
    if (!parsed.success) return undefined;
    const branch = parsed.data;
    const from = branch.from[0];
    const names = branch.columns.map(({ expr }) =>
      typeof expr.column === 'string' ? expr.column : expr.column.expr.value,
    );
    if (
      new Set(names).size !== names.length ||
      branch.columns.some(
        ({ expr }) =>
          expr.table != null && expr.table !== (from.as ?? from.table),
      ) ||
      (columns != null && JSON.stringify(columns) !== JSON.stringify(names)) ||
      (branch._next != null && branch.set_op !== 'union all')
    )
      return undefined;
    columns = names;
    tables.push({ database: from.db ?? undefined, table: from.table });
    ast = branch._next;
  }
  return columns ? { columns, tables } : undefined;
}
