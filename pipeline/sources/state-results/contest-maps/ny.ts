// New York results contest map: federal, statewide, legislative, Supreme Court (1st-13th Judicial
// Districts), county/surrogate/family/city/town courts, county officers, NYC offices, municipal
// offices, town offices, and school boards matched against data/templates/ny/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { parseContestTerm } from '../contest-term.ts';
import { parseSeatCountFromTitle, parseVoteForInstruction } from '../read.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:NY';
const STATE_FIPS = '36';

export type NyResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const JUDICIAL_ORDINALS: Readonly<Record<number, string>> = {
  1: 'first',
  2: 'second',
  3: 'third',
  4: 'fourth',
  5: 'fifth',
  6: 'sixth',
  7: 'seventh',
  8: 'eighth',
  9: 'ninth',
  10: 'tenth',
  11: 'eleventh',
  12: 'twelfth',
  13: 'thirteenth',
};

const WORD_TO_NUM: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(JUDICIAL_ORDINALS).map(([n, word]) => [word, Number(n)]),
);

const NYC_BOROUGHS: Readonly<Record<string, string>> = {
  bronx: 'bronx',
  kings: 'kings',
  brooklyn: 'kings',
  'new york': 'new york',
  manhattan: 'new york',
  queens: 'queens',
  richmond: 'richmond',
  'staten island': 'richmond',
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|proposals?|propositions?|propostions?|ballot (?:measure|question)|constitutional amendment|referendum|judicial convention|county committee|state committee|delegate to)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|conservative|working families|libertarian|green|independence|nonpartisan|dem|rep|con|wfp)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|conservative|working families|nonpartisan|dem|rep|con|wfp)(?: party)?|\s*\((?:democratic|republican|conservative|working families|dem|rep|con|wfp|d|r|c|wf)\))+$/u;
const VOTE_FOR_PAREN = /\s*\(\s*(?:vote\s+for(?:\s+up\s+to)?|elect)\s+[^)]+\)/gu;
const VOTE_FOR_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|,)?\s*(?:vote\s+for(?:\s+up\s+to)?|elect)\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b[^$]*)$/u;
const TERM_OR_VACANCY_PAREN =
  /\s*\(\s*(?:(?:to fill )?(?:a )?(?:(?:unexpired\s+)?(?:\d+|one|two|three|four)[- ]?(?:year|yr\.?)s?\s+)?(?:unexpired(?: term)?|rest of term|balance of term|remainder(?: of term)?|fill vac(?:an(?:cy|y))?|vacancy|partial term|short term|term|full term)|(?:\d+|one|two|three|four)[- ]?(?:y|yr\.?|year)s? (?:fv|tfv|fill vac(?:an(?:cy|y))?)|special(?: election)?|unexpired(?: term)?|full term|(?:\d+|one|two|three|four)[- ]?(?:year|yr\.?)s?(?:\s+(?:full|unexpired|short|partial))?(?:\s+term)?|vote for (?:any )?(?:\d+|one|two|three|four|five)|(?:\d+|one|two|three|four) seats?|tfv|ut)\s*\)/gu;
const DISTRICT_PAREN =
  /\s*\(\s*(\d{1,2}(?:st|nd|rd|th)?(?:\s+(?:legislative|county|council))?\s+(?:district|ward)|(?:district|ward)\s+\d{1,2})\s*\)/gu;
const INLINE_VACANCY =
  /\b(?:(?:(?:\d+|one|two|three|four)[- ]?(?:y|yr\.?|year)s? )?(?:unexpired(?: term)?|rest of term|balance of term|remainder of term|partial term|short term|fill vac(?:an(?:cy|y))?|fv)|to fill (?:a |the )?(?:(?:\d+|one|two|three|four)[- ]?(?:year|yr\.?)s? )?vacancy|(?:\d+|one|two|three|four)[- ]?(?:year|yr\.?)s?(?:\s+(?:full|regular))?\s+term|full term|vote for (?:any )?(?:\d+|one|two|three|four|five)|tfv)\b/gu;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired(?: term)?|rest of term|balance of term|remainder of term|to fill (?:a |the )?vacancy|(?:\d+|one|two|three|four)[- ]?(?:year|yr\.?)s?|full term|short term|partial term|tfv))+$/u;

export type NyContestMeta = {
  /** Seat count from an inline Vote For / Elect clause when printed, else null. */
  readonly voteFor: number | null;
  /** True when the contest fills an unexpired, remainder, balance, or vacancy term. */
  readonly unexpired: boolean;
  /** Explicit term length in years when printed on the ballot line, else null. */
  readonly termYears: number | null;
  /** Preserved ward or council-district label (e.g. `Ward 2`, `District 3`), else null. */
  readonly wardOrDistrict: string | null;
  /** Explicit end date (`YYYY-MM-DD`) when printed, else null. */
  readonly termEnd: string | null;
};

const NY_REST_OF_TERM_RE =
  /\b(?:unexp[a-z]*|rest\s+of\s+(?:the\s+)?term|balance\s+of\s+(?:the\s+)?term|remainder\s+of\s+(?:the\s+)?term|to\s+fill\s+(?:a\s+|the\s+)?vacancy|partial\s+term|short\s+term)\b|(?<![A-Za-z])(?:TFV|UTE)(?![A-Za-z])/iu;

const NY_WARD_OR_DISTRICT_RE =
  /\b(?:(?<kind1>ward|council\s+district|district|dist\.?)\s*#?\s*0*(?<num1>\d{1,2})\b|0*(?<num2>\d{1,2})(?:st|nd|rd|th)\s+(?<kind2>ward|council\s+district|district)\b)/iu;

/**
 * Extracts NY-specific contest metadata from a raw ballot heading: inline Vote-For count,
 * unexpired / rest-of-term status, explicit term years, and ward / council district label.
 */
export function parseNyContestMeta(raw: string, electionDate?: string | null): NyContestMeta {
  const voteFor = parseVoteForInstruction(raw) ?? parseSeatCountFromTitle(raw);
  const term = parseContestTerm(raw, electionDate ? { electionDate } : undefined);
  const unexpired = term?.kind === 'short' || NY_REST_OF_TERM_RE.test(raw);
  let wardOrDistrict: string | null = null;
  const wd = NY_WARD_OR_DISTRICT_RE.exec(raw);
  if (wd !== null) {
    const rawKind = (wd.groups?.['kind1'] ?? wd.groups?.['kind2'] ?? '').toLowerCase();
    const num = Number(wd.groups?.['num1'] ?? wd.groups?.['num2'] ?? '');
    if (Number.isInteger(num) && num >= 1) {
      const labelKind = rawKind.includes('ward') ? 'Ward' : 'District';
      wardOrDistrict = `${labelKind} ${String(num)}`;
    }
  }
  return {
    voteFor,
    unexpired,
    termYears: term?.years ?? null,
    wardOrDistrict,
    termEnd: term?.end ?? null,
  };
}

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/^for\s+/u, '')
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bsupt\b\.?/gu, 'superintendent')
    .replace(/\bsuperintendnet\b/gu, 'superintendent')
    .replace(/\bhwy\b\.?/gu, 'highway')
    .replace(/,\s*/gu, ' ')
    .replace(/:\s*/gu, ' ')
    .replace(/\s*\/\s*/gu, '/')
    .replace(/(?<=[a-z0-9])(?:-|\u2013|\u2014)\s+/gu, ' ')
    .replace(/\s+(?:-|\u2013|\u2014)(?=[a-z0-9])/gu, ' ')
    .replace(VOTE_FOR_PAREN, ' ')
    .replace(/\s*\(\s*((?:town|village|city)\s+of\s+[a-z .'-]+)\s*\)/gu, ' $1 ')
    .replace(TERM_OR_VACANCY_PAREN, ' ')
    .replace(DISTRICT_PAREN, ' $1 ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(VOTE_FOR_TAIL, '')
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(INLINE_VACANCY, ' ')
    .replace(SPECIAL_TAIL, '')
    .replace(PARTY_TAIL, '')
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
    /^(?:(?:congressional |senate |assembly |council |judicial |sub)?(?:district|dist|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function nyCounty(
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

const NY_TOWN_SPELLING_ALIASES: Readonly<Record<string, string>> = {
  forestburg: 'forestburgh',
  'n greenbush': 'north greenbush',
  'e greenbush': 'east greenbush',
  's bristol': 'south bristol',
  'e bloomfield': 'east bloomfield',
  'w bloomfield': 'west bloomfield',
  'n dansville': 'north dansville',
  'w seneca': 'west seneca',
  'n collins': 'north collins',
  'mt morris': 'mount morris',
  'mt pleasant': 'mount pleasant',
  'mt hope': 'mount hope',
  'st johnsville': 'st. johnsville',
};

function expandNyPlaceAbbreviations(norm: string): string {
  return norm
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bn\.?\s+/gu, 'north ')
    .replace(/\bs\.?\s+/gu, 'south ')
    .replace(/\be\.?\s+/gu, 'east ')
    .replace(/\bw\.?\s+/gu, 'west ');
}

function narrowByCounty(
  found: readonly ContestJurisdiction[],
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  if (found.length === 1) return found[0] ?? null;
  if (found.length > 1) {
    const county = nyCounty('', row, parse);
    if (county !== null) {
      const inCounty = found.filter((unit) => unit.parentKey === county.key);
      if (inCounty.length === 1) return inCounty[0] ?? null;
    }
  }
  return null;
}

function nyCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  kindHint: 'city' | 'village' | null = null,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.district_text ?? row.jurisdiction_text ?? '');
  const lower = normaliseOfficeText(raw);
  const effectiveHint =
    kindHint ??
    (/^village of |\bvillage$/u.test(lower)
      ? 'village'
      : /^city of |\bcity$/u.test(lower)
        ? 'city'
        : null);
  let norm = lower
    .replace(/^(?:city|village) of /u, '')
    .replace(/^(?:city|village) /u, '')
    .replace(/ (?:city|village)$/u, '')
    .trim();
  const countyName = countyBase(row.jurisdiction_text ?? '');
  const countySuffix = ` ${countyName} county`;
  if (countyName !== '' && norm.endsWith(countySuffix)) {
    norm = norm.slice(0, -countySuffix.length).trim();
  }
  if (norm === '' || /\b(?:town|ward|wards|county)\b/u.test(norm)) return null;
  const names =
    effectiveHint === 'village'
      ? new Set([`${norm} village`])
      : effectiveHint === 'city'
        ? new Set([norm, `${norm} city`])
        : new Set([norm, `${norm} city`, `${norm} village`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return narrowByCounty(found, row, parse);
}

function nyTown(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.district_text ?? row.jurisdiction_text ?? '');
  let norm = normaliseOfficeText(raw)
    .replace(/^town of /u, '')
    .replace(/ town$/u, '')
    .trim();
  const countyName = countyBase(row.jurisdiction_text ?? '');
  const countySuffix = ` ${countyName} county`;
  if (countyName !== '' && norm.endsWith(countySuffix)) {
    norm = norm.slice(0, -countySuffix.length).trim();
  }
  norm =
    NY_TOWN_SPELLING_ALIASES[norm.replace(/\./gu, '')] ?? NY_TOWN_SPELLING_ALIASES[norm] ?? norm;
  if (norm === '' || /\b(?:village|city|ward|wards|county)\b/u.test(norm)) return null;
  const expanded = expandNyPlaceAbbreviations(norm);
  const names = new Set([norm, `${norm} town`, expanded, `${expanded} town`]);
  const exact = parse.jurisdictions.filter(
    (unit) => unit.kind === 'township' && names.has(normaliseOfficeText(unit.name)),
  );
  if (exact.length > 0) return narrowByCounty(exact, row, parse);
  const compact = norm.replace(/[\s.'-]+/gu, '');
  const compactExpanded = expanded.replace(/[\s.'-]+/gu, '');
  const collapsed = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'township') return false;
    const uNorm = normaliseOfficeText(unit.name).replace(/ town$/u, '');
    const uCompact = uNorm.replace(/[\s.'-]+/gu, '');
    const uExpanded = expandNyPlaceAbbreviations(uNorm).replace(/[\s.'-]+/gu, '');
    return (
      uCompact === compact ||
      uCompact === compactExpanded ||
      uExpanded === compact ||
      uExpanded === compactExpanded
    );
  });
  return narrowByCounty(collapsed, row, parse);
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  executive: { type: 'county-executive', suffix: 'executive' },
  comptroller: { type: 'county-row-other', suffix: 'comptroller' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  'district attorney': { type: 'district-attorney', suffix: 'district attorney' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'county court judge': { type: 'trial-judge', suffix: 'court judge' },
  'court judge': { type: 'trial-judge', suffix: 'court judge' },
  'county judge': { type: 'trial-judge', suffix: 'court judge' },
  surrogate: { type: 'trial-judge', suffix: 'surrogate' },
  'surrogate court judge': { type: 'trial-judge', suffix: 'surrogate' },
  'family court judge': { type: 'trial-judge', suffix: 'family court judge' },
};

type TownRoleKind = 'supervisor' | 'clerk' | 'highway' | 'council' | 'justice' | 'tax';

const TOWN_WARD_SUFFIX = String.raw`(?: (?:ward|district|dist) (?<wardNum>\d{1,2})| (?<wardOrd>\d{1,2})(?:st|nd|rd|th) (?:ward|district))?`;

const TOWN_ROLE_RX = String.raw`(?:members? of (?:the )?(?:town )?(?:council|board)|(?:town )?(?:supervisor|clerk(?:\s*(?:\/|and|&|-)\s*(?:tax |receiver of )?(?:collector|taxes)| (?:tax )?collector)?|highway superintendent|superinten?dent of highways?|council(?: ?members?|persons?|m[ae]n|wom[ae]n)?|(?:members? of (?:the )?)?town board(?: members?)?|board(?: members?)?|justices?|receiver of taxes(?: and assessments)?|tax collector|collector of taxes))`;

function canonicalTownRole(raw: string): TownRoleKind | null {
  const r = raw
    .replace(/^members? of (?:the )?/u, '')
    .replace(/^town /u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (r === 'supervisor') return 'supervisor';
  if (
    r === 'clerk' ||
    /^clerk(?:\s*(?:\/|and|&|-)\s*(?:tax |receiver of )?(?:collector|taxes)| (?:tax )?collector)$/u.test(
      r,
    )
  ) {
    return 'clerk';
  }
  if (
    r === 'highway superintendent' ||
    r === 'superintendent of highways' ||
    r === 'superintendent of highway' ||
    r === 'superintedent of highways' ||
    r === 'superintedent of highway'
  ) {
    return 'highway';
  }
  if (
    r === 'council' ||
    r === 'council member' ||
    r === 'council members' ||
    r === 'councilmember' ||
    r === 'councilmembers' ||
    r === 'councilperson' ||
    r === 'councilpersons' ||
    r === 'councilman' ||
    r === 'councilmen' ||
    r === 'councilwoman' ||
    r === 'councilwomen' ||
    r === 'board' ||
    r === 'board member' ||
    r === 'board members' ||
    r === 'town board' ||
    r === 'town board member' ||
    r === 'town board members' ||
    r === 'member of town board' ||
    r === 'members of town board' ||
    r === 'member of the town board' ||
    r === 'members of the town board'
  ) {
    return 'council';
  }
  if (r === 'justice' || r === 'justices') return 'justice';
  if (
    r === 'receiver of taxes' ||
    r === 'receiver of taxes and assessments' ||
    r === 'tax collector' ||
    r === 'collector of taxes'
  ) {
    return 'tax';
  }
  return null;
}

function matchWardOrDistrictOffice(
  seats: readonly ContestOffice[],
  num: number,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const n = String(num);
  const byWardOrDistrict = seats.filter((office) => {
    const normTitle = normaliseOfficeText(office.title);
    return (
      office.districtKey.endsWith(`:ward-${n}`) ||
      office.districtKey.endsWith(`:district-${n}`) ||
      normTitle.endsWith(`, ward ${n}`) ||
      normTitle.endsWith(` ward ${n}`) ||
      normTitle.endsWith(`, district ${n}`) ||
      normTitle.endsWith(` district ${n}`) ||
      office.slug.endsWith(`-ward-${n}`) ||
      office.slug.endsWith(`-district-${n}`)
    );
  });
  if (byWardOrDistrict.length > 0) {
    return pickOne(byWardOrDistrict, row, parse);
  }
  // Never collapse a numbered ward contest onto a different numbered ward office.
  const hasAnyWardOffices = seats.some((office) => {
    const normTitle = normaliseOfficeText(office.title);
    return (
      /\b(?:ward|district) \d+$/u.test(normTitle) ||
      /:(?:ward|district)-\d+$/u.test(office.districtKey)
    );
  });
  if (hasAnyWardOffices) return null;
  // When only a single umbrella council office exists for the municipality, fall back to it.
  return pickOne(seats, row, parse);
}

function parseWardNumberFromGroups(
  groups: Readonly<Record<string, string | undefined>> | undefined,
  row: AllowedFilingRow,
): number | null {
  const raw =
    groups?.['wardNum'] ||
    groups?.['wardOrd'] ||
    groups?.['wardNum2'] ||
    groups?.['wardOrd2'] ||
    '';
  if (raw !== '') {
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text !== null) {
    const m =
      /^(?:(?:council )?(?:ward|district|dist) )?0*(\d{1,2})(?:st|nd|rd|th)?(?: (?:ward|district))?$/u.exec(
        normaliseOfficeText(row.district_text),
      );
    if (m?.[1] !== undefined) {
      const n = Number(m[1]);
      return Number.isSafeInteger(n) && n >= 1 ? n : null;
    }
  }
  return null;
}

function resolveTownOffice(
  townRaw: string,
  roleRaw: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  wardNum: number | null = null,
): string | null {
  const role = canonicalTownRole(roleRaw);
  if (role === null) return null;
  const town = nyTown(townRaw, row, parse);
  if (town === null) return null;
  const townNorm = normaliseOfficeText(town.name);
  if (role === 'justice') {
    const wanted = `town justice of ${townNorm}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === town.key &&
          office.officeTypeId === 'trial-judge' &&
          normaliseOfficeText(office.title) === wanted,
      ),
      row,
      parse,
    );
  }
  if (role === 'tax') {
    const wantedSet = new Set([`${townNorm} receiver of taxes`, `${townNorm} tax collector`]);
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === town.key &&
          office.officeTypeId === 'township-officer' &&
          wantedSet.has(normaliseOfficeText(office.title)),
      ),
      row,
      parse,
    );
  }
  if (role === 'council') {
    const councilSeats = parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === town.key &&
        office.officeTypeId === 'city-council',
    );
    if (wardNum !== null) {
      return matchWardOrDistrictOffice(councilSeats, wardNum, row, parse);
    }
    const wanted = `${townNorm} council`;
    const exact = councilSeats.filter((office) => normaliseOfficeText(office.title) === wanted);
    return pickOne(exact.length > 0 ? exact : councilSeats, row, parse);
  }
  const spec: Record<
    Exclude<TownRoleKind, 'justice' | 'council' | 'tax'>,
    { readonly type: string; readonly suffix: string }
  > = {
    supervisor: { type: 'township-board', suffix: 'supervisor' },
    clerk: { type: 'township-officer', suffix: 'clerk' },
    highway: { type: 'township-officer', suffix: 'superintendent of highways' },
  };
  const target = spec[role];
  const wanted = `${townNorm} ${target.suffix}`;
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === town.key &&
        office.officeTypeId === target.type &&
        normaliseOfficeText(office.title) === wanted,
    ),
    row,
    parse,
  );
}

const CITY_COUNCIL_ROLE_RX = String.raw`(?:president of the (?:common |city )?council|(?:city |common )?council president|member of (?:the )?(?:city |common )?council|(?:city |common )?council(?: ?member|person|man|woman|or)?(?:\s+at\s+large|-at-large)?|alderm[ae]n(?:\s+at\s+large|-at-large)?)`;

function resolveCityCouncilOffice(
  cityRaw: string,
  roleRaw: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  wardNum: number | null,
): string | null {
  const city = nyCity(cityRaw, row, parse, 'city');
  if (city === null || normaliseOfficeText(city.name) === 'new york city') return null;
  const seats = parse.offices.filter(
    (office) =>
      !office.placeholder &&
      office.jurisdictionKey === city.key &&
      office.officeTypeId === 'city-council',
  );
  if (seats.length === 0) return null;
  const roleNorm = normaliseOfficeText(roleRaw);
  if (/\bpresident\b/u.test(roleNorm)) {
    const presidents = seats.filter((office) =>
      /\bpresident\b/u.test(normaliseOfficeText(office.title)),
    );
    if (presidents.length > 0) return pickOne(presidents, row, parse);
  }
  if (wardNum !== null) {
    return matchWardOrDistrictOffice(seats, wardNum, row, parse);
  }
  if (/\bat[- ]large\b/u.test(roleNorm)) {
    const atLarge = seats.filter((office) =>
      /\bat[- ]large\b/u.test(normaliseOfficeText(office.title)),
    );
    if (atLarge.length > 0) return pickOne(atLarge, row, parse);
  }
  const nonPresident = seats.filter(
    (office) => !/\bpresident\b/u.test(normaliseOfficeText(office.title)),
  );
  const cityNorm = normaliseOfficeText(city.name);
  const umbrella = nonPresident.filter(
    (office) => normaliseOfficeText(office.title) === `${cityNorm} council`,
  );
  return pickOne(umbrella.length > 0 ? umbrella : nonPresident, row, parse);
}

export const NY_RESULTS_CONTEST_RULES: readonly NyResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2})| (?<ord2>\d{1,2})(?:st|nd|rd|th) congressional district)?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 26)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:new york )?governor(?: (?:and|&) lieutenant governor)?(?: of new york)?'),
    resolve: statewideByTitle('governor', 'governor of new york'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:new york )?lieutenant governor(?: of new york)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of new york'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:new york )?attorney general(?: of new york)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of new york'),
  },
  {
    id: 'state-comptroller',
    test: rx('(?:new york )?(?:state )?comptroller'),
    resolve: statewideByTitle('state-treasurer', 'new york state comptroller'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:new york )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 63)(merged, row, parse);
    },
  },
  {
    id: 'state-assembly',
    test: rx(
      String.raw`(?:member of (?:the )?(?:state )?assembly|state assembly(?: member)?)(?: (?:assembly )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) assembly district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 150)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court-justice',
    test: rx(
      String.raw`justice of the supreme court(?: (?<ord>\d{1,2})(?:st|nd|rd|th)| (?<word>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth)| district (?<num>\d{1,2}))(?: judicial district)?`,
    ),
    resolve: (m, row, parse) => {
      const wordRaw = m.groups?.['word'] ?? '';
      const numRaw = m.groups?.['ord'] || m.groups?.['num'] || '';
      const dist = wordRaw !== '' ? (WORD_TO_NUM[wordRaw] ?? null) : Number(numRaw);
      if (dist === null || !Number.isSafeInteger(dist) || dist < 1 || dist > 13) return null;
      const ordWord = JUDICIAL_ORDINALS[dist];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'trial-judge',
        `justice of the supreme court, ${ordWord} judicial district`,
      )(m, row, parse);
    },
  },
  {
    id: 'nyc-borough-or-da',
    test: rx(
      String.raw`(?:(?<b1>bronx|kings|brooklyn|new york|manhattan|queens|richmond|staten island)(?: county)? )?(?<role>borough president|district attorney)(?: (?<b2>bronx|kings|brooklyn|new york|manhattan|queens|richmond|staten island)(?: county)?)?`,
    ),
    resolve: (m, row, parse) => {
      const boroughKey = NYC_BOROUGHS[m.groups?.['b1'] || m.groups?.['b2'] || ''];
      if (boroughKey === undefined) return null;
      const role = m.groups?.['role'] ?? '';
      const wanted =
        role === 'borough president'
          ? `${boroughKey} borough president`
          : `${boroughKey} county district attorney`;
      const type = role === 'borough president' ? 'county-executive' : 'district-attorney';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === type &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'nyc-citywide-and-council',
    test: rx(
      String.raw`(?:new york city |nyc )?(?<role>public advocate|city comptroller|member of the city council)(?: (?<ord>\d{1,2})(?:st|nd|rd|th) council district| council district (?<n>\d{1,2})| district (?<n2>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const nyc = parse.jurisdictions.find(
        (u) => u.kind === 'city' && normaliseOfficeText(u.name) === 'new york city',
      );
      if (nyc === undefined) return null;
      const role = m.groups?.['role'] ?? '';
      if (role === 'public advocate' || role === 'city comptroller') {
        const wanted =
          role === 'public advocate'
            ? 'new york city public advocate'
            : 'new york city comptroller';
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === nyc.key &&
              office.officeTypeId === 'city-officer' &&
              normaliseOfficeText(office.title) === wanted,
          ),
          row,
          parse,
        );
      }
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || m.groups?.['n2'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null || n > 51) return null;
      const wanted = `new york city council member, district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === nyc.key &&
            office.officeTypeId === 'city-council' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-legislature',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?:(?:member of (?:the )?)?(?:county )?(?:legislature|legislator|board of legislators|board of representatives|representative))(?: (?:for|of))?(?: (?<ord>\d{1,2})(?:st|nd|rd|th)(?: legislative| county)?(?: district| dist)| (?:county )?(?:legislative |county |representative )?(?:district|dist) (?<n>\d{1,2})| d(?<d>\d{1,2})| (?<bare>\d{1,2}))?|(?:(?<county2>[a-z .]+?) )?(?:county )?legislative district (?<ld>\d{1,2})`,
    ),
    resolve: (m, row, parse) => {
      const county = nyCounty(m.groups?.['county'] || m.groups?.['county2'] || '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      if (seats.length === 0) return null;
      const merged = Object.assign([], m, {
        groups: {
          n:
            m.groups?.['ord'] ||
            m.groups?.['n'] ||
            m.groups?.['d'] ||
            m.groups?.['bare'] ||
            m.groups?.['ld'] ||
            '',
        },
      }) as RegExpExecArray;
      const dist = readNumber(merged, row);
      if (dist !== null) {
        const byDistrict = seats.filter((office) => {
          const normTitle = normaliseOfficeText(office.title);
          return (
            office.districtKey === `parent_fallback:${county.key}:district-${String(dist)}` ||
            office.districtKey.endsWith(`:district-${String(dist)}`) ||
            normTitle.endsWith(`, district ${String(dist)}`) ||
            normTitle.endsWith(` district ${String(dist)}`) ||
            office.slug.endsWith(`-${String(dist).padStart(3, '0')}`) ||
            office.slug.endsWith(`-district-${String(dist)}`)
          );
        });
        return pickOne(byDistrict, row, parse);
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-row-and-court',
    test: rx(
      String.raw`(?:(?:county )?(?<role>district attorney|family court judge|surrogate court judge|county court judge|court judge|county judge|executive|comptroller|sheriff|clerk|treasurer|surrogate)(?: (?:for|of) (?<county2>[a-z .]+))?|(?<county1>[a-z .]+?) (?:county )?(?<role2>district attorney|family court judge|surrogate court judge|county court judge|court judge|county judge|executive|comptroller|sheriff|clerk|treasurer|surrogate))`,
    ),
    resolve: (m, row, parse) => {
      if (/\b(?:town|village|city)\b/iu.test(normaliseOfficeText(row.office_text))) return null;
      const county = nyCounty(m.groups?.['county1'] || m.groups?.['county2'] || '', row, parse);
      const role = COUNTY_ROLES[m.groups?.['role'] || m.groups?.['role2'] || ''];
      if (county === null || role === undefined) return null;
      const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      return pickOne(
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
    },
  },
  {
    id: 'town-office-role-first',
    test: rx(
      String.raw`(?:(?:ward|district|dist) (?<wardNum2>\d{1,2}) |(?<wardOrd2>\d{1,2})(?:st|nd|rd|th) (?:ward|district) )?(?<role>${TOWN_ROLE_RX})${TOWN_WARD_SUFFIX} (?:(?:for|of) (?:town of )?|town of )(?<town>[a-z .'-]+?)(?: (?:ward|district|dist) (?<wardNum3>\d{1,2})| (?<wardOrd3>\d{1,2})(?:st|nd|rd|th) (?:ward|district))?`,
    ),
    resolve: (m, row, parse) => {
      const mergedGroups = {
        ...m.groups,
        wardNum: m.groups?.['wardNum'] || m.groups?.['wardNum3'],
        wardOrd: m.groups?.['wardOrd'] || m.groups?.['wardOrd3'],
      };
      return resolveTownOffice(
        m.groups?.['town'] ?? '',
        m.groups?.['role'] ?? '',
        row,
        parse,
        parseWardNumberFromGroups(mergedGroups, row),
      );
    },
  },
  {
    id: 'town-office',
    test: rx(
      String.raw`(?:town of )?(?<town>[a-z .'-]+?) (?:(?:ward|district|dist) (?<wardNum2>\d{1,2}) |(?<wardOrd2>\d{1,2})(?:st|nd|rd|th) (?:ward|district) )?(?<role>${TOWN_ROLE_RX})${TOWN_WARD_SUFFIX}`,
    ),
    resolve: (m, row, parse) =>
      resolveTownOffice(
        m.groups?.['town'] ?? '',
        m.groups?.['role'] ?? '',
        row,
        parse,
        parseWardNumberFromGroups(m.groups, row),
      ),
  },
  {
    id: 'city-council-role-first',
    test: rx(
      String.raw`(?:(?:ward|council district|district|dist) (?<wardNum2>\d{1,2}) |(?<wardOrd2>\d{1,2})(?:st|nd|rd|th) (?:ward|council district|district) )?(?<role>${CITY_COUNCIL_ROLE_RX})(?: (?:ward|council district|district|dist) (?<wardNum>\d{1,2})| (?<wardOrd>\d{1,2})(?:st|nd|rd|th) (?:ward|council district|district))? (?:(?:for|of) )?(?:city of )(?<city>[a-z .'-]+?)(?: (?:ward|council district|district|dist) (?<wardNum3>\d{1,2})| (?<wardOrd3>\d{1,2})(?:st|nd|rd|th) (?:ward|council district|district))?`,
    ),
    resolve: (m, row, parse) => {
      const mergedGroups = {
        ...m.groups,
        wardNum: m.groups?.['wardNum'] || m.groups?.['wardNum3'],
        wardOrd: m.groups?.['wardOrd'] || m.groups?.['wardOrd3'],
      };
      return resolveCityCouncilOffice(
        m.groups?.['city'] ?? '',
        m.groups?.['role'] ?? '',
        row,
        parse,
        parseWardNumberFromGroups(mergedGroups, row),
      );
    },
  },
  {
    id: 'city-council',
    test: rx(
      String.raw`(?:city of )?(?<city>[a-z .'-]+?) (?:(?:ward|council district|district|dist) (?<wardNum2>\d{1,2}) |(?<wardOrd2>\d{1,2})(?:st|nd|rd|th) (?:ward|council district|district) )?(?<role>${CITY_COUNCIL_ROLE_RX})(?: (?:ward|council district|district|dist) (?<wardNum>\d{1,2})| (?<wardOrd>\d{1,2})(?:st|nd|rd|th) (?:ward|council district|district))?`,
    ),
    resolve: (m, row, parse) =>
      resolveCityCouncilOffice(
        m.groups?.['city'] ?? '',
        m.groups?.['role'] ?? '',
        row,
        parse,
        parseWardNumberFromGroups(m.groups, row),
      ),
  },
  {
    id: 'city-officer-or-court',
    test: rx(
      String.raw`(?:city of )?(?<city1>[a-z .'-]+?) (?<role1>city court judge|city comptroller|comptroller|city treasurer|treasurer|city auditor|chief city auditor|city chamberlain)|(?<role2>city court judge|city comptroller|comptroller|city treasurer|treasurer|city auditor|chief city auditor|city chamberlain) (?:(?:for|of) )?(?:city of )(?<city2>[a-z .'-]+)`,
    ),
    resolve: (m, row, parse) => {
      const city = nyCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse, 'city');
      if (city === null || normaliseOfficeText(city.name) === 'new york city') return null;
      const role = m.groups?.['role1'] || m.groups?.['role2'] || '';
      const cityNorm = normaliseOfficeText(city.name);
      if (role === 'city court judge') {
        const wanted = `city court judge of ${cityNorm}`;
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === city.key &&
              office.officeTypeId === 'trial-judge' &&
              (normaliseOfficeText(office.title) === wanted ||
                normaliseOfficeText(office.title) === `${cityNorm} city court judge`),
          ),
          row,
          parse,
        );
      }
      const suffix = role.replace(/^city /u, '');
      const wanted = `${cityNorm} ${suffix}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'town-office-from-group',
    test: rx(String.raw`(?<role>${TOWN_ROLE_RX})`),
    resolve: (m, row, parse) => {
      // Resolves bare town titles (e.g. Ontario 2023 Enhanced Voting where the town name stands
      // only in the contest group heading / `district_text` or `jurisdiction_text`).
      const fromDistrict = row.district_text ?? '';
      if (fromDistrict !== '') {
        const placed = resolveTownOffice(fromDistrict, m.groups?.['role'] ?? '', row, parse);
        if (placed !== null) return placed;
      }
      const fromJurisdiction = row.jurisdiction_text ?? '';
      if (fromJurisdiction !== '' && !/\bcounty\b/iu.test(fromJurisdiction)) {
        return resolveTownOffice(fromJurisdiction, m.groups?.['role'] ?? '', row, parse);
      }
      return null;
    },
  },
  {
    id: 'city-council-or-alder',
    test: rx(
      String.raw`(?:(?:city of )?(?<c1>[a-z .'-]+?) (?:common |city )?(?:council(?: ?members?|persons?|m[ae]n|wom[ae]n)?|alder(?:m[ae]n|wom[ae]n|persons?)?)|(?:common |city )?(?:council(?: ?members?|persons?|m[ae]n|wom[ae]n)?|alder(?:m[ae]n|wom[ae]n|persons?)?) (?:(?:for|of) )?(?:city of )?(?<c2>[a-z .'-]+?))(?: (?:(?:ward|district|dist) (?<w1>\d{1,2})|(?<w2>\d{1,2})(?:st|nd|rd|th) (?:ward|district)|at[- ]large))?`,
    ),
    resolve: (m, row, parse) => {
      const city = nyCity(m.groups?.['c1'] || m.groups?.['c2'] || '', row, parse, 'city');
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (seats.length === 0) return null;
      const wardRaw = m.groups?.['w1'] || m.groups?.['w2'] || '';
      if (wardRaw !== '') {
        const ward = Number(wardRaw);
        const byWard = seats.filter((office) => {
          const normTitle = normaliseOfficeText(office.title);
          return (
            office.districtKey.endsWith(`:ward-${String(ward)}`) ||
            office.districtKey.endsWith(`:district-${String(ward)}`) ||
            normTitle.endsWith(` ward ${String(ward)}`) ||
            normTitle.endsWith(`, ward ${String(ward)}`) ||
            normTitle.endsWith(` district ${String(ward)}`) ||
            normTitle.endsWith(`, district ${String(ward)}`)
          );
        });
        return pickOne(byWard, row, parse);
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'village-trustee',
    test: rx(
      String.raw`(?:(?:village of )?(?<v1>[a-z .'-]+?) (?:village )?(?:board of )?trustr?ees?|village of (?<v2>[a-z .'-]+?) (?:board of )?trustr?ees?|(?:village )?(?:board of )?trustr?ees? (?:(?:for|of) )?(?:the )?village(?: of)? (?<v3>[a-z .'-]+)|village (?:board of )?trustr?ees? (?:for|of) (?<v4>[a-z .'-]+)|(?:village )?(?:board of )?trustr?ees?)`,
    ),
    resolve: (m, row, parse) => {
      const named =
        m.groups?.['v1'] || m.groups?.['v2'] || m.groups?.['v3'] || m.groups?.['v4'] || '';
      if (named === '' && (row.district_text === null || row.district_text === '')) return null;
      const village = nyCity(named, row, parse, 'village');
      if (village === null) return null;
      const wanted = `${normaliseOfficeText(village.name)} trustee`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === village.key &&
            office.officeTypeId === 'city-council' &&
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
      String.raw`(?:city of )?(?<city1>[a-z .'-]+?) city (?:common )?council(?:or| ?member|person|man|woman)?(?: (?:ward|district|dist) (?<w1>\d{1,2}))?|(?:city )?(?:common )?council(?:or| ?member|person|man|woman)?(?: (?:ward|district|dist) (?<w2>\d{1,2}))? (?:for|of) (?:city of )?(?<city2>[a-z .'-]+)`,
    ),
    resolve: (m, row, parse) => {
      const city = nyCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse, 'city');
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (seats.length === 0) return null;
      const wardRaw = m.groups?.['w1'] || m.groups?.['w2'] || '';
      if (wardRaw !== '') {
        const w = Number(wardRaw);
        const byWard = seats.filter((office) => {
          const normTitle = normaliseOfficeText(office.title);
          return (
            office.districtKey.endsWith(`:ward-${String(w)}`) ||
            office.districtKey.endsWith(`:district-${String(w)}`) ||
            normTitle.endsWith(` ward ${String(w)}`) ||
            normTitle.endsWith(`, ward ${String(w)}`) ||
            normTitle.endsWith(` district ${String(w)}`) ||
            normTitle.endsWith(`, district ${String(w)}`) ||
            office.slug.endsWith(`-ward-${String(w)}`) ||
            office.slug.endsWith(`-district-${String(w)}`)
          );
        });
        if (byWard.length > 0) return pickOne(byWard, row, parse);
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'city-or-village-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:(?<hint1>village|city) )?mayor(?: (?:(?:for|of) )?(?<hint2>city|village)(?: of)? (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const hint = (m.groups?.['hint1'] || m.groups?.['hint2'] || null) as
        'city' | 'village' | null;
      const city = nyCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse, hint);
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
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'NY') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NY_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
