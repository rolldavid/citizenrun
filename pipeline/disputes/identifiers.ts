// PIPE-dispute-loop step 3: a cited page names the measure only when its identifier appears in one
// of the forms the body writes ("H.R. 2102", "HR 2102", "H R 2102", or the state's bill
// identifier), matched over the page's tight key. Any page on a legislature's domain is not enough.
import { parseMeasureKey } from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import { tightKey } from '../extract/grounding.ts';

/** The letter groups of each Congress measure type, in the order the identifier writes them. */
const CONGRESS_GROUPS: Readonly<Record<CongressMeasureType, readonly string[]>> = {
  hr: ['h', 'r'],
  s: ['s'],
  hres: ['h', 'res'],
  sres: ['s', 'res'],
  hjres: ['h', 'j', 'res'],
  sjres: ['s', 'j', 'res'],
  hconres: ['h', 'con', 'res'],
  sconres: ['s', 'con', 'res'],
};

const SPECIAL = /[.*+?^${}()|[\]\\]/g;

function escape(text: string): string {
  return text.replace(SPECIAL, '\\$&');
}

/** A state identifier as stored: a prefix of letters and digits, then its trailing number. */
const STATE_IDENTIFIER = /^(.*?)(\d+)\s*$/;

/**
 * The pattern of a measure's identifier, case-insensitive, for a page's tight key. Congress: the
 * type's letter groups, each optionally followed by `.` and a space, then the number as a whole
 * number. A state measure: the stored identifier's prefix, each letter optionally followed by `.`
 * and a space, then its number (leading zeros allowed) as a whole number.
 */
export function measureIdentifierPattern(measure: {
  source_key: string;
  identifier: string;
}): RegExp {
  const parsed = parseMeasureKey(measure.source_key);
  if (parsed?.source === 'congress') {
    const groups = CONGRESS_GROUPS[parsed.type].map((group) => `${group}\\.?\\s?`).join('');
    return new RegExp(`\\b${groups}${String(parsed.number)}(?![0-9])`, 'i');
  }
  const identifier = tightKey(measure.identifier);
  const split = STATE_IDENTIFIER.exec(identifier);
  if (split === null) {
    // No trailing number: the identifier itself, whole.
    return new RegExp(`(?<![\\p{L}\\p{N}])${escape(identifier)}(?![\\p{L}\\p{N}])`, 'iu');
  }
  const prefix = (split[1] ?? '').replace(/[^a-z0-9]/g, '');
  const number = String(Number(split[2] ?? '0'));
  const head = prefix.replace(/[a-z]/g, (letter) => `${letter}\\.?\\s?`);
  const lead = prefix === '' ? '(?<![0-9])' : '\\b';
  return new RegExp(`${lead}${head}\\s?0*${number}(?![0-9])`, 'i');
}

/** True when the page's text names the measure (its tight key matches the identifier pattern). */
export function pageNamesMeasure(
  pageText: string,
  measure: { source_key: string; identifier: string },
): boolean {
  return measureIdentifierPattern(measure).test(tightKey(pageText));
}
