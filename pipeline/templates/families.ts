// The office families a state's template is split into (D-950, D-951): each family writes one
// fragment file of the folder `data/templates/<st>/`, and each has one rules part.
import type { GovernmentType, StateTemplate } from './schema.ts';

/** The seven family ids, in the order their fragments merge. */
export const TEMPLATE_FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
export type TemplateFamily = (typeof TEMPLATE_FAMILIES)[number];

/** Every fragment of a template folder, `state.yaml` first, in merge order. */
export const FRAGMENT_ORDER = ['state', ...TEMPLATE_FAMILIES] as const;
export type FragmentId = (typeof FRAGMENT_ORDER)[number];

/** A template key a fragment may carry besides `schema_version` and `state`. */
export type FragmentKey = Exclude<keyof StateTemplate, 'schema_version' | 'state'>;

/** The keys each fragment may carry besides `schema_version` and `state`. */
export const FRAGMENT_KEYS: Readonly<Record<FragmentId, readonly FragmentKey[]>> = {
  state: ['name', 'rules_module', 'notes'],
  statewide: [
    'statewide',
    'legislature',
    'federal',
    'parties_with_primaries',
    'eligibility_common',
    'calendar_pages',
    'government_types',
  ],
  counties: ['government_types', 'statewide', 'county_pay', 'county_sets', 'calendar_pages'],
  municipal: ['government_types', 'calendar_pages', 'municipal_charters'],
  schools: ['government_types', 'statewide', 'county_sets', 'calendar_pages'],
  'special-districts': ['special_districts', 'government_types', 'calendar_pages'],
  courts: ['statewide', 'county_sets', 'government_types', 'calendar_pages'],
  party: ['party_committee', 'calendar_pages'],
};

/**
 * The government-type kinds whose full entries a family writes; every other family writes only
 * extension entries (`{ key, offices }`) in `government_types`.
 */
export const FULL_GOVERNMENT_KINDS: Readonly<
  Partial<Record<TemplateFamily, readonly GovernmentType['kind'][]>>
> = {
  counties: ['county'],
  municipal: ['city', 'township'],
  schools: ['school_district'],
};

/** The office types each family's entries may have. */
export const FAMILY_OFFICE_TYPES: Readonly<Record<TemplateFamily, readonly string[]>> = {
  statewide: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'state-senate',
    'state-house',
    'utility-commission',
    'oil-gas-land-commission',
    'insurance-commissioner',
    'labor-commissioner',
    'pension-board',
  ],
  counties: [
    'county-commission',
    'county-executive',
    'sheriff',
    'district-attorney',
    'county-clerk',
    'county-treasurer',
    'county-assessor',
    'board-of-review',
    'county-row-other',
  ],
  municipal: ['mayor', 'city-council', 'township-board', 'city-officer', 'township-officer'],
  schools: [
    'school-board',
    'community-college-board',
    'state-education-board',
    'school-superintendent',
    'university-regent',
  ],
  'special-districts': [
    'water-district-board',
    'soil-water-conservation-board',
    'hospital-district-board',
    'transit-board',
    'public-power-board',
    'fire-district-board',
    'special-district-other',
    'coop-board',
  ],
  courts: ['state-appellate-judge', 'trial-judge', 'justice-of-the-peace'],
  party: ['party-precinct-committee', 'party-committee'],
};

/** Office types no template entry has: the federal block covers Congress. */
export const NO_FAMILY_OFFICE_TYPES: readonly string[] = [
  'us-senate',
  'us-house',
  'us-president',
  'us-vice-president',
];

/**
 * Office types a family's government-type entries may hold although another family owns them: a
 * local pension board sits in the fragment of its sponsoring government's family.
 */
export const LOCAL_OFFICE_TYPES_ANY_FAMILY: readonly string[] = ['pension-board'];

/**
 * Office types a family may give as `statewide` entries on a `county_union` it defines. For the
 * courts, types another family owns: offices elected by judicial district (a district attorney, a
 * district public defender, which takes the counties family's closest type) stand with the courts
 * on the judicial districts the courts fragment writes. For the counties, its own types, and its
 * only `statewide` entries: county offices elected by a county with no county government or by a
 * district of a county's towns (Massachusetts sheriffs, registers of probate and of deeds, clerks of
 * courts and district attorneys, D-997 item 1) stand on the county sets the counties fragment
 * writes.
 */
export const COUNTY_UNION_OFFICE_TYPES: Readonly<
  Partial<Record<TemplateFamily, readonly string[]>>
> = {
  counties: ['sheriff', 'district-attorney', 'county-row-other'],
  courts: ['district-attorney', 'county-row-other'],
};

/**
 * Office types a state's statewide family gives as `statewide` entries (no county union) although
 * another family owns them, by state: the District of Columbia's Mayor is elected District-wide and
 * is a `statewide` entry of type `mayor` (08 section 5.6 rule 11, D-671 item 2).
 */
export const STATEWIDE_ENTRY_OFFICE_TYPES_BY_STATE: Readonly<Record<string, readonly string[]>> = {
  DC: ['mayor'],
};

/** The prefix of a family's schedule and track-set ids, after `<st>_`. */
export const SCHEDULE_PREFIX: Readonly<Record<TemplateFamily, string>> = {
  statewide: '',
  counties: 'county_',
  municipal: 'muni_',
  schools: 'school_',
  'special-districts': 'district_',
  courts: 'court_',
  party: 'party_',
};

/** The family whose entries have office type `id`, or null for a type in no family. */
export function familyOfOfficeType(id: string): TemplateFamily | null {
  return TEMPLATE_FAMILIES.find((family) => FAMILY_OFFICE_TYPES[family].includes(id)) ?? null;
}
