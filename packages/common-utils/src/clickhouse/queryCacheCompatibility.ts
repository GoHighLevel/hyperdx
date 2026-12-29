type SqlToken = { text: string; start: number; end: number };

/** Preserve SQL byte-for-byte except explicit cache setting values. */
export function disableInlineQueryCache(query: string): string | undefined {
  if (query.length > 128_000) return undefined;
  const tokens: SqlToken[] = [];
  for (let i = 0; i < query.length; ) {
    if (/\s/.test(query[i])) {
      i++;
      continue;
    }
    if (query.startsWith('--', i) || query[i] === '#') {
      const end = query.indexOf('\n', i);
      i = end < 0 ? query.length : end;
      continue;
    }
    if (query.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (i < query.length && depth > 0) {
        if (query.startsWith('/*', i)) {
          depth++;
          i += 2;
        } else if (query.startsWith('*/', i)) {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth) return undefined;
      continue;
    }
    const start = i;
    const delimiter = query[i];
    const heredoc =
      delimiter === '$'
        ? query.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)?.[0]
        : undefined;
    if (heredoc) {
      const end = query.indexOf(heredoc, i + heredoc.length);
      if (end < 0) return undefined;
      i = end + heredoc.length;
    } else if (delimiter === "'" || delimiter === '"' || delimiter === '`') {
      i++;
      let closed = false;
      while (i < query.length) {
        if (query[i] === '\\') {
          i += 2;
          continue;
        }
        if (query[i] === delimiter) {
          if (query[i + 1] === delimiter) {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return undefined;
    } else if (delimiter === '{') {
      const end = query.indexOf('}', i + 1);
      if (end < 0) return undefined;
      i = end + 1;
    } else if (/[A-Za-z0-9_]/.test(delimiter)) {
      while (i < query.length && /[A-Za-z0-9_]/.test(query[i])) i++;
    } else i++;
    tokens.push({ text: query.slice(start, i), start, end: i });
  }

  let depth = 0;
  const settingDepths = new Set<number>();
  const replacements: SqlToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const upper = token.text.toUpperCase();
    if (token.text === '(') {
      depth++;
      continue;
    }
    if (token.text === ')') {
      settingDepths.delete(depth);
      depth--;
      continue;
    }
    if (['FORMAT', 'UNION', 'INTO', ';'].includes(upper))
      settingDepths.delete(depth);
    if (upper === 'SETTINGS' && tokens[i + 2]?.text === '=') {
      settingDepths.add(depth);
      continue;
    }
    const key = token.text.replace(/^[`"]|[`"]$/g, '').toLowerCase();
    if (
      settingDepths.has(depth) &&
      key === 'use_query_cache' &&
      [',', 'SETTINGS'].includes(tokens[i - 1]?.text.toUpperCase()) &&
      tokens[i + 1]?.text === '='
    ) {
      const value = tokens[i + 2];
      const next = tokens[i + 3]?.text.toUpperCase();
      // Refuse expressions rather than risk changing a predicate or a parameter type.
      if (
        !value ||
        !/^(?:[01]|true|false|'(?:[01]|true|false)'|\{[A-Za-z_][A-Za-z0-9_]*\s*:\s*(?:Bool|U?Int\d*)\})$/i.test(
          value.text,
        ) ||
        (next != null &&
          ![',', ')', ';', 'FORMAT', 'UNION', 'INTO'].includes(next))
      )
        return undefined;
      replacements.push(value);
    }
  }
  const result: string[] = [];
  let cursor = 0;
  for (const token of replacements) {
    result.push(query.slice(cursor, token.start), '0');
    cursor = token.end;
  }
  result.push(query.slice(cursor));
  return result.join('');
}
