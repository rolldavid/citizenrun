// The Kentucky contest map's rules: deterministic rules from a list row's office text to one office
// of the parse context. Both lists name each office by a fixed category (the county list's office
// buttons, the Secretary of State's office links); the county list adds a free description, which
// for city, school and conservation district offices names the city or the independent school
// district. Statewide offices are placed by office type (and title where several share a type) on
// the state; Commonwealth's attorneys by their judicial circuit's county union; county offices on
// the row's county, including the county offices of the two consolidated governments, whose titles
// name their county; city offices on the city the description names; school board members on the
// independent district the description names, else the county district by division; supervisors
// on the county's conservation district. Magistrates and justices of the peace are the members of
// the fiscal court (`county-commission`). Constables have no office in the template, so no rule
// reads them. A row no rule places, or that several offices fit, keeps a null hint.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';

/** Kentucky's state FIPS code, the prefix of its TIGER district keys. */
export const KY_FIPS = '21';
const STATE_JURISDICTION = 'state:KY';
const STATE_DISTRICT = `tiger:state:${KY_FIPS}`;

export type KyOfficePlace = 'statewide' | 'circuit' | 'county' | 'city' | 'school' | 'conservation';

export type KyOfficeRule = {
  readonly id: string;
  /** Over the office category: the office text normalised, less the description and the unexpired mark. */
  readonly test: RegExp;
  readonly officeTypeId: string;
  readonly place: KyOfficePlace;
  /** Over an office's title lower-cased, where several offices of the type share the place. */
  readonly title?: RegExp;
};

/** The rules in order; the first whose test matches the category places the row. */
export const KY_OFFICE_RULES: readonly KyOfficeRule[] = [
  { id: 'governor', test: /^governor$/u, officeTypeId: 'governor', place: 'statewide' },
  {
    id: 'secretary-of-state',
    test: /^secretary of state$/u,
    officeTypeId: 'secretary-of-state',
    place: 'statewide',
  },
  {
    id: 'attorney-general',
    test: /^attorney general$/u,
    officeTypeId: 'attorney-general',
    place: 'statewide',
  },
  {
    id: 'auditor-of-public-accounts',
    test: /^auditor of public accounts$/u,
    officeTypeId: 'statewide-executive-other',
    place: 'statewide',
    title: /^auditor of public accounts\b/u,
  },
  {
    id: 'state-treasurer',
    test: /^state treasurer$/u,
    officeTypeId: 'state-treasurer',
    place: 'statewide',
  },
  {
    id: 'commissioner-of-agriculture',
    test: /^commissioner of agriculture$/u,
    officeTypeId: 'statewide-executive-other',
    place: 'statewide',
    title: /^commissioner of agriculture\b/u,
  },
  {
    id: 'commonwealths-attorney',
    test: /^commonwealth['’]?s attorney$/u,
    officeTypeId: 'district-attorney',
    place: 'circuit',
  },
  {
    id: 'county-judge-executive',
    test: /^county judge ?\/ ?executive$/u,
    officeTypeId: 'county-executive',
    place: 'county',
  },
  { id: 'county-clerk', test: /^county clerk$/u, officeTypeId: 'county-clerk', place: 'county' },
  {
    id: 'county-attorney',
    test: /^county attorney$/u,
    officeTypeId: 'district-attorney',
    place: 'county',
    title: /\bcounty attorney$/u,
  },
  { id: 'sheriff', test: /^sheriff$/u, officeTypeId: 'sheriff', place: 'county' },
  {
    id: 'jailer',
    test: /^jailer$/u,
    officeTypeId: 'county-row-other',
    place: 'county',
    title: /\bjailer$/u,
  },
  {
    id: 'coroner',
    test: /^coroner$/u,
    officeTypeId: 'county-row-other',
    place: 'county',
    title: /\bcoroner$/u,
  },
  {
    id: 'property-valuation-administrator',
    test: /^property valuation administrator$/u,
    officeTypeId: 'county-assessor',
    place: 'county',
  },
  {
    id: 'surveyor',
    test: /^surveyor$/u,
    officeTypeId: 'county-row-other',
    place: 'county',
    title: /\bsurveyor$/u,
  },
  {
    id: 'circuit-court-clerk',
    test: /^circuit court clerk$/u,
    officeTypeId: 'county-row-other',
    place: 'county',
    title: /\bcircuit court clerk$/u,
  },
  {
    id: 'magistrate',
    test: /^magistrate ?\/ ?justice of the peace$/u,
    officeTypeId: 'county-commission',
    place: 'county',
    title: /\bmagistrate\b/u,
  },
  {
    id: 'county-commissioner',
    test: /^county commissioner$/u,
    officeTypeId: 'county-commission',
    place: 'county',
    title: /\bcommissioner\b/u,
  },
  { id: 'mayor', test: /^mayor$/u, officeTypeId: 'mayor', place: 'city' },
  {
    id: 'city-legislative-body',
    test: /^city legislative body$/u,
    officeTypeId: 'city-council',
    place: 'city',
  },
  {
    id: 'school-board-member',
    test: /^school board member$/u,
    officeTypeId: 'school-board',
    place: 'school',
  },
  {
    id: 'soil-and-water-supervisor',
    test: /^soil and water conservation district supervisor$/u,
    officeTypeId: 'soil-water-conservation-board',
    place: 'conservation',
  },
];

const UNEXPIRED = / \(unexpired term\)$/u;
const DESCRIPTION = ' - ';

/** The office text normalised, split into its category and the list's description ('' when none). */
export function kyOfficeParts(officeText: string): { category: string; description: string } {
  const text = normaliseOfficeText(officeText).replace(UNEXPIRED, '');
  const at = text.indexOf(DESCRIPTION);
  return at === -1
    ? { category: text, description: '' }
    : { category: text.slice(0, at), description: text.slice(at + DESCRIPTION.length) };
}

/** The rule that reads a row's office text, or undefined when none does. */
export function kyOfficeRule(officeText: string): KyOfficeRule | undefined {
  const { category } = kyOfficeParts(officeText);
  return KY_OFFICE_RULES.find((rule) => rule.test.test(category));
}

/** The number of a row's `District N`, leading zeros removed; null when it has none. */
export function kyDistrictNumber(districtText: string | null): string | null {
  if (districtText === null) {
    return null;
  }
  return /\bdistrict 0*(\d{1,3})\b/u.exec(districtText.toLowerCase())?.[1] ?? null;
}

/** True when `phrase` stands in `text` as whole words. */
function hasPhrase(text: string, phrase: string): boolean {
  if (phrase === '') {
    return false;
  }
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'u').test(text);
}

/** The one office alone; else null. */
function only(offices: readonly ContestOffice[]): string | null {
  return offices.length === 1 ? (offices[0]?.slug ?? null) : null;
}

/** The one office whose title ends with `, <word> <n>` when there are several; the one alone otherwise. */
function byNumber(
  offices: readonly ContestOffice[],
  word: 'district' | 'division',
  n: string | null,
): string | null {
  if (offices.length <= 1 || n === null) {
    return only(offices);
  }
  return only(offices.filter((office) => office.title.toLowerCase().endsWith(`, ${word} ${n}`)));
}

/** The county's name as the list writes it (`ADAIR`, `McCracken`), lower-cased; '' for none. */
function countyName(county: string | null): string {
  return (county ?? '')
    .replace(/\s+county$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** A city's name less its trailing kind word, lower-cased (`jeffersontown`, `lexington-fayette urban county`). */
function cityBase(jurisdiction: ContestJurisdiction): string {
  return jurisdiction.name
    .toLowerCase()
    .replace(/\s+city$/u, '')
    .trim();
}

/**
 * The consolidated government of a county (KRS 67A, KRS 67C), by the county's name: its name, the
 * words of a description that name it, and whether a description that names no city means it
 * (Fayette County holds no other city; Jefferson County holds many).
 */
const CONSOLIDATED: Readonly<
  Record<string, { readonly name: RegExp; readonly words: RegExp; readonly alone: boolean }>
> = {
  fayette: {
    name: /^lexington-fayette urban county$/u,
    words: /\b(?:urban county|urban council|lexington)\b/u,
    alone: true,
  },
  jefferson: {
    name: /^louisville\/jefferson county metro government$/u,
    words: /\b(?:metro|louisville)\b/u,
    alone: false,
  },
};

/** The city a city office's description names, else the county's consolidated government when the description means it. */
function cityOf(
  parse: ParseContext,
  description: string,
  county: string,
): ContestJurisdiction | null {
  const cities = parse.jurisdictions.filter((j) => j.kind === 'city');
  const consolidated = CONSOLIDATED[county];
  const own =
    consolidated === undefined
      ? []
      : cities.filter((j) => consolidated.name.test(j.name.toLowerCase()));
  if (
    consolidated !== undefined &&
    (consolidated.words.test(description) || (consolidated.alone && description === ''))
  ) {
    return own.length === 1 ? (own[0] ?? null) : null;
  }
  const named = cities.filter((j) => !own.includes(j) && hasPhrase(description, cityBase(j)));
  return named.length === 1 ? (named[0] ?? null) : null;
}

/** The school district a board member's description names (an independent district), else the county's district. */
function schoolDistrictOf(
  parse: ParseContext,
  description: string,
  county: string,
): ContestJurisdiction | null {
  const districts = parse.jurisdictions.filter((j) => j.kind === 'school_district');
  const independent = districts.filter((j) => {
    const name = j.name.toLowerCase();
    const base = name.replace(/\s+independent school district$/u, '');
    return base !== name && hasPhrase(description, base);
  });
  if (independent.length === 1) {
    return independent[0] ?? null;
  }
  if (independent.length > 1 || county === '') {
    return null;
  }
  const own = districts.filter((j) => j.name.toLowerCase() === `${county} county school district`);
  return own.length === 1 ? (own[0] ?? null) : null;
}

/**
 * The slug of the one office the first matching rule places, for a row filed in `county` (the
 * county list's County cell; null for the Secretary of State's list); null when no rule matches or
 * it finds none or several.
 */
export function resolveKyOffice(
  row: AllowedFilingRow,
  parse: ParseContext,
  county: string | null,
): string | null {
  const rule = kyOfficeRule(row.office_text);
  if (rule === undefined) {
    return null;
  }
  const { description } = kyOfficeParts(row.office_text);
  const n = kyDistrictNumber(row.district_text);
  const name = countyName(county);
  const ofType = parse.offices.filter(
    (office) =>
      office.officeTypeId === rule.officeTypeId &&
      (rule.title === undefined || rule.title.test(office.title.toLowerCase())),
  );
  const inJurisdiction = (key: string): ContestOffice[] =>
    ofType.filter((office) => office.jurisdictionKey === key);
  switch (rule.place) {
    case 'statewide':
      return only(
        ofType.filter(
          (office) =>
            office.jurisdictionKey === STATE_JURISDICTION && office.districtKey === STATE_DISTRICT,
        ),
      );
    case 'circuit':
      return n === null
        ? null
        : only(ofType.filter((office) => office.districtKey === `county_union:KY:ca-circuit-${n}`));
    case 'county': {
      if (name === '') {
        return null;
      }
      const offices = ofType.filter((office) =>
        office.title.toLowerCase().startsWith(`${name} county `),
      );
      return byNumber(offices, 'district', n);
    }
    case 'city': {
      const city = cityOf(parse, description, name);
      if (city === null) {
        return null;
      }
      const offices = inJurisdiction(city.key);
      if (/\bat[ -]large\b/u.test(description)) {
        return only(
          offices.filter((office) => /\bat[ -]large\b/u.test(office.title.toLowerCase())),
        );
      }
      return byNumber(offices, 'district', n);
    }
    case 'school': {
      const district = schoolDistrictOf(parse, description, name);
      return district === null ? null : byNumber(inJurisdiction(district.key), 'division', n);
    }
    case 'conservation': {
      if (name === '') {
        return null;
      }
      const districts = parse.jurisdictions.filter((j) => {
        const lower = j.name.toLowerCase();
        return (
          j.kind === 'special_district' &&
          lower.startsWith(`${name} county `) &&
          lower.includes('conservation district')
        );
      });
      return districts.length === 1 && districts[0] !== undefined
        ? only(inJurisdiction(districts[0].key))
        : null;
    }
  }
}
