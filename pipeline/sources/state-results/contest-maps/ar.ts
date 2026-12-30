// Arkansas's results contest map: places contest names from Arkansas official election exports
// (`ar-results`, both the 2024 precinct workbook and the Tally ENR JSON exports) onto the state's
// non-placeholder offices. Each rule reads the normalised contest name and places the row on the
// single qualifying office (an office with an election on the row's date breaks a tie):
// congressional and legislative seats by TIGER district keys, statewide and judicial seats by
// template titles, county offices and quorum court justices by `<county> County <office>` (with or
// without the county prefix in the contest title), municipal mayors and officers by city unit, and
// municipal council seats by city unit plus explicit single-seat ward/district/position (never
// collapsing a single-seat council contest onto a whole multi-seat board).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { subDistrictLabel } from '../../../lib/district-keys.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat, SeatLabelSpec } from './sole-board.ts';

export type ArContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

/** Parsed city and single-seat specifier from an Arkansas municipal council contest title. */
export type ArCouncilContest = {
  readonly city: string;
  readonly ward: string | null;
  readonly district: string | null;
  readonly position: string | null;
};

/** Arkansas's state FIPS code, the prefix of its TIGER district codes. */
export const AR_FIPS = '05';
const STATE_KEY = 'state:AR';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function escapeRx(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const live = offices.filter((office) => !office.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** A seat of a numbered body by its TIGER district: `tiger:<layer>:05` and the number padded to `width` digits. */
function numberedSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl', width: number) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = Number(group(m, 'number'));
    if (!Number.isInteger(number) || number < 1) return null;
    const key = `tiger:${layer}:${AR_FIPS}${String(number).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter((o) => o.officeTypeId === officeTypeId && o.districtKey === key),
      row,
      parse,
    );
  };
}

/** The template's title of each statewide office, by the contest's words. */
const STATEWIDE_TITLES: Readonly<Record<string, string>> = {
  governor: 'governor of arkansas',
  'lieutenant governor': 'lieutenant governor of arkansas',
  'attorney general': 'attorney general of arkansas',
  'secretary of state': 'secretary of state of arkansas',
  'state treasurer': 'treasurer of state of arkansas',
  'auditor of state': 'auditor of state of arkansas',
  'commissioner of state lands': 'commissioner of state lands of arkansas',
};

/**
 * The words after `<county> County ` in the template's title of each county office, by the contest's
 * words. Entries in `PREFIX_ONLY_COUNTY_TITLES` (`judge`, `clerk`, `collector`) are accepted only
 * when preceded by `<county> county ` so bare municipal titles are never misclassified.
 */
const BARE_COUNTY_TITLES: Readonly<Record<string, string>> = {
  'county judge': 'judge',
  sheriff: 'sheriff',
  'county sheriff': 'sheriff',
  'sheriff and collector': 'sheriff',
  'sheriff & collector': 'sheriff',
  'sheriff/collector': 'sheriff',
  'sheriff / collector': 'sheriff',
  'sheriff - tax collector': 'sheriff',
  'sheriff-tax collector': 'sheriff',
  'county sheriff and collector': 'sheriff',
  'county sheriff/collector': 'sheriff',
  'county sheriff / collector': 'sheriff',
  'circuit clerk': 'circuit clerk',
  'circuit and county clerk': 'circuit clerk',
  'circuit & county clerk': 'circuit clerk',
  'circuit/county clerk': 'circuit clerk',
  'circuit clerk & recorder': 'circuit clerk',
  'circuit clerk and recorder': 'circuit clerk',
  'county clerk': 'clerk',
  assessor: 'assessor',
  'county assessor': 'assessor',
  'tax assessor': 'assessor',
  coroner: 'coroner',
  'county coroner': 'coroner',
  treasurer: 'treasurer',
  'county treasurer': 'treasurer',
  'treasurer/tax collector': 'treasurer',
  'treasurer / tax collector': 'treasurer',
  'county treasurer/tax collector': 'treasurer',
  'county treasurer / tax collector': 'treasurer',
  'tax collector': 'collector of taxes',
  'collector of taxes': 'collector of taxes',
  surveyor: 'surveyor',
  'county surveyor': 'surveyor',
};

const PREFIXED_COUNTY_TITLES: Readonly<Record<string, string>> = {
  ...BARE_COUNTY_TITLES,
  judge: 'judge',
  clerk: 'clerk',
  collector: 'collector of taxes',
};

function alternationOf(keys: readonly string[]): string {
  return [...keys]
    .sort((a, b) => b.length - a.length)
    .map(escapeRx)
    .join('|');
}

const ORDINAL_WORDS: Readonly<Record<string, string>> = {
  '1': 'first',
  '2': 'second',
  '3': 'third',
  '4': 'fourth',
  '5': 'fifth',
  '6': 'sixth',
  '7': 'seventh',
  '8': 'eighth',
  '9': 'ninth',
  '10': 'tenth',
  '11': 'eleventh',
  '12': 'twelfth',
  '13': 'thirteenth',
  '14': 'fourteenth',
  '15': 'fifteenth',
  '16': 'sixteenth',
  '17': 'seventeenth',
  '18': 'eighteenth',
  '19': 'nineteenth',
  '20': 'twentieth',
  '21': 'twenty-first',
  '22': 'twenty-second',
  '23': 'twenty-third',
};

const NUMBER_WORDS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};

/** Short municipal abbreviations used on Arkansas county ballots. */
const AR_CITY_ALIASES: Readonly<Record<string, string>> = {
  hwh: 'helena-west helena',
  fay: 'fayetteville',
  fc: 'forrest city',
  rsvl: 'russellville',
  'mt pine': 'mountain pine',
  'mt. pine': 'mountain pine',
  'devalls bluff': 'de valls bluff',
};

/** The county a row names, as the workbook or ENR export writes it (`PULASKI`, `St. Francis`), normalised; null when none. */
function countyOf(row: AllowedFilingRow): string | null {
  const text = normaliseOfficeText(row.jurisdiction_text ?? '').replace(/\s+county$/u, '');
  return text === '' ? null : text;
}

function arUnitKey(
  parse: ParseContext,
  kind: string,
  rawName: string,
  suffixes: readonly string[],
): string | null {
  const strip = (value: string): string => {
    let out = normaliseOfficeText(value);
    for (const s of suffixes) {
      if (out.length > s.length + 1 && out.endsWith(` ${s}`)) {
        out = out.slice(0, -(s.length + 1)).trim();
        break;
      }
    }
    return out;
  };
  const base = strip(rawName);
  const wanted = AR_CITY_ALIASES[base] ?? base;
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter((j) => j.kind === kind && strip(j.name) === wanted);
  return found.length === 1 ? (found[0]?.key ?? null) : null;
}

const COUNCIL_EXCLUDED =
  /\b(?:school|isd|water district|ngcwd|levee|justice of|supreme|appeals|circuit|prosecuting|county|state|u\.s\.|united states|mayor|clerk|treasurer|recorder|attorney|constable|sheriff|assessor|coroner|surveyor|proposition|ordinance|sales|tax|issue|initiative|referendum)\b/u;

const COUNCIL_ROLE_SRC = String.raw`(?:city council member|town council member|city council|town council|council member|councilmember|council|aldermen|alderman|alderwoman|alderperson|c\.m\.|cm|c\.c\.|cc|city director|director(?:\s*-\s*at\s*-\s*large|\s+at[- ]large)?|board of directors)`;

const COUNCIL_SEAT_SRC = String.raw`(?:(?:(?<wardDir>north|south|east|west) ward|ward 0*(?<wardNum>\d{1,2}))(?:[,\s]+(?:position|pos\.?|seat) 0*(?<posWithWard>\d{1,2}))?|(?:district|dist\.?) 0*(?<distNum>\d{1,2})(?:[,\s]+(?:position|pos\.?|seat) 0*(?<posWithDist>\d{1,2}))?|(?:at[- ]large )?(?:position|pos\.?|seat) 0*(?<posOnly>\d{1,2}))`;

const COUNCIL_LAYOUT_A = rx(
  String.raw`(?<city>[a-z][a-z .'-]*?)(?:,\s*|\s+|\s*-\s*)${COUNCIL_ROLE_SRC}(?:,\s*|\s+|\s*-\s*)${COUNCIL_SEAT_SRC}(?:\s+(?<tail>[a-z][a-z0-9 .'-]*))?`,
);

const COUNCIL_LAYOUT_B = rx(
  String.raw`${COUNCIL_ROLE_SRC}(?:,\s*|\s+|\s*-\s*)${COUNCIL_SEAT_SRC}(?:,\s*|\s+|\s*-\s*)(?<city>[a-z][a-z .'-]*?)(?:\s+(?:ward|district|dist\.?)\s+0*\d{1,2})?`,
);

const COUNCIL_LAYOUT_C = rx(
  String.raw`${COUNCIL_SEAT_SRC}(?:,\s*|\s+|\s*-\s*)${COUNCIL_ROLE_SRC}(?:,\s*|\s+|\s*-\s*)(?<city>[a-z][a-z .'-]*?)`,
);

const COUNCIL_LAYOUT_D = rx(
  String.raw`(?:city council|town council|council member|aldermen|alderman)(?:\s*-\s*|\s+)(?<city>[a-z][a-z .'-]*?)\s+${COUNCIL_SEAT_SRC}`,
);

// Implicit council titles without a role word: `Stamps Ward 1 Position 2`, `Horseshoe Bend W2 P2`,
// `City Ward 2, Pos. 1 Rockport`, `City of Texarkana Ward 04`, `Hope City Ward 1`,
// `Fountain Hill Position 2`.
const COUNCIL_LAYOUT_E = rx(
  String.raw`(?:city\s+${COUNCIL_SEAT_SRC}\s+(?<cityAfter>[a-z][a-z .'-]*?)|(?:city|town) of (?<cityOf>[a-z][a-z .'-]*?),?\s+${COUNCIL_SEAT_SRC}|(?<cityBare>[a-z][a-z .'-]*?)\s+(?:(?<wardDirE>north|south|east|west) ward|ward 0*(?<wardNumE>\d{1,2}))[,\s]+(?:position|pos\.?|seat) 0*(?<posWithWardE>\d{1,2})|(?<cityWord>[a-z][a-z .'-]*?) city\s+ward 0*(?<wardOnlyE>\d{1,2})|(?<cityPos>[a-z][a-z .'-]*?)\s+(?:position|pos\.?)\s+0*(?<posOnlyE>\d{1,2}))`,
);

function cleanCouncilCity(raw: string): string {
  const cleaned = raw
    .replace(/^(?:city|town) of /u, '')
    .replace(/^(?<p>.+?)\s+(?:(?:city|town) of )?\k<p>$/u, '$<p>')
    .replace(/^(?<p>.+?)\s+(?:city|town) of [a-z .'-]+$/u, '$<p>')
    .replace(/\s+(?:city|town)$/u, '')
    .replace(/[,:-]+$/u, '')
    .trim();
  return AR_CITY_ALIASES[cleaned] ?? cleaned;
}

/** Normalises Arkansas municipal council shorthand into canonical ward/district/position words. */
function normaliseCouncilText(contestName: string): string {
  let text = normaliseOfficeText(contestName);
  // Strip trailing `-At Large` / `At-Large` qualifier after an explicit ward/position.
  text = text.replace(/(\b(?:position|pos\.?|p-?\d+)\s*#?\d+)\s*[- ]+at[- ]large$/u, '$1');
  // Normalise `Pos.1`, `Pos #2`, `Ward #3`, `Po. 3`.
  text = text
    .replace(/\bpo\.\s*#?(\d{1,2})\b/gu, 'pos $1')
    .replace(/\b(pos\.?|position|ward|district|dist\.?)\s*#\s*(\d{1,2})\b/gu, '$1 $2')
    .replace(/\bpos\.(\d{1,2})\b/gu, 'pos $1');
  // Normalise `W-3 P-2`, `W2 P2`, `W1 P2`.
  text = text.replace(/\bw-?0*(\d{1,2})\s+p-?0*(\d{1,2})\b/gu, 'ward $1 position $2');
  // Normalise `Pos. Ward 1-1` (`City of Earle, C.M., Pos. Ward 1-1`).
  text = text.replace(
    /\b(?:pos\.?|position)\s+ward\s+0*(\d{1,2})-0*(\d{1,2})\b/gu,
    'ward $1 position $2',
  );
  // Normalise word numbers after ward/position/district (`Ward Four, Pos. Two`).
  text = text.replace(
    /\b(ward|position|pos\.?|district|dist\.?)\s+(one|two|three|four|five|six|seven|eight|nine|ten)\b/gu,
    (_whole, label: string, word: string) => `${label} ${NUMBER_WORDS[word] ?? word}`,
  );
  return text.replace(/\s+/gu, ' ').trim();
}

function extractSeat(m: RegExpExecArray): {
  readonly ward: string | null;
  readonly district: string | null;
  readonly position: string | null;
} {
  const wardDir = group(m, 'wardDir') || group(m, 'wardDirE');
  const wardNum = group(m, 'wardNum') || group(m, 'wardNumE') || group(m, 'wardOnlyE');
  const distNum = group(m, 'distNum');
  const posRaw =
    group(m, 'posWithWard') ||
    group(m, 'posWithWardE') ||
    group(m, 'posWithDist') ||
    group(m, 'posOnly') ||
    group(m, 'posOnlyE');
  return {
    ward: wardDir !== '' ? wardDir : wardNum !== '' ? String(Number(wardNum)) : null,
    district: distNum !== '' ? String(Number(distNum)) : null,
    position: posRaw !== '' ? String(Number(posRaw)) : null,
  };
}

/**
 * Parses an Arkansas municipal council contest title into its city and single-seat specifier
 * (`ward`, `district`, and/or `position`). Returns null for non-council contests or board-wide
 * contests that identify no specific seat.
 */
export function parseArCouncilContest(contestName: string): ArCouncilContest | null {
  const text = normaliseCouncilText(contestName);
  if (text === '' || COUNCIL_EXCLUDED.test(text)) return null;

  for (const layout of [COUNCIL_LAYOUT_A, COUNCIL_LAYOUT_B, COUNCIL_LAYOUT_C, COUNCIL_LAYOUT_D]) {
    const m = layout.exec(text);
    if (m === null) continue;
    const rawCity = group(m, 'city');
    const seat = extractSeat(m);
    if (seat.ward === null && seat.district === null && seat.position === null) continue;
    // In Layout A, reject a trailing tail unless it repeats the city (e.g. `Bonanza`, `Searcy Ward 1`, `McRae City`).
    const tail = group(m, 'tail');
    const city = cleanCouncilCity(rawCity);
    if (city === '') continue;
    if (tail !== '') {
      const tailClean = cleanCouncilCity(
        tail.replace(/\s+(?:ward|district|dist\.?)\s+0*\d{1,2}$/u, '').trim(),
      );
      if (tailClean !== city) continue;
    }
    return { city, ...seat };
  }

  const mE = COUNCIL_LAYOUT_E.exec(text);
  if (mE !== null) {
    const rawCity =
      group(mE, 'cityAfter') ||
      group(mE, 'cityOf') ||
      group(mE, 'cityBare') ||
      group(mE, 'cityWord') ||
      group(mE, 'cityPos');
    const seat = extractSeat(mE);
    const city = cleanCouncilCity(rawCity);
    if (city !== '' && (seat.ward !== null || seat.district !== null || seat.position !== null)) {
      return { city, ...seat };
    }
  }

  return null;
}

function tokenPresent(text: string, pattern: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])(?:${pattern})(?=$|[^a-z0-9])`, 'u').test(text);
}

function arCouncilSeatSpec(parsed: ArCouncilContest): SeatLabelSpec | null {
  if (parsed.ward !== null && parsed.position !== null) {
    return {
      kind: 'ward',
      value: parsed.ward,
      subKind: 'position',
      subValue: parsed.position,
    };
  }
  if (parsed.district !== null && parsed.position !== null) {
    return {
      kind: 'district',
      value: parsed.district,
      subKind: 'position',
      subValue: parsed.position,
    };
  }
  if (parsed.ward !== null) return { kind: 'ward', value: parsed.ward };
  if (parsed.district !== null) return { kind: 'district', value: parsed.district };
  if (parsed.position !== null) return { kind: 'position', value: parsed.position };
  return null;
}

/**
 * True when a single-seat `city-council` office matches the exact ward/district/position of a
 * parsed council contest. Sole multi-seat council boards are resolved separately via
 * `resolveBoardSeat` with an explicit RS-06.1 seat label.
 */
function officeMatchesCouncilSeat(
  office: ContestOffice,
  cityKey: string,
  parsed: ArCouncilContest,
): boolean {
  if (office.placeholder || office.jurisdictionKey !== cityKey) return false;
  if (office.officeTypeId !== 'city-council' || office.seats !== 1) return false;

  const label = subDistrictLabel(office.districtKey, cityKey)?.toLowerCase() ?? null;
  const title = normaliseOfficeText(office.title);

  if (parsed.ward !== null && parsed.position !== null) {
    const w = escapeRx(parsed.ward);
    const p = escapeRx(parsed.position);
    const labelMatch =
      label !== null &&
      (label === `ward-${parsed.ward}-position-${parsed.position}` ||
        label === `ward-${parsed.ward}-pos-${parsed.position}` ||
        label === `ward-${parsed.ward}-seat-${parsed.position}` ||
        label === `${parsed.ward}-ward-position-${parsed.position}` ||
        label === `w${parsed.ward}-p${parsed.position}`);
    const wardInTitle = /^\d+$/u.test(parsed.ward)
      ? tokenPresent(title, `ward 0*${w}`)
      : tokenPresent(title, `${w} ward|ward ${w}`);
    const posInTitle = tokenPresent(title, `(?:position|pos\\.?|seat) 0*${p}`);
    return labelMatch || (wardInTitle && posInTitle);
  }

  if (parsed.district !== null && parsed.position !== null) {
    const d = escapeRx(parsed.district);
    const p = escapeRx(parsed.position);
    const labelMatch =
      label !== null &&
      (label === `district-${parsed.district}-position-${parsed.position}` ||
        label === `district-${parsed.district}-pos-${parsed.position}` ||
        label === `ward-${parsed.district}-position-${parsed.position}`);
    const distInTitle = tokenPresent(title, `(?:district|dist\\.?|ward) 0*${d}`);
    const posInTitle = tokenPresent(title, `(?:position|pos\\.?|seat) 0*${p}`);
    return labelMatch || (distInTitle && posInTitle);
  }

  const hasPositionQualifier =
    (label !== null && /(?:^|-)(?:position|pos|seat)-/u.test(label)) ||
    /\b(?:position|pos\.?|seat)\s*#?\d/u.test(title);

  if (parsed.ward !== null) {
    if (hasPositionQualifier) return false;
    const w = escapeRx(parsed.ward);
    const labelMatch =
      label !== null &&
      (label === `ward-${parsed.ward}` ||
        label === `district-${parsed.ward}` ||
        label === `${parsed.ward}-ward`);
    const titleMatch = /^\d+$/u.test(parsed.ward)
      ? tokenPresent(title, `(?:ward|district|dist\\.?) 0*${w}`)
      : tokenPresent(title, `${w} ward|ward ${w}`);
    return labelMatch || titleMatch;
  }

  if (parsed.district !== null) {
    if (hasPositionQualifier) return false;
    const d = escapeRx(parsed.district);
    const labelMatch =
      label !== null &&
      (label === `district-${parsed.district}` || label === `ward-${parsed.district}`);
    const titleMatch = tokenPresent(title, `(?:district|dist\\.?|ward) 0*${d}`);
    return labelMatch || titleMatch;
  }

  if (parsed.position !== null) {
    const hasWardOrDistrict =
      (label !== null && /(?:^|-)(?:ward|district|dist)-/u.test(label)) ||
      /\b(?:ward|district|dist\.?)\s*#?\d/u.test(title);
    if (hasWardOrDistrict) return false;
    const p = escapeRx(parsed.position);
    const labelMatch =
      label !== null &&
      (label === `position-${parsed.position}` ||
        label === `pos-${parsed.position}` ||
        label === `seat-${parsed.position}` ||
        label === `at-large-position-${parsed.position}`);
    const titleMatch = tokenPresent(title, `(?:position|pos\\.?|seat) 0*${p}`);
    return labelMatch || titleMatch;
  }

  return false;
}

const PREFIXED_COUNTY_ALT = alternationOf(Object.keys(PREFIXED_COUNTY_TITLES));
const BARE_COUNTY_ALT = alternationOf(Object.keys(BARE_COUNTY_TITLES));

export const AR_CONTEST_RULES: readonly ArContestRule[] = [
  {
    // Two classes: the class with an election on the row's date is the seat; falls back to year class.
    id: 'us-senate',
    test: rx(String.raw`(?:u\.s\. senate|u\.s\. senator|united states senator)`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((o) => o.officeTypeId === 'us-senate'),
        row,
        parse,
      ) ?? senateSeatOfYear(row, parse),
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:u\.s\. congress|u\.s\. representative),? (?:district|dist\.?) 0*(?<number>\d{1,2})`,
    ),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senat(?:e|or),? (?:district|dist\.?) 0*(?<number>\d{1,3})`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative,? (?:district|dist\.?) 0*(?<number>\d{1,3})`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'statewide',
    test: rx(`(?<office>${alternationOf(Object.keys(STATEWIDE_TITLES))})`),
    resolve: (m, row, parse) => {
      const title = STATEWIDE_TITLES[group(m, 'office')];
      return title === undefined
        ? null
        : pickOne(
            parse.offices.filter(
              (o) => o.jurisdictionKey === STATE_KEY && normaliseOfficeText(o.title) === title,
            ),
            row,
            parse,
          );
    },
  },
  {
    id: 'supreme-court-chief-justice',
    test: rx(
      String.raw`(?:(?:state )?supreme court chief justice|chief justice of the (?:arkansas )?supreme court)(?:,? (?:position|pos\.?) 1)?`,
    ),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'state-appellate-judge' &&
            normaliseOfficeText(o.title) === 'chief justice of the arkansas supreme court',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'supreme-court-associate-justice',
    test: rx(
      String.raw`(?:(?:state )?supreme court )?associate justice,? (?:position|pos\.?) (?<pos>[2-7])`,
    ),
    resolve: (m, row, parse) => {
      const title = `associate justice of the arkansas supreme court, position ${group(m, 'pos')}`;
      return pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'state-appellate-judge' &&
            normaliseOfficeText(o.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    // Single-seat Court of Appeals districts (Districts 5 and 7). Multi-seat districts stay unplaced.
    id: 'court-of-appeals',
    test: rx(
      String.raw`(?:arkansas )?court of appeals(?: associate)? judge,? district (?<dist>[1-7])`,
    ),
    resolve: (m, row, parse) => {
      const title = `judge of the arkansas court of appeals, district ${group(m, 'dist')}`;
      return pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'state-appellate-judge' &&
            o.seats === 1 &&
            normaliseOfficeText(o.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'prosecuting-attorney',
    test: rx(
      String.raw`prosecuting attorney,? (?:judicial )?district 0*(?<num>[1-9]\d?)(?:[\s-]+(?<dir>east|west|north|south))?`,
    ),
    resolve: (m, row, parse) => {
      const word = ORDINAL_WORDS[group(m, 'num')];
      if (word === undefined) return null;
      const dir = group(m, 'dir');
      const title = `prosecuting attorney, ${word} judicial district${dir ? `-${dir}` : ''}`;
      return pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(o.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    // Single-seat State District Judges (Districts 1-41 without sub-divisions).
    id: 'state-district-judge',
    test: rx(String.raw`(?:state )?district judge,? district 0*(?<num>[1-9]\d?)`),
    resolve: (m, row, parse) => {
      const number = Number(group(m, 'num'));
      if (number < 1 || number > 41) return null;
      const title = `state district judge, district ${String(number)}`;
      return pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'trial-judge' &&
            o.seats === 1 &&
            normaliseOfficeText(o.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    // Single-judge judicial circuits (multi-division circuits are not collapsed).
    id: 'circuit-judge',
    test: rx(
      String.raw`circuit judge,? (?:judicial )?(?:circuit|district) 0*(?<num>[1-9]\d?)(?:[\s-]+(?<dir>east|west|north|south))?`,
    ),
    resolve: (m, row, parse) => {
      const word = ORDINAL_WORDS[group(m, 'num')];
      if (word === undefined) return null;
      const dir = group(m, 'dir');
      const title = `circuit judge, ${word}${dir ? ` ${dir}` : ''} judicial circuit`;
      return pickOne(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === STATE_KEY &&
            o.officeTypeId === 'trial-judge' &&
            o.seats === 1 &&
            normaliseOfficeText(o.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    // `Circuit Clerk` in the county the row names, or `<County> County <office>` (`Ashley County
    // Judge`, `Ouachita County Circuit Clerk`, `Baxter County Circuit and County Clerk`,
    // `Sheriff/Collector`).
    id: 'county-office',
    test: rx(
      `(?:(?<county>[a-z][a-z .'-]*?) county (?<prefixed>${PREFIXED_COUNTY_ALT})|(?<bare>${BARE_COUNTY_ALT}))`,
    ),
    resolve: (m, row, parse) => {
      const county = group(m, 'county') || countyOf(row);
      const officeKey = group(m, 'prefixed') || group(m, 'bare');
      const words =
        group(m, 'prefixed') !== ''
          ? PREFIXED_COUNTY_TITLES[officeKey]
          : BARE_COUNTY_TITLES[officeKey];
      if (county === null || words === undefined) return null;
      const title = `${county} county ${words}`;
      return pickOne(
        parse.offices.filter((o) => normaliseOfficeText(o.title) === title),
        row,
        parse,
      );
    },
  },
  {
    // The quorum court: one office per justice of the peace district, titled `<county> County
    // Justice of the Peace, District <n>`. Accepts optional `<county> County ` prefix and either
    // `District` or `Position`.
    id: 'justice-of-the-peace',
    test: rx(
      String.raw`(?:(?<county>[a-z][a-z .'-]*?) county )?justice of (?:the )?peace,? (?:district|dist\.?|position|pos\.?) 0*(?<number>\d{1,2})(?: (?:district|dist\.?) \d{1,2})?`,
    ),
    resolve: (m, row, parse) => {
      const county = group(m, 'county') || countyOf(row);
      if (county === null) return null;
      const title = `${county} county justice of the peace, district ${String(Number(group(m, 'number')))}`;
      return pickOne(
        parse.offices.filter((o) => normaliseOfficeText(o.title) === title),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-mayor',
    test: rx(
      String.raw`(?:(?:city|town) of (?<cityA>[a-z][a-z .'-]*?),? mayor|(?:city )?mayor(?:,| -| of(?: the)?)? (?:(?:city|town) of )?(?<cityB>[a-z][a-z .'-]*?)|(?<cityC>[a-z][a-z .'-]*?)(?:\s+|-)mayor(?:\s+(?<tailC>[a-z][a-z .'-]*?))?)`,
    ),
    resolve: (m, row, parse) => {
      const rawCity = group(m, 'cityA') || group(m, 'cityB') || group(m, 'cityC');
      if (rawCity === '') return null;
      const tail = group(m, 'tailC');
      // Strip a duplicated trailing place phrase (e.g. `Beaver City of Beaver`, `Nimmons nimmons`).
      const cleaned = rawCity
        .replace(/^(?<p>.+?) (?:(?:city|town) of )?\k<p>$/u, '$<p>')
        .replace(/^(?<p>.+?) (?:city|town) of [a-z .'-]+$/u, '$<p>')
        .trim();
      if (tail !== '') {
        const cleanBase = cleanCouncilCity(cleaned);
        const cleanTail = cleanCouncilCity(tail);
        if (cleanBase !== cleanTail) return null;
      }
      const key = arUnitKey(parse, 'city', cleaned, ['city', 'town']);
      return key === null
        ? null
        : pickOne(
            parse.offices.filter((o) => o.jurisdictionKey === key && o.officeTypeId === 'mayor'),
            row,
            parse,
          );
    },
  },
  {
    id: 'municipal-officer',
    test: rx(
      String.raw`(?:(?:city|town) of (?<cityA>[a-z][a-z .'-]*?),? (?<roleA>city clerk|city treasurer|city attorney|town attorney|city clerk\s*[-/]\s*treasurer|recorder\s*[-/]\s*treasurer|treasurer\s*[-/]\s*recorder|clerk\s*[-/]\s*treasurer|clerk\s*[-/]\s*recorder\s*[-/]\s*treasurer|recorder)(?: (?:city|town) of .+)?|(?<roleB>city clerk|city treasurer|city attorney|town attorney|city clerk\s*[-/]\s*treasurer|recorder\s*[-/]\s*treasurer|treasurer\s*[-/]\s*recorder|clerk\s*[-/]\s*treasurer|recorder)(?:,| of)? (?:(?:city|town) of )?(?<cityB>[a-z][a-z .'-]*?)|(?<cityC>[a-z][a-z .'-]*?) (?<roleC>city clerk|city treasurer|city attorney|town attorney|city clerk\s*[-/]\s*treasurer|city recorder\s*[-/]\s*treasurer|recorder\s*[-/]\s*treasurer|treasurer\s*[-/]\s*recorder|clerk\s*[-/]\s*treasurer|clerk\s*[-/]\s*recorder\s*[-/]\s*treasurer|treasurer)(?: (?:(?:city|town) of [a-z .'-]+|\k<cityC>(?: city)?))?|(?<cityD>[a-z][a-z .'-]*?)-(?<roleD>city clerk|city treasurer|city attorney|town attorney|recorder\s*[-/]\s*treasurer|clerk\s*[-/]\s*treasurer))`,
    ),
    resolve: (m, row, parse) => {
      const rawCity =
        group(m, 'cityA') || group(m, 'cityB') || group(m, 'cityC') || group(m, 'cityD');
      const rawRole =
        group(m, 'roleA') || group(m, 'roleB') || group(m, 'roleC') || group(m, 'roleD');
      if (rawCity === '' || rawRole === '') return null;
      const city = rawCity
        .replace(/^(?<p>.+?) (?:(?:city|town) of )?\k<p>$/u, '$<p>')
        .replace(/^(?<p>.+?) (?:city|town) of [a-z .'-]+$/u, '$<p>')
        .trim();
      const key = arUnitKey(parse, 'city', city, ['city', 'town']);
      if (key === null) return null;
      const role = rawRole.replace(/\s*[-/]\s*/gu, '-');
      const tokens: readonly string[] =
        role === 'recorder-treasurer' ||
        role === 'treasurer-recorder' ||
        role === 'city recorder-treasurer' ||
        role === 'clerk-recorder-treasurer' ||
        role === 'recorder'
          ? ['recorder-treasurer', 'clerk-treasurer']
          : role === 'clerk-treasurer' || role === 'city clerk-treasurer'
            ? ['clerk-treasurer', 'recorder-treasurer']
            : role === 'treasurer'
              ? ['city treasurer', 'treasurer or clerk-treasurer']
              : [rawRole];
      return pickOne(
        parse.offices.filter((o) => {
          if (o.jurisdictionKey !== key || o.officeTypeId !== 'city-officer') return false;
          const title = normaliseOfficeText(o.title);
          return tokens.some((token) => title.includes(token));
        }),
        row,
        parse,
      );
    },
  },
  {
    // Single-seat municipal council contests (`City Council Ward 1 Position 2`, `Alderman`,
    // `Council Member`, `C.M.`, `CC`, `City Director`, `W1 P2`). Maps to an exact single-seat
    // office when present, or falls back to the city's sole multi-seat council board with an
    // explicit RS-06.1 seat label (never crossing onto a mismatched board).
    id: 'municipal-council',
    test: /^(?=.*\b(?:ward|district|dist\.?|position|pos\.?|po\.?|seat|w-?\d{1,2}\s+p-?\d{1,2})).+$/u,
    resolve: (_m, row, parse) => {
      const parsed = parseArCouncilContest(row.office_text);
      if (parsed === null) return null;
      const seat = arCouncilSeatSpec(parsed);
      if (seat === null) return null;
      const cityKey = arUnitKey(parse, 'city', parsed.city, ['city', 'town']);
      if (cityKey === null) return null;
      const councilOffices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === cityKey &&
          office.officeTypeId === 'city-council',
      );
      return resolveBoardSeat({
        offices: councilOffices,
        matched: councilOffices.filter((office) =>
          officeMatchesCouncilSeat(office, cityKey, parsed),
        ),
        seat,
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?<school>[a-z][a-z .'-]*?) school (?:district|board)(?: director| board of directors)?`,
    ),
    resolve: (m, row, parse) => {
      const key = arUnitKey(parse, 'school_district', group(m, 'school'), [
        'public school district',
        'school district',
        'public schools',
        'schools',
      ]);
      return key === null
        ? null
        : pickOne(
            parse.offices.filter(
              (o) => o.jurisdictionKey === key && o.officeTypeId === 'school-board',
            ),
            row,
            parse,
          );
    },
  },
];

/** The first rule whose test matches the contest name, with its match; null when none does. */
export function arContestRuleOf(
  contestName: string,
): { rule: ArContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(contestName);
  for (const rule of AR_CONTEST_RULES) {
    if (rule.id === 'municipal-council') {
      if (parseArCouncilContest(contestName) === null) continue;
    }
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The office slug and optional seat label of the first matching rule; null when none fits. */
export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  const found = arContestRuleOf(row.office_text);
  if (found === null) return null;
  const placed = found.rule.resolve(found.match, row, parse);
  if (placed === null) return null;
  return typeof placed === 'string' ? { officeSlug: placed, seatLabel: null } : placed;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}
