// Lines and fields of a `.fec` file (PIPE-fec-reader rule 1). Lines end at '\n' only and fields are
// separated by ASCII 28; values may hold ASCII 29 and 30, U+0085, U+2028, form feeds and vertical
// tabs, so no other character ever splits a line or a field.
import { RECORD_TYPES } from './kept-fields.ts';
import type { FecLineType } from './kept-fields.ts';

export const FIELD_SEPARATOR = '\u001c';

/** UTF-8 (non-fatal); split on '\n' only; one trailing '\r' removed; empty lines skipped; `n` is the 1-based line number. */
export function splitLines(
  bytes: Uint8Array,
): readonly { readonly n: number; readonly text: string }[] {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const out: { n: number; text: string }[] = [];
  const raw = text.split('\n');
  for (let index = 0; index < raw.length; index += 1) {
    const line = raw[index] ?? '';
    const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (trimmed !== '') {
      out.push({ n: index + 1, text: trimmed });
    }
  }
  return out;
}

export function splitFields(line: string): readonly string[] {
  return line.split(FIELD_SEPARATOR);
}

const BY_RECORD_TYPE: ReadonlyMap<string, FecLineType> = new Map(
  (Object.entries(RECORD_TYPES) as [FecLineType, readonly string[]][]).flatMap(([type, codes]) =>
    codes.map((code) => [code, type] as const),
  ),
);

/** The line type of a line's record type, case-insensitive; `HDR` for the header; null for every other record. */
export function recordTypeOf(fields: readonly string[]): FecLineType | 'HDR' | null {
  const code = (fields[0] ?? '').trim().toUpperCase();
  if (code === 'HDR') {
    return 'HDR';
  }
  return BY_RECORD_TYPE.get(code) ?? null;
}
