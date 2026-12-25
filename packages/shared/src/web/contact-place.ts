import { TERRITORY_BOUNDS } from '../constants/geo.ts';
import { assertNever } from '../errors.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { JurisdictionKind } from '../schemas/civic.ts';

// D-1110: the words of the link to a government's contact page name the government itself, never
// the person who holds the office: a town's mayor is reached at the town.

/** What a government is called in the words of its contact link; `other` names none. */
export type ContactPlace =
  | 'state'
  | 'county'
  | 'parish'
  | 'city'
  | 'town'
  | 'township'
  | 'village'
  | 'borough'
  | 'school_district'
  | 'district'
  | 'cooperative'
  | 'party'
  | 'other';

/** The unit words a place's name ends with, as the public record writes them: "Fairfield town". */
const UNIT_WORDS: ReadonlyMap<string, ContactPlace> = new Map<string, ContactPlace>([
  ['county', 'county'],
  ['parish', 'parish'],
  ['city', 'city'],
  ['town', 'town'],
  ['township', 'township'],
  ['village', 'village'],
  ['borough', 'borough'],
]);

/** The codes of a `state` jurisdiction that is no state: the District of Columbia and the territories. */
const NOT_STATES: ReadonlySet<string> = new Set(['DC', ...Object.keys(TERRITORY_BOUNDS)]);

/** The kind `school_district` holds community colleges too: only a name that says so is one. */
function schoolPlaceOf(name: string, lastWord: string): ContactPlace {
  if (/\bcoll(?:ege)?\b/iu.test(name)) {
    return lastWord === 'district' ? 'district' : 'other';
  }
  return lastWord === 'district' || lastWord === 'schools' ? 'school_district' : 'other';
}

/**
 * What to call a jurisdiction. The kind `city` holds towns, villages and boroughs too, and `township`
 * holds towns, so for a place the word its name ends with decides; a name with no such word is
 * called nothing rather than the wrong thing.
 */
export function contactPlaceOf(jurisdiction: {
  kind: JurisdictionKind;
  name: string;
  /** Its state-level code. */
  state: string;
}): ContactPlace {
  const lastWord = jurisdiction.name.trim().split(/\s+/u).at(-1)?.toLowerCase() ?? '';
  switch (jurisdiction.kind) {
    case 'state':
      return NOT_STATES.has(jurisdiction.state) ? 'other' : 'state';
    case 'county':
    case 'city':
    case 'township':
      return UNIT_WORDS.get(lastWord) ?? 'other';
    case 'school_district':
      return schoolPlaceOf(jurisdiction.name, lastWord);
    case 'special_district':
      return lastWord === 'district' ? 'district' : 'other';
    case 'coop':
      return 'cooperative';
    case 'party':
      return 'party';
    case 'nation':
      return 'other';
    default:
      return assertNever(jurisdiction.kind);
  }
}

/** "Contact the town": the words of the link to the contact page of an office's government. */
export function contactLinkLabel(
  jurisdiction: { kind: JurisdictionKind; name: string; state: string },
  t: TFunction,
): string {
  const place = contactPlaceOf(jurisdiction);
  switch (place) {
    case 'state':
      return t('office:links.contactState');
    case 'county':
      return t('office:links.contactCounty');
    case 'parish':
      return t('office:links.contactParish');
    case 'city':
      return t('office:links.contactCity');
    case 'town':
      return t('office:links.contactTown');
    case 'township':
      return t('office:links.contactTownship');
    case 'village':
      return t('office:links.contactVillage');
    case 'borough':
      return t('office:links.contactBorough');
    case 'school_district':
      return t('office:links.contactSchoolDistrict');
    case 'district':
      return t('office:links.contactDistrict');
    case 'cooperative':
      return t('office:links.contactCooperative');
    case 'party':
      return t('office:links.contactParty');
    case 'other':
      return t('office:links.contactOther');
    default:
      return assertNever(place);
  }
}
