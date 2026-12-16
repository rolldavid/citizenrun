// The North Dakota contest map (PIPE-filings): deterministic rules from a list row's contest to one
// office of the parse context. A row's office text is the contest as the list shows it, then its
// District and its County where they are not empty (adapter.ts); the map reads the contest back by
// removing those two and the "Unexpired N-Year Term" words, which name a seat of the same office.
// Federal and legislative seats are placed by office type and TIGER district key (`tiger:cd:3800`
// for the at-large seat, `tiger:sldu:38NNN`, and `tiger:sldl:` keys exactly as the district mapper
// gives them, `3804A` and `3804B` for District 4's subdistricts); district judges by their
// judicial district's county union and judgeship number; county offices by the County cell's
// county; soil conservation district supervisors by the district the District cell names. A row no
// rule places, or that several offices fit, keeps a null hint and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { toGeoid } from '../../../sources/openstates-districts/nd.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

/** North Dakota's state FIPS code, the prefix of its TIGER district keys. */
const ND_FIPS = '38';

type Place =
  'statewide' | 'at_large_cd' | 'sldu' | 'sldl' | 'judicial_district' | 'county' | 'named_district';

/** An office type a rule places on, and the title its office must have where several share the type. */
export type NdOfficeTarget = {
  readonly test: RegExp; // over ndContestText(row)
  readonly officeTypeId: string;
  readonly title?: RegExp;
};

export type NdOfficeRule = {
  readonly id: string;
  readonly place: Place;
  /** The first target whose test matches the contest gives the office type. */
  readonly targets: readonly NdOfficeTarget[];
};

/**
 * Over the contest, normalised; the first rule with a matching target wins. Each rule and target
 * places a contest the saved list writes; an office not on that list (the Governor, a U.S. Senator)
 * has no rule until a list shows its contest's words, and its rows keep a null hint.
 */
export const ND_OFFICE_RULES: readonly NdOfficeRule[] = [
  {
    id: 'us-house',
    place: 'at_large_cd',
    targets: [{ test: /^representative in congress$/u, officeTypeId: 'us-house' }],
  },
  {
    id: 'statewide-executive',
    place: 'statewide',
    targets: [
      { test: /^secretary of state$/u, officeTypeId: 'secretary-of-state' },
      { test: /^attorney general$/u, officeTypeId: 'attorney-general' },
      {
        test: /^tax commissioner$/u,
        officeTypeId: 'statewide-executive-other',
        title: /\btax commissioner\b/iu,
      },
      {
        test: /^agriculture commissioner$/u,
        officeTypeId: 'statewide-executive-other',
        title: /\bagriculture commissioner\b/iu,
      },
      { test: /^public service commissioner$/u, officeTypeId: 'utility-commission' },
      {
        test: /^superintendent of public instruction$/u,
        officeTypeId: 'state-education-board',
        title: /\bsuperintendent of public instruction\b/iu,
      },
    ],
  },
  {
    id: 'supreme-court',
    place: 'statewide',
    targets: [
      {
        test: /^justice of the supreme court$/u,
        officeTypeId: 'state-appellate-judge',
        title: /\bsupreme court\b/iu,
      },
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
    id: 'district-court',
    place: 'judicial_district',
    targets: [{ test: /^judge of the district court no\. \d{1,2}$/u, officeTypeId: 'trial-judge' }],
  },
  {
    id: 'county-row-office',
    place: 'county',
    targets: [
      { test: /^county sheriff$/u, officeTypeId: 'sheriff' },
      { test: /^county auditor$/u, officeTypeId: 'county-clerk', title: / auditor$/iu },
      { test: /^county treasurer$/u, officeTypeId: 'county-treasurer' },
      { test: /^county recorder$/u, officeTypeId: 'county-row-other', title: / recorder$/iu },
      { test: /^county state's attorney$/u, officeTypeId: 'district-attorney' },
    ],
  },
  {
    // Every form the list writes: at large, by district, at large by district, a county's name.
    id: 'county-commission',
    place: 'county',
    targets: [{ test: /^county commissioner\b/u, officeTypeId: 'county-commission' }],
  },
  {
    id: 'soil-conservation-district',
    place: 'named_district',
    targets: [
      {
        test: /^supervisor, soil conservation district$/u,
        officeTypeId: 'soil-water-conservation-board',
      },
    ],
  },
];

const UNEXPIRED = /\s+unexpired \d{1,2}-year term$/u;

function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’‘]/gu, "'")
    .replace(/\s+/gu, ' ')
    .trim();
}

function withoutSuffix(text: string, suffix: string | null): string {
  if (suffix === null || suffix === '') {
    return text;
  }
  const tail = `, ${suffix}`;
  return text.endsWith(tail) ? text.slice(0, -tail.length) : text;
}

/** The contest of a row: its office text without its County and District, lower-cased, with no "Unexpired N-Year Term". */
export function ndContestText(row: AllowedFilingRow): string {
  const contest = withoutSuffix(
    withoutSuffix(row.office_text, row.jurisdiction_text),
    row.district_text,
  );
  return plain(contest).replace(UNEXPIRED, '');
}

/** The number of a legislative District cell (`District 07` is `7`, `District 04A` is `4A`); null when it is not one. */
export function ndDistrictLabel(districtText: string | null): string | null {
  const match = /^district 0*(\d{1,2}[ab]?)$/iu.exec((districtText ?? '').trim());
  return match?.[1]?.toUpperCase() ?? null;
}

/** The judgeship number of a district court contest (`judge of the district court no. 10`). */
function judgeship(contest: string): string | null {
  return /\bno\. (\d{1,2})$/u.exec(contest)?.[1] ?? null;
}

/** The key of the district a judicial District cell names (`East Central` is "East Central Judicial District"); null when none or several. */
export function ndJudicialDistrictKey(name: string | null, parse: ParseContext): string | null {
  if (name === null || name.trim() === '') {
    return null;
  }
  const wanted = `${plain(name)} judicial district`;
  const found = parse.districts.filter(
    (district) => district.key.startsWith('county_union:ND:') && plain(district.name) === wanted,
  );
  return found.length === 1 ? (found[0]?.key ?? null) : null;
}

/** The key of the county jurisdiction a County cell names (`Traill` is "Traill County"); null when none or several. */
export function ndCountyKey(county: string | null, parse: ParseContext): string | null {
  if (county === null || county.trim() === '') {
    return null;
  }
  const wanted = `${plain(county)} county`;
  const found = parse.jurisdictions.filter(
    (jurisdiction) => jurisdiction.kind === 'county' && plain(jurisdiction.name) === wanted,
  );
  return found.length === 1 ? (found[0]?.key ?? null) : null;
}

/** The key of the one jurisdiction named exactly as the District cell; null when none or several. */
function namedJurisdictionKey(name: string | null, parse: ParseContext): string | null {
  if (name === null || name.trim() === '') {
    return null;
  }
  const wanted = plain(name);
  const found = parse.jurisdictions.filter((jurisdiction) => plain(jurisdiction.name) === wanted);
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

function placeOn(
  rule: NdOfficeRule,
  ofType: readonly ContestOffice[],
  row: AllowedFilingRow,
  contest: string,
  parse: ParseContext,
): string | null {
  switch (rule.place) {
    case 'statewide':
      return pickOne(ofType, row, parse);
    case 'at_large_cd':
      return pickOne(
        ofType.filter((office) => office.districtKey === `tiger:cd:${ND_FIPS}00`),
        row,
        parse,
      );
    case 'sldu': {
      const label = ndDistrictLabel(row.district_text);
      return label === null || !/^\d+$/u.test(label)
        ? null
        : pickOne(
            ofType.filter(
              (office) => office.districtKey === `tiger:sldu:${ND_FIPS}${label.padStart(3, '0')}`,
            ),
            row,
            parse,
          );
    }
    case 'sldl': {
      const label = ndDistrictLabel(row.district_text);
      const geoid = label === null ? null : toGeoid('lower', label);
      return geoid === null
        ? null
        : pickOne(
            ofType.filter((office) => office.districtKey === `tiger:sldl:${geoid}`),
            row,
            parse,
          );
    }
    case 'judicial_district': {
      const key = ndJudicialDistrictKey(row.district_text, parse);
      const number = judgeship(contest);
      if (key === null || number === null) {
        return null;
      }
      const title = new RegExp(`\\bjudgeship no\\. ${number}$`, 'iu');
      return pickOne(
        ofType.filter((office) => office.districtKey === key && title.test(office.title)),
        row,
        parse,
      );
    }
    case 'county': {
      const county = ndCountyKey(row.jurisdiction_text, parse);
      return county === null
        ? null
        : pickOne(
            ofType.filter((office) => office.jurisdictionKey === county),
            row,
            parse,
          );
    }
    case 'named_district': {
      const unit = namedJurisdictionKey(row.district_text, parse);
      return unit === null
        ? null
        : pickOne(
            ofType.filter((office) => office.jurisdictionKey === unit),
            row,
            parse,
          );
    }
  }
}

/** The rule and target the contest matches first; null when none does. */
export function ndRuleOf(
  contest: string,
): { readonly rule: NdOfficeRule; readonly target: NdOfficeTarget } | null {
  for (const rule of ND_OFFICE_RULES) {
    const target = rule.targets.find((candidate) => candidate.test.test(contest));
    if (target !== undefined) {
      return { rule, target };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const contest = ndContestText(row);
  const matched = ndRuleOf(contest);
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
