// Ohio results contest map: federal, statewide, legislative, Supreme Court, Courts of Appeals
// (1st-12th), Courts of Common Pleas (all divisions), county officers (including Cuyahoga and
// Summit charter offices), municipal offices, townships, and school boards matched against
// data/templates/oh/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat, SubDistrictKind } from './sole-board.ts';
import { stripOhMiTermQualifiers } from '../oh-mi-local-terms.ts';

const STATE_KEY = 'state:OH';
const STATE_FIPS = '39';

export type OhResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const APPELLATE_ORDINALS: Readonly<Record<number, string>> = {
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
};

const WORD_TO_NUM: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(APPELLATE_ORDINALS).map(([n, word]) => [word, Number(n)]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|state issue \d|issue \d|tax levy|local liquor|ballot (?:measure|question)|constitutional amendment|referendum|central committee|state central committee|delegate(?:-at-large)? to|educational service center|\besc\b|governing board|clerk of (?:the )?municipal court|(?:board of )?(?:trustees of )?public affairs)\b|^president(?!\s+of\s+(?:city\s+)?council\b)(?:\s*\((?:at-large|district)\))?(?:\s|$)/u;

const LEADING_FOR = /^for\s+/u;
const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib|grn)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib|grn)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|lib|grn|d|r|l|g|np)\))+$/u;
const INLINE_TERM_QUALIFIER =
  /(?:\s*\(?\s*\b(?:full term commencing|term commencing|ftc|unexpired term ending|unexpired term|unexpired|ute|uet|partial term ending|short term|to fill (?:a )?vacancy)\b(?:\s+(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}\s+\d{1,2}\s+\d{2,4}|[a-z]+\s+\d{1,2}\s+\d{4}))?\)?)/gu;
const TERM_DATE_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*\b(?:full term commencing|term commencing|ftc|unexpired term ending|unexpired term|unexpired|ute|uet|partial term ending|short term|special(?: election)?|to fill (?:a )?vacancy)\b(?:\s+\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\s+[a-z]+\s+\d{1,2}\s+\d{4})?\)?)+$/u;

const WARD_WORD_TO_NUM: Readonly<Record<string, string>> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
};

const ECHO_NON_PLACE_WORDS: ReadonlySet<string> = new Set([
  'township',
  'twp',
  'city',
  'village',
  'vlg',
  'council',
  'mayor',
  'trustee',
  'trustees',
  'board',
  'member',
  'members',
  'fiscal',
  'officer',
  'school',
  'county',
  'ward',
  'district',
]);

function stripTrailingCapsEcho(raw: string): string {
  // Some counties (Darke, Clinton) append an ALL-CAPS repeat of the jurisdiction at the end of a
  // mixed-case title (e.g. "For Adams Township Trustee ADAMS TWP", "For Mayor - Ithaca Village ITHACA").
  if (!/[a-z]/u.test(raw)) return raw;
  const match = /^(.+?)\s+(?:-\s*)?([A-Z][A-Z0-9 .'-]{2,})$/u.exec(raw.trim());
  if (match?.[1] === undefined || match[2] === undefined) return raw;
  const head = match[1].trim();
  const tail = match[2].trim();
  const tailFirstWord = tail.split(/\s+/u)[0]?.toLowerCase() ?? '';
  if (
    tailFirstWord.length >= 3 &&
    !ECHO_NON_PLACE_WORDS.has(tailFirstWord) &&
    head.toLowerCase().includes(tailFirstWord)
  ) {
    return head;
  }
  return raw;
}

function cleanHeading(raw: string): string {
  const deEchoed = stripTrailingCapsEcho(raw)
    // Franklin County 2-letter uppercase community code before "For " (e.g. "RE For Member of Council ...").
    .replace(/^[A-Z]{2}\s+(?=For\s)/u, '')
    // Champaign County shorthand prefixes (C-Urbana, V-Mechanicsburg, Twp-Concord, SD-Graham).
    .replace(/^C-(?=[A-Za-z])/u, 'City of ')
    .replace(/^V-(?=[A-Za-z])/u, 'Village of ')
    .replace(/^Twp-(?=[A-Za-z])/iu, 'Township of ')
    .replace(/^SD-(?=[A-Za-z])/u, '');
  const preStripped = stripOhMiTermQualifiers(deEchoed);
  return (
    normaliseOfficeText(preStripped)
      .replace(/^[(\s•·|]+|[•·|]+$/gu, '')
      .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
      .replace(/\bclerk\s*\/\s*treasurer\b/gu, 'clerk treasurer')
      .replace(/\bclerk\s*-\s*treasurer\b/gu, 'clerk treasurer')
      .replace(/\bat\s*-\s*large\b/gu, 'at large')
      .replace(/\bcouncil\s*-\s*at\s*-\s*large\b/gu, 'council at large')
      .replace(
        /\b(council|mayor|trustees?|officer|auditor|treasurer|clerk|director|attorney|president|ward|district|education)-(?=[a-z])/gu,
        '$1 ',
      )
      .replace(/\b(city|village|township|twp)-(?=[a-z])/gu, '$1 ')
      .replace(/-(?=(?:city|village|township|twp)\b)/gu, ' ')
      .replace(/-(?=[a-z]+\s+(?:city|village|township|twp)\b)/gu, ' ')
      .replace(/\btownship of(?=[a-z])/gu, 'township of ')
      .replace(/\btowship\b/gu, 'township')
      .replace(/\bviillage\b/gu, 'village')
      .replace(/\bformber\b/gu, 'member')
      .replace(/\bdistrct\b/gu, 'district')
      .replace(/\bhgts\.?\b|\bhts\.?\b/gu, 'heights')
      .replace(/\bvlg\.?\b|\bvil\.?\b|\bvig\.?\b/gu, 'village')
      .replace(/\bjct\.?\b/gu, 'junction')
      .replace(/\bmt\.?\b/gu, 'mount')
      .replace(/\bbrd\.?\s+of\s+ed\.?(?:\s+mem(?:ber)?)?\b/gu, 'board of education')
      .replace(
        /\bboard\s+of\s+edu\.?\b|\bboard\s+of\s+ed\.?(?:\s+mem(?:ber)?)?\b/gu,
        'board of education',
      )
      .replace(/\bsch\.?\s+dist\.?\b/gu, 'school district')
      .replace(/\bwashington\s+courthouse\b/gu, 'washington court house')
      .replace(/,\s*/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
      .replace(LEADING_FOR, '')
      .replace(PARTY_PREFIX, '')
      .replace(PARTY_TAIL, '')
      .replace(INLINE_TERM_QUALIFIER, ' ')
      .replace(TERM_DATE_TAIL, '')
      .replace(PARTY_TAIL, '')
      // Normalize ordinal wards ("1st ward", "third ward") -> "ward N"
      .replace(/\(\s*(\d{1,2})(?:st|nd|rd|th)\s+ward\s*\)/gu, 'ward $1')
      .replace(/\b(\d{1,2})(?:st|nd|rd|th)\s+ward\b/gu, 'ward $1')
      .replace(
        /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+ward\b/gu,
        (_all, w: string) => `ward ${WARD_WORD_TO_NUM[w] ?? w}`,
      )
      .replace(/\(\s*((?:ward|district)\s+\d{1,2})\s*\)/gu, '$1')
      .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
      // Inline " for " between place/ward and office, or office and place ("City of Cheviot for Auditor", "Auditor for Findlay City").
      .replace(
        /\s+for\s+(?=(?:member of|council|mayor|president|auditor|treasurer|clerk|city|village|township|trustee|fiscal officer|law director|director of law|city attorney|board of education))/gu,
        ' ',
      )
      .replace(
        /\b(auditor|treasurer|clerk treasurer|clerk|law director|director of law|council at large|council|mayor|president of council|trustees?|fiscal officer|board of education)\s+for\s+/gu,
        '$1 of ',
      )
      // Collapse redundant place-kind repetitions ("Green Township Township Trustee", "Village of Wilson Village Council").
      .replace(/\btownship\s+township\b/gu, 'township')
      .replace(/\bvillage\s+of\s+([a-z0-9 .'-]+?)\s+village\b/gu, 'village of $1')
      .replace(/\bcity\s+of\s+([a-z0-9 .'-]+?)\s+city\b/gu, 'city of $1')
      .replace(/\b(member of council\b.*)\s+council$/u, '$1')
      .replace(/\s+/gu, ' ')
      .trim()
  );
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
    /^(?:(?:congressional |senate |house |appellate |council )?(?:district|dist|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function ohCounty(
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

function normPlaceKey(value: string): string {
  return normaliseOfficeText(value)
    .replace(/\./gu, '')
    .replace(/-/gu, ' ')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bmt\b/gu, 'mount')
    .replace(/\bhgts\b|\bhts\b/gu, 'heights')
    .replace(/\bjct\b/gu, 'junction')
    .replace(/\bvlg\b|\bvil\b|\bvig\b/gu, 'village')
    .replace(/\s+/gu, ' ')
    .trim();
}

function ohCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const rawNorm = normPlaceKey(raw);
  const explicitVillage = /^(?:village of )|(?: village)$/u.test(rawNorm);
  const explicitCity = /^(?:city of )|(?: city)$/u.test(rawNorm);
  const norm = rawNorm
    .replace(/^(?:city|village) of /u, '')
    .replace(/ (?:city|village)$/u, '')
    .trim();
  if (norm === '') return null;
  const strictNames = explicitVillage
    ? new Set([norm, `${norm} village`])
    : explicitCity
      ? new Set([norm, `${norm} city`])
      : new Set([norm, `${norm} city`, `${norm} village`]);
  const strict = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && strictNames.has(normPlaceKey(unit.name)),
  );
  if (strict.length === 1) return strict[0] ?? null;
  if (strict.length > 1) return null;
  // Charter municipalities whose ballot title uses "City" while Census classifies them as a
  // village (e.g. Gallipolis City Commission -> Gallipolis village) or vice versa.
  if (explicitCity || explicitVillage) {
    const broad = parse.jurisdictions.filter(
      (unit) =>
        unit.kind === 'city' &&
        (normPlaceKey(unit.name) === norm ||
          normPlaceKey(unit.name) === `${norm} city` ||
          normPlaceKey(unit.name) === `${norm} village`),
    );
    return broad.length === 1 ? (broad[0] ?? null) : null;
  }
  return null;
}

function ohTownship(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normPlaceKey(raw)
    .replace(/^(?:township|twp\.?) of /u, '')
    .replace(/ (?:township|twp\.?)$/u, '')
    .trim();
  if (norm === '' || norm === 'township' || norm === 'twp') return null;
  const names = new Set([norm, `${norm} township`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'township' && names.has(normPlaceKey(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function expandOhSchoolName(raw: string): string {
  return normPlaceKey(raw)
    .replace(/\s+members?$/u, '')
    .replace(/\bexempted vsd$/u, 'exempted village school district')
    .replace(/\bevsd$/u, 'exempted village school district')
    .replace(/\bcsd$/u, 'city school district')
    .replace(/\blsd$/u, 'local school district')
    .replace(/\bsd$/u, 'school district')
    .replace(/\bexempted village school dist$/u, 'exempted village school district')
    .replace(/\bcity school dist$/u, 'city school district')
    .replace(/\blocal school dist$/u, 'local school district')
    .replace(/\bexempted village school$/u, 'exempted village school district')
    .replace(/\bcity school$/u, 'city school district')
    .replace(/\blocal school$/u, 'local school district')
    .replace(/\s+/gu, ' ')
    .trim();
}

function ohSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const expanded = expandOhSchoolName(raw);
  if (expanded === '') return null;
  const bare = expanded
    .replace(/ (?:exempted village|city|local) school district$/u, '')
    .replace(/ school district$/u, '')
    .trim();
  const candidates = new Set([
    expanded,
    ...(bare !== ''
      ? [
          `${bare} local school district`,
          `${bare} city school district`,
          `${bare} exempted village school district`,
        ]
      : []),
  ]);
  const exact = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && normPlaceKey(unit.name) === expanded,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && candidates.has(normPlaceKey(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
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

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  'board of commissioners': { type: 'county-commission', suffix: 'board of commissioners' },
  commissioner: { type: 'county-commission', suffix: 'board of commissioners' },
  executive: { type: 'county-executive', suffix: 'executive' },
  'fiscal officer': { type: 'county-treasurer', suffix: 'fiscal officer' },
  auditor: { type: 'county-clerk', suffix: 'auditor' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'prosecuting attorney': { type: 'district-attorney', suffix: 'prosecuting attorney' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  recorder: { type: 'county-row-other', suffix: 'recorder' },
  'clerk of the court of common pleas': {
    type: 'county-row-other',
    suffix: 'clerk of the court of common pleas',
  },
  'clerk of courts': { type: 'county-row-other', suffix: 'clerk of the court of common pleas' },
  engineer: { type: 'county-row-other', suffix: 'engineer' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
};

const COMMON_PLEAS_DIVISIONS: Readonly<Record<string, readonly string[]>> = {
  general: ['general division judge'],
  'domestic relations': ['domestic relations division judge'],
  juvenile: ['juvenile division judge', 'juvenile court division judge'],
  'juvenile court': ['juvenile court division judge', 'juvenile division judge'],
  'family court': ['family court division judge'],
  family: ['family court division judge'],
  probate: ['probate division judge'],
  'drug court': ['drug court judge'],
  'domestic relations-juvenile-probate': ['domestic relations-juvenile-probate division judge'],
  'probate juvenile and domestic': ['domestic relations-juvenile-probate division judge'],
};

export const OH_RESULTS_CONTEST_RULES: readonly OhResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative to congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 15)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:ohio )?governor(?: (?:and|&) lieutenant governor)?(?: of ohio)?'),
    resolve: statewideByTitle('governor', 'governor of ohio'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:ohio )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'ohio secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:ohio )?attorney general(?: of ohio)?'),
    resolve: statewideByTitle('attorney-general', 'ohio attorney general'),
  },
  {
    id: 'treasurer-of-state',
    test: rx('(?:ohio )?(?:treasurer of state|state treasurer)'),
    resolve: statewideByTitle('state-treasurer', 'ohio treasurer of state'),
  },
  {
    id: 'auditor-of-state',
    test: rx('(?:ohio )?(?:auditor of state|state auditor)'),
    resolve: statewideByTitle('statewide-executive-other', 'ohio auditor of state'),
  },
  {
    id: 'state-board-of-education',
    test: rx(
      String.raw`(?:member of (?:the )?)?(?:ohio )?state board of education(?: (?:district|dist) (?<n>\d{1,2})| (?<ord>\d{1,2})(?:st|nd|rd|th) district)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      const dist = readNumber(merged, row);
      if (dist === null || dist < 1 || dist > 11) return null;
      return statewideByTitle(
        'state-education-board',
        `ohio state board of education, district ${String(dist)}`,
      )(merged, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:ohio )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 33)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:ohio )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 99)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court-chief',
    test: rx('chief justice of the supreme court(?: of ohio)?'),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'chief justice of the supreme court of ohio',
    ),
  },
  {
    id: 'supreme-court-justice',
    test: rx('justice of the supreme court(?: of ohio)?'),
    resolve: statewideByTitle('state-appellate-judge', 'justice of the supreme court of ohio'),
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`judge of the (?:(?<ord>\d{1,2})(?:st|nd|rd|th)|(?<word>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)) district court of appeals|(?:judge of the )?court of appeals(?: district (?<num>\d{1,2})| (?<ord2>\d{1,2})(?:st|nd|rd|th) district)`,
    ),
    resolve: (m, row, parse) => {
      const wordRaw = m.groups?.['word'] ?? '';
      const numRaw = m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['num'] || '';
      const dist = wordRaw !== '' ? (WORD_TO_NUM[wordRaw] ?? null) : Number(numRaw);
      if (dist === null || !Number.isSafeInteger(dist) || dist < 1 || dist > 12) return null;
      const ordWord = APPELLATE_ORDINALS[dist];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `judge of the ${ordWord} district court of appeals`,
      )(m, row, parse);
    },
  },
  {
    id: 'common-pleas-judge',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) county )?(?:judge of the )?court of common pleas(?: (?<div>general|domestic relations-juvenile-probate|probate juvenile and domestic|domestic relations|juvenile court|juvenile|family court|family|probate|drug court)(?: division)?)?(?: (?<county2>[a-z .]+?) county)?(?: judge)?`,
    ),
    resolve: (m, row, parse) => {
      const county = ohCounty(
        countyBase(m.groups?.['county'] ?? '') || (m.groups?.['county2'] ?? ''),
        row,
        parse,
      );
      if (county === null) return null;
      const divKey = m.groups?.['div'] ?? '';
      const suffixes = COMMON_PLEAS_DIVISIONS[divKey];
      const base = `${normaliseOfficeText(county.name)} court of common pleas`;
      const candidates =
        suffixes !== undefined
          ? suffixes.flatMap((suffix) => [`${base}, ${suffix}`, `${base} ${suffix}`])
          : [`${base} judge`];
      for (const wanted of candidates) {
        const placed = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === county.key &&
              office.officeTypeId === 'trial-judge' &&
              normaliseOfficeText(office.title) === wanted,
          ),
          row,
          parse,
        );
        if (placed !== null) return placed;
      }
      return null;
    },
  },
  {
    id: 'county-court-judge',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) county )?(?:judge of the )?county court(?: (?:area \d+|(?:eastern|western|northern|southern|central) district|general division|no division listed))?(?: (?<county2>[a-z .]+?) county)?(?: judge)?`,
    ),
    resolve: (m, row, parse) => {
      const county = ohCounty(
        countyBase(m.groups?.['county'] ?? '') || (m.groups?.['county2'] ?? ''),
        row,
        parse,
      );
      if (county === null) return null;
      const countyNorm = normaliseOfficeText(county.name);
      const wanted = new Set([`${countyNorm} court judge`, `${countyNorm} county court judge`]);
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'trial-judge' &&
            wanted.has(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-council',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?council(?: (?<atlarge>at[- ]large)| district (?<n>\d{1,2}))?(?: (?<county2>[a-z .]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const county = ohCounty(
        countyBase(m.groups?.['county'] ?? '') || (m.groups?.['county2'] ?? ''),
        row,
        parse,
      );
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const n = readNumber(m, row);
      if (n === null || n > 11) return null;
      return resolveBoardSeat({
        offices: seats,
        matched: seats.filter((office) => seatMatches(office, county.key, 'district', n)),
        seat: { kind: 'district', value: n },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
    },
  },
  {
    id: 'township-trustee',
    test: rx(
      String.raw`(?:(?:township|twp\.?) of (?<twp0>[a-z0-9 .'-]+?) (?:township )?(?:board of )?trustees?|(?<twp1>[a-z0-9 .'-]+?) (?:township|twp\.?) (?:board of )?trustees?|(?:member of )?(?:board of )?township trustees? (?:of )?(?:(?:township|twp\.?) (?:of )?)?(?<twp2>[a-z0-9 .'-]+?)(?: (?:township|twp\.?))?|trustees? (?:of )?(?:(?:township|twp\.?) (?:of )?)?(?<twp3>[a-z0-9 .'-]+?) (?:township|twp\.?)|trustees? (?:of )?(?:township|twp\.?) (?:of )?(?<twp4>[a-z0-9 .'-]+)|(?<twp5>[a-z0-9 .'-]+?) trustees?)`,
    ),
    resolve: (m, row, parse) => {
      const twp = ohTownship(
        m.groups?.['twp0'] ||
          m.groups?.['twp1'] ||
          m.groups?.['twp2'] ||
          m.groups?.['twp3'] ||
          m.groups?.['twp4'] ||
          m.groups?.['twp5'] ||
          '',
        row,
        parse,
      );
      if (twp === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === twp.key &&
            office.officeTypeId === 'township-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-fiscal-officer',
    test: rx(
      String.raw`(?:(?:township|twp\.?) of (?<twp0>[a-z0-9 .'-]+?) (?:township )?fiscal officer|(?<twp1>[a-z0-9 .'-]+?) (?:township|twp\.?) fiscal officer|township fiscal officer (?:of )?(?:(?:township|twp\.?) (?:of )?)?(?<twp2>[a-z0-9 .'-]+?)(?: (?:township|twp\.?))?|fiscal officer (?:of )?(?:(?:township|twp\.?) (?:of )?)?(?<twp3>[a-z0-9 .'-]+?) (?:township|twp\.?)|fiscal officer (?:of )?(?:township|twp\.?) (?:of )?(?<twp4>[a-z0-9 .'-]+)|(?<twp5>(?!.*(?:county|village|city)\b)[a-z0-9 .'-]+?) fiscal officer)`,
    ),
    resolve: (m, row, parse) => {
      const twp = ohTownship(
        m.groups?.['twp0'] ||
          m.groups?.['twp1'] ||
          m.groups?.['twp2'] ||
          m.groups?.['twp3'] ||
          m.groups?.['twp4'] ||
          m.groups?.['twp5'] ||
          '',
        row,
        parse,
      );
      if (twp === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === twp.key &&
            office.officeTypeId === 'township-officer',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?:member(?:s)? of (?:the )?)?(?:board of education|brd of ed(?: mem(?:ber)?)?|school board)(?: (?:of )?(?<dist2>[a-z0-9 .'/-]+))?|member(?:s)? of (?<dist3>[a-z0-9 .'/-]+?) (?:board of education|school board)(?: members?)?|(?<dist1>[a-z0-9 .'/-]+?) (?:member(?:s)? of (?:the )?)?(?:board of education|brd of ed(?: mem(?:ber)?)?|school board)(?: members?)?|(?<dist4>[a-z0-9 .'/-]+? (?:local|city|exempted village) school(?: dist(?:rict)?)?))`,
    ),
    resolve: (m, row, parse) => {
      const district = ohSchoolDistrict(
        m.groups?.['dist2'] ||
          m.groups?.['dist3'] ||
          m.groups?.['dist1'] ||
          m.groups?.['dist4'] ||
          '',
        row,
        parse,
      );
      if (district === null) return null;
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
    },
  },
  {
    id: 'city-council-president',
    test: rx(
      String.raw`(?:(?<city1>[a-z0-9 .'-]+?) )?(?:president of (?:city )?council|council president)(?: (?:of )?(?<city2>(?:(?:city|village) of )?[a-z0-9 .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = ohCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      const wanted = `${normaliseOfficeText(city.name)} president of council`;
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
    id: 'city-officer',
    test: rx(
      String.raw`(?:(?<city1>(?!clerk\b)[a-z0-9 .'-]+?) )?(?:(?<placeKind>city|village) )?(?<role>clerk[- /]treasurer|auditor|treasurer|clerk|fiscal officer|director of finance(?: and public record)?|finance director|director of law|law director|city attorney|solicitor)(?: (?:of |for )?(?<city2>(?:(?:city|village) of )?[a-z0-9 .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const rawCity1 = m.groups?.['city1'] ?? '';
      const rawCity2 = m.groups?.['city2'] ?? '';
      const placeKind = m.groups?.['placeKind'] ?? '';
      if (/\b(?:county|township|twp|court|state)\b/u.test(`${rawCity1} ${rawCity2}`)) return null;
      const role = m.groups?.['role'] ?? '';
      if (
        role === 'fiscal officer' &&
        placeKind !== 'village' &&
        !/\bvillage\b/u.test(`${rawCity1} ${rawCity2}`)
      ) {
        return null;
      }
      const named =
        rawCity1 !== ''
          ? placeKind !== '' && !/\b(?:city|village)\b/u.test(rawCity1)
            ? `${rawCity1} ${placeKind}`
            : rawCity1
          : rawCity2 !== ''
            ? placeKind !== '' && !/\b(?:city|village)\b/u.test(rawCity2)
              ? `${placeKind} of ${rawCity2}`
              : rawCity2
            : '';
      if (named === '') return null;
      const city = ohCity(named, row, parse);
      if (city === null) return null;
      const suffixes =
        role === 'auditor'
          ? ['auditor']
          : role === 'treasurer'
            ? ['treasurer']
            : role === 'finance director' || role.startsWith('director of finance')
              ? ['director of finance', 'finance director', 'auditor', 'treasurer']
              : role === 'clerk' ||
                  role === 'clerk-treasurer' ||
                  role === 'clerk treasurer' ||
                  role === 'clerk/treasurer' ||
                  role === 'fiscal officer'
                ? ['clerk', 'treasurer']
                : ['director of law'];
      const cityNorm = normaliseOfficeText(city.name);
      for (const suffix of suffixes) {
        const wanted = `${cityNorm} ${suffix}`;
        const placed = pickOne(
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
        if (placed !== null) return placed;
      }
      return null;
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>board of commissioners|commissioner|executive|fiscal officer|prosecuting attorney|clerk of the court of common pleas|clerk of courts|auditor|treasurer|sheriff|recorder|engineer|coroner)(?: (?<county2>[a-z .]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      if (/\b(?:township|twp)\b/u.test(m[0])) return null;
      const county = ohCounty(
        countyBase(m.groups?.['county'] ?? '') || (m.groups?.['county2'] ?? ''),
        row,
        parse,
      );
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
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
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z0-9 .'-]+?) )?mayor(?: (?:of )?(?<city2>(?:(?:city|village) of )?[a-z0-9 .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = ohCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:(?<kindA>ward|district) (?<nA>\d{1,2}) (?:(?<placeKindA>city|village) )?(?:council|commission)(?: members?)? (?:of )?(?<cityA>(?:(?:city|village) of )?[a-z0-9 .'-]+)|(?<cityB>(?:(?:city|village) of )?[a-z0-9 .'-]+?) (?<kindB>ward|district) (?<nB>\d{1,2}) (?:member of )?(?:(?<placeKindB>city|village) )?(?:council|commission)(?: members?)?|member of (?<cityC>(?!city\b|village\b|council\b|commission\b)[a-z0-9 .'-]+?) (?:(?<placeKindC>city|village) )?(?:council|commission)(?: members?)?(?: (?<atlargeC>at[- ]large)| (?<kindC>ward|district) (?<nC>\d{1,2}))?|(?:member of )?(?:(?<placeKindD>city|village) )?(?:council|commission)(?: members?)?(?: (?<atlargeD1>at[- ]large)| (?<kindD1>ward|district) (?<nD1>\d{1,2}))?(?: (?:of )?(?<cityD>(?:(?:city|village) of )?[a-z0-9 .'-]+?))?(?: (?<atlargeD2>at[- ]large)| (?<kindD2>ward|district) (?<nD2>\d{1,2}))?|(?<cityE>(?!member of\b)[a-z0-9 .'-]+?) (?:(?<placeKindE>city|village) )?(?:council|commission)(?: members?)?(?: (?<atlargeE>at[- ]large)| (?<kindE>ward|district) (?<nE>\d{1,2}))?|(?<cityF>(?:city|village) of [a-z0-9 .'-]+?) (?<kindF>ward|district) (?<nF>\d{1,2}))`,
    ),
    resolve: (m, row, parse) => {
      const g = m.groups ?? {};
      const cityBefore = g['cityB'] || g['cityC'] || g['cityE'] || g['cityF'] || '';
      const cityAfter = g['cityA'] || g['cityD'] || '';
      const placeKind =
        g['placeKindA'] ||
        g['placeKindB'] ||
        g['placeKindC'] ||
        g['placeKindD'] ||
        g['placeKindE'] ||
        '';
      const named =
        cityBefore !== ''
          ? placeKind !== '' && !/\b(?:city|village)\b/u.test(cityBefore)
            ? `${cityBefore} ${placeKind}`
            : cityBefore
          : cityAfter !== ''
            ? placeKind !== '' && !/\b(?:city|village)\b/u.test(cityAfter)
              ? `${placeKind} of ${cityAfter}`
              : cityAfter
            : '';
      const city = ohCity(named, row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (
        g['atlargeC'] ||
        g['atlargeD1'] ||
        g['atlargeD2'] ||
        g['atlargeE'] ||
        /at[- ]large/iu.test(row.district_text ?? '')
      ) {
        const resolved = resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
        return pickOne(
          seats.filter((office) => !/,\s*(?:ward|district|at large)/iu.test(office.title)),
          row,
          parse,
        );
      }
      const merged = Object.assign([], m, {
        groups: {
          n: g['nA'] || g['nB'] || g['nC'] || g['nD1'] || g['nD2'] || g['nE'] || g['nF'] || '',
        },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        const kind = (
          g['kindA'] ||
          g['kindB'] ||
          g['kindC'] ||
          g['kindD1'] ||
          g['kindD2'] ||
          g['kindE'] ||
          g['kindF'] ||
          (/ward/iu.test(row.district_text ?? '') ? 'ward' : 'district')
        ).toLowerCase() as SubDistrictKind;
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, city.key, kind, n)),
          seat: { kind, value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(
        seats.filter((office) => !/,\s*(?:ward|district|at large)/iu.test(office.title)),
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
  if (parse.state !== 'OH') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of OH_RESULTS_CONTEST_RULES) {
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
