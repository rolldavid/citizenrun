// Shared zero-contact name normalization and status filtering for statewide judicial branch
// rosters. Rejects vacancies, senior/retired/emeritus/pro-tem/appointed-auxiliary titles, and any
// contact data before a row is ever constructed.
import { hasUnsafeComma, holderName, words } from './types.ts';
import type { HolderName } from './types.ts';

const NON_SITTING_JUDICIAL =
  /\b(?:vacan\w*|unfilled|open|tbd|pending|unknown|none|n\/a|senior|retir\w*|emeritus|former|past|deceased|pro\s+tem|pro\s+tempore|reserve|recusal|assigned|acting|interim|temporary|magistrate|commissioner|referee|standing\s+master|special\s+master|hearing\s+officer|administrator|administrative|clerk|reporter|bailiff|assistant|deputy|staff|counsel|secretary|coordinator|director|manager|officer|superintendent|visiting|recalled|supernumerary|inactive|candidate|elect)\b/iu;

const HONORIFIC_PREFIX =
  /^(?:(?:the\s+)?honorable|hon\.?|(?:associate\s+)?presiding\s+(?:circuit\s+|district\s+|superior\s+|county\s+)?(?:chief\s+)?(?:justice|judge)|(?:vice[\s-])?(?:deputy\s+)?chief\s+(?:regional\s+)?(?:circuit\s+|district\s+|superior\s+|county\s+)?(?:justice|judge)|president\s+judge|associate\s+(?:justice|judge)|(?:circuit|district|superior|county|probate|juvenile|chancery|municipal|appellate|supreme\s+court)\s+(?:court\s+)?(?:justice|judge)|justice|judge)\s+/iu;

const SUFFIX_AFTER_NAME =
  /,?\s+(?:chief\s+justice|presiding\s+justice|associate\s+justice|justice|chief\s+judge|presiding\s+judge|president\s+judge|judge|dist(?:rict)?\.?\s+\d+)$/iu;

const ROMAN_SUFFIX = /^(?:II|III|IV|V|VI)$/u;
const LOWER_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'das',
  'dos',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
  'ter',
  'ten',
  'y',
]);

function titleCaseToken(token: string, isFirst: boolean): string {
  const trailingComma = token.endsWith(',') ? ',' : '';
  const core = trailingComma ? token.slice(0, -1) : token;
  if (ROMAN_SUFFIX.test(core)) return core + trailingComma;
  if (/^(?:JR|SR)\.?$/iu.test(core)) {
    const clean = core.toUpperCase().startsWith('J') ? 'Jr.' : 'Sr.';
    return clean + trailingComma;
  }
  if (/^[A-Z]\.$/u.test(core)) return core + trailingComma;
  if (/^[A-Z]\.[A-Z]\.$/u.test(core)) return core + trailingComma;
  const lower = core.toLowerCase();
  if (!isFirst && LOWER_PARTICLES.has(lower)) return lower + trailingComma;
  // Handle hyphenated and apostrophe surnames (`O'BRIEN`, `SMITH-JONES`, `MCKNIGHT`).
  const cased = lower.replace(
    /(^|[-'’])([a-z])/gu,
    (_, sep: string, ch: string) => sep + ch.toUpperCase(),
  );
  const mcFixed = cased.replace(/^Mc([a-z])/u, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  return mcFixed + trailingComma;
}

/** Converts an ALL-CAPS judicial name into standard title case while preserving suffixes and initials. */
export function titleCaseJudicialName(raw: string): string {
  const text = words(raw);
  if (text === '' || text !== text.toUpperCase()) return text;
  return text
    .split(' ')
    .map((tok, idx) => titleCaseToken(tok, idx === 0))
    .join(' ');
}

/** Converts `Last[ Suffix], First [Middle]` into `First [Middle] Last[ Suffix]`. */
export function flipLastFirstName(raw: string): string {
  const text = words(raw);
  const commaSuffix = /^([^,]+),\s*(Jr\.?|Sr\.?|II|III|IV|V|VI),\s*(.+)$/iu.exec(text);
  if (commaSuffix !== null) {
    const last = commaSuffix[1] ?? '';
    const suffix = commaSuffix[2] ?? '';
    const given = commaSuffix[3] ?? '';
    return words(`${given} ${last}, ${suffix}`);
  }
  const spaceSuffix = /^([^,]+?)\s+(Jr\.?|Sr\.?|II|III|IV|V|VI),\s*(.+)$/iu.exec(text);
  if (spaceSuffix !== null) {
    const last = spaceSuffix[1] ?? '';
    const suffix = spaceSuffix[2] ?? '';
    const given = spaceSuffix[3] ?? '';
    return words(`${given} ${last} ${suffix}`);
  }
  const comma = text.indexOf(',');
  if (comma > 0) {
    const after = words(text.slice(comma + 1));
    const before = words(text.slice(0, comma));
    if (/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(after)) {
      return text;
    }
    return words(`${after} ${before}`);
  }
  return text;
}

/** True when a judicial title or label indicates a non-sitting, vacant, or auxiliary role. */
export function isNonSittingJudicial(text: string): boolean {
  return NON_SITTING_JUDICIAL.test(words(text));
}

/**
 * Cleans a raw judge name (stripping honorifics, handling ALL-CAPS, optionally flipping
 * `Last, First`), rejects vacancies/senior/retired/auxiliary labels, and returns a validated
 * `HolderName` or `null`.
 */
export function parseJudicialHolder(
  raw: string,
  opts: { readonly flipComma?: boolean; readonly allowMagistrateTitle?: boolean } = {},
): HolderName | null {
  let text = words(raw)
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (text === '') return null;
  if (!opts.allowMagistrateTitle && NON_SITTING_JUDICIAL.test(text)) return null;

  // Strip repeated honorific prefixes (e.g., "Honorable Chief Justice ...").
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(HONORIFIC_PREFIX, '').trim();
    if (next === text) break;
    text = next;
  }
  text = text.replace(SUFFIX_AFTER_NAME, '').trim();
  text = text.replace(/^[,\s-]+|[,\s-]+$/gu, '').trim();
  if (text === '') return null;

  if (opts.flipComma) {
    text = flipLastFirstName(text);
  }
  text = titleCaseJudicialName(text);

  // Expand adjacent initials like "S.D." -> "S. D." so shared name parser validates cleanly.
  text = text.replace(/\b([A-Z])\.([A-Z])\./gu, '$1. $2.');
  // Normalize quoted nicknames into parentheses or clean form only if valid.
  text = words(text);

  if (text === '' || NON_SITTING_JUDICIAL.test(text)) return null;
  const parsed = holderName(text);
  if (parsed === null || hasUnsafeComma(text, parsed)) return null;
  if (parsed.first === null || parsed.last === null) return null;
  return parsed;
}

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

/** Parses `Month YYYY` or `Month D, YYYY` into `YYYY-MM` or `YYYY-MM-DD`; null otherwise. */
export function parseJudicialDate(raw: string): string | null {
  const text = words(raw);
  const full = /^([A-Za-z]+)\.?\s+(\d{1,2}),\s*(\d{4})$/u.exec(text);
  if (full !== null) {
    const mm = MONTHS[(full[1] ?? '').toLowerCase()];
    const dd = (full[2] ?? '').padStart(2, '0');
    const yyyy = full[3] ?? '';
    if (mm === undefined) return null;
    const iso = `${yyyy}-${mm}-${dd}`;
    const d = new Date(`${iso}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
  }
  const ym = /^([A-Za-z]+)\.?\s+(\d{4})$/u.exec(text);
  if (ym !== null) {
    const mm = MONTHS[(ym[1] ?? '').toLowerCase()];
    const yyyy = ym[2] ?? '';
    return mm === undefined ? null : `${yyyy}-${mm}`;
  }
  return null;
}

/** Deterministic byte-order sort comparator. */
export function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
