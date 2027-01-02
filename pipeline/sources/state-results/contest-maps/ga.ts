// Georgia results contest map: federal, statewide constitutional offices, Public Service
// Commission (Districts 1-5), State School Superintendent, General Assembly, Supreme Court, Court
// of Appeals, Superior Court circuits, District Attorneys, State/Probate/Magistrate Courts, county
// officers, municipal offices, school boards, and soil & water conservation supervisors matched
// against data/templates/ga/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { CONSOLIDATED_STATE_ALIASES } from '../../../lib/consolidated-aliases.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:GA';
const STATE_FIPS = '13';

export type GaResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|proposed constitutional amendment|constitutional amendment|statewide referendum|referendum|splost|esplost|tsplost|ballot (?:measure|question))\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|lib|d|r|l|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:unexpired term|special(?: election)?|runoff|to fill (?:a )?vacancy|to succeed [a-z .'-]+)\)?|\s*\(s\))+$/u;
const SPECIAL_PREFIX = /^special(?:\s+election)?(?:\s*[-:]\s*|\s+)/u;

const BILINGUAL_TAIL = /\s*\/\s*para\s+juez.*$/iu;
const SEAT_TAG_TAIL = /\s*\([^)]*\)\s*$/u;
const VOTE_FOR_TAIL = /(?:\s*\(?(?:vote\s+for\s+\d+|vf\d+|lrg|sp)\)?|\s+(?:vf\d+|lrg|sp))+$/iu;
const LEADING_FOR = /^for\s+/u;
const TIGHT_OFFICE_DASH =
  /(?<=[a-z0-9])-(?=(?:mayor|city\b|town\b|council|commission|ward\b|post\b|district\b|dist\b|seat\b|alderm|at[- ]large))/gu;

function cleanHeading(raw: string): string {
  const withoutSpanish = raw.replace(BILINGUAL_TAIL, '').trim();
  const withoutSeatTag = /\bsuperior\s+court\b/iu.test(withoutSpanish)
    ? withoutSpanish.replace(SEAT_TAG_TAIL, '').trim()
    : withoutSpanish;
  return normaliseOfficeText(withoutSeatTag)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bcommision(er|ers)?\b/gu, 'commission$1')
    .replace(/\bcircut\b/gu, 'circuit')
    .replace(/\bchattachoochee\b/gu, 'chattahoochee')
    .replace(/\bogechee\b/gu, 'ogeechee')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(LEADING_FOR, '')
    .replace(SPECIAL_PREFIX, '')
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(SPECIAL_TAIL, '')
    .replace(VOTE_FOR_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(TIGHT_OFFICE_DASH, ' ')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .replace(/\s+/gu, ' ')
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
    /^(?:(?:congressional |senate |house |psc |commission |school |council )?(?:district|dist|post|ward|seat) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function countyBase(name: string): string {
  const norm = normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function gaCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const wanted = fromNamed !== '' ? fromNamed : countyBase(row.jurisdiction_text ?? '');
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const GA_CONSOLIDATED_CITY_KEYS: Readonly<Record<string, readonly string[]>> = {
  ...(CONSOLIDATED_STATE_ALIASES['GA'] ?? {}),
  athens: ['athensclarke'],
  augusta: ['augustarichmond'],
  macon: ['maconbibb'],
  cusseta: ['cussetachattahoochee'],
  georgetown: ['georgetownquitman'],
};

function compactGaPlaceKey(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\s*\(balance\)$/u, '')
    .replace(/\s+(?:unified|consolidated)\s+government$/u, '')
    .replace(/^(?:city|town) of /u, '')
    .replace(/\s+(?:county|city|town)$/u, '')
    .replace(/[^a-z0-9]/gu, '');
}

function gaCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|town) of /u, '')
    .replace(/ (?:city|town)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} town`]);
  const direct = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  if (direct.length === 1) return direct[0] ?? null;
  if (direct.length > 1) return null;

  const compact = compactGaPlaceKey(raw);
  const aliasTargets = GA_CONSOLIDATED_CITY_KEYS[compact];
  if (aliasTargets === undefined) return null;
  const aliasSet = new Set(aliasTargets);
  const aliased = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && aliasSet.has(compactGaPlaceKey(unit.name)),
  );
  return aliased.length === 1 ? (aliased[0] ?? null) : null;
}

function gaSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    countyBase(
      normaliseOfficeText(raw)
        .replace(/ (?:county )?(?:public )?school(?:s| district| system)$/u, '')
        .replace(/ board of education$/u, '')
        .trim(),
    );
  const wanted = clean(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && clean(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const GA_CIRCUIT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'stone mountain': 'dekalb',
  chattachoochee: 'chattahoochee',
  ogechee: 'ogeechee',
});

function circuitSlug(raw: string): string {
  const cleaned = normaliseOfficeText(raw)
    .replace(/ judicial circuit$/u, '')
    .replace(/ circuit$/u, '')
    .replace(/ judicial$/u, '')
    .trim();
  return GA_CIRCUIT_ALIASES[cleaned] ?? cleaned;
}

function seatMatches(office: ContestOffice, unitKey: string, label: string, num: number): boolean {
  const slugLabel = `${label}-${String(num)}`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return (
    normTitle.endsWith(`, ${label} ${String(num)}`) ||
    normTitle.endsWith(` ${label} ${String(num)}`)
  );
}

function singleStandInCouncil(seats: readonly ContestOffice[]): ContestOffice | null {
  const real = seats.filter((office) => !office.placeholder);
  if (real.length !== 1) return null;
  const [only] = real;
  if (only === undefined) return null;
  const norm = normaliseOfficeText(only.title);
  return /\b(?:city|town)\s+council$/u.test(norm) ? only : null;
}

const MUNICIPAL_COUNCIL_BODY = String.raw`(?:(?:city|town) )?(?:council(?: ?members?|men|women|persons?|ors?)?|commission(?:ers?)?|(?:board of )?alder(?:men|women|persons?|man|woman|person))`;

const MUNICIPAL_SEAT_SPEC = String.raw`(?: (?<pres>president)|(?: (?<atlarge1>at[- ]large))?(?: (?:(?<kind>post|ward|seat|district|dist) #?(?<n>\d{1,2})(?:[a-z])?(?: (?:post|seat) #?\d{1,2}[a-z]?)?|(?<letterKind>ward|post|seat|district|dist) (?<letter>[a-z]))(?: (?<atlarge2>at[- ]large))?|\s*(?<atlarge3>at[- ]large))?)`;

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  'clerk of superior court': { type: 'county-row-other', suffix: 'clerk of superior court' },
  'superior court clerk': { type: 'county-row-other', suffix: 'clerk of superior court' },
  'tax commissioner': { type: 'county-treasurer', suffix: 'tax commissioner' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  'solicitor-general': { type: 'district-attorney', suffix: 'solicitor-general' },
  'solicitor general': { type: 'district-attorney', suffix: 'solicitor-general' },
  'solicitor general state court': { type: 'district-attorney', suffix: 'solicitor-general' },
  'solicitor-general state court': { type: 'district-attorney', suffix: 'solicitor-general' },
  'state court solicitor': { type: 'district-attorney', suffix: 'solicitor-general' },
  'chief executive officer': { type: 'county-executive', suffix: 'chief executive officer' },
  ceo: { type: 'county-executive', suffix: 'chief executive officer' },
};

export const GA_RESULTS_CONTEST_RULES: readonly GaResultsContestRule[] = [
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
      return tigerSeat('us-house', 'cd', 2, 14)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:georgia )?governor(?: of georgia)?'),
    resolve: statewideByTitle('governor', 'governor of georgia'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:georgia )?(?:lieutenant|lt\\.?) governor(?: of georgia)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of georgia'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:georgia )?secretary of state(?: of georgia)?'),
    resolve: statewideByTitle('secretary-of-state', 'secretary of state of georgia'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:georgia )?attorney general(?: of georgia)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of georgia'),
  },
  {
    id: 'commissioner-of-agriculture',
    test: rx('(?:georgia )?commissioner of agriculture(?: of georgia)?'),
    resolve: statewideByTitle(
      'statewide-executive-other',
      'commissioner of agriculture of georgia',
    ),
  },
  {
    id: 'commissioner-of-insurance',
    test: rx('(?:georgia )?(?:commissioner of insurance|insurance commissioner)(?: of georgia)?'),
    resolve: statewideByTitle('insurance-commissioner', 'commissioner of insurance of georgia'),
  },
  {
    id: 'commissioner-of-labor',
    test: rx('(?:georgia )?(?:commissioner of labor|labor commissioner)(?: of georgia)?'),
    resolve: statewideByTitle('labor-commissioner', 'commissioner of labor of georgia'),
  },
  {
    id: 'state-school-superintendent',
    test: rx('(?:georgia )?state school superintendent'),
    resolve: statewideByTitle('state-education-board', 'state school superintendent'),
  },
  {
    id: 'public-service-commissioner',
    test: rx(
      String.raw`(?:georgia )?public service commiss(?:ioner|ion)(?: (?:district|dist) (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n < 1 || n > 5) return null;
      return statewideByTitle(
        'utility-commission',
        `public service commissioner, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:georgia )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 56)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:georgia )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 180)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx('(?:justice (?:of the )?)?(?:georgia )?supreme court(?: justice)?(?: of georgia)?'),
    resolve: statewideByTitle('state-appellate-judge', 'justice of the supreme court of georgia'),
  },
  {
    id: 'court-of-appeals',
    test: rx('(?:judge (?:of the )?)?(?:georgia )?court of appeals(?: judge)?(?: of georgia)?'),
    resolve: statewideByTitle('state-appellate-judge', 'judge of the court of appeals of georgia'),
  },
  {
    id: 'superior-court-judge',
    test: rx(
      String.raw`(?:judge(?: of the)? )?superior court(?: judge)? (?<circuit>[a-z .-]+?)(?:(?: judicial)? circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const name = circuitSlug(m.groups?.['circuit'] ?? '');
      if (name === '' || /\bclerk\b/u.test(name)) return null;
      const wanted = `judge of the superior court, ${name} judicial circuit`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'district-attorney',
    test: rx(String.raw`district attorney (?<circuit>[a-z .-]+?)(?: judicial)? circuit`),
    resolve: (m, row, parse) => {
      const name = circuitSlug(m.groups?.['circuit'] ?? '');
      if (name === '') return null;
      const wanted = `district attorney, ${name} judicial circuit`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-court',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?(?<court>judge of the state court|state court judge|judge of the probate court|probate court judge|probate judge|chief magistrate)(?: of (?<county2>[a-z .'-]+?)(?: county)?)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county1'] || m.groups?.['county2'] || '';
      const base = countyBase(named !== '' ? named : (row.jurisdiction_text ?? ''));
      if (base === '') return null;
      const courtRaw = m.groups?.['court'] ?? '';
      let wanted = '';
      if (courtRaw.includes('state court')) wanted = `judge of the state court of ${base} county`;
      else if (courtRaw.includes('probate'))
        wanted = `judge of the probate court of ${base} county`;
      else wanted = `chief magistrate of ${base} county`;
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
    },
  },
  {
    id: 'county-commission-chair',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?:(?:board of )?commissioners? )?(?:chair(?:man|person|woman)? (?:of the )?(?:board of )?commissioners?|board of commissioners chair(?:man|person|woman)?|chairman)`,
    ),
    resolve: (m, row, parse) => {
      const county = gaCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const wanted = `${normaliseOfficeText(county.name)} board of commissioners, chairman`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:board of (?:county )?commissioners|county commission(?:er)?|commissioner)(?: (?:district|dist|post) (?<n>\d{1,2})(?: post \d{1,2})?| (?<bare>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['n'] || m.groups?.['bare'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      const county = gaCounty(m.groups?.['county'] ?? '', row, parse);
      if (county !== null) {
        const seats = parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission',
        );
        const matched =
          n !== null
            ? resolveBoardSeat({
                offices: seats,
                matched: seats.filter((office) => seatMatches(office, county.key, 'district', n)),
                seat: { kind: 'district', value: n },
                pickOne: (candidates) => pickOne(candidates, row, parse),
              })
            : pickOne(seats, row, parse);
        if (matched !== null) return matched;
      }
      // Consolidated city-county governments (such as Athens-Clarke and Augusta-Richmond) model
      // their governing commission as `city-council` on the consolidated municipal unit.
      const city = gaCity(m.groups?.['county'] ?? '', row, parse);
      if (city === null) return null;
      const councilSeats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (n !== null) {
        return resolveBoardSeat({
          offices: councilSeats,
          matched: councilSeats.filter((office) => seatMatches(office, city.key, 'district', n)),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(councilSeats, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>clerk of superior court|superior court clerk|tax commissioner|solicitor[- ]general state court|solicitor[- ]general|state court solicitor|chief executive officer|ceo|sheriff|coroner|surveyor)`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county'] ?? '';
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (role === undefined) return null;
      const county = gaCounty(named, row, parse);
      if (county !== null) {
        const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
        const found = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === county.key &&
              office.officeTypeId === role.type &&
              normaliseOfficeText(office.title) === wanted,
          ),
          row,
          parse,
        );
        if (found !== null) return found;
      }
      const city = gaCity(named, row, parse);
      if (city === null) return null;
      const wantedCity = `${normaliseOfficeText(city.name)} ${role.suffix}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === role.type &&
            normaliseOfficeText(office.title) === wantedCity,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<school>[a-z .'-]+?) )?(?:county )?(?:board of education|school board|boe)(?: member)?(?: (?:district|dist|post) (?<n>\d{1,2})(?: post \d{1,2})?| (?<bare>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const school = gaSchoolDistrict(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['n'] || m.groups?.['bare'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>(?:(?:city|town) of )?[a-z .'-]+?) )?mayor(?: (?:(?:of )?(?:(?:city|town) of )?(?<city2>[a-z .'-]+)|\((?:(?:city|town) of )?(?<city3>[a-z .'-]+)\)))?`,
    ),
    resolve: (m, row, parse) => {
      const city =
        (m.groups?.['city2'] ? gaCity(m.groups['city2'], row, parse) : null) ??
        (m.groups?.['city3'] ? gaCity(m.groups['city3'], row, parse) : null) ??
        (m.groups?.['city1'] ? gaCity(m.groups['city1'], row, parse) : null) ??
        gaCity('', row, parse);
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
    id: 'city-council',
    test: rx(
      String.raw`(?:(?<city1>(?:(?:city|town) of )?[a-z .'-]+?) )?${MUNICIPAL_COUNCIL_BODY}${MUNICIPAL_SEAT_SPEC}(?: (?:(?:of )?(?:(?:city|town) of )(?<city2>[a-z .'-]+)|\((?:(?:city|town) of )?(?<city3>[a-z .'-]+)\)))?`,
    ),
    resolve: (m, row, parse) => {
      const city =
        (m.groups?.['city2'] ? gaCity(m.groups['city2'], row, parse) : null) ??
        (m.groups?.['city3'] ? gaCity(m.groups['city3'], row, parse) : null) ??
        (m.groups?.['city1'] ? gaCity(m.groups['city1'], row, parse) : null) ??
        gaCity('', row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (seats.length === 0) return null;
      if (m.groups?.['pres']) {
        return pickOne(
          seats.filter((office) => /council president$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
      }
      const kindRaw = (m.groups?.['kind'] ?? '').toLowerCase();
      const atLarge = Boolean(
        m.groups?.['atlarge1'] || m.groups?.['atlarge2'] || m.groups?.['atlarge3'],
      );
      const n = readNumber(m, row);
      if (n !== null) {
        if (kindRaw === 'post' || (atLarge && (kindRaw === 'district' || kindRaw === 'dist'))) {
          const exactPost = pickOne(
            seats.filter((office) => {
              const norm = normaliseOfficeText(office.title);
              return (
                norm.endsWith(`post ${String(n)} at large`) ||
                norm.endsWith(`district ${String(n)} at large`) ||
                seatMatches(office, city.key, 'post', n)
              );
            }),
            row,
            parse,
          );
          if (exactPost !== null) return exactPost;
          if (!atLarge) {
            const fallbackDistrict = pickOne(
              seats.filter((office) => seatMatches(office, city.key, 'district', n)),
              row,
              parse,
            );
            if (fallbackDistrict !== null) return fallbackDistrict;
          }
        }
        if (
          kindRaw === 'ward' ||
          kindRaw === 'seat' ||
          kindRaw === 'district' ||
          kindRaw === 'dist' ||
          kindRaw === ''
        ) {
          const labelCandidates =
            kindRaw === 'ward'
              ? (['ward', 'district'] as const)
              : kindRaw === 'seat'
                ? (['seat', 'district', 'post'] as const)
                : (['district', 'ward', 'seat', 'post'] as const);
          for (const label of labelCandidates) {
            const matched = pickOne(
              seats.filter((office) => seatMatches(office, city.key, label, n)),
              row,
              parse,
            );
            if (matched !== null) return matched;
          }
        }
        const standIn = singleStandInCouncil(seats);
        if (standIn !== null) return standIn.slug;
        return null;
      }
      if (m.groups?.['letter']) {
        const letter = m.groups['letter'].toLowerCase();
        const letterKind = (m.groups['letterKind'] ?? 'ward').toLowerCase();
        const matched = pickOne(
          seats.filter((office) => {
            const norm = normaliseOfficeText(office.title);
            return (
              norm.endsWith(` ${letterKind} ${letter}`) ||
              norm.endsWith(`, ${letterKind} ${letter}`) ||
              office.districtKey.endsWith(`:${letterKind}-${letter}`)
            );
          }),
          row,
          parse,
        );
        if (matched !== null) return matched;
        const standIn = singleStandInCouncil(seats);
        if (standIn !== null) return standIn.slug;
        return null;
      }
      if (atLarge) {
        const atLargeOnly = pickOne(
          seats.filter((office) => /\bat[- ]large\b/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
        if (atLargeOnly !== null) return atLargeOnly;
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'soil-water-supervisor',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?soil (?:and|&) water conservation district supervisor(?: (?<county2>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county1'] || m.groups?.['county2'] || '';
      const base = countyBase(named !== '' ? named : (row.jurisdiction_text ?? ''));
      if (base === '') return null;
      const tail = `supervisor, ${base} county`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'soil-water-conservation-board' &&
            normaliseOfficeText(office.title).endsWith(tail),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'jackson-fire-advisory-board',
    test: rx(
      String.raw`(?<district>arcade|east jackson|harrisburg|jackson trail|maysville|nicholson|north jackson|plainview|south jackson|west jackson) fire advisory board(?: post \d{1,2})?`,
    ),
    resolve: (m, row, parse) => {
      const dist = m.groups?.['district'] ?? '';
      if (dist === '') return null;
      const expected = `${dist} fire advisory board`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'fire-district-board' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'GA') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of GA_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) {
        return typeof placed === 'string' ? { officeSlug: placed, seatLabel: null } : placed;
      }
    }
  }
  return null;
}

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}
