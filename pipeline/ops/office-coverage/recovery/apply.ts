// Cited cycle rows written into a state's `data/local-cycles/<st>.yaml` text. A seat that already
// has a row keeps it untouched when the two cycles elect in the same years, and is reported as a
// conflict, still untouched, when they do not. New rows go after the unit's last row, or at the end
// under the unit's name. Every other line of the file is kept as it is, so applying the same rows
// again changes nothing.
import { isDeepStrictEqual } from 'node:util';
import { localCycleKey, parseLocalCycles } from '../../../stages/expand/local-cycles.ts';
import type { LocalCycleRow } from '../../../stages/expand/local-cycles.ts';

export class ApplyError extends Error {
  override readonly name = 'ApplyError';
}

export type ApplyOutcome = {
  readonly key: string;
  readonly outcome: 'added' | 'unchanged' | 'conflict';
};

const PLAIN = /^[A-Za-z][A-Za-z0-9 .()-]*$/;
const RESERVED = /^(?:true|false|yes|no|on|off|null|y|n|~)$/i;

/** A YAML scalar: plain when that is safe, else single-quoted with each quote doubled. */
function scalar(value: string, quoted: boolean): string {
  if (!quoted && PLAIN.test(value) && !RESERVED.test(value) && !value.endsWith(' ')) {
    return value;
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/** One row in the file's own layout. */
export function rowText(row: LocalCycleRow): string {
  return [
    `- state: ${row.state}`,
    `  unit_key: ${scalar(row.unit_key, true)}`,
    `  office_type_id: ${row.office_type_id}`,
    `  seat_label: ${row.seat_label === null ? 'null' : scalar(row.seat_label, false)}`,
    `  first: ${String(row.first)}`,
    `  every: ${String(row.every)}`,
    `  source_url: ${scalar(row.source_url, true)}`,
    `  quote: ${scalar(row.quote, true)}`,
    `  read_on: ${scalar(row.read_on, true)}`,
  ].join('\n');
}

function sameYears(a: LocalCycleRow, b: LocalCycleRow): boolean {
  return a.every === b.every && (a.first - b.first) % a.every === 0;
}

/**
 * `rows` (all of one unit) applied to `text`, the state's file. Throws ApplyError when the rows
 * are of more than one unit or another state, or when the result would not read back as the old
 * rows with the new ones added.
 */
export function applyRows(input: {
  readonly text: string;
  readonly state: string;
  readonly unitName: string;
  readonly rows: readonly LocalCycleRow[];
}): { readonly text: string; readonly outcomes: readonly ApplyOutcome[] } {
  const label = `data/local-cycles/${input.state.toLowerCase()}.yaml`;
  const units = new Set(input.rows.map((row) => row.unit_key));
  if (units.size > 1 || input.rows.some((row) => row.state !== input.state)) {
    throw new ApplyError('rows of one unit of the file state only');
  }
  const existing = input.text.trim() === '' ? [] : parseLocalCycles(input.text, input.state, label);
  const byKey = new Map(existing.map((row) => [localCycleKey(row), row]));
  const outcomes: ApplyOutcome[] = [];
  const added: LocalCycleRow[] = [];
  for (const row of input.rows) {
    const key = localCycleKey(row);
    const old = byKey.get(key);
    if (old === undefined) {
      added.push(row);
      byKey.set(key, row);
      outcomes.push({ key, outcome: 'added' });
    } else {
      outcomes.push({ key, outcome: sameYears(old, row) ? 'unchanged' : 'conflict' });
    }
  }
  if (added.length === 0) {
    return { text: input.text, outcomes };
  }
  const lines = input.text.split('\n');
  const starts = lines.flatMap((line, i) => (line.startsWith('- ') ? [i] : []));
  if (starts.length !== existing.length) {
    throw new ApplyError(`${label}: each row must start with "- " at the line start`);
  }
  const unit = [...units][0];
  let last = -1;
  existing.forEach((row, i) => {
    if (row.unit_key === unit) {
      last = i;
    }
  });
  const block = added.map(rowText).join('\n');
  let out: string;
  if (last === -1) {
    const body = input.text.replace(/\n*$/, '');
    out = `${body === '' ? '' : `${body}\n\n`}# ${input.unitName}\n${block}\n`;
  } else {
    let end = (starts[last + 1] ?? lines.length) - 1;
    while (end > (starts[last] ?? 0) && /^\s*(#.*)?$/.test(lines[end] ?? '')) {
      end -= 1;
    }
    out = [...lines.slice(0, end + 1), block, ...lines.slice(end + 1)].join('\n');
  }
  const reread = parseLocalCycles(out, input.state, label);
  const addedKeys = new Set(added.map(localCycleKey));
  const kept = reread.filter((row) => !addedKeys.has(localCycleKey(row)));
  const fresh = reread.filter((row) => addedKeys.has(localCycleKey(row)));
  if (!isDeepStrictEqual(kept, existing) || !isDeepStrictEqual(fresh, added)) {
    throw new ApplyError(`${label}: the rows would not read back unchanged`);
  }
  return { text: out, outcomes };
}
