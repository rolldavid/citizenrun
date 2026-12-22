// Arkansas's results contest map (08 section 8.4): the contest names of the Secretary of State's
// precinct results workbook (`ar-results`) placed on the state's offices. Arkansas has no filing
// contest map, so each rule here reads the normalised contest name and places the row on the one
// office that qualifies (an office with an election on the row's date wins a tie of several):
// congressional and legislative seats by their TIGER district keys, statewide offices by the
// template's titles, and county offices by `<county> County <office>` in the county the row names.
// A name no rule places, or that no single office fits, gets null.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

export type ArContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Arkansas's state FIPS code, the prefix of its TIGER district codes. */
export const AR_FIPS = '05';
const STATE_KEY = 'state:AR';

function rx(source: string): RegExp {
  return new RegExp(`^${source}$`, 'u');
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

/** The words after `<county> County ` in the template's title of each county office, by the contest's words. */
const COUNTY_TITLES: Readonly<Record<string, string>> = {
  'county judge': 'judge',
  sheriff: 'sheriff',
  'county sheriff': 'sheriff',
  'sheriff and collector': 'sheriff',
  'sheriff & collector': 'sheriff',
  'county sheriff and collector': 'sheriff',
  'circuit clerk': 'circuit clerk',
  'county clerk': 'clerk',
  assessor: 'assessor',
  'county assessor': 'assessor',
  coroner: 'coroner',
  'county coroner': 'coroner',
  treasurer: 'treasurer',
  'county treasurer': 'treasurer',
  surveyor: 'surveyor',
  'county surveyor': 'surveyor',
};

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

/** The county a row names, as the workbook writes it (`PULASKI`, `St. Francis`), normalised; null when none. */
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
  const wanted = strip(rawName);
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter((j) => j.kind === kind && strip(j.name) === wanted);
  return found.length === 1 ? (found[0]?.key ?? null) : null;
}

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
    test: rx(String.raw`(?:u\.s\. congress|u\.s\. representative) district (?<number>\d{1,2})`),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senat(?:e|or) district (?<number>\d{1,3})`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative district (?<number>\d{1,3})`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'statewide',
    test: rx(`(?<office>${Object.keys(STATEWIDE_TITLES).join('|')})`),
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
    // `Circuit Clerk` in the county the row names, or `Ouachita County Circuit Clerk`.
    id: 'county-office',
    test: rx(
      `(?:(?<county>[a-z][a-z .'-]*?) county )?(?<office>${Object.keys(COUNTY_TITLES).join('|')})`,
    ),
    resolve: (m, row, parse) => {
      const county = group(m, 'county') || countyOf(row);
      const words = COUNTY_TITLES[group(m, 'office')];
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
    // Justice of the Peace, District <n>`.
    id: 'justice-of-the-peace',
    test: rx(
      String.raw`justice of (?:the )?peace,? district 0*(?<number>\d{1,2})(?: (?:district|dist\.?) \d{1,2})?`,
    ),
    resolve: (m, row, parse) => {
      const county = countyOf(row);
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
      String.raw`(?:(?:city|town) of (?<cityA>[a-z][a-z .'-]*?),? mayor|(?:city )?mayor(?:,| of(?: the)?)? (?:(?:city|town) of )?(?<cityB>[a-z][a-z .'-]*?)|(?<cityC>[a-z][a-z .'-]*?) mayor)`,
    ),
    resolve: (m, row, parse) => {
      const rawCity = group(m, 'cityA') || group(m, 'cityB') || group(m, 'cityC');
      if (rawCity === '') return null;
      // Strip a duplicated trailing place phrase (e.g. `Beaver City of Beaver`, `Nimmons nimmons`).
      const cleaned = rawCity
        .replace(/^(?<p>.+?) (?:(?:city|town) of )?\k<p>$/u, '$<p>')
        .replace(/^(?<p>.+?) (?:city|town) of [a-z .'-]+$/u, '$<p>')
        .trim();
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
      String.raw`(?:(?:city|town) of (?<cityA>[a-z][a-z .'-]*?),? (?<roleA>city clerk|city treasurer|city attorney|town attorney|recorder\s*[-/]\s*treasurer|treasurer\s*[-/]\s*recorder|clerk\s*[-/]\s*treasurer|clerk\s*[-/]\s*recorder\s*[-/]\s*treasurer)(?: (?:city|town) of .+)?|(?<roleB>city clerk|city treasurer|city attorney|town attorney|city clerk\s*\/\s*treasurer|recorder\s*[-/]\s*treasurer|treasurer\s*[-/]\s*recorder|clerk\s*[-/]\s*treasurer)(?:,| of)? (?:(?:city|town) of )?(?<cityB>[a-z][a-z .'-]*?)|(?<cityC>[a-z][a-z .'-]*?) (?<roleC>city clerk|city treasurer|city attorney|town attorney|city recorder\s*[-/]\s*treasurer|recorder\s*[-/]\s*treasurer|treasurer\s*[-/]\s*recorder|clerk\s*[-/]\s*treasurer|clerk\s*[-/]\s*recorder\s*[-/]\s*treasurer|treasurer)(?: (?:(?:city|town) of [a-z .'-]+|\k<cityC>))?)`,
    ),
    resolve: (m, row, parse) => {
      const rawCity = group(m, 'cityA') || group(m, 'cityB') || group(m, 'cityC');
      const rawRole = group(m, 'roleA') || group(m, 'roleB') || group(m, 'roleC');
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
        role === 'clerk-recorder-treasurer'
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
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = arContestRuleOf(row.office_text);
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}
