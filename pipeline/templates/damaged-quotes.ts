// Detects quotes and citations where a leading dollar amount before a thousands comma was
// accidentally stripped (e.g., shell variable expansion turning "$144,000" into ",000").

export type DamagedDollarQuote = {
  readonly line: number;
  readonly snippet: string;
};

/**
 * Matches a bare thousands-group `,DDD` preceded by whitespace, `(`, `[`, `'`, `"`, or line start,
 * where shell expansion ate `$<digits>` (for example `at ,925 each` or `(,000)`).
 */
const DAMAGED_DOLLAR_RE = /(?:^|[\s(['"]),\d{3}(?!\d)/u;

/** YAML quote and citation lines scanned for missing dollar amounts. */
const QUOTE_OR_CITATION_LINE_RE = /^\s*(?:quote|citation)\s*:/u;

/**
 * Scans YAML text for `quote:` or `citation:` lines (including indented continuation lines)
 * containing a bare thousands comma left behind by a stripped dollar amount.
 */
export function findDamagedDollarQuotes(yamlText: string): DamagedDollarQuote[] {
  const lines = yamlText.split('\n');
  const hits: DamagedDollarQuote[] = [];
  let inCheckedField = false;
  let fieldIndent = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;

    if (QUOTE_OR_CITATION_LINE_RE.test(line)) {
      inCheckedField = true;
      fieldIndent = indent;
      const colonIdx = line.indexOf(':');
      const value = line.slice(colonIdx + 1);
      if (DAMAGED_DOLLAR_RE.test(value)) {
        hits.push({ line: i + 1, snippet: trimmed });
      }
      continue;
    }

    if (inCheckedField && indent > fieldIndent && !/^\s*[\w-]+\s*:/u.test(line)) {
      if (DAMAGED_DOLLAR_RE.test(line)) {
        hits.push({ line: i + 1, snippet: trimmed });
      }
      continue;
    }

    inCheckedField = false;
  }

  return hits;
}
