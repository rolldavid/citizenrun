// The Kansas contest map (PIPE-filings): deterministic rules from a list row's office to one office of
// the parse context. A row's office text is the list's Office cell, then its District, Position and
// Division numbers where they are not 0 (adapter.ts); the map reads them back from the end of the
// text. Federal and legislative seats are placed by office type and TIGER district key
// (`tiger:cd:20NN`, `tiger:sldu:20NNN`, `tiger:sldl:20NNN`); statewide offices and the appellate
// courts by office type and title; members of the State Board of Education by their district's
// title; district judges by their judicial district's title; district magistrate judges by the
// county K.S.A. 20-338 gives their district's position. A row no rule places, or that several
// offices fit, keeps a null hint and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ContestOffice, ParseContext } from '../../types.ts';

/** Kansas's state FIPS code, the prefix of its TIGER district keys. */
const KS_FIPS = '20';

type Place =
  | 'statewide'
  | 'cd'
  | 'sldu'
  | 'sldl'
  | 'education_district'
  | 'judicial_district'
  | 'magistrate_position';

/** An office type a rule places on, and the title its office must have where several share the type. */
export type KsOfficeTarget = {
  readonly test: RegExp; // over the Office cell, lower-cased
  readonly officeTypeId: string;
  readonly title?: RegExp;
};

export type KsOfficeRule = {
  readonly id: string;
  readonly place: Place;
  /** The first target whose test matches the office gives the office type. */
  readonly targets: readonly KsOfficeTarget[];
};

/**
 * Over the Office cell, normalised; the first rule with a matching target wins. Each rule and target
 * places an office the saved lists write; an office not on them has no rule until a list shows it,
 * and its rows keep a null hint.
 */
export const KS_OFFICE_RULES: readonly KsOfficeRule[] = [
  {
    id: 'us-senate',
    place: 'statewide',
    targets: [{ test: /^united states senate$/u, officeTypeId: 'us-senate' }],
  },
  {
    id: 'us-house',
    place: 'cd',
    targets: [{ test: /^united states house of representatives$/u, officeTypeId: 'us-house' }],
  },
  {
    id: 'statewide-executive',
    place: 'statewide',
    targets: [
      // The governor and lieutenant governor run on one ticket; the row names the governor.
      { test: /^governor \/ lt\. governor$/u, officeTypeId: 'governor' },
      { test: /^secretary of state$/u, officeTypeId: 'secretary-of-state' },
      { test: /^attorney general$/u, officeTypeId: 'attorney-general' },
      { test: /^state treasurer$/u, officeTypeId: 'state-treasurer' },
      { test: /^commissioner of insurance$/u, officeTypeId: 'insurance-commissioner' },
    ],
  },
  {
    id: 'state-senate',
    place: 'sldu',
    targets: [{ test: /^kansas senate$/u, officeTypeId: 'state-senate' }],
  },
  {
    id: 'state-house',
    place: 'sldl',
    targets: [{ test: /^kansas house of representatives$/u, officeTypeId: 'state-house' }],
  },
  {
    id: 'state-board-of-education',
    place: 'education_district',
    targets: [
      { test: /^member, state board of education$/u, officeTypeId: 'state-education-board' },
    ],
  },
  {
    id: 'supreme-court',
    place: 'statewide',
    targets: [
      {
        test: /^supreme court justice$/u,
        officeTypeId: 'state-appellate-judge',
        title: /\bsupreme court\b/iu,
      },
    ],
  },
  {
    id: 'court-of-appeals',
    place: 'statewide',
    targets: [
      {
        test: /^court of appeals judge$/u,
        officeTypeId: 'state-appellate-judge',
        title: /\bcourt of appeals\b/iu,
      },
    ],
  },
  {
    id: 'district-court',
    place: 'judicial_district',
    targets: [{ test: /^district court judge$/u, officeTypeId: 'trial-judge' }],
  },
  {
    id: 'district-magistrate',
    place: 'magistrate_position',
    targets: [{ test: /^district magistrate judge$/u, officeTypeId: 'trial-judge' }],
  },
];

/**
 * The county of each district magistrate judge position, by judicial district and position (index
 * 0 is position one), as K.S.A. 20-338(b) places them. The fourth district's position two sits in
 * Coffey, Anderson or Franklin county "as determined by the supreme court", so it is null.
 */
export const KS_MAGISTRATE_POSITIONS: Readonly<Record<number, readonly (string | null)[]>> = {
  1: ['Atchison'],
  2: ['Jefferson', 'Pottawatomie', 'Wabaunsee'],
  4: ['Osage', null],
  5: ['Chase'],
  6: ['Bourbon'],
  8: ['Dickinson', 'Morris'],
  11: ['Cherokee'],
  12: ['Cloud', 'Jewell', 'Lincoln', 'Mitchell', 'Republic', 'Washington'],
  13: ['Elk', 'Greenwood'],
  14: ['Chautauqua'],
  15: ['Cheyenne', 'Logan', 'Sheridan', 'Wallace', 'Thomas', 'Rawlins'],
  16: ['Clark', 'Comanche', 'Gray', 'Kiowa', 'Meade'],
  17: ['Graham', 'Decatur', 'Norton', 'Osborne', 'Phillips', 'Smith'],
  20: ['Ellsworth', 'Rice', 'Russell', 'Stafford'],
  21: ['Clay'],
  22: ['Doniphan', 'Marshall', 'Nemaha'],
  23: ['Gove', 'Rooks', 'Trego'],
  24: ['Edwards', 'Hodgeman', 'Lane', 'Ness', 'Pawnee', 'Rush'],
  25: ['Greeley', 'Hamilton', 'Kearny', 'Scott', 'Wichita'],
  26: ['Grant', 'Haskell', 'Morton', 'Stanton', 'Stevens'],
  28: ['Ottawa'],
  30: ['Barber', 'Harper', 'Kingman', 'Pratt'],
  31: ['Allen', 'Woodson'],
};

/** A row's office text read back: the Office cell and its District, Position and Division numbers (null where the list wrote 0). */
export type KsOfficeParts = {
  readonly office: string;
  readonly district: number | null;
  readonly position: number | null;
  readonly division: number | null;
};

const OFFICE_TEXT =
  /^(.*?)(?:, District (\d{1,3}))?(?:, Position (\d{1,3}))?(?:, Division (\d{1,3}))?$/u;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

function numberOf(text: string | undefined): number | null {
  return text === undefined ? null : Number(text);
}

/** The Office cell, lower-cased, and the numbers the office text carries after it. */
export function ksOfficeParts(officeText: string): KsOfficeParts {
  const match = OFFICE_TEXT.exec(officeText.replace(/\s+/gu, ' ').trim());
  return {
    office: plain(match?.[1] ?? officeText),
    district: numberOf(match?.[2]),
    position: numberOf(match?.[3]),
    division: numberOf(match?.[4]),
  };
}

/** An ordinal as the template's titles write it (`1st`, `2nd`, `3rd`, `11th`, `21st`). */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) {
    return `${String(n)}th`;
  }
  const suffix = n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${String(n)}${suffix}`;
}

/** The county of a district magistrate judge position; position 0 or 1 is the one position of a district that has one. Null when 20-338 places none. */
export function ksMagistrateCounty(
  district: number | null,
  position: number | null,
): string | null {
  if (district === null) {
    return null;
  }
  const positions = KS_MAGISTRATE_POSITIONS[district];
  if (positions === undefined) {
    return null;
  }
  if (position === null) {
    return positions.length === 1 ? (positions[0] ?? null) : null;
  }
  return positions[position - 1] ?? null;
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

function withKey(
  ofType: readonly ContestOffice[],
  key: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  return pickOne(
    ofType.filter((office) => office.districtKey === key),
    row,
    parse,
  );
}

function withTitle(
  ofType: readonly ContestOffice[],
  title: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const wanted = plain(title);
  return pickOne(
    ofType.filter((office) => plain(office.title) === wanted),
    row,
    parse,
  );
}

function placeOn(
  rule: KsOfficeRule,
  ofType: readonly ContestOffice[],
  row: AllowedFilingRow,
  parts: KsOfficeParts,
  parse: ParseContext,
): string | null {
  const { district } = parts;
  switch (rule.place) {
    case 'statewide':
      return pickOne(
        ofType.filter((office) => office.jurisdictionKey === `state:${parse.state}`),
        row,
        parse,
      );
    case 'cd':
      return district === null
        ? null
        : withKey(ofType, `tiger:cd:${KS_FIPS}${String(district).padStart(2, '0')}`, row, parse);
    case 'sldu':
      return district === null
        ? null
        : withKey(ofType, `tiger:sldu:${KS_FIPS}${String(district).padStart(3, '0')}`, row, parse);
    case 'sldl':
      return district === null
        ? null
        : withKey(ofType, `tiger:sldl:${KS_FIPS}${String(district).padStart(3, '0')}`, row, parse);
    case 'education_district':
      return district === null
        ? null
        : withTitle(ofType, `State Board of Education, District ${String(district)}`, row, parse);
    case 'judicial_district': {
      if (district === null) {
        return null;
      }
      const baseTitle = `District Judge, ${ordinal(district)} Judicial District`;
      if (parts.division !== null) {
        return (
          withTitle(ofType, `${baseTitle}, Division ${String(parts.division)}`, row, parse) ??
          withTitle(ofType, baseTitle, row, parse)
        );
      }
      return (
        withTitle(ofType, baseTitle, row, parse) ??
        withTitle(ofType, `${baseTitle}, Division 1`, row, parse)
      );
    }
    case 'magistrate_position': {
      if (district === null) {
        return null;
      }
      const county = ksMagistrateCounty(district, parts.position);
      if (county !== null) {
        const placed = withTitle(ofType, `${county} County District Magistrate Judge`, row, parse);
        if (placed !== null) {
          return placed;
        }
      }
      const baseTitle = `District Magistrate Judge, ${ordinal(district)} Judicial District`;
      if (parts.position !== null) {
        return withTitle(ofType, `${baseTitle}, Position ${String(parts.position)}`, row, parse);
      }
      return (
        withTitle(ofType, baseTitle, row, parse) ??
        withTitle(ofType, `${baseTitle}, Position 1`, row, parse)
      );
    }
  }
}

/** The rule and target the office matches first; null when none does. */
export function ksRuleOf(
  office: string,
): { readonly rule: KsOfficeRule; readonly target: KsOfficeTarget } | null {
  for (const rule of KS_OFFICE_RULES) {
    const target = rule.targets.find((candidate) => candidate.test.test(office));
    if (target !== undefined) {
      return { rule, target };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const parts = ksOfficeParts(row.office_text);
  const matched = ksRuleOf(parts.office);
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
  return placeOn(rule, ofType, row, parts, parse);
}
