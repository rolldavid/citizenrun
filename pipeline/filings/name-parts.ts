// Name parts of a filing row through the one name parser, L-name-parse. Normalizes trailing
// honorifics on filed-order names before parsing and formats display-order names without dropping
// generational suffixes.
import { NAME_PREFIXES, parseName } from '@citizenrun/shared';
import type { Suffix } from '@citizenrun/shared';

export type NameColumns = {
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
};

const DISPLAY_SUFFIX: Readonly<Record<Suffix, string>> = {
  jr: 'Jr.',
  sr: 'Sr.',
  ii: 'II',
  iii: 'III',
  iv: 'IV',
  v: 'V',
  vi: 'VI',
};

const GENERATIONAL_TOKEN = /^(?:jr|junior|sr|senior|ii|2nd|iii|3rd|iv|4th|v|5th|vi)\.?$/iu;

function isHonorificToken(token: string): boolean {
  const cleaned = token.toLowerCase().replace(/[.,]+$/u, '');
  return cleaned !== '' && NAME_PREFIXES.has(cleaned);
}

/**
 * Removes honorific tokens (`Mr.`, `Mrs.`, `Ms.`, `Mx.`, `Miss`, `Dr.`, `Rev.`, `Hon.`, etc.)
 * that appear at the end or inside the given-name side of a filed-order name (such as
 * `"Walker, Bradley Mark Mr."` or `"Walker, Bradley Mark Jr. Mr."`) while preserving generational
 * suffixes (`Jr.`, `Sr.`, `II`, `III`, `IV`, `V`, `VI`).
 */
export function cleanFiledNameInput(
  raw: string,
  format: 'auto' | 'last_first' | 'first_last' = 'auto',
): string {
  const collapsed = raw.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (collapsed === '') return '';

  const isComma = format === 'last_first' || (format === 'auto' && collapsed.includes(','));
  if (!isComma || !collapsed.includes(',')) {
    const tokens = collapsed.split(' ');
    while (tokens.length > 1 && isHonorificToken(tokens[tokens.length - 1] ?? '')) {
      tokens.pop();
    }
    return tokens.join(' ');
  }

  const segments = collapsed
    .split(',')
    .map((seg) => seg.trim())
    .filter((seg) => seg !== '');
  if (segments.length === 0) return '';

  let left = segments[0] ?? '';
  let restSegments = segments.slice(1);

  // Handle `"Walker, Jr., Bradley Mark Mr."`: move a standalone generational suffix onto the surname side.
  if (restSegments.length >= 2 && GENERATIONAL_TOKEN.test(restSegments[0] ?? '')) {
    left = `${left} ${restSegments[0] ?? ''}`.trim();
    restSegments = restSegments.slice(1);
  }

  // Strip standalone honorific segments and honorific tokens at the start/end of the given-name side,
  // preserving generational suffixes wherever they stand.
  const rightTokens = restSegments
    .join(' ')
    .split(/\s+/u)
    .filter((token) => token !== '' && !isHonorificToken(token));

  // Also strip leading/trailing honorifics on the surname side if someone filed `"Mr. Walker, Bradley"`.
  const leftTokens = left.split(/\s+/u).filter((token) => token !== '');
  while (leftTokens.length > 1 && isHonorificToken(leftTokens[0] ?? '')) {
    leftTokens.shift();
  }
  while (leftTokens.length > 1 && isHonorificToken(leftTokens[leftTokens.length - 1] ?? '')) {
    leftTokens.pop();
  }

  const cleanLeft = leftTokens.join(' ');
  const cleanRight = rightTokens.join(' ');
  if (cleanRight === '') return cleanLeft;
  return `${cleanLeft}, ${cleanRight}`;
}

/** parseName of L-name-parse mapped to the row: first, middle, last, suffix (lower-case Suffix value unchanged); every part null for an empty name. */
export function nameParts(raw: string, format: 'last_first' | 'first_last'): NameColumns {
  // The nickname is not an allow-listed field; the matcher re-derives it from the name.
  const parts = parseName(cleanFiledNameInput(raw, format), format);
  return {
    first_name: parts.first,
    middle_name: parts.middle,
    last_name: parts.last,
    suffix: parts.suffix,
  };
}

/**
 * Normalizes a filed-order or display-order candidate/officeholder name into `"First Middle Last Suffix"`
 * display order, stripping honorifics (`Mr.`, `Ms.`, `Mrs.`, `Dr.`, etc.) while keeping generational
 * suffixes (`Jr.`, `Sr.`, `II`, `III`, `IV`, `V`, `VI`).
 */
export function displayFiledName(
  raw: string,
  format: 'auto' | 'last_first' | 'first_last' = 'auto',
): string {
  const cleaned = cleanFiledNameInput(raw, format);
  if (cleaned === '') return '';
  const parts = parseName(cleaned, format);
  const out = [
    parts.first,
    parts.middle,
    parts.last,
    parts.suffix === null ? null : DISPLAY_SUFFIX[parts.suffix],
  ].filter((part): part is string => part !== null && part.trim() !== '');
  return out.length > 0 ? out.join(' ') : cleaned;
}

function present(part: string | null): string | null {
  if (part === null) {
    return null;
  }
  const trimmed = part.trim();
  return trimmed === '' ? null : trimmed;
}

/** Joins separate source columns as `<last>, <first> <middle> <suffix>`, empty parts left out; null when every part is empty. */
export function joinNameColumns(parts: {
  first: string | null;
  middle: string | null;
  last: string | null;
  suffix: string | null;
}): string | null {
  const last = present(parts.last);
  const rest = [present(parts.first), present(parts.middle), present(parts.suffix)].filter(
    (part): part is string => part !== null,
  );
  if (last === null && rest.length === 0) {
    return null;
  }
  if (last === null) {
    return rest.join(' ');
  }
  return rest.length === 0 ? last : `${last}, ${rest.join(' ')}`;
}

/** 'last_first' when every non-empty value contains a comma, else 'first_last'; 'first_last' for no non-empty value. */
export function nameFormatOf(values: readonly string[]): 'last_first' | 'first_last' {
  const filled = values.map((value) => value.trim()).filter((value) => value !== '');
  return filled.length > 0 && filled.every((value) => value.includes(','))
    ? 'last_first'
    : 'first_last';
}
