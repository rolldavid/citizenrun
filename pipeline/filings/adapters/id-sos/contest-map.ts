// Idaho's contest map (PIPE-filings contest maps): the office texts the adapter writes from the
// portal's Office, District and Seat/Zone columns, placed on the offices of the state's stage
// outputs. Each rule reads the normalised office text; a rule places a row only when exactly one
// office qualifies (an office with an election on the row's date wins a tie of several), else the
// hint is null and the worker's matcher takes the row. Congressional and legislative seats are placed
// by their TIGER district keys (`tiger:cd:16NN`, `tiger:sldu:16NNN`, `tiger:sldl:16NNN`), a House
// seat by the position the row names (the House position is not part of the district: a row with no
// position matches no rule); the statewide, judicial, county and precinct committee offices by the
// titles the template gives them; a college or highway district board by the district its row names.
import { filingPrecinct } from '../../party-precinct.ts';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

export type ContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Idaho's state FIPS code, the prefix of its TIGER district codes. */
export const ID_FIPS = '16';

/** A trailing party label in parentheses, the suffix of a primary pair's office text. */
const SUFFIX = String.raw`(?: \([^()]*\))?`;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})${SUFFIX}$`, 'u');
}

function named(m: RegExpExecArray, group: string): string {
  return m.groups?.[group] ?? '';
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** The TIGER key of a district number in a layer. */
function tigerKey(layer: 'cd' | 'sldu' | 'sldl', number: number): string {
  return `tiger:${layer}:${ID_FIPS}${String(number).padStart(layer === 'cd' ? 2 : 3, '0')}`;
}

/** The offices of a type on the TIGER district of the matched `number`. */
function onDistrict(
  m: RegExpExecArray,
  officeTypeId: string,
  layer: 'cd' | 'sldu' | 'sldl',
  parse: ParseContext,
): ContestOffice[] {
  const number = Number(named(m, 'number'));
  if (!Number.isInteger(number) || number < 1) {
    return [];
  }
  const key = tigerKey(layer, number);
  return parse.offices.filter(
    (office) => office.officeTypeId === officeTypeId && office.districtKey === key,
  );
}

/** The offices of the given types whose normalised title is `title`. */
function titled(officeTypeIds: readonly string[], title: string, parse: ParseContext) {
  return parse.offices.filter(
    (office) =>
      officeTypeIds.includes(office.officeTypeId) && normaliseOfficeText(office.title) === title,
  );
}

/** The offices of a type whose normalised title starts with the matched `district` name and a space. */
function namedBoard(
  m: RegExpExecArray,
  officeTypeId: string,
  parse: ParseContext,
): ContestOffice[] {
  const prefix = `${named(m, 'district')} `;
  return parse.offices.filter(
    (office) =>
      office.officeTypeId === officeTypeId && normaliseOfficeText(office.title).startsWith(prefix),
  );
}

/** The template's title of each statewide office, by the office words of the list. */
const STATEWIDE_TITLES: Readonly<Record<string, string>> = {
  governor: 'governor of idaho',
  'lieutenant governor': 'lieutenant governor of idaho',
  'secretary of state': 'idaho secretary of state',
  'state controller': 'idaho state controller',
  'state treasurer': 'idaho state treasurer',
  'attorney general': 'attorney general of idaho',
  'superintendent of public instruction': 'superintendent of public instruction',
};

const STATEWIDE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-education-board',
];

/** The judicial districts' ordinals, as the template's district judge titles write them. */
const ORDINALS: readonly string[] = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
];

/** The words after `<county> County ` in the template's title of each county office the list names. */
const COUNTY_TITLES: Readonly<Record<string, readonly [string, string]>> = {
  commissioner: ['county-commission', 'board of county commissioners'],
  clerk: ['county-clerk', 'clerk of the district court'],
  treasurer: ['county-treasurer', 'treasurer'],
  assessor: ['county-assessor', 'assessor'],
  coroner: ['county-row-other', 'coroner'],
  sheriff: ['sheriff', 'sheriff'],
  'prosecuting attorney': ['district-attorney', 'prosecuting attorney'],
};

/** A county's name as the list writes it in a District cell (`Ada`, `Twin Falls`, `Nez Perce`). */
const COUNTY = String.raw`(?<county>[a-z][a-z .'-]*?)`;

/** The contest rules, in the order they are tried. */
export const ID_SOS_CONTEST_RULES: readonly ContestRule[] = [
  {
    // Two classes: the class with an election on the row's date is the seat.
    id: 'us-senate',
    test: rx(String.raw`united states senator`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ),
  },
  {
    id: 'us-house',
    test: rx(String.raw`united states representative, district (?<number>\d{1,2})`),
    resolve: (m, row, parse) => pickOne(onDistrict(m, 'us-house', 'cd', parse), row, parse),
  },
  {
    id: 'statewide',
    test: rx(
      String.raw`(?<office>governor|lieutenant governor|secretary of state|state controller|state treasurer|attorney general|superintendent of public instruction)`,
    ),
    resolve: (m, row, parse) => {
      const title = STATEWIDE_TITLES[named(m, 'office')];
      return title === undefined
        ? null
        : pickOne(titled(STATEWIDE_TYPES, title, parse), row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senator, district (?<number>\d{1,2})`),
    resolve: (m, row, parse) => pickOne(onDistrict(m, 'state-senate', 'sldu', parse), row, parse),
  },
  {
    // The template titles each seat `State Representative, District <n>, Position <A|B>`.
    id: 'state-house',
    test: rx(String.raw`state representative, district (?<number>\d{1,2}), seat (?<position>[ab])`),
    resolve: (m, row, parse) => {
      const ending = `, position ${named(m, 'position')}`;
      return pickOne(
        onDistrict(m, 'state-house', 'sldl', parse).filter((office) =>
          normaliseOfficeText(office.title).endsWith(ending),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'supreme-court',
    test: rx(String.raw`supreme court justice(?:, [a-z])?`),
    resolve: (_m, row, parse) =>
      pickOne(
        titled(['state-appellate-judge'], 'justice of the idaho supreme court', parse),
        row,
        parse,
      ),
  },
  {
    id: 'court-of-appeals',
    test: rx(String.raw`appellate court justice(?:, [a-z])?`),
    resolve: (_m, row, parse) =>
      pickOne(
        titled(['state-appellate-judge'], 'judge of the idaho court of appeals', parse),
        row,
        parse,
      ),
  },
  {
    // The template holds one office per judicial district, its seats on the district's counties.
    id: 'district-judge',
    test: rx(String.raw`district judge, district (?<number>[1-7])(?:, seat [^,()]+)?`),
    resolve: (m, row, parse) => {
      const ordinal = ORDINALS[Number(named(m, 'number')) - 1];
      return ordinal === undefined
        ? null
        : pickOne(
            titled(['trial-judge'], `idaho district judge, ${ordinal} judicial district`, parse),
            row,
            parse,
          );
    },
  },
  {
    // Magistrates stand for retention county by county; the template holds one magistrate office
    // per county.
    id: 'magistrate-judge',
    test: rx(String.raw`magistrate judge, ${COUNTY}`),
    resolve: (m, row, parse) =>
      pickOne(
        titled(['trial-judge'], `${named(m, 'county')} county magistrate judge`, parse),
        row,
        parse,
      ),
  },
  {
    // A commissioner's Seat/Zone maps to its modeled district seat when present, falling back to
    // the legacy single-board office when only an aggregate board exists in the context.
    id: 'county-office',
    test: rx(
      String.raw`county (?<office>commissioner|clerk|treasurer|assessor|coroner|sheriff|prosecuting attorney), ${COUNTY}(?:, seat (?<seat>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const officeName = named(m, 'office');
      const entry = COUNTY_TITLES[officeName];
      if (entry === undefined) {
        return null;
      }
      const [officeTypeId, words] = entry;
      const county = named(m, 'county').trim();
      if (officeName === 'commissioner') {
        const seat = m.groups?.['seat']?.trim() ?? '';
        if (seat !== '') {
          const districtMatches = titled(
            [officeTypeId],
            `${county} county commissioner, district ${String(Number(seat))}`,
            parse,
          );
          if (districtMatches.length > 0) {
            return pickOne(districtMatches, row, parse);
          }
        }
      }
      return pickOne(titled([officeTypeId], `${county} county ${words}`, parse), row, parse);
    },
  },
  {
    // County-only form. resolveOffice binds an admitted precinct first.
    id: 'precinct-committee',
    test: rx(String.raw`precinct committeemen, ${COUNTY} - [^()]+`),
    resolve: (m, row, parse) => {
      if (row.party === null) {
        return null;
      }
      const party = row.party.replaceAll('_', ' ');
      return pickOne(
        titled(
          ['party-precinct-committee'],
          `${named(m, 'county')} county ${party} party precinct committeeman`,
          parse,
        ),
        row,
        parse,
      );
    },
  },
  {
    // The District cell names the college; the template titles its board `<college> ... Board of
    // Trustees`, the Seat/Zone being the trustee's seat on it.
    id: 'community-college',
    test: rx(String.raw`community college, (?<district>[a-z][^,()]*?)(?:, seat \d{1,2})?`),
    resolve: (m, row, parse) =>
      pickOne(namedBoard(m, 'community-college-board', parse), row, parse),
  },
  {
    // The District cell names the highway district; the template titles its board `<district> Board
    // of Commissioners`, the Seat/Zone being the commissioner's seat on it.
    id: 'highway-district',
    test: rx(
      String.raw`highway district commissioner(?: \(county wide\))?, (?<district>[a-z][^,()]*?)(?:, seat \d{1,2})?`,
    ),
    resolve: (m, row, parse) => pickOne(namedBoard(m, 'special-district-other', parse), row, parse),
  },
];

/** The first rule whose test matches the office text, with its match; null when none does. */
function firstMatch(officeText: string): { rule: ContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(officeText);
  for (const rule of ID_SOS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      return { rule, match };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(
  row: AllowedFilingRow,
  parse: ParseContext,
  kind: ElectionKind = 'primary',
): string | null {
  const found = firstMatch(row.office_text);
  if (found?.rule.id === 'precinct-committee') {
    const county = named(found.match, 'county') + ' county';
    if (row.jurisdiction_text !== null && normaliseOfficeText(row.jurisdiction_text) !== county)
      return null;
    const exact = filingPrecinct({ ...row, jurisdiction_text: county }, parse, 'ID', kind);
    if (exact !== undefined) return row.jurisdiction_text === null ? null : exact;
  }
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}

/** The id of the first rule whose test matches the office text; null when none does. */
export function contestRuleOf(officeText: string): string | null {
  return firstMatch(officeText)?.rule.id ?? null;
}

/**
 * The office text of a row: the Office cell, then the District cell (a number as `District <n>`,
 * a name as written), then the Seat/Zone cell as `Seat <seat>`, each present one after a comma.
 */
export function idOfficeText(office: string, district: string, seat: string): string {
  const parts = [office];
  if (district !== '') {
    parts.push(/^\d+$/u.test(district) ? `District ${String(Number(district))}` : district);
  }
  if (seat !== '') {
    parts.push(`Seat ${seat}`);
  }
  return parts.join(', ');
}
