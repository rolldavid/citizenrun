// The office headings of the Ohio county boards of elections' officials list. Each county types
// its own: the place stands before the office, after a dash, in brackets, or only in the hidden
// office code. A heading that names no place or no office of the app gives no office.
import { titleCasePlace } from './pdf-roster-helpers.ts';
import { words } from './types.ts';
import type { DirectoryUnit, DirectoryUnitKind } from './types.ts';

export type OhioOffice = {
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  /** The heading covers every seat of the body: no ward, district, at-large or term words. */
  readonly wholeBody: boolean;
  readonly defaultSelection: 'elected' | null;
};

/**
 * Why a heading gives no office: `non_local` a state, federal or party office; `appointed_staff` a
 * post that is not elected; `no_office` a board the app has no office for; `no_place` an office
 * whose place is not printed.
 */
export type OhioHeadingSkip = 'non_local' | 'appointed_staff' | 'no_office' | 'no_place';

type Place = { readonly name: string; readonly kind: DirectoryUnitKind | null };

const NON_LOCAL_RE =
  /\b(?:president\s+(?:and\s+vice\s+president|of\s+the\s+united\s+states)|u\.?\s*s\.?\s*senator|united\s+states\s+senator|representative\s+to\s+congress|u\.?\s*s\.?\s*(?:representative|senate)|house\s+of\s+representatives|governor|attorney\s+general|secretary\s+of\s+state|auditor\s+of\s+state|treasurer\s+of\s+state|state\s+senator|state\s+representative|supreme\s+court|court\s+of\s+appeals|st(?:ate)?\.?\s+(?:board|brd\.?|bd\.?)\s+of\s+ed(?:ucation)?|central\s+comm(?:ittee)?|state\s+central)\b|^(?:vice[\s-]+)?president$/iu;

const STAFF_RE =
  /\b(?:solicitor|administrator|city\s+manager|finance\s+director|director\s+of\s+finance|safety\s+director|service\s+director|planning\s+director|assistant\s+law\s+director|clerk\s+of\s+council|superintendent)\b/iu;

const NO_OFFICE_RE =
  /\b(?:educational\s+service\s+cent(?:er|re)|esc|governing\s+(?:board|brd\.?|bd\.?)|charter\s+(?:review\s+)?commission|clerk\s+of\s+(?:the\s+)?municipal\s+court|municipal\s+court\s+clerk)\b/iu;

const COUNTY_RE =
  /\bCOUNTY\s+(?:COMMISSIONERS?|AUDITOR|TREASURER|RECORDER|ENGINEER|CORONER|SHERIFF|EXECUTIVE|COUNCIL)\b|\b(?:PROSECUTING\s+ATTORNEY|CLERK\s+OF\s+(?:THE\s+)?COURTS?|COURT\s+OF\s+COMMON\s+PLEAS|PROBATE\s+(?:COURT|JUDGE)|JUVENILE\s+(?:COURT|JUDGE)|DOMESTIC\s+RELATIONS|JUDGE)\b|^(?:FOR\s+)?(?:COMMISSIONER|RECORDER|ENGINEER|CORONER|SHERIFF)$/iu;

const PUBLIC_AFFAIRS_RE =
  /(?:\bMEMBERS?,?\s+(?:OF\s+)?(?:THE\s+)?)?(?:\bBOARD\s+OF\s+)?(?:\bTRUSTEES?\s+OF\s+)?(?:THE\s+)?(?:\bBOARD\s+OF\s+)?\bPUBLIC\s+AFFAIRS\b(?:\s+(?:BOARD|TRUSTEES?|MEMBERS?))?/iu;
const SCHOOL_ROLE_RE =
  /(?:\bMEMBERS?,?\s+(?:OF\s+)?(?:THE\s+)?)?(?:\b(?:BOARD|BRD\.?|BD\.?)\s+OF\s+ED(?:UCATION\b|\b\.?)|\bSCH(?:OOL|\.)?\s+(?:BOARD|BRD\b\.?|BD\b\.?)(?!\s+OF\b))(?:\s+MEMBERS?\b)?/iu;
const SCHOOL_CLASS_RE =
  /\b(?:LSD|CSD|EVSD|JVSD|(?:LOCAL|CITY|EXEMPTED\s+VILLAGE|JOINT\s+VOCATIONAL)\s+(?:SCHOOLS?|SD)|SCHOOL\s+DISTRICT)\b/iu;
const TRUSTEE_RE =
  /(?:\bMEMBERS?,?\s+(?:OF\s+)?(?:THE\s+)?)?(?:\bBOARD\s+OF\s+)?(?:\bTOWNSHIP\s+)?\bTRUSTEES?\b/iu;
const OTHER_TRUSTEE_RE =
  /\b(?:LIBRARY|PARK|HOSPITAL|CEMETERY|FIRE|WATER|SEWER|SANITARY|CONSERVANCY|COLLEGE|UNIVERSITY)\b/iu;

type MunicipalRole = 'president' | 'council' | 'mayor' | 'fiscal' | 'clerk' | 'other';
const MUNICIPAL_ROLES: readonly (readonly [RegExp, MunicipalRole, string])[] = [
  [
    /\bPRESIDENT\s+OF\s+(?:THE\s+)?(?:(?:CITY|VILLAGE)\s+)?COUNCIL\b|\bCOUNCIL\s+PRESIDENT\b/iu,
    'president',
    'President of Council',
  ],
  [
    /(?:\bMEMBERS?,?\s+(?:OF\s+)?(?:THE\s+)?(?:(?:CITY|VILLAGE)\s+)?)?\bCOUNCIL(?:\s*-?\s*(?:MEMBERS?|PERSON|MAN|WOMAN)\b|\b)/iu,
    'council',
    'Council Member',
  ],
  [/\bMAYOR\b/iu, 'mayor', 'Mayor'],
  [/\bCLERK\s*(?:[-/&]|AND\b)?\s*TREASURER\b/iu, 'clerk', 'Clerk-Treasurer'],
  [/\b(?:TOWNSHIP\s+)?FISCAL\s+OFFICER\b/iu, 'fiscal', 'Fiscal Officer'],
  [
    /\b(?:CITY\s+)?LAW\s+DIRECTOR\b|\bDIRECTOR\s+OF\s+LAW\b|\bCITY\s+ATTORNEY\b/iu,
    'other',
    'Director of Law',
  ],
  [/\bCLERK\b/iu, 'clerk', 'Clerk'],
  [/\bTREASURER\b/iu, 'other', 'Treasurer'],
  [/\bAUDITOR\b/iu, 'other', 'Auditor'],
  [/\bMARSHAL\b/iu, 'other', 'Marshal'],
];

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};
const ORDINAL_SEAT_RE =
  /\(?\s*\b(\d{1,2}(?:ST|ND|RD|TH)|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH)\s+(WARD|DISTRICT)\b\s*\)?/iu;
const NAMED_SEAT_RE =
  /\(?\s*\b(WARD|SUB-?DISTRICT|DISTRICT)\s+(?:NO\.?\s*|#\s*)?(\d{1,2}|[A-Z]|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN)\b\s*\)?/iu;
const AT_LARGE_RE = /\(?\s*-?\s*\bAT[\s-]*LARGE\b(?:\s+\d{1,2}\b)?\s*\)?/iu;
/** `UTE 12-31-27`, `(UNEXPIRED TERM)`, `(TERM 2)` and the bare number in brackets some boards add. */
const TERM_WORDS_RE =
  /\(?\s*\b(?:UTE|UNEXPIRED(?:\s+TERM)?|(?:FULL|SHORT)\s+TERM)\b(?:\s+(?:ENDING|ENDS))?(?:\s+\d{1,2}[-/]\d{1,2}[-/]\d{2,4})?\s*\)?|\(\s*(?:TERM\s+)?\d{1,2}\s*\)/giu;
const APPOINTED_RE = /\(?\s*\bAPPOINTED(?:\s+POSITION)?\b\s*\)?/iu;

/** Short forms a county prints that fit one place or district of the county or next to it. */
const SHORT_FORMS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Lake: { MOL: 'Mentor-on-the-Lake' },
  Paulding: {
    ALSD: 'Antwerp Local School District',
    PEVSD: 'Paulding Exempted Village School District',
    WTLSD: 'Wayne Trace Local School District',
  },
  Preble: { BKVL: 'Brookville', 'C C': 'College Corner' },
};

/**
 * Places of headings that name none, by the hidden office code. The letters of each code fit one
 * place of its kind in the county; a code that is not here gives no place.
 */
const PLACE_BY_CODE: Readonly<Record<string, Readonly<Record<string, Place>>>> = {
  Brown: {
    '5ABVL': { name: 'Aberdeen', kind: 'village' },
    '5FVVL': { name: 'Fayetteville', kind: 'village' },
    '5GTVL': { name: 'Georgetown', kind: 'village' },
  },
  Logan: {
    '141WRD': { name: 'Bellefontaine', kind: 'city' },
    '142WRD': { name: 'Bellefontaine', kind: 'city' },
    '143WRD': { name: 'Bellefontaine', kind: 'city' },
    '144WRD': { name: 'Bellefontaine', kind: 'city' },
  },
  Union: {
    '4DBCY': { name: 'Dublin', kind: 'city' },
    '14DW02': { name: 'Dublin', kind: 'city' },
    '14DW03': { name: 'Dublin', kind: 'city' },
    '14DW04': { name: 'Dublin', kind: 'city' },
    '4MVCY': { name: 'Marysville', kind: 'city' },
    '14MW01': { name: 'Marysville', kind: 'city' },
    '14MW02': { name: 'Marysville', kind: 'city' },
    '14MW03': { name: 'Marysville', kind: 'city' },
    '14MW04': { name: 'Marysville', kind: 'city' },
    '5MSVL': { name: 'Magnetic Springs', kind: 'village' },
    '5MCVL': { name: 'Milford Center', kind: 'village' },
    '5PCVL': { name: 'Plain City', kind: 'village' },
    '5RWVL': { name: 'Richwood', kind: 'village' },
    '5UVCT': { name: 'Unionville Center', kind: 'village' },
    '6ALTW': { name: 'Allen Township', kind: 'township' },
    '6CBTW': { name: 'Claibourne Township', kind: 'township' },
    '6DBTW': { name: 'Darby Township', kind: 'township' },
    '6DVTW': { name: 'Dover Township', kind: 'township' },
    '6JMTW': { name: 'Jerome Township', kind: 'township' },
    '6JSTW': { name: 'Jackson Township', kind: 'township' },
    '6LBTW': { name: 'Leesburg Township', kind: 'township' },
    '6LITW': { name: 'Liberty Township', kind: 'township' },
    '6MCTW': { name: 'Millcreek Township', kind: 'township' },
    '6PRTW': { name: 'Paris Township', kind: 'township' },
    '6TYTW': { name: 'Taylor Township', kind: 'township' },
    '6UNTW': { name: 'Union Township', kind: 'township' },
    '6WATW': { name: 'Washington Township', kind: 'township' },
    '6YKTW': { name: 'York Township', kind: 'township' },
    '8BLLS': { name: 'Benjamin Logan Local School District', kind: 'school_district' },
    '8BVLS': { name: 'Buckeye Valley Local School District', kind: 'school_district' },
    '8DBCS': { name: 'Dublin City School District', kind: 'school_district' },
    '8FBLS': { name: 'Fairbanks Local School District', kind: 'school_district' },
    '8HLCS': { name: 'Hilliard City School District', kind: 'school_district' },
    '8JALS': { name: 'Jonathan Alder Local School District', kind: 'school_district' },
    '8MEVD': { name: 'Marysville Exempted Village School District', kind: 'school_district' },
    '8NULS': { name: 'North Union Local School District', kind: 'school_district' },
    '8TRLS': { name: 'Triad Local School District', kind: 'school_district' },
  },
};

/** The heading in one spelling: plain dashes and the misspellings and short words boards print. */
function plainHeading(raw: string): string {
  return words(raw)
    .replace(/[‐-―]/gu, '-')
    .replace(/\bCOUNCLL\b/giu, 'Council')
    .replace(/\bSUBDISRTICT\b/giu, 'Subdistrict')
    .replace(/\bTOWNSHP\b/giu, 'Township')
    .replace(/\bTW[NP]\b\.?/giu, 'Township')
    .replace(/\bVLG\b\.?/giu, 'Village')
    .replace(/\(\s*OVERLAP\b[^)]*\)/giu, ' ')
    .replace(/^FOR\s+/iu, '')
    .replace(/[\s.]+$/u, '')
    .trim();
}

function placeLabel(raw: string): string {
  return titleCasePlace(
    raw
      .replace(/\bHTS\b\.?/giu, 'Heights')
      .replace(/\bSPGS\b\.?/giu, 'Springs')
      .replace(/\bLSD\b/giu, 'Local School District')
      .replace(/\bCSD\b/giu, 'City School District')
      .replace(/\bEVSD\b/giu, 'Exempted Village School District')
      .replace(/\bJVSD\b/giu, 'Joint Vocational School District')
      .replace(/\bSD\b/giu, 'School District'),
  );
}

function trimmed(raw: string): string {
  return words(raw.replace(/[()]/gu, ' '))
    .replace(/^(?:[-:,;/.\s]|(?:FOR|OF|THE)\s)+/iu, '')
    .replace(/[-:,;/.\s]+$/u, '');
}

/** The one place text beside the office words; null when both sides or none name something. */
function placeText(heading: string, role: RegExp, county: string): string | null {
  const found = role.exec(heading);
  if (!found) return null;
  const ownCounty = new RegExp(`^${county}\\s+(?:COUNTY|CO\\.?)$`, 'iu');
  const parts = [heading.slice(0, found.index), heading.slice(found.index + found[0].length)]
    .map(trimmed)
    .filter((part) => part !== '' && !ownCounty.test(part));
  const named = parts.filter((part) => !/^(?:CITY|VILLAGE|TOWNSHIP)$/iu.test(part));
  if (named.length !== 1 || named[0] === undefined) return null;
  const text = SHORT_FORMS[county]?.[named[0].toUpperCase()] ?? named[0];
  return /^\p{L}[\p{L} .'&/-]{1,79}$/u.test(text) ? text : null;
}

const LEFT_OVER_RE =
  /\b(?:MEMBER|BOARD|BRD|COUNCIL|OFFICER|COMMISSION|DIRECTOR|COURT(?!\s+HOUSE\b)|JUDGE|CLERK|TREASURER|AUDITOR|COMMITTEE|DISTRICT|TRUSTEE|MAYOR|TERM)S?\b/iu;

/** A municipality or township of the text, with its kind when the heading prints one. */
function generalPlace(text: string | null): Place | null {
  if (text === null || LEFT_OVER_RE.test(text)) return null;
  if (/\bTOWNSHIP\b/iu.test(text)) {
    const name = trimmed(text.replace(/\bTOWNSHIP(?:\s+OF)?\b/giu, ' '));
    return name === '' ? null : { name: `${placeLabel(name)} Township`, kind: 'township' };
  }
  const village = /^VILLAGE\s+OF\s+(.+)$|^(.+?)\s+VILLAGE$/iu.exec(text);
  const villageName = village?.[1] ?? village?.[2];
  if (villageName) return { name: placeLabel(villageName), kind: 'village' };
  const city = /^CITY\s+OF\s+(.+)$/iu.exec(text)?.[1];
  if (city) return { name: placeLabel(city), kind: 'city' };
  // `Belpre City` keeps the word: several villages have it in their own name.
  return { name: placeLabel(text), kind: /\sCITY$/iu.test(text) ? 'city' : null };
}

function seatNumber(raw: string): string {
  const word = NUMBER_WORDS[raw.toLowerCase()];
  if (word !== undefined) return String(word);
  const digits = /^\d+/u.exec(raw)?.[0];
  return digits === undefined ? raw.toUpperCase() : String(Number(digits));
}

/** The ward, district or at-large words of a heading, and the heading without them. */
function takeSeat(heading: string): { readonly seat: string | null; readonly rest: string } {
  const ordinal = ORDINAL_SEAT_RE.exec(heading);
  if (ordinal?.[1] && ordinal[2]) {
    return {
      seat: `${titleCasePlace(ordinal[2])} ${seatNumber(ordinal[1])}`,
      rest: heading.replace(ORDINAL_SEAT_RE, ' '),
    };
  }
  const named = NAMED_SEAT_RE.exec(heading);
  if (named?.[1] && named[2]) {
    return {
      seat: `${titleCasePlace(named[1])} ${seatNumber(named[2])}`,
      rest: heading.replace(NAMED_SEAT_RE, ' '),
    };
  }
  return AT_LARGE_RE.test(heading)
    ? { seat: 'At Large', rest: heading.replace(AT_LARGE_RE, ' ') }
    : { seat: null, rest: heading };
}

/** The office a heading names, or why it names none; null for a heading of no known form. */
export function classifyOhioOfficeHeading(
  rawTitle: string,
  countyName: string,
  officeCode: string | null = null,
): OhioOffice | OhioHeadingSkip | null {
  const heading = plainHeading(rawTitle);
  if (heading === '') return null;
  if (NON_LOCAL_RE.test(heading)) return 'non_local';
  if (NO_OFFICE_RE.test(heading)) return 'no_office';
  if (STAFF_RE.test(heading)) return 'appointed_staff';

  const county = `${countyName} County`;
  const unitOf = (place: Place): DirectoryUnit => ({ state: 'OH', ...place, county });
  const appointed = APPOINTED_RE.test(heading);
  const withoutTerm = heading.replace(APPOINTED_RE, ' ').replace(TERM_WORDS_RE, ' ');
  const { seat, rest } = takeSeat(withoutTerm);
  const byCode = PLACE_BY_CODE[countyName]?.[officeCode ?? ''] ?? null;
  const wholeBody = seat === null && !TERM_WORDS_RE.test(heading);
  TERM_WORDS_RE.lastIndex = 0;

  if (PUBLIC_AFFAIRS_RE.test(rest)) {
    const place = generalPlace(placeText(rest, PUBLIC_AFFAIRS_RE, countyName));
    if (place === null) return 'no_place';
    return {
      unit: unitOf({ ...place, kind: place.kind ?? 'village' }),
      officeTitle: 'Member, Board of Trustees of Public Affairs',
      bodyName: 'Board of Trustees of Public Affairs',
      seat: null,
      wholeBody: false,
      defaultSelection: 'elected',
    };
  }

  if (SCHOOL_ROLE_RE.test(rest) || SCHOOL_CLASS_RE.test(rest)) {
    if (/\bTREASURER\b/iu.test(rest)) return 'appointed_staff';
    const printed = SCHOOL_ROLE_RE.test(rest)
      ? placeText(rest, SCHOOL_ROLE_RE, countyName)
      : placeText(`${rest} `, /$/u, countyName);
    const text = printed ?? (byCode?.kind === 'school_district' ? byCode.name : null);
    if (text === null) return 'no_place';
    return {
      unit: unitOf({ name: placeLabel(text), kind: 'school_district' }),
      officeTitle: 'Member, Board of Education',
      bodyName: 'Board of Education',
      seat: seat === 'At Large' ? null : seat,
      wholeBody,
      defaultSelection: 'elected',
    };
  }

  // A code that starts with 0 is one of a federal, state or county office.
  const countyPost = /^(?:AUDITOR|TREASURER)$/iu.test(heading) && /^0/u.test(officeCode ?? '');
  if (COUNTY_RE.test(withoutTerm) || countyPost) {
    const title = titleCasePlace(trimmed(withoutTerm.replace(/[()]/gu, ' ')));
    const isCommissioner = /commissioner/iu.test(title);
    return {
      unit: { state: 'OH', name: county, kind: 'county', county: null },
      officeTitle: isCommissioner ? 'County Commissioner' : title,
      bodyName: isCommissioner ? 'Board of County Commissioners' : null,
      seat: null,
      wholeBody: wholeBody && isCommissioner,
      defaultSelection: 'elected',
    };
  }

  if (TRUSTEE_RE.test(rest) && (/\bTOWNSHIP\b/iu.test(rest) || !OTHER_TRUSTEE_RE.test(rest))) {
    const place = generalPlace(placeText(rest, TRUSTEE_RE, countyName)) ?? byCode;
    if (place === null) return 'no_place';
    if (place.kind !== null && place.kind !== 'township') return null;
    const name = place.kind === null ? `${place.name} Township` : place.name;
    return {
      unit: unitOf({ name, kind: 'township' }),
      officeTitle: 'Township Trustee',
      bodyName: 'Board of Township Trustees',
      seat: null,
      wholeBody,
      defaultSelection: 'elected',
    };
  }

  for (const [pattern, role, roleTitle] of MUNICIPAL_ROLES) {
    if (!pattern.test(rest)) continue;
    // A clerk's or fiscal officer's post can be one the council fills; those are not elected.
    if (appointed && (role === 'clerk' || role === 'fiscal')) return 'appointed_staff';
    const place = generalPlace(placeText(rest, pattern, countyName)) ?? byCode;
    const townshipPost = /\bTOWNSHIP\s+FISCAL\s+OFFICER\b/iu.test(rest);
    if (place === null || place.kind === 'school_district') return 'no_place';
    if (townshipPost && place.kind !== null && place.kind !== 'township') return 'no_place';
    const kind = townshipPost ? 'township' : place.kind;
    if (kind === 'township') {
      if (role !== 'fiscal') return null;
      const name = place.kind === 'township' ? place.name : `${place.name} Township`;
      return {
        unit: unitOf({ name, kind }),
        officeTitle: 'Township Fiscal Officer',
        bodyName: null,
        seat: null,
        wholeBody: false,
        defaultSelection: 'elected',
      };
    }
    const label = kind === 'village' ? 'Village ' : kind === 'city' ? 'City ' : '';
    const isCouncil = role === 'council';
    return {
      // Villages and townships have fiscal officers. Without the word either can be meant, so the
      // kind stays open and only a name that fits one place of the county is used.
      unit: unitOf({ name: place.name, kind: kind ?? (role === 'fiscal' ? null : 'city') }),
      officeTitle: isCouncil ? `${label}Council Member` : roleTitle,
      bodyName: isCouncil ? `${label}Council` : null,
      seat: isCouncil ? seat : null,
      wholeBody: isCouncil && wholeBody,
      defaultSelection:
        role === 'clerk' || role === 'fiscal' || roleTitle === 'Director of Law' ? null : 'elected',
    };
  }

  const district =
    /^(.*?\b(?:PARK|LIBRARY|FIRE|WATER|SEWER|SANITARY|CONSERVANCY|HOSPITAL)\s+DISTRICT)\b(.*)$/iu.exec(
      withoutTerm,
    );
  if (district?.[1]) {
    const post = trimmed(district[2] ?? '');
    return {
      unit: unitOf({ name: placeLabel(trimmed(district[1])), kind: 'special_district' }),
      officeTitle: post === '' ? 'Board Member' : titleCasePlace(post),
      bodyName: 'Board of Trustees',
      seat: null,
      wholeBody: false,
      defaultSelection: null,
    };
  }
  return null;
}
