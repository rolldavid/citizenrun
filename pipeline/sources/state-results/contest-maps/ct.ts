// Connecticut results contest map: federal, statewide constitutional offices, General Assembly,
// all 54 statutory Probate Districts, municipal city/town offices, and school boards matched
// against data/templates/ct/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:CT';
const STATE_FIPS = '09';

export type CtResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

type ProbateEntry =
  | { readonly scope: 'statewide'; readonly title: string }
  | { readonly scope: 'local'; readonly unitName: string };

const PROBATE_BY_NUMBER: Readonly<Record<number, ProbateEntry>> = {
  1: { scope: 'local', unitName: 'hartford city' },
  2: { scope: 'local', unitName: 'west hartford town' },
  3: { scope: 'statewide', title: 'judge of probate, tobacco valley probate district' },
  4: { scope: 'statewide', title: 'judge of probate, greater windsor probate district' },
  5: { scope: 'local', unitName: 'east hartford town' },
  6: { scope: 'statewide', title: 'judge of probate, glastonbury-hebron probate district' },
  7: { scope: 'statewide', title: 'judge of probate, newington probate district' },
  8: { scope: 'statewide', title: 'judge of probate, berlin probate district' },
  9: { scope: 'statewide', title: 'judge of probate, simsbury regional probate district' },
  10: { scope: 'statewide', title: 'judge of probate, farmington regional probate district' },
  11: { scope: 'statewide', title: 'judge of probate, north central ct probate district' },
  12: { scope: 'statewide', title: 'judge of probate, ellington probate district' },
  13: { scope: 'statewide', title: 'judge of probate, greater manchester probate district' },
  14: { scope: 'statewide', title: 'judge of probate, region #14 probate district' },
  15: { scope: 'statewide', title: 'judge of probate, middletown probate district' },
  16: { scope: 'local', unitName: 'meriden city' },
  17: { scope: 'local', unitName: 'wallingford town' },
  18: { scope: 'statewide', title: 'judge of probate, cheshire-southington probate district' },
  19: { scope: 'statewide', title: 'judge of probate, bristol-plymouth probate district' },
  20: { scope: 'statewide', title: 'judge of probate, waterbury probate district' },
  21: { scope: 'statewide', title: 'judge of probate, naugatuck probate district' },
  22: { scope: 'statewide', title: 'judge of probate, region #22 probate district' },
  23: { scope: 'statewide', title: 'judge of probate, torrington area probate district' },
  24: { scope: 'statewide', title: 'judge of probate, litchfield hills probate district' },
  25: { scope: 'statewide', title: 'judge of probate, tolland-mansfield probate district' },
  26: { scope: 'statewide', title: 'judge of probate, northeast probate district' },
  27: {
    scope: 'statewide',
    title: 'judge of probate, plainfield-killingly regional probate district',
  },
  28: { scope: 'statewide', title: 'judge of probate, windham-colchester probate district' },
  29: { scope: 'statewide', title: 'judge of probate, norwich probate district' },
  30: { scope: 'statewide', title: 'judge of probate, southeastern ct regional probate district' },
  31: { scope: 'statewide', title: 'judge of probate, new london probate district' },
  32: { scope: 'statewide', title: 'judge of probate, niantic regional probate district' },
  33: { scope: 'statewide', title: 'judge of probate, saybrook probate district' },
  34: { scope: 'statewide', title: 'judge of probate, madison-guilford probate district' },
  35: { scope: 'statewide', title: 'judge of probate, branford-north branford probate district' },
  36: { scope: 'statewide', title: 'judge of probate, east haven-north haven probate district' },
  37: { scope: 'statewide', title: 'judge of probate, hamden-bethany probate district' },
  38: { scope: 'local', unitName: 'new haven city' },
  39: { scope: 'local', unitName: 'west haven city' },
  40: { scope: 'statewide', title: 'judge of probate, milford-orange probate district' },
  41: { scope: 'statewide', title: 'judge of probate, derby probate district' },
  42: { scope: 'local', unitName: 'shelton city' },
  43: { scope: 'local', unitName: 'danbury city' },
  44: { scope: 'statewide', title: 'judge of probate, housatonic probate district' },
  45: { scope: 'statewide', title: 'judge of probate, northern fairfield county probate district' },
  46: { scope: 'statewide', title: 'judge of probate, trumbull probate district' },
  47: { scope: 'local', unitName: 'stratford town' },
  48: { scope: 'local', unitName: 'bridgeport city' },
  49: { scope: 'local', unitName: 'fairfield town' },
  50: { scope: 'statewide', title: 'judge of probate, westport probate district' },
  51: { scope: 'statewide', title: 'judge of probate, norwalk-wilton probate district' },
  52: { scope: 'statewide', title: 'judge of probate, darien-new canaan probate district' },
  53: { scope: 'local', unitName: 'stamford city' },
  54: { scope: 'local', unitName: 'greenwich town' },
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|question \d|ballot (?:measure|question)|constitutional amendment|referendum|town committee|state central committee|delegate)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|working families|independent|libertarian|green|nonpartisan|dem|rep|wf|ind)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|working families|independent|libertarian|green|nonpartisan|dem|rep)(?: party)?|\s*\((?:democratic|republican|working families|independent|dem|rep|d|r|wf|np)\))+$/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:full term|two year term|four year term|unexpired term|short term|special(?: election)?|to fill (?:a )?vacancy(?: for (?:two|four) years)?)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(TERM_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .trim();
}

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) return only.slug;
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = m.groups?.[name] ?? '';
  if (fromTitle !== '') {
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed =
    /^(?:(?:congressional |senate |assembly |house |probate |council )?(?:district|dist|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function statewideByTitle(officeTypeId: string, title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
}

function tigerSeat(
  officeTypeId: string,
  layer: 'cd' | 'sldu' | 'sldl',
  width: 2 | 3,
  maxDistrict: number,
) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const n = readNumber(m, row);
    if (n === null || n < 1 || n > maxDistrict) return null;
    const key = `tiger:${layer}:${STATE_FIPS}${String(n).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          office.districtKey === key,
      ),
      row,
      parse,
    );
  };
}

function placeBase(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/^(?:city|town|borough) of /u, '')
    .replace(/ (?:city|town|borough)(?: \(balance\))?$/u, '')
    .trim();
}

function ctPlace(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  allowedKinds: readonly ('city' | 'township')[] = ['city', 'township'],
): ContestJurisdiction | null {
  const fromNamed = placeBase(named);
  const wanted = fromNamed !== '' ? fromNamed : placeBase(row.jurisdiction_text ?? '');
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) =>
      (unit.kind === 'city' || unit.kind === 'township') &&
      allowedKinds.includes(unit.kind) &&
      placeBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function ctSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    placeBase(raw)
      .replace(/ (?:public )?school(?:s| district)?$/u, '')
      .replace(/ board of education$/u, '')
      .trim();
  const wanted = clean(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && clean(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

export const CT_RESULTS_CONTEST_RULES: readonly CtResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('(?:us|united states) senat(?:or|e)'),
    resolve: (_m, row, parse) => {
      const placed = pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-senate',
        ),
        row,
        parse,
      );
      return placed ?? senateSeatOfYear(row, parse);
    },
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 5)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:connecticut )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of connecticut)?',
    ),
    resolve: statewideByTitle('governor', 'governor of connecticut'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:connecticut )?(?:lieutenant|lt\\.?) governor(?: of connecticut)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of connecticut'),
  },
  {
    id: 'secretary-of-the-state',
    test: rx('(?:connecticut )?secretary of (?:the )?state(?: of connecticut)?'),
    resolve: statewideByTitle('secretary-of-state', 'secretary of the state of connecticut'),
  },
  {
    id: 'treasurer',
    test: rx('(?:connecticut )?(?:state )?treasurer(?: of connecticut)?'),
    resolve: statewideByTitle('state-treasurer', 'treasurer of connecticut'),
  },
  {
    id: 'comptroller',
    test: rx('(?:connecticut )?(?:state )?comptroller(?: of connecticut)?'),
    resolve: statewideByTitle('state-treasurer', 'comptroller of connecticut'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:connecticut )?attorney general(?: of connecticut)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of connecticut'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:connecticut )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 36)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:connecticut )?state (?:representative|assembly)(?: (?:assembly |house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:assembly|house) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 151)(merged, row, parse);
    },
  },
  {
    id: 'judge-of-probate',
    test: rx(
      String.raw`(?:judge of probate|probate judge)(?: (?:probate )?(?:district|dist) (?<n>\d{1,2})| (?<named>[a-z0-9 #.'-]+?)(?: probate district)?)?`,
    ),
    resolve: (m, row, parse) => {
      const num = readNumber(m, row);
      if (num !== null && num >= 1 && num <= 54) {
        const entry = PROBATE_BY_NUMBER[num];
        if (entry !== undefined) {
          if (entry.scope === 'statewide') {
            return statewideByTitle('trial-judge', entry.title)(m, row, parse);
          }
          const wanted = `judge of probate, ${entry.unitName}`;
          return pickOne(
            parse.offices.filter(
              (office) =>
                !office.placeholder &&
                office.officeTypeId === 'trial-judge' &&
                normaliseOfficeText(office.title) === wanted,
            ),
            row,
            parse,
          );
        }
      }
      const named = (m.groups?.['named'] ?? '').trim();
      if (named !== '') {
        const wantedRegional = `judge of probate, ${named} probate district`;
        const regional = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === STATE_KEY &&
              office.officeTypeId === 'trial-judge' &&
              normaliseOfficeText(office.title) === wantedRegional,
          ),
          row,
          parse,
        );
        if (regional !== null) return regional;
      }
      const place = ctPlace(named, row, parse);
      if (place === null) return null;
      const wantedLocal = `judge of probate, ${normaliseOfficeText(place.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === place.key &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wantedLocal,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:city|town) of (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = ctPlace(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse, ['city']);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'first-selectman',
    test: rx(String.raw`(?:(?<town>[a-z .'-]+?) )?first select(?:man|woman|person)`),
    resolve: (m, row, parse) => {
      const town = ctPlace(m.groups?.['town'] ?? '', row, parse, ['township']);
      if (town === null) return null;
      const wanted = `first selectman, ${normaliseOfficeText(town.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === town.key &&
            office.officeTypeId === 'township-board' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'board-of-selectmen',
    test: rx(
      String.raw`(?:(?<town>(?!board of\b|select\b)[a-z .'-]+?) )?(?:board of selectmen|select board|select(?:m[ae]n|wom[ae]n))`,
    ),
    resolve: (m, row, parse) => {
      const town = ctPlace(m.groups?.['town'] ?? '', row, parse, ['township']);
      if (town === null) return null;
      const wanted = `selectman, ${normaliseOfficeText(town.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === town.key &&
            office.officeTypeId === 'township-board' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-council',
    test: rx(
      String.raw`(?:(?<city>[a-z .'-]+?) )?(?:court of common council|board of alder(?:men|women|men\/women|persons)|(?:city|city\/town) council)(?: member)?(?: district (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = ctPlace(m.groups?.['city'] ?? '', row, parse, ['city']);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        return pickOne(
          seats.filter(
            (office) =>
              office.districtKey.endsWith(`:district-${String(n)}`) ||
              normaliseOfficeText(office.title).endsWith(` district ${String(n)}`),
          ),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'municipal-officer',
    test: rx(
      String.raw`(?:(?<place>[a-z .'-]+?) )?(?<role>registrars? of voters|board of assessment appeals(?: member)?|collector of taxes|tax collector|city\/town clerk|city\/town treasurer|town clerk|city clerk|town treasurer|city treasurer|city sheriff|constables?)`,
    ),
    resolve: (m, row, parse) => {
      const place = ctPlace(m.groups?.['place'] ?? '', row, parse);
      if (place === null) return null;
      const roleRaw = m.groups?.['role'] ?? '';
      const unitNorm = normaliseOfficeText(place.name);
      const isCity = place.kind === 'city';
      let prefix = '';
      if (/^registrars? of voters$/u.test(roleRaw)) prefix = 'registrar of voters';
      else if (/^board of assessment appeals/u.test(roleRaw)) {
        prefix = 'board of assessment appeals member';
      } else if (roleRaw === 'tax collector' || roleRaw === 'collector of taxes') {
        prefix = 'collector of taxes';
      } else if (roleRaw === 'city/town clerk') prefix = isCity ? 'city clerk' : 'town clerk';
      else if (roleRaw === 'city/town treasurer') {
        prefix = isCity ? 'city treasurer' : 'town treasurer';
      } else if (/^constables?$/u.test(roleRaw)) prefix = 'constable';
      else prefix = roleRaw;

      const wanted = `${prefix}, ${unitNorm}`;
      const expectedType = isCity ? 'city-officer' : 'township-officer';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === place.key &&
            office.officeTypeId === expectedType &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(String.raw`(?:(?<place>[a-z .'-]+?) )?board of education(?: member)?`),
    resolve: (m, row, parse) => {
      const placeRaw = (m.groups?.['place'] ?? '').trim();
      const district = ctSchoolDistrict(placeRaw, row, parse);
      if (district !== null) {
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === district.key &&
              office.officeTypeId === 'school-board',
          ),
          row,
          parse,
        );
      }
      const wantedName = placeBase(placeRaw !== '' ? placeRaw : (row.jurisdiction_text ?? ''));
      if (wantedName === '') return null;
      const wantedTitle = `${wantedName} board of education`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'school-board' &&
            normaliseOfficeText(office.title) === wantedTitle,
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'CT') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of CT_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
