// The New Mexico contest map (PIPE-filings): deterministic rules from a list row's contest to one
// office of the parse context. A row's office text is the list's Contest, then its District and its
// Filing County where they are not empty (adapter.ts); the map reads the Contest back by removing
// those two. Federal and legislative seats are placed by office type and TIGER district key
// (`tiger:cd:35NN`, `tiger:sldu:35NNN`, `tiger:sldl:35NNN`), Public Education Commission seats by
// their commission district, district courts by their judicial district's name, and county offices
// by the filing county's own offices. A row no rule places, or that several offices fit, keeps a
// null hint and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey, matchesSubDistrictKey } from '../../../lib/district-keys.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

/** New Mexico's state FIPS code, the prefix of its TIGER district keys. */
const NM_FIPS = '35';

type Place =
  | 'statewide'
  | 'cd'
  | 'sldu'
  | 'sldl'
  | 'pec'
  | 'judicial_district'
  | 'county'
  | 'county_division'
  | 'commission_district'
  | 'commission_at_large';

/** An office type a rule places on, and the title its office must have where several share the type. */
export type NmOfficeTarget = {
  readonly test: RegExp; // over nmContestText(row)
  readonly officeTypeId: string;
  readonly title?: RegExp;
};

export type NmOfficeRule = {
  readonly id: string;
  readonly place: Place;
  /** The first target whose test matches the Contest gives the office type. */
  readonly targets: readonly NmOfficeTarget[];
};

/** Over the Contest, normalised; the first rule with a matching target wins. */
export const NM_OFFICE_RULES: readonly NmOfficeRule[] = [
  {
    id: 'us-senate',
    place: 'statewide',
    targets: [{ test: /^united states senator$/u, officeTypeId: 'us-senate' }],
  },
  {
    id: 'us-house',
    place: 'cd',
    targets: [{ test: /^united states representative$/u, officeTypeId: 'us-house' }],
  },
  {
    id: 'statewide-executive',
    place: 'statewide',
    targets: [
      // A joint ticket's filing is the governor's.
      { test: /^governor(?: and lieutenant governor)?$/u, officeTypeId: 'governor' },
      {
        test: /^lieutenant governor$/u,
        officeTypeId: 'statewide-executive-other',
        title: /\blieutenant governor\b/iu,
      },
      { test: /^secretary of state$/u, officeTypeId: 'secretary-of-state' },
      { test: /^attorney general$/u, officeTypeId: 'attorney-general' },
      {
        test: /^state auditor$/u,
        officeTypeId: 'statewide-executive-other',
        title: /\bstate auditor\b/iu,
      },
      { test: /^state treasurer$/u, officeTypeId: 'state-treasurer' },
      { test: /^commissioner of public lands$/u, officeTypeId: 'oil-gas-land-commission' },
    ],
  },
  {
    id: 'state-senate',
    place: 'sldu',
    targets: [{ test: /^state senator$/u, officeTypeId: 'state-senate' }],
  },
  {
    id: 'state-house',
    place: 'sldl',
    targets: [{ test: /^state representative$/u, officeTypeId: 'state-house' }],
  },
  {
    id: 'public-education-commission',
    place: 'pec',
    targets: [{ test: /^public education commissioner$/u, officeTypeId: 'state-education-board' }],
  },
  {
    id: 'court-of-appeals',
    place: 'statewide',
    targets: [
      {
        test: /^judge of the court of appeals(?: position \d+)?$/u,
        officeTypeId: 'state-appellate-judge',
        title: /\bcourt of appeals\b/iu,
      },
    ],
  },
  {
    id: 'district-court',
    place: 'judicial_district',
    // A retention contest reads `Judicial RetentionDistrict Court Judge <district>, DIVISION <n>`.
    targets: [
      { test: /^(?:judicial retention ?)?district court judge\b/u, officeTypeId: 'trial-judge' },
    ],
  },
  {
    id: 'metropolitan-court',
    place: 'statewide',
    targets: [
      {
        test: /^(?:judicial retention ?)?judge of the metropolitan court\b/u,
        officeTypeId: 'trial-judge',
        title: /\bmetropolitan court\b/iu,
      },
    ],
  },
  {
    id: 'magistrate',
    place: 'county_division',
    targets: [
      { test: /^magistrate judge$/u, officeTypeId: 'trial-judge', title: /\bmagistrate judge\b/iu },
    ],
  },
  {
    id: 'probate-judge',
    place: 'county',
    targets: [
      { test: /^probate judge$/u, officeTypeId: 'trial-judge', title: /\bprobate judge\b/iu },
    ],
  },
  {
    id: 'county-row-office',
    place: 'county',
    targets: [
      { test: /^county sheriff$/u, officeTypeId: 'sheriff' },
      { test: /^county assessor$/u, officeTypeId: 'county-assessor' },
      { test: /^county clerk$/u, officeTypeId: 'county-clerk' },
      { test: /^county treasurer$/u, officeTypeId: 'county-treasurer' },
    ],
  },
  {
    id: 'county-commission-district',
    place: 'commission_district',
    targets: [
      {
        test: /^county commissioner (?:by commissioner district|district \d+)$/u,
        officeTypeId: 'county-commission',
      },
    ],
  },
  {
    id: 'county-commission-at-large',
    place: 'commission_at_large',
    targets: [{ test: /^county commissioner at large$/u, officeTypeId: 'county-commission' }],
  },
];

/** The ordinal words of the list's judicial districts, by number. */
const ORDINALS: readonly string[] = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
];

function removeSuffix(text: string, part: string | null): string {
  if (part === null || part === '') {
    return text;
  }
  const suffix = `, ${part}`;
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

/** The row's Contest, normalised: its office text less the `, <Filing County>` and `, <District>` the adapter added. */
export function nmContestText(row: AllowedFilingRow): string {
  return normaliseOfficeText(
    removeSuffix(removeSuffix(row.office_text, row.jurisdiction_text), row.district_text),
  );
}

/** The number of a district cell (`DISTRICT 7`, `COUNTY COMMISSION DIST 3`), leading zeros removed; null when it has none. */
export function nmDistrictNumber(districtText: string | null): string | null {
  const match = /\bdist(?:rict)?\.? 0*(\d{1,3})$/iu.exec((districtText ?? '').trim());
  return match?.[1] ?? null;
}

/** The division number of a district cell (`DIVISION 01`, `MAGISTRATE COURT DIVISION 3`); null when it has none. */
export function nmDivisionNumber(districtText: string | null): string | null {
  const match = /\bdivision 0*(\d{1,3})$/iu.exec((districtText ?? '').trim());
  return match?.[1] ?? null;
}

/** The judicial district's ordinal word of a cell (`SECOND JUDICIAL DISTRICT, DIVISION 02`, `10TH JUDICIAL DISTRICT`); null when it names none. */
export function nmJudicialDistrict(text: string): string | null {
  const match = /\b([a-z]+|\d{1,2}(?:st|nd|rd|th)) judicial district\b/iu.exec(text);
  const word = match?.[1]?.toLowerCase();
  if (word === undefined) {
    return null;
  }
  if (ORDINALS.includes(word)) {
    return word;
  }
  const number = /^(\d{1,2})(?:st|nd|rd|th)$/u.exec(word)?.[1];
  return number === undefined ? null : (ORDINALS[Number(number) - 1] ?? null);
}

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** The key of the county jurisdiction a Filing County cell names (`Dona Ana` is `Doña Ana County`); null when none or several. */
export function nmCountyKey(county: string | null, parse: ParseContext): string | null {
  if (county === null || county.trim() === '') {
    return null;
  }
  const wanted = `${plain(county)} county`;
  const found = parse.jurisdictions.filter(
    (jurisdiction) => jurisdiction.kind === 'county' && plain(jurisdiction.name) === wanted,
  );
  return found.length === 1 ? (found[0]?.key ?? null) : null;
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
  return `tiger:${layer}:${NM_FIPS}${n.padStart(layer === 'cd' ? 2 : 3, '0')}`;
}

/** An office placement with an optional seat label when a districted seat shares a whole-board office. */
export type ResolvedNmFilingOffice = {
  readonly officeSlug: string;
  readonly seatLabel: string | null;
};

function placeOn(
  rule: NmOfficeRule,
  ofType: readonly ContestOffice[],
  row: AllowedFilingRow,
  contest: string,
  parse: ParseContext,
): ResolvedNmFilingOffice | null {
  const place = rule.place;
  const plainSlug = (slug: string | null): ResolvedNmFilingOffice | null =>
    slug === null ? null : { officeSlug: slug, seatLabel: null };
  switch (place) {
    case 'statewide':
      return plainSlug(pickOne(ofType, row, parse));
    case 'cd':
    case 'sldu':
    case 'sldl': {
      const n = nmDistrictNumber(row.district_text);
      return n === null
        ? null
        : plainSlug(
            pickOne(
              ofType.filter((office) => office.districtKey === tigerKey(place, n)),
              row,
              parse,
            ),
          );
    }
    case 'pec': {
      const n = nmDistrictNumber(row.district_text);
      return n === null
        ? null
        : plainSlug(
            pickOne(
              ofType.filter((office) =>
                matchesSubDistrictKey(office.districtKey, 'state:NM', `district-${n}`),
              ),
              row,
              parse,
            ),
          );
    }
    case 'judicial_district': {
      const ordinal = nmJudicialDistrict(row.district_text ?? contest);
      if (ordinal === null) {
        return null;
      }
      const title = new RegExp(`^judge of the ${ordinal} judicial district court$`, 'iu');
      return plainSlug(
        pickOne(
          ofType.filter((office) => title.test(office.title)),
          row,
          parse,
        ),
      );
    }
    case 'county':
    case 'county_division':
    case 'commission_district':
    case 'commission_at_large':
      return placeInCounty(place, ofType, row, contest, parse);
  }
}

type CountyPlace = Extract<
  Place,
  'county' | 'county_division' | 'commission_district' | 'commission_at_large'
>;

function placeInCounty(
  place: CountyPlace,
  ofType: readonly ContestOffice[],
  row: AllowedFilingRow,
  contest: string,
  parse: ParseContext,
): ResolvedNmFilingOffice | null {
  const county = nmCountyKey(row.jurisdiction_text, parse);
  if (county === null) {
    return null;
  }
  const inCounty = ofType.filter((office) => office.jurisdictionKey === county);
  const plainSlug = (slug: string | null): ResolvedNmFilingOffice | null =>
    slug === null ? null : { officeSlug: slug, seatLabel: null };
  switch (place) {
    case 'county':
      return plainSlug(pickOne(inCounty, row, parse));
    case 'county_division': {
      // A county of one magistrate office takes every division; one of several takes its division.
      if (inCounty.length === 1) {
        return plainSlug(inCounty[0]?.slug ?? null);
      }
      const division = nmDivisionNumber(row.district_text);
      return division === null
        ? null
        : plainSlug(
            pickOne(
              inCounty.filter((office) =>
                new RegExp(`, division ${division}$`, 'iu').test(office.title),
              ),
              row,
              parse,
            ),
          );
    }
    case 'commission_district': {
      const n =
        nmDistrictNumber(row.district_text) ?? /\bdistrict 0*(\d+)$/u.exec(contest)?.[1] ?? null;
      if (n === null) return null;
      const distNum = String(Number(n));
      const byDistrict = inCounty.filter((office) =>
        matchesSubDistrictKey(office.districtKey, county, `district-${distNum}`),
      );
      if (byDistrict.length > 0) {
        return plainSlug(pickOne(byDistrict, row, parse));
      }
      // Counties whose table holds a single whole-board commission office (no per-district rows)
      // place districted commissioners on that board and keep `district-<n>` as the seat label.
      if (!inCounty.some((office) => isSubUnitDistrictKey(office.districtKey))) {
        const wholeBoards = inCounty.filter(
          (office) =>
            !/(?:,|\s)at[- ]large$/iu.test(office.title) &&
            !office.districtKey.toLowerCase().endsWith(':at-large') &&
            !/\blos alamos county council\b/iu.test(office.title),
        );
        const [sole] = wholeBoards;
        if (wholeBoards.length === 1 && sole !== undefined) {
          return { officeSlug: sole.slug, seatLabel: `district-${distNum}` };
        }
      }
      return null;
    }
    case 'commission_at_large':
      return plainSlug(
        pickOne(
          inCounty.filter((office) => !isSubUnitDistrictKey(office.districtKey)),
          row,
          parse,
        ),
      );
  }
}

/** The rule and target the Contest matches first; null when none does. */
export function nmRuleOf(
  contest: string,
): { readonly rule: NmOfficeRule; readonly target: NmOfficeTarget } | null {
  for (const rule of NM_OFFICE_RULES) {
    const target = rule.targets.find((candidate) => candidate.test.test(contest));
    if (target !== undefined) {
      return { rule, target };
    }
  }
  return null;
}

/** The slug (and optional seat label) of the one office the first matching rule places; null when none or several fit. */
export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedNmFilingOffice | null {
  const contest = nmContestText(row);
  const matched = nmRuleOf(contest);
  if (matched === null) {
    return null;
  }
  const { rule, target } = matched;
  const ofType = parse.offices.filter(
    (office) =>
      office.officeTypeId === target.officeTypeId &&
      !office.placeholder &&
      (target.title === undefined || target.title.test(office.title)),
  );
  return placeOn(rule, ofType, row, contest, parse);
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}
