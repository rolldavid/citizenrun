// The South Carolina contest map (PIPE-filings): deterministic rules from a list row's office to one
// office of the parse context. A row's office text is the list's Office, then its one Associated
// County where it names exactly one (adapter.ts); the map reads the Office back by removing it.
// Federal and legislative seats are placed by office type and TIGER district key (`tiger:cd:45NN`,
// `tiger:sldu:45NNN`, `tiger:sldl:45NNN`), circuit solicitors by their circuit's county union,
// county offices by the row's county, county council and school board districts by their district
// number in the county's or the county school district's own districts. A row no rule places, or
// that several offices fit, keeps a null hint and the worker's matcher takes it.
import { countyApproxDistrictKey, type AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey, matchesSubDistrictKey } from '../../../lib/district-keys.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

/** South Carolina's state FIPS code, the prefix of its TIGER district keys. */
const SC_FIPS = '45';

type Place =
  | 'statewide'
  | 'cd'
  | 'sldu'
  | 'sldl'
  | 'circuit'
  | 'county'
  | 'council_district'
  | 'council_at_large'
  | 'school_district'
  | 'school_at_large'
  | 'conservation';

/** An office type a rule places on, and the title its office must have where several share the type. */
export type ScOfficeTarget = {
  readonly test: RegExp; // over scOfficeOfRow(row)
  readonly officeTypeId: string;
  readonly title?: RegExp;
};

export type ScOfficeRule = {
  readonly id: string;
  readonly place: Place;
  /** The first target whose test matches the Office gives the office type. */
  readonly targets: readonly ScOfficeTarget[];
};

/** Over the Office, normalised; the first rule with a matching target wins. */
export const SC_OFFICE_RULES: readonly ScOfficeRule[] = [
  {
    id: 'us-senate',
    place: 'statewide',
    targets: [{ test: /^u\.?s\.? senate$/u, officeTypeId: 'us-senate' }],
  },
  {
    id: 'us-house',
    place: 'cd',
    targets: [
      { test: /^u\.?s\.? house of representatives, district \d+$/u, officeTypeId: 'us-house' },
    ],
  },
  {
    id: 'statewide-executive',
    place: 'statewide',
    targets: [
      // A joint ticket's filing is the governor's; its running mate's row is the lieutenant governor's.
      { test: /^governor(?: and lieutenant governor)?$/u, officeTypeId: 'governor' },
      {
        test: /^lieutenant governor$/u,
        officeTypeId: 'statewide-executive-other',
        title: /\blieutenant governor\b/iu,
      },
      { test: /^secretary of state$/u, officeTypeId: 'secretary-of-state' },
      { test: /^attorney general$/u, officeTypeId: 'attorney-general' },
      {
        test: /^state treasurer$/u,
        officeTypeId: 'state-treasurer',
        title: /\bstate treasurer\b/iu,
      },
      {
        test: /^comptroller general$/u,
        officeTypeId: 'state-treasurer',
        title: /\bcomptroller general\b/iu,
      },
      {
        test: /^commissioner of agriculture$/u,
        officeTypeId: 'statewide-executive-other',
        title: /\bcommissioner of agriculture\b/iu,
      },
      {
        test: /^state superintendent of education$/u,
        officeTypeId: 'state-education-board',
        title: /\bsuperintendent of education\b/iu,
      },
    ],
  },
  {
    id: 'state-senate',
    place: 'sldu',
    targets: [{ test: /^state senate, district \d+$/u, officeTypeId: 'state-senate' }],
  },
  {
    id: 'state-house',
    place: 'sldl',
    targets: [
      { test: /^state house of representatives, district \d+$/u, officeTypeId: 'state-house' },
    ],
  },
  {
    id: 'solicitor',
    place: 'circuit',
    targets: [{ test: /^solicitor,? circuit \d+$/u, officeTypeId: 'district-attorney' }],
  },
  {
    id: 'county-row-office',
    place: 'county',
    targets: [
      { test: /^sheriff$/u, officeTypeId: 'sheriff' },
      { test: /^probate judge$/u, officeTypeId: 'trial-judge', title: /\bprobate judge\b/iu },
      { test: /^auditor$/u, officeTypeId: 'county-clerk', title: /\bauditor\b/iu },
      { test: /^county treasurer$/u, officeTypeId: 'county-treasurer' },
      {
        test: /^clerk of court$/u,
        officeTypeId: 'county-row-other',
        title: /\bclerk of court\b/iu,
      },
      { test: /^coroner$/u, officeTypeId: 'county-row-other', title: /\bcoroner\b/iu },
      {
        test: /^register of deeds$/u,
        officeTypeId: 'county-row-other',
        title: /\bregister of deeds\b/iu,
      },
      { test: /^county supervisor$/u, officeTypeId: 'county-executive', title: /\bsupervisor\b/iu },
      {
        test: /^county council chair$/u,
        officeTypeId: 'county-executive',
        title: /\bcouncil chair/iu,
      },
    ],
  },
  {
    id: 'county-council-district',
    place: 'council_district',
    // `County Council, District 4`, `County Council District 4`, `County Council District, District 4`.
    targets: [
      {
        test: /^county council,? (?:district,? )?district \d+$/u,
        officeTypeId: 'county-commission',
      },
    ],
  },
  {
    id: 'county-council-at-large',
    place: 'council_at_large',
    targets: [{ test: /^county council at large$/u, officeTypeId: 'county-commission' }],
  },
  {
    id: 'school-board-district',
    place: 'school_district',
    // `School Board, District 4`, `School Board of Trustees District 3`, `Board of Education
    // District, District 2`, `School Trustee, District 5`.
    targets: [
      {
        test: /^(?:school board(?: of trustees)?|board of education|school trustee),? (?:district,? )?district \d+$/u,
        officeTypeId: 'school-board',
      },
    ],
  },
  {
    id: 'school-board-at-large',
    place: 'school_at_large',
    targets: [{ test: /^school board at large$/u, officeTypeId: 'school-board' }],
  },
  {
    id: 'soil-water-district',
    place: 'conservation',
    targets: [
      {
        test: /^soil and water district commission$/u,
        officeTypeId: 'soil-water-conservation-board',
      },
    ],
  },
];

function removeSuffix(text: string, part: string | null): string {
  if (part === null || part === '') {
    return text;
  }
  const suffix = `, ${part}`;
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

/** The row's Office, normalised: its office text less the `, <County> County` the adapter added. */
export function scOfficeOfRow(row: AllowedFilingRow): string {
  return normaliseOfficeText(removeSuffix(row.office_text, row.jurisdiction_text));
}

/** The number a district text or an office names (`District 12`, `Circuit 9`), leading zeros removed; null when it has none. */
export function scDistrictNumber(text: string | null): string | null {
  const match = /\b(?:district|circuit) 0*(\d{1,3})$/iu.exec((text ?? '').trim());
  return match?.[1] ?? null;
}

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** The key of the one jurisdiction of `kind` named `name`; null when none or several. */
function jurisdictionKey(parse: ParseContext, kind: string, name: string): string | null {
  const wanted = plain(name);
  const found = parse.jurisdictions.filter((j) => j.kind === kind && plain(j.name) === wanted);
  return found.length === 1 ? (found[0]?.key ?? null) : null;
}

/** The key of the county jurisdiction a row's county names (`Greenville County`); null when none or several. */
export function scCountyKey(county: string | null, parse: ParseContext): string | null {
  return county === null || county.trim() === '' ? null : jurisdictionKey(parse, 'county', county);
}

/** The key of the county's own school district (`Greenville County School District`); null when the county has none of that name. */
export function scCountySchoolDistrictKey(
  county: string | null,
  parse: ParseContext,
): string | null {
  return county === null || county.trim() === ''
    ? null
    : jurisdictionKey(parse, 'school_district', `${county} School District`);
}

/** The one office alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  if (offices.length === 1) {
    return offices[0]?.slug ?? null;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  return dated.length === 1 ? (dated[0]?.slug ?? null) : null;
}

function tigerKey(layer: 'cd' | 'sldu' | 'sldl', n: string): string {
  return `tiger:${layer}:${SC_FIPS}${n.padStart(layer === 'cd' ? 2 : 3, '0')}`;
}

/** The offices on the numbered district of a jurisdiction (fallback or mapped ward key). */
function onDistrict(offices: readonly ContestOffice[], key: string, n: string): ContestOffice[] {
  const label = `district-${String(Number(n))}`;
  return offices.filter((office) => matchesSubDistrictKey(office.districtKey, key, label));
}

/** SC's special-district template names the conservation district after its entire county.
 * The district owns the office, not the county. Accept only its three template spellings. */
function conservationOffice(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const county = row.jurisdiction_text;
  if (
    parse.state !== 'SC' ||
    county === null ||
    !row.office_text.endsWith(`, ${county}`) ||
    row.district_text !== null ||
    row.party !== null ||
    scCountyKey(county, parse) === null
  ) {
    return null;
  }
  const names = new Set(
    ['soil and water', 'soil and', 'soil'].map((soil) =>
      plain(`${county} ${soil} conservation district`),
    ),
  );
  const units = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' && names.has(plain(unit.name)),
  );
  const [unit] = units;
  if (units.length !== 1 || unit === undefined) {
    return null;
  }
  const owned = offices.filter((office) => office.jurisdictionKey === unit.key);
  const [office] = owned;
  if (
    owned.length !== 1 ||
    office === undefined ||
    office.districtKey !== countyApproxDistrictKey(unit.key) ||
    plain(office.title) !== plain(`${unit.name} Commissioners`) ||
    parse.offices.filter((o) => o.slug === office.slug).length !== 1
  ) {
    return null;
  }
  const dated = parse.elections.filter(
    (e) => e.officeSlug === office.slug && e.date === row.election_date,
  );
  return dated.length === 1 && dated[0]?.kind === 'general' && dated[0].party === null
    ? office.slug
    : null;
}

function placeOn(
  rule: ScOfficeRule,
  ofType: readonly ContestOffice[],
  row: AllowedFilingRow,
  office: string,
  parse: ParseContext,
): string | null {
  const place = rule.place;
  const n = scDistrictNumber(office);
  switch (place) {
    case 'statewide':
      return pickOne(ofType, row, parse);
    case 'cd':
    case 'sldu':
    case 'sldl':
      return n === null
        ? null
        : pickOne(
            ofType.filter((o) => o.districtKey === tigerKey(place, n)),
            row,
            parse,
          );
    case 'circuit':
      return n === null
        ? null
        : pickOne(
            ofType.filter(
              (o) => o.districtKey === `county_union:SC:solicitor-circuit-${String(Number(n))}`,
            ),
            row,
            parse,
          );
    case 'conservation':
      return conservationOffice(ofType, row, parse);
    case 'county':
    case 'council_district':
    case 'council_at_large': {
      const county = scCountyKey(row.jurisdiction_text, parse);
      if (county === null) {
        return null;
      }
      const inCounty = ofType.filter((o) => o.jurisdictionKey === county);
      if (place === 'county') {
        return pickOne(inCounty, row, parse);
      }
      if (place === 'council_district') {
        return n === null ? null : pickOne(onDistrict(inCounty, county, n), row, parse);
      }
      return pickOne(
        inCounty.filter((o) => !isSubUnitDistrictKey(o.districtKey)),
        row,
        parse,
      );
    }
    case 'school_district':
    case 'school_at_large': {
      const district = scCountySchoolDistrictKey(row.jurisdiction_text, parse);
      if (district === null) {
        return null;
      }
      const inDistrict = ofType.filter((o) => o.jurisdictionKey === district);
      return place === 'school_district'
        ? n === null
          ? null
          : pickOne(onDistrict(inDistrict, district, n), row, parse)
        : pickOne(
            inDistrict.filter((o) => !isSubUnitDistrictKey(o.districtKey)),
            row,
            parse,
          );
    }
  }
}

/** The rule and target the Office matches first; null when none does. */
export function scRuleOf(
  office: string,
): { readonly rule: ScOfficeRule; readonly target: ScOfficeTarget } | null {
  for (const rule of SC_OFFICE_RULES) {
    const target = rule.targets.find((candidate) => candidate.test.test(office));
    if (target !== undefined) {
      return { rule, target };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const office = scOfficeOfRow(row);
  const matched = scRuleOf(office);
  if (matched === null) {
    return null;
  }
  const { rule, target } = matched;
  const ofType = parse.offices.filter(
    (o) =>
      o.officeTypeId === target.officeTypeId &&
      !o.placeholder &&
      (target.title === undefined || target.title.test(o.title)),
  );
  return placeOn(rule, ofType, row, office, parse);
}
