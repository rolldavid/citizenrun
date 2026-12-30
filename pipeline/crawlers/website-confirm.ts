// The name check of a discovered website: a candidate a registry names for a unit is kept
// only when its home page's title or first heading names the unit.
import { load } from 'cheerio';
import { ipedsAlternateNamesForUnit } from '../lib/ipeds-college-boards.ts';
import { isSuspiciousPage } from './domain-guard.ts';
import {
  buildSharedAddressIndex,
  confirmSiteIdentity as confirmSiteIdentityCore,
  normalizeAddressText,
} from './site-identity.ts';
import type {
  ConfirmSiteIdentityInput,
  SiteIdentityUnit,
  SiteIdentityUnitKind,
  SiteIdentityVerdict,
  SiteProofKind,
  SiteRefusalReason,
} from './site-identity.ts';

export { buildSharedAddressIndex, normalizeAddressText };
export type {
  SiteIdentityUnit,
  SiteIdentityUnitKind,
  SiteIdentityVerdict,
  SiteProofKind,
  SiteRefusalReason,
};

/** The words a name key drops: the kind words of a unit's name, `of` and `the`. */
const DROPPED_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'township',
  'county',
  'borough',
  'of',
  'the',
]);

/**
 * Unambiguous geographic and local-government abbreviations normalized before keying or matching.
 * Never strips district numbers, directionals, or distinguishing place names.
 */
export function normalizeLocalAbbreviations(text: string): string {
  return text
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bmount\b/gu, 'mt')
    .replace(/\bfort\b/gu, 'ft')
    .replace(/\btwp\b/gu, 'township')
    .replace(/\bboro\b/gu, 'borough')
    .replace(/\b(?:vlg|vil)\b/gu, 'village')
    .replace(/\bschl?\s+dist\b/gu, 'school district')
    .replace(/\bcomm\s+school\b/gu, 'community school')
    .replace(/\belem\b/gu, 'elementary')
    .replace(/\bind\b/gu, 'independent')
    .replace(/\bisd\b/gu, 'independent school district')
    .replace(/\busd\b/gu, 'unified school district')
    .replace(/\bcusd\b/gu, 'community unit school district')
    .replace(/\bccsd\b/gu, 'community consolidated school district')
    .replace(/\bchsd\b/gu, 'community high school district')
    .replace(/\bufsd\b/gu, 'union free school district')
    .replace(/\bhsd\b/gu, 'high school district')
    .replace(/\besd\b/gu, 'elementary school district')
    .replace(/\bcsd\b/gu, 'central school district')
    .replace(/\bsd\b/gu, 'school district')
    .replace(/\bswcd\b/gu, 'soil and water conservation district')
    .replace(/\brcd\b/gu, 'resource conservation district')
    .replace(/\bfpd\b/gu, 'fire protection district')
    .replace(/\bwsd\b/gu, 'water and sanitation district')
    .replace(/\bwd\b/gu, 'water district')
    .replace(/\bmud\b/gu, 'municipal utility district')
    .replace(/\bpud\b/gu, 'public utility district')
    .replace(/\bmetro\s+district\b/gu, 'metropolitan district')
    .replace(/\bdist\b/gu, 'district')
    .replace(/\b(?:no|number)\s+(?=\d)/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Normalizes interchangeable school and special-district suffix forms while preserving every
 * proper noun, directional, county qualifier, and district number.
 */
export function canonicalDistrictKey(normalized: string): string | null {
  if (
    /\b(?:school\s+district|public\s+schools|community\s+schools|local\s+schools|area\s+schools|city\s+schools|county\s+schools|school\s+system|school\s+corporation|schools)\b/u.test(
      normalized,
    )
  ) {
    const out = normalized
      .replace(
        /\b(?:independent|unified|consolidated|community\s+unit|community\s+consolidated|community\s+high|union\s+free|community|regional|central|local|area|public|joint|elementary|high)?\s*school\s+(?:district|system|corporation)\b/gu,
        'school district',
      )
      .replace(
        /\b(?:public|community|local|area|city|county|unified|consolidated|independent)?\s*schools\b/gu,
        'school district',
      )
      .replace(/\bboard\s+of\s+education\b/gu, 'school district')
      .replace(/\s+/gu, ' ')
      .trim();
    return out === '' || out === 'school district' ? null : out;
  }
  if (/\b(?:fire\s+protection\s+district|fire\s+district)\b/u.test(normalized)) {
    return normalized.replace(/\bfire\s+protection\s+district\b/gu, 'fire district');
  }
  if (
    /\b(?:water\s+and\s+sanitation\s+district|water\s+and\s+sewer\s+district)\b/u.test(normalized)
  ) {
    return normalized.replace(
      /\bwater\s+and\s+(?:sanitation|sewer)\s+district\b/gu,
      'water and sanitation district',
    );
  }
  return null;
}

/**
 * A unit's or an organization's name as a key: lower case, diacritics folded, `&` as `and`,
 * punctuation normalized, unambiguous geographic and district abbreviations expanded, the words
 * `city`, `town`, `village`, `township`, `county`, `borough`, `of` and `the` removed, spaces
 * collapsed. "City of Fixtureville", "Fixtureville city" and "FIXTUREVILLE" give one key.
 */
export function unitNameKey(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/&/gu, ' and ')
    .replace(/#(?=\d)/gu, ' ')
    .replace(/[.'’]/gu, '')
    .replace(/[-,/()]/gu, ' ')
    .replace(/[^a-z0-9 ]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const expanded = normalizeLocalAbbreviations(base);
  return expanded
    .split(' ')
    .filter((word) => word !== '' && !DROPPED_WORDS.has(word))
    .join(' ');
}

/** True when `text`, keyed, holds every word of `key` in order as whole words. */
function containsKey(text: string, key: string): boolean {
  return ` ${unitNameKey(text)} `.includes(` ${key} `);
}

function matchesNameKey(texts: readonly string[], key: string): boolean {
  if (key === '') return false;
  const districtKey = canonicalDistrictKey(key);
  return texts.some((text) => {
    if (text.trim() === '') return false;
    if (containsKey(text, key)) return true;
    if (districtKey === null) return false;
    const textDistrict = canonicalDistrictKey(unitNameKey(text));
    return textDistrict !== null && ` ${textDistrict} `.includes(` ${districtKey} `);
  });
}

/**
 * True when the home page's `<title>` or first `<h1>`, keyed by `unitNameKey` (or equivalent
 * canonical school/special-district form), contains the unit's name key or one of its official
 * multi-word alternate names (strictly 2+ words; one-word acronyms are never accepted). A unit
 * whose name keys to nothing is never named.
 */
export function namesUnit(
  html: string,
  unitName: string,
  alternateNames?: readonly string[],
): boolean {
  if (isSuspiciousPage(html)) return false;
  const key = unitNameKey(unitName);
  const $ = load(html);
  const texts = [$('title').first().text(), $('h1').first().text()];
  if (matchesNameKey(texts, key)) return true;
  if (alternateNames === undefined || alternateNames.length === 0) return false;
  for (const alt of alternateNames) {
    const altKey = unitNameKey(alt);
    if (altKey.split(' ').filter(Boolean).length < 2) continue;
    if (matchesNameKey(texts, altKey)) return true;
  }
  return false;
}

/**
 * Resolves official multi-word alternate names for a unit (such as NCES IPEDS HD2024 `INSTNM`
 * and multi-word `IALIAS` names for public college governing boards).
 */
export function resolveUnitAlternateNames(
  unit: Pick<SiteIdentityUnit, 'id' | 'state'>,
): readonly string[] {
  return ipedsAlternateNamesForUnit(unit.id, unit.state);
}

/**
 * Confirms whether a candidate website belongs to `unit` by combining the postal-address and
 * ZIP identity rule (Proofs A, B, and C) with the existing `namesUnit` check (including official
 * multi-word alternate names when provided or resolved from IPEDS HD2024). Postal addresses are
 * compared strictly in memory and are never persisted or logged.
 */
export function confirmSiteIdentity(
  input: Omit<ConfirmSiteIdentityInput, 'engineNameOk'> & {
    readonly engineNameOk?: boolean;
    readonly alternateNames?: readonly string[];
  },
): SiteIdentityVerdict {
  const alternateNames = input.alternateNames ?? resolveUnitAlternateNames(input.unit);
  const engineNameOk =
    input.engineNameOk ?? namesUnit(input.homeHtml, input.unit.name, alternateNames);
  return confirmSiteIdentityCore({ ...input, engineNameOk });
}

export type CandidateOrigin = 'official_list' | 'unverified_guess';

export type EvaluateSiteIdentityInput = Omit<ConfirmSiteIdentityInput, 'engineNameOk'> & {
  readonly engineNameOk?: boolean;
  readonly alternateNames?: readonly string[];
  /** True when the unit's name appears in two or more counties in the same state (requires strict confirmation). */
  readonly duplicateNameInState?: boolean;
  /**
   * `official_list`: address from a curated government list holding unit and state (Census,
   * `.gov`, Wikidata, NCES, state directory, curated official site table). Accepts when the
   * name test OR strict `confirmSiteIdentity` passes, while still blocking parked pages,
   * other-county/other-state pages, and surrounding city/county pages for school/special
   * districts. When `duplicateNameInState` is true, requires strict confirmation.
   * `unverified_guess`: address from a domain-name guess, AI lookup, or unverified filing domain.
   * Requires strict `confirmSiteIdentity` to pass (never `namesUnit` alone).
   */
  readonly origin: CandidateOrigin;
};

export type EvaluatedSiteIdentity = {
  readonly accept: boolean;
  readonly engineNameOk: boolean;
  readonly strict: SiteIdentityVerdict;
};

/**
 * Applies the site-ownership policy across official-list candidates and unverified guesses.
 * Official lists may pass via `engineNameOk OR strict.accept` (excluding parked pages,
 * other-county/other-state pages, and civil-government pages for school/special districts);
 * duplicate-name units in the same state and unverified guesses must pass `confirmSiteIdentity`
 * strictly so look-alike pages cannot enter. `otherkind` alone does not block listed addresses.
 */
export function evaluateSiteIdentity(input: EvaluateSiteIdentityInput): EvaluatedSiteIdentity {
  const alternateNames = input.alternateNames ?? resolveUnitAlternateNames(input.unit);
  const engineNameOk =
    input.engineNameOk ?? namesUnit(input.homeHtml, input.unit.name, alternateNames);
  const strict = confirmSiteIdentityCore({ ...input, engineNameOk });
  if (input.origin === 'unverified_guess' || input.duplicateNameInState === true) {
    return { accept: strict.accept, engineNameOk, strict };
  }
  const blocked =
    strict.refused.includes('parked') ||
    strict.refused.includes('civ_in_special') ||
    strict.refused.includes('othercounty') ||
    strict.refused.includes('otherstate_title');
  return {
    accept: !blocked && (engineNameOk || strict.accept),
    engineNameOk,
    strict,
  };
}
