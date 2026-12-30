// Texas sitting municipal elected officials (Mayors, Mayors Pro Tem, Council Members, Aldermen,
// City Commissioners, and City Representatives), explicit vacancy signals ("Position Vacant"), and
// city-level metadata (official website, council meeting schedule, and form of government) across
// Texas cities, towns, and villages from the cookie-free Texas Municipal League City Profile pages:
//   https://members.tml.org/Online/Directories/TML_Directory_Profile_Display.aspx?ID=<id>
//
// Why profile-by-ID instead of the legacy search page:
//   The legacy ASP.NET WebForms search endpoint (`TML-Directory-Officials.aspx`) requires a
//   session cookie across postbacks and returned 0 rows in CI when cookies were dropped. Individual
//   numeric city profile pages open directly via plain GET without a session or cookie.
//
// Privacy and data-quality safeguards:
//   1. Every profile page is streamed strictly in memory (`transientStream: true`); street
//      addresses, personal/office phone numbers, emails, and inline photos are never retained, and
//      every output row passes `cleanRows`.
//   2. TML prints no date and no term end (roughly 1 in 5 names can lag city pages). Every row
//      keeps `asOf: null` with `readOn` set to the read day, and `TX_TML_PROVENANCE` /
//      `txTmlFallback` ensure certified election results and official city pages always outrank
//      TML while TML fills empty seats cleanly (`fillEmptyOnly`).
//   3. Mayor Pro Tem / Deputy Mayor Pro Tem / Vice Mayor rows are classified strictly as council
//      members (never a second mayor and never an extra seat). Any city printing two distinct
//      people titled Mayor is held so no city ever shows two mayors.
//   4. "Position Vacant" rows are emitted as explicit vacancy signals (`TmlVacancySignal` plus
//      `holder: null` office rows), never as person names.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_TML_KNOWN_PROFILE_IDS,
  TX_TML_PROFILE_BASE_URL,
  txTmlProfileUrl,
} from './tx-tml-profile-ids.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
  FetchFailure,
} from './types.ts';

export {
  TX_TML_KNOWN_PROFILE_IDS,
  TX_TML_PROFILE_BASE_URL,
  TX_TML_PROFILE_DISCOVERY_MAX_ID,
  txTmlProfileUrl,
} from './tx-tml-profile-ids.ts';

export const SOURCE_IDS = ['tx-tml-municipal-officials'] as const;

/** Canonical cookie-free TML city profile endpoint. */
export const TX_TML_URL = TX_TML_PROFILE_BASE_URL;

/** Minimum expected active Texas cities on a full catalog read before triggering anomaly hold. */
export const TX_TML_MIN_EXPECTED_CITIES = 1150;

/** Maximum tolerated fraction of cities changing in a single daily/weekly diff before holding. */
export const TX_TML_MAX_DAILY_CHANGE_RATIO = 0.03;

/**
 * Provenance flags for the undated TML league directory:
 * TML prints no date or term length and ~18% of names can lag city websites, so TML must act
 * strictly as a fill-empty-only league fallback behind certified results and city official pages.
 */
export const TX_TML_PROVENANCE = Object.freeze({
  undated: true,
  fillEmptyOnly: true,
  leagueFallback: true,
  estimatedStaleRate: 0.18,
});

export const TX_TML_MUNICIPAL: DirectorySource = {
  key: 'tx-tml-municipal-officials',
  state: 'TX',
  name: 'Texas Municipal League City Profiles Directory',
  publisher: 'Texas Municipal League',
  url: TX_TML_PROFILE_BASE_URL,
  hosts: ['members.tml.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.tml.org/124/Privacy-Policy',
    sentence:
      'Public municipal city profile pages open without sign-in or session cookies; robots.txt allows /Online/Directories and only municipality metadata, elected titles, vacancy notices, and official names are retained.',
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'selection',
    'formOfGovernment',
    'meetingSchedule',
    'unitSite',
  ],
  notes:
    'Reads cookie-free Texas Municipal League city profile pages by numeric ID across active Texas municipalities (1,223 verified IDs plus optional 1..2000 discovery). Extracts elected Mayor and Council/Alderman/Commissioner rows with seat labels, explicit Position Vacant signals, and city-level website/meeting-schedule/government-type metadata while stripping all staff rows and contact PII in memory. Undated league fallback: fill-empty-only behind certified results and city official pages.',
};

// Some large-city profiles embed inline base64 headshots (>500 KB); allow up to 4 MB in memory.
const MAX_PROFILE_BYTES = 4_000_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 500;
const IsoDateSchema = z.iso.date();

const VACANT_NAME_RE =
  /^(?:position\s+vacant|vacant(?:\s+(?:position|seat|office))?|seat\s+vacant|unfilled(?:\s+(?:position|seat))?|open\s+seat)$/iu;

const NON_INCUMBENT_RE =
  /\b(?:vacan\w*|unfilled|open\s+seat|open|tbd|tba|pending|none|n\/a|unknown|to\s+be\s+(?:determined|announced|filled)|position\s+vacant|seat\s+vacant|utility\s+board|no\s+incumbent|retired|former|resigned|deceased)\b/iu;

const APPOINTED_BOARD_OR_OFFICE_RE =
  /\b(?:p\s*&\s*z|pzc|planning(?:\s+and\s+zoning)?|zoning|housing|parks?(?:\s+and\s+recreation)?|economic\s+development|edc\b|utility\s+board|water\s+(?:board|district|supply)|police|fire|civil\s+service|county|ethics|board\s+of\s+adjustment|chief\s+of\s+staff|mayor'?s\s+office|assistant\s+to\s+the\s+mayor|legislative(?:\s+policy)?\s+committee|committee\s+member)\b/iu;

const STAFF_OR_APPOINTED_TITLE_RE =
  /\b(?:city\s+manager|assistant\s+city\s+manager|deputy\s+city\s+manager|city\s+administrator|assistant\s+administrator|city\s+secretary|deputy\s+city\s+secretary|assistant\s+city\s+secretary|city\s+clerk|deputy\s+clerk|city\s+attorney|assistant\s+city\s+attorney|city\s+prosecutor|police\s+chief|chief\s+of\s+police|fire\s+chief|fire\s+marshal|finance\s+director|chief\s+financial\s+officer|cfo|public\s+works|municipal\s+(?:court\s+)?judge|associate\s+judge|presiding\s+judge|court\s+clerk|court\s+administrator|human\s+resources|hr\s+(?:director|generalist)|planning\s+(?:and\s+zoning\s+)?(?:director|commissioner|member)|zoning\s+commissioner|economic\s+development|parks\s+(?:and\s+recreation\s+)?director|library\s+director|city\s+engineer|building\s+official|building\s+inspector|code\s+enforcement|utility\s+(?:board|director|manager)|water(?:works)?\s+(?:board|director|superintendent)|tax\s+assessor|city\s+marshal|city\s+treasurer|city\s+controller|city\s+auditor|emergency\s+management|communications\s+director|it\s+director|information\s+technology|chief\s+of\s+staff|director|manager|administrator|secretary|attorney|counsel|police|sheriff|constable|firefighter|engineer|inspector|coordinator|superintendent|supervisor|foreman|generalist|analyst|specialist|technician|planner|staff|employee|assistant\s+to\s+the\s+mayor|mayor'?s\s+office|administrative\s+assistant)\b/iu;

const NON_MUNICIPAL_ORG_RE =
  /\b(?:utility\s+board|water\s+(?:district|supply|authority)|municipal\s+utility\s+district|mud\b|independent\s+school\s+district|\bisd\b|county\s+of\b|regional\s+council|council\s+of\s+governments|economic\s+development\s+corp|housing\s+authority|hospital\s+district)\b/iu;

const WORD_NUMBERS: Readonly<Record<string, string>> = Object.freeze({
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
});

const SEAT_RE =
  /\b(At[- ]Large(?:\s+(?:Place|Position|Pos\.?|Seat)\s+[0-9A-Za-z]+|\s+[A-Za-z0-9])?|Place\s+(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|[0-9A-Za-z]+)|Dist(?:rict)?\.?\s+(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|[0-9A-Za-z]+)|Ward\s+(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|[0-9A-Za-z]+)|Pos(?:ition)?\.?\s+(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|[0-9A-Za-z]+)|Seat\s+(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|[0-9A-Za-z]+)|Precinct\s+(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|[0-9A-Za-z]+))\b/iu;

const EXCLUDED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'tml.org',
  'www.tml.org',
  'members.tml.org',
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'fb.com',
  'twitter.com',
  'www.twitter.com',
  'x.com',
  'www.x.com',
  'instagram.com',
  'www.instagram.com',
  'youtube.com',
  'www.youtube.com',
  'linkedin.com',
  'www.linkedin.com',
  'wikipedia.org',
  'en.wikipedia.org',
  'texas.gov',
  'www.texas.gov',
  'google.com',
  'www.google.com',
]);

const PROFESSIONAL_CREDENTIAL_RE =
  /,\s*(?:CFRE|CPA|CPM|MPA|MBA|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|P\.?E\.?|R\.?N\.?|D\.?D\.?S\.?|D\.?V\.?M\.?|TRMC|CGFO|AICP|CEcD|SHRM-CP|PHR|PSHRA-SCP|CPFO|CGCIO|CMO|CPM|PMP|AIA|L\.?P\.?C\.?)$/iu;

const WEEKDAY_ABBREV_MAP: Readonly<Record<string, string>> = Object.freeze({
  m: 'Monday',
  mon: 'Monday',
  monday: 'Monday',
  tu: 'Tuesday',
  tue: 'Tuesday',
  tues: 'Tuesday',
  tuesday: 'Tuesday',
  w: 'Wednesday',
  wed: 'Wednesday',
  weds: 'Wednesday',
  wednesday: 'Wednesday',
  th: 'Thursday',
  thu: 'Thursday',
  thur: 'Thursday',
  thurs: 'Thursday',
  thursday: 'Thursday',
  f: 'Friday',
  fri: 'Friday',
  friday: 'Friday',
  sa: 'Saturday',
  sat: 'Saturday',
  saturday: 'Saturday',
  su: 'Sunday',
  sun: 'Sunday',
  sunday: 'Sunday',
});

const ORDINAL_MAP: Readonly<Record<string, string>> = Object.freeze({
  '1': '1st',
  '2': '2nd',
  '3': '3rd',
  '4': '4th',
  '5': '5th',
});

export type ClassifiedTmlTitle = {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly role: string | null;
};

export type TmlVacancySignal = {
  readonly directory: string;
  readonly profileId: number;
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly role: string | null;
  readonly reason: 'position_vacant';
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
};

export type TmlCityMetadata = {
  readonly profileId: number;
  readonly unit: DirectoryUnit;
  readonly unitSite: string | null;
  readonly meetingSchedule: string | null;
  readonly formOfGovernment: string | null;
};

export type ParsedTmlProfile =
  | {
      readonly kind: 'empty';
      readonly profileId: number;
      readonly sourceUrl: string;
    }
  | {
      readonly kind: 'ok';
      readonly profileId: number;
      readonly sourceUrl: string;
      readonly metadata: TmlCityMetadata;
      readonly rows: readonly DirectoryRow[];
      readonly vacancies: readonly TmlVacancySignal[];
      readonly skippedStaff: number;
      readonly heldMultiMayor: boolean;
      readonly unread: readonly string[];
    };

export type TmlDirectoryRead = DirectoryRead & {
  /** True because TML prints no date or term; callers should fill empty seats only. */
  readonly undated?: true;
  readonly fillEmptyOnly?: true;
  readonly leagueFallback?: true;
  readonly citiesRead?: number;
  readonly skippedEmptyProfiles?: number;
  readonly vacancies?: readonly TmlVacancySignal[];
  readonly heldMultiMayorCities?: readonly string[];
  readonly activeProfileIds?: readonly number[];
  readonly preservedLastGood?: boolean;
  readonly anomalyReason?: string;
};

function normalizeSeatLabel(rawSeat: string): string {
  let seat = words(rawSeat)
    .replace(/\bAt[- ]Large\b/iu, 'At-Large')
    .replace(/\bDist\.?\s+/iu, 'District ')
    .replace(/\bPos\.?\s+/iu, 'Position ');
  seat = seat.replace(
    /\b(One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)\b/giu,
    (match) => WORD_NUMBERS[match.toLowerCase()] ?? match,
  );
  return seat;
}

/**
 * Classifies a TML profile official title. Returns normalized elected office metadata for elected
 * municipal offices (Mayor, Mayor Pro Tem, Deputy Mayor Pro Tem, Vice Mayor, Council Member,
 * Alderman, City Commissioner, City Representative), or null for appointed/staff titles.
 *
 * Mayor Pro Tem, Deputy Mayor Pro Tem, and Vice Mayor always map to `Council Member` with `role`
 * set (never `Mayor`) so no city can emit a second mayor or an extra council seat.
 */
export function classifyTmlTitle(rawTitle: string): ClassifiedTmlTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title)) return null;
  if (NON_INCUMBENT_RE.test(title) || APPOINTED_BOARD_OR_OFFICE_RE.test(title)) return null;

  // For compound titles like "Alderman, Place 5 / Treasurer", inspect the primary elected segment
  // before the slash so secondary duties on tiny boards do not trigger staff rejection.
  const primaryTitle = words(title.split('/')[0] ?? title);
  const seatMatch = SEAT_RE.exec(primaryTitle) ?? SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? normalizeSeatLabel(seatMatch[1]) : null;

  if (/\bDeputy\s+Mayor\s+Pro[- ]?Tem\b/iu.test(primaryTitle)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: 'Deputy Mayor Pro Tem',
    };
  }

  if (/\bMayor\s+Pro[- ]?Tem\b/iu.test(primaryTitle)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: 'Mayor Pro Tem',
    };
  }

  if (/\bVice[- ]?Mayor\b/iu.test(primaryTitle)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: 'Vice Mayor',
    };
  }

  if (
    /^(?:City\s+|Town\s+|Village\s+)?Mayor(?:\s*[,/-]\s*(?:At[- ]Large|Place\s+\S+))?$/iu.test(
      primaryTitle,
    )
  ) {
    return {
      officeTitle: 'Mayor',
      bodyName: 'City Council',
      seat: null,
      role: null,
    };
  }

  if (
    /^(?:(?:City|Town|Village)\s+)?(?:Council\s*Mem?e?ber|Councilmember|Councilperson|Councilman|Councilwoman|Council\s+Place|City\s+Council(?:\s+Mem?e?ber)?|Town\s+Council(?:\s+Mem?e?ber)?|Village\s+Council(?:\s+Mem?e?ber)?)\b/iu.test(
      primaryTitle,
    )
  ) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: null,
    };
  }

  if (/^(?:(?:City|Town|Village)\s+)?(?:Alderman|Alderwoman|Alderperson)\b/iu.test(primaryTitle)) {
    return {
      officeTitle: 'Alderman',
      bodyName: 'Board of Aldermen',
      seat,
      role: null,
    };
  }

  if (STAFF_OR_APPOINTED_TITLE_RE.test(primaryTitle)) return null;

  if (/^(?:(?:City|Town)\s+)?Commissioner\b/iu.test(primaryTitle)) {
    return {
      officeTitle: 'Commissioner',
      bodyName: 'City Commission',
      seat,
      role: null,
    };
  }

  if (/^(?:City\s+)?Representative\b/iu.test(primaryTitle)) {
    return {
      officeTitle: 'City Representative',
      bodyName: 'City Council',
      seat,
      role: null,
    };
  }

  return null;
}

/** Normalizes a TML municipality label into unit name and kind, rejecting non-municipal bodies. */
export function normalizeTmlCity(rawCity: string): {
  readonly name: string;
  readonly kind: Extract<DirectoryUnitKind, 'city' | 'town' | 'village'>;
} | null {
  let text = words(rawCity)
    .replace(/,\s*(?:TX|Texas)(?:\s+\d{5}(?:-\d{4})?)?$/iu, '')
    .trim();
  if (text === '' || looksPersonal(text) || /\d|@/u.test(text) || NON_MUNICIPAL_ORG_RE.test(text)) {
    return null;
  }

  let kind: Extract<DirectoryUnitKind, 'city' | 'town' | 'village'> = 'city';
  const prefixMatch = /^(City|Town|Village)\s+of\s+(.+)$/iu.exec(text);
  if (prefixMatch?.[1] && prefixMatch[2]) {
    kind = prefixMatch[1].toLowerCase() as Extract<DirectoryUnitKind, 'city' | 'town' | 'village'>;
    text = words(prefixMatch[2]);
  } else {
    const suffixMatch = /^(.+?),\s*(City|Town|Village)\s+of$/iu.exec(text);
    if (suffixMatch?.[1] && suffixMatch[2]) {
      kind = suffixMatch[2].toLowerCase() as Extract<
        DirectoryUnitKind,
        'city' | 'town' | 'village'
      >;
      text = words(suffixMatch[1]);
    } else {
      const trailingKind = /^(.+?)\s+(City|Town|Village)$/iu.exec(text);
      if (
        trailingKind?.[1] &&
        trailingKind[2] &&
        !/^(?:Bay|Big|Bridge|Center|Copperas|Garden|Iowa|Junction|League|Lumber|Missouri|Morgan|New|Oil|Port|Prairie|Rio|River|Royse|Star|Sun|Temple|Texas|Trophy|Universal|Waskom|West|White|Wood)$/iu.test(
          trailingKind[1],
        )
      ) {
        const suffixKind = trailingKind[2].toLowerCase();
        if (suffixKind === 'town' || suffixKind === 'village') {
          kind = suffixKind;
          text = words(trailingKind[1]);
        }
      }
    }
  }

  if (text === '' || !/^[\p{L}][\p{L}.'’& -]{0,80}$/u.test(text)) return null;
  return { name: text, kind };
}

/**
 * Normalizes a TML `Council Date` shorthand string (e.g. `(2 & 4 TU 7 P.M.)`, `(3 M 6:30 P.M.)`,
 * `(ALT TU 9 A.M.)`, `(TU 2 P.M. & W 9 A.M.)`) into a human-readable meeting schedule compatible
 * with `meetingClassesOf`.
 */
export function normalizeTmlMeetingSchedule(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let text = words(raw).replace(/^\((.+)\)$/u, '$1');
  text = words(text);
  if (text === '' || /^(?:none|n\/a|unknown|varies|call|as\s+needed)$/iu.test(text)) return null;
  if (looksPersonal(text)) return null;

  // Normalize A.M. / P.M. and bare hour times (e.g., "7 P.M." -> "7:00 PM", leaving "6:30 PM" intact).
  text = text
    .replace(/\b(\d{1,2}):(\d{2})\s*([AP])\.?\s*M\.?(?![A-Za-z])/giu, '$1:$2 $3M')
    .replace(/(?<![:\d])(\d{1,2})\s*([AP])\.?\s*M\.?(?![A-Za-z])/giu, '$1:00 $2M')
    .replace(/\b([AP])M\b/giu, (m) => m.toUpperCase());

  // Expand "ALT" -> "Alternate" and "EA" -> "Each".
  text = text.replace(/\bALT\.?\b/giu, 'Alternate');

  // Expand weekday tokens when standalone or immediately before a time/separator/end.
  text = text.replace(
    /\b(M|MON|TU|TUE|TUES|W|WED|WEDS|TH|THU|THUR|THURS|F|FRI|SA|SAT|SU|SUN)\.?(?=\s|$|[;,&])/giu,
    (token, code: string) => WEEKDAY_ABBREV_MAP[code.toLowerCase()] ?? token,
  );

  // Convert bare recurrence ordinals preceding a weekday (e.g. "2 & 4 Tuesday" -> "2nd & 4th Tuesday").
  text = text.replace(
    /\b([1-5])(?=\s*(?:&|,|\/|\band\b|\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b))/giu,
    (digit) => ORDINAL_MAP[digit] ?? digit,
  );

  text = words(text);
  if (text === '' || text.length > 160 || looksPersonal(text)) return null;
  return text;
}

/** Normalizes a TML `Government Type` label (Home Rule, General Law Type A/B/C, Special Law). */
export function normalizeTmlGovernmentType(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = words(raw);
  if (text === '' || looksPersonal(text) || text.length > 80) return null;
  if (/^Home\s+Rule$/iu.test(text)) return 'Home Rule';
  const genLaw = /^General\s+Law(?:\s*,?\s*Type\s*([ABC]))?$/iu.exec(text);
  if (genLaw) {
    return genLaw[1] ? `General Law Type ${genLaw[1].toUpperCase()}` : 'General Law';
  }
  if (/^Special\s+(?:Law|Charter)$/iu.test(text)) return text;
  if (/^[A-Za-z][A-Za-z -]{2,50}$/u.test(text)) return text;
  return null;
}

function normalizeTmlWebsite(rawText: string, rawHref: string): string | null {
  const candidates: string[] = [];
  const text = words(rawText);
  const href = words(rawHref);
  if (text !== '') candidates.push(text);
  if (href !== '' && !/^https?:\/\/?$/iu.test(href)) candidates.push(href);

  for (const candidate of candidates) {
    const safe = officialUrl(candidate);
    if (safe === null) continue;
    try {
      const parsed = new URL(safe);
      if (EXCLUDED_SITE_HOSTS.has(parsed.hostname.toLowerCase())) continue;
      return parsed.toString();
    } catch {
      continue;
    }
  }
  return null;
}

function normalizeTmlCounty(rawCounty: string | null | undefined): string | null {
  if (rawCounty === null || rawCounty === undefined) return null;
  const text = words(rawCounty).replace(/\s+County$/iu, '');
  if (text === '' || looksPersonal(text)) return null;
  // Multi-county municipalities (e.g. "Denton, Tarrant") must omit `county` so unit matching does
  // not fail single-county filtering.
  if (text.includes(',') || /\band\b/iu.test(text)) return null;
  return /^[\p{L}][\p{L}.' -]{1,35}$/u.test(text) ? text : null;
}

function cleanTmlName(rawName: string): string | null {
  let cleaned = words(rawName)
    .replace(
      /^(?:Hon\.?|Honorable|Mayor|Councilmember|Council\s+Member|Alderman|Alderperson|Commissioner|Dr\.?|Rev\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu,
      '',
    )
    .replace(/\s+,/gu, ',')
    .replace(/,\s*$/u, '')
    .trim();

  // Strip trailing professional designations (e.g. ", CFRE", ", CPA", ", PhD") while keeping
  // generational suffixes (", Jr.", ", Sr.", ", II", ", III").
  while (PROFESSIONAL_CREDENTIAL_RE.test(cleaned)) {
    cleaned = cleaned.replace(PROFESSIONAL_CREDENTIAL_RE, '').trim();
  }

  if (cleaned === '' || looksPersonal(cleaned) || /\d|@/u.test(cleaned)) return null;
  if (NON_INCUMBENT_RE.test(cleaned)) return null;

  const commaParts = cleaned.split(',').map((p) => words(p));
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaParts[1])
  ) {
    cleaned = `${commaParts[1]} ${commaParts[0]}`;
  }

  return cleaned;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function unitDisplayLabel(unit: DirectoryUnit): string {
  const prefix = unit.kind === 'town' ? 'Town' : unit.kind === 'village' ? 'Village' : 'City';
  return `${prefix} of ${unit.name}`;
}

function isElementNode(node: unknown): node is { readonly name: string } {
  return (
    typeof node === 'object' &&
    node !== null &&
    'name' in node &&
    typeof (node as { readonly name?: unknown }).name === 'string'
  );
}

function extractLabeledField(containerHtml: string, labelPattern: RegExp): string | null {
  const $ = load(`<div>${containerHtml}</div>`);
  for (const el of $('strong, span, b').toArray()) {
    const label = words($(el).text()).replace(/:\s*$/u, '');
    if (!labelPattern.test(label)) continue;
    // Collect sibling text immediately after the label up to the next <br>, </p>, or block tag.
    let raw = '';
    let node = el.nextSibling;
    while (node !== null) {
      if (isElementNode(node) && /^(?:br|p|div|h[1-6]|strong|b)$/iu.test(node.name)) break;
      raw += $(node).text();
      node = node.nextSibling;
    }
    const cleaned = words(raw).replace(/^:\s*/u, '');
    if (cleaned !== '') return cleaned;
  }
  return null;
}

/**
 * Parses one cookie-free Texas Municipal League city profile page
 * (`TML_Directory_Profile_Display.aspx?ID=<id>`).
 *
 * Strips all staff rows, street addresses, emails, phone numbers, and inline images strictly in
 * memory. Enforces the Mayor Pro Tem council-member rule, the two-mayor hold guard, and explicit
 * Position Vacant vacancy signals.
 */
export function parseTmlProfilePage(
  html: string,
  opts: {
    readonly profileId: number;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): ParsedTmlProfile {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { kind: 'empty', profileId: opts.profileId, sourceUrl: opts.sourceUrl };
  }

  const $ = load(html);
  const snapshotContainer = $('#ste_container_ciOrgProfileSnapshotIQA');
  const snapshotScope = snapshotContainer.length > 0 ? snapshotContainer : $(':root');
  const profileSection = snapshotScope.find('section').first();
  const headerH1 =
    profileSection.find('header.profile-header h1, h1').first().text() ||
    snapshotScope.find('header.profile-header h1').first().text();
  const rawCityHeading = words(headerH1);

  if (rawCityHeading === '') {
    return { kind: 'empty', profileId: opts.profileId, sourceUrl: opts.sourceUrl };
  }

  const normalizedCity = normalizeTmlCity(rawCityHeading);
  if (normalizedCity === null) {
    return { kind: 'empty', profileId: opts.profileId, sourceUrl: opts.sourceUrl };
  }

  const sectionHtml = profileSection.html() ?? snapshotScope.html() ?? '';
  const rawCounty = extractLabeledField(sectionHtml, /^County$/iu);
  const county = normalizeTmlCounty(rawCounty);

  const unit: DirectoryUnit = {
    state: 'TX',
    name: normalizedCity.name,
    kind: normalizedCity.kind,
    county,
  };

  // Extract city-level website URL (TML often puts dummy `href="http://"` and the real URL in text).
  let unitSite: string | null = null;
  for (const el of profileSection.find('strong, b').toArray()) {
    const label = words($(el).text()).replace(/:\s*$/u, '');
    if (!/^Website$/iu.test(label)) continue;
    let node = el.nextSibling;
    while (node !== null) {
      if (isElementNode(node) && /^(?:br|p|div)$/iu.test(node.name)) break;
      if (isElementNode(node) && node.name.toLowerCase() === 'a') {
        unitSite = normalizeTmlWebsite($(node).text(), $(node).attr('href') ?? '');
        break;
      }
      const siblingText = words($(node).text());
      if (siblingText !== '') {
        unitSite = normalizeTmlWebsite(siblingText, '');
        if (unitSite !== null) break;
      }
      node = node.nextSibling;
    }
    if (unitSite !== null) break;
  }

  const formOfGovernment = normalizeTmlGovernmentType(
    extractLabeledField(sectionHtml, /^Government\s+Type$/iu),
  );
  const meetingSchedule = normalizeTmlMeetingSchedule(
    extractLabeledField(sectionHtml, /^Council\s+Date$/iu),
  );

  const metadata: TmlCityMetadata = {
    profileId: opts.profileId,
    unit,
    unitSite,
    meetingSchedule,
    formOfGovernment,
  };

  const rows: DirectoryRow[] = [];
  const vacancies: TmlVacancySignal[] = [];
  const unread: string[] = [];
  let skippedStaff = 0;

  // Emit one unit-level metadata row when website, meeting schedule, or form of government is stated.
  if (unitSite !== null || meetingSchedule !== null || formOfGovernment !== null) {
    const metaQuoteParts = [unitDisplayLabel(unit)];
    if (formOfGovernment !== null) metaQuoteParts.push(`Government Type: ${formOfGovernment}`);
    if (meetingSchedule !== null) metaQuoteParts.push(`Council Date: ${meetingSchedule}`);
    if (unitSite !== null) metaQuoteParts.push(`Website: ${unitSite}`);
    rows.push(
      directoryRow({
        directory: TX_TML_MUNICIPAL.key,
        unit,
        formOfGovernment,
        meetingSchedule,
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote: metaQuoteParts.join(' — '),
        readOn: opts.readOn,
        asOf: null,
      }),
    );
  }

  // Locate Government Officials grid cells.
  const officialsContainer = $('#ste_container_ciProfileGovernmentOfficials');
  const officialsScope =
    officialsContainer.length > 0
      ? officialsContainer
      : $('table[id*="ciProfileGovernmentOfficials"]');
  const officialCells =
    officialsScope.length > 0
      ? officialsScope.find('tbody tr td').toArray()
      : $('table.rgMasterTable tbody tr td').toArray();

  type CandidateOfficial = {
    readonly personId: string;
    readonly classified: ClassifiedTmlTitle;
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
  };

  const mayors = new Map<string, CandidateOfficial>();
  const councilByPerson = new Map<string, CandidateOfficial>();
  const seenVacancies = new Set<string>();

  for (const td of officialCells) {
    const cell = $(td);
    const cellText = words(cell.text());
    if (cellText === '' || /^There\s+are\s+no\s+records\.?$/iu.test(cellText)) continue;

    // Extract ONLY the name (<b>) and title (<em>) elements; never touch address or phone nodes.
    const infoParagraph = cell.find('.col-sm-9 p, p').first();
    if (infoParagraph.length === 0) continue;
    const rawName = words(infoParagraph.children('b, strong').first().text());
    const rawTitle = words(infoParagraph.children('em, i').first().text());
    if (rawName === '' || rawTitle === '') continue;

    const classified = classifyTmlTitle(rawTitle);
    if (classified === null) {
      if (
        STAFF_OR_APPOINTED_TITLE_RE.test(rawTitle) ||
        APPOINTED_BOARD_OR_OFFICE_RE.test(rawTitle)
      ) {
        skippedStaff += 1;
      } else if (!looksPersonal(rawTitle)) {
        unread.push(`${unit.name} | ${rawTitle}`);
      }
      continue;
    }

    // Explicit vacancy notice ("Position Vacant"): emit vacancy signal and holder-null row, never a person!
    if (VACANT_NAME_RE.test(rawName)) {
      const vacKey = [
        classified.officeTitle.toLowerCase(),
        (classified.seat ?? '').toLowerCase(),
        (classified.role ?? '').toLowerCase(),
      ].join('|');
      const quoteParts = [
        unitDisplayLabel(unit),
        classified.role ?? classified.officeTitle,
        ...(classified.seat ? [classified.seat] : []),
        'Position Vacant',
      ];
      const quote = quoteParts.join(' — ');
      vacancies.push({
        directory: TX_TML_MUNICIPAL.key,
        profileId: opts.profileId,
        unit,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: classified.seat,
        role: classified.role,
        reason: 'position_vacant',
        sourceUrl: opts.sourceUrl,
        quote,
        readOn: opts.readOn,
      });
      if (!seenVacancies.has(vacKey)) {
        seenVacancies.add(vacKey);
        rows.push(
          directoryRow({
            directory: TX_TML_MUNICIPAL.key,
            unit,
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: classified.seat,
            holder: null,
            role: classified.role,
            selection: 'elected',
            formOfGovernment,
            sourceUrl: opts.sourceUrl,
            quote,
            readOn: opts.readOn,
            asOf: null,
          }),
        );
      }
      continue;
    }

    const cleanedName = cleanTmlName(rawName);
    if (cleanedName === null) {
      unread.push(`${unit.name} | ${classified.officeTitle} | skipped_name`);
      continue;
    }

    const parsedHolder = holderName(cleanedName);
    if (parsedHolder === null || hasUnsafeComma(cleanedName, parsedHolder)) {
      unread.push(`${unit.name} | ${classified.officeTitle} | unparsed_name`);
      continue;
    }

    const personId =
      nameKey(parsedHolder.first, parsedHolder.last) ?? parsedHolder.full.toLowerCase();
    const candidate: CandidateOfficial = { personId, classified, holder: parsedHolder };

    if (classified.officeTitle === 'Mayor') {
      if (!mayors.has(personId)) mayors.set(personId, candidate);
    } else {
      const existing = councilByPerson.get(personId);
      if (existing === undefined) {
        councilByPerson.set(personId, candidate);
      } else {
        // Merge duplicate listing for the same council member (e.g., "Council Member, Place 2"
        // plus "Mayor Pro Tem") into ONE seat so Mayor Pro Tem never creates an extra seat.
        councilByPerson.set(personId, {
          personId,
          holder: existing.holder,
          classified: {
            officeTitle: existing.classified.officeTitle,
            bodyName: existing.classified.bodyName,
            seat: existing.classified.seat ?? candidate.classified.seat,
            role: existing.classified.role ?? candidate.classified.role,
          },
        });
      }
    }
  }

  // Two-Mayor Guard: if two or more distinct people are titled Mayor, hold ALL mayor rows for
  // this city so no city can ever display two mayors.
  let heldMultiMayor = false;
  if (mayors.size === 1) {
    const [mayor] = mayors.values();
    if (mayor !== undefined) {
      // If the sole Mayor was also erroneously listed as Mayor Pro Tem, drop the duplicate council row.
      councilByPerson.delete(mayor.personId);
      const quoteParts = [unitDisplayLabel(unit), 'Mayor', mayor.holder.full];
      rows.push(
        directoryRow({
          directory: TX_TML_MUNICIPAL.key,
          unit,
          officeTitle: 'Mayor',
          bodyName: 'City Council',
          seat: null,
          holder: mayor.holder,
          role: null,
          selection: 'elected',
          formOfGovernment,
          sourceUrl: opts.sourceUrl,
          quote: quoteParts.join(' — '),
          readOn: opts.readOn,
          asOf: null,
        }),
      );
    }
  } else if (mayors.size > 1) {
    heldMultiMayor = true;
    unread.push(`TX ${unit.name}: held multiple mayors (${String(mayors.size)})`);
  }

  // Emit deduplicated council / alderman / commissioner / representative rows.
  const sortedCouncil = [...councilByPerson.values()].sort(
    (a, b) =>
      byteOrder(a.classified.officeTitle, b.classified.officeTitle) ||
      byteOrder(a.classified.seat ?? '', b.classified.seat ?? '') ||
      byteOrder(a.holder.full.toLowerCase(), b.holder.full.toLowerCase()),
  );

  for (const member of sortedCouncil) {
    const quoteParts = [
      unitDisplayLabel(unit),
      member.classified.role ?? member.classified.officeTitle,
      ...(member.classified.seat ? [member.classified.seat] : []),
      member.holder.full,
    ];
    rows.push(
      directoryRow({
        directory: TX_TML_MUNICIPAL.key,
        unit,
        officeTitle: member.classified.officeTitle,
        bodyName: member.classified.bodyName,
        seat: member.classified.seat,
        holder: member.holder,
        role: member.classified.role,
        selection: 'elected',
        formOfGovernment,
        sourceUrl: opts.sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: opts.readOn,
        asOf: null,
      }),
    );
  }

  return {
    kind: 'ok',
    profileId: opts.profileId,
    sourceUrl: opts.sourceUrl,
    metadata,
    rows,
    vacancies,
    skippedStaff,
    heldMultiMayor,
    unread,
  };
}

/**
 * Merges, deduplicates, sorts, and scrubs parsed TML city profiles into a `TmlDirectoryRead`.
 */
export function mergeTmlProfiles(
  profiles: readonly ParsedTmlProfile[],
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly documents?: number;
    readonly refused?: readonly string[];
    readonly failed?: readonly string[];
  },
): TmlDirectoryRead {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: opts.sourceUrl };
  }

  const deduped: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  const allVacancies: TmlVacancySignal[] = [];
  const allUnread: string[] = [];
  const heldMultiMayorCities: string[] = [];
  const activeProfileIds: number[] = [];
  let citiesRead = 0;
  let skippedEmptyProfiles = 0;

  for (const profile of profiles) {
    if (profile.kind === 'empty') {
      skippedEmptyProfiles += 1;
      continue;
    }
    citiesRead += 1;
    activeProfileIds.push(profile.profileId);
    allUnread.push(...profile.unread);
    allVacancies.push(...profile.vacancies);
    if (profile.heldMultiMayor) {
      heldMultiMayorCities.push(profile.metadata.unit.name);
    }

    for (const row of profile.rows) {
      const holder = row.holder;
      const personKey = holder ? nameKey(holder.first, holder.last) : null;
      const key = [
        row.unit.kind ?? 'city',
        row.unit.name.toLowerCase(),
        (row.unit.county ?? '').toLowerCase(),
        (row.officeTitle ?? '__meta__').toLowerCase(),
        (row.seat ?? '').toLowerCase(),
        personKey ??
          holder?.full.toLowerCase() ??
          (row.officeTitle === null ? '__meta__' : '__vacant__'),
      ].join('|');
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      deduped.push(row);
    }
  }

  if (citiesRead === 0 || deduped.length === 0) {
    return { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: opts.sourceUrl };
  }

  deduped.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.unit.county ?? '').toLowerCase(), (b.unit.county ?? '').toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(deduped);
  const unreadLines = withoutContact(allUnread);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: opts.sourceUrl };
  }

  activeProfileIds.sort((a, b) => a - b);
  heldMultiMayorCities.sort(byteOrder);

  return {
    kind: 'ok',
    directory: TX_TML_MUNICIPAL.key,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      opts.documents ?? profiles.length,
      cleaned.droppedContact,
      unreadLines.length,
    ),
    refused: [...(opts.refused ?? [])],
    failed: [...(opts.failed ?? [])],
    unreadLines,
    undated: true,
    fillEmptyOnly: true,
    leagueFallback: true,
    citiesRead,
    skippedEmptyProfiles,
    vacancies: allVacancies,
    heldMultiMayorCities,
    activeProfileIds,
  };
}

/**
 * Undated-page league fallback guard (`fillEmptyOnly`):
 * Never lets an undated TML profile holding displace a sitting incumbent (`until === null`), a
 * recorded vacancy, certified election results, an official city body page, or any non-TML roster
 * holding for the same office. TML fills empty seats only.
 */
export function txTmlFallback<
  T extends {
    readonly kind?: string;
    readonly officeKey: string;
    readonly directory?: string;
    readonly proof: { readonly source_url: string | null };
  },
>(
  holdings: readonly T[],
  current: readonly { readonly office_key: string; readonly until: string | null }[],
  vacancies: readonly { readonly office_key: string }[],
): T[] {
  const isTmlHolding = (row: T): boolean =>
    row.directory === TX_TML_MUNICIPAL.key ||
    (row.proof.source_url !== null &&
      row.proof.source_url.startsWith(`${TX_TML_PROFILE_BASE_URL}?ID=`));

  const blocked = new Set<string>([
    ...current.filter((h) => h.until === null).map((h) => h.office_key),
    ...vacancies.map((v) => v.office_key),
    ...holdings.filter((h) => !isTmlHolding(h)).map((h) => h.officeKey),
  ]);

  return holdings.filter((h) => !isTmlHolding(h) || !blocked.has(h.officeKey));
}

function citySignatures(rows: readonly DirectoryRow[]): Map<string, string> {
  const byCity = new Map<string, string[]>();
  for (const row of rows) {
    const cityKey = `${row.unit.kind ?? 'city'}|${row.unit.name.toLowerCase()}`;
    const list = byCity.get(cityKey) ?? [];
    list.push(
      [
        row.officeTitle ?? '__meta__',
        row.seat ?? '',
        row.role ?? '',
        row.holder?.full.toLowerCase() ?? '',
      ].join(':'),
    );
    byCity.set(cityKey, list);
  }
  const out = new Map<string, string>();
  for (const [k, vals] of byCity) {
    vals.sort(byteOrder);
    out.set(k, vals.join('|'));
  }
  return out;
}

/** Computes fraction of cities whose elected roster signature changed between two reads. */
export function computeTmlCityChangeRatio(
  previousRows: readonly DirectoryRow[],
  currentRows: readonly DirectoryRow[],
): number {
  const prev = citySignatures(previousRows);
  const curr = citySignatures(currentRows);
  const allKeys = new Set([...prev.keys(), ...curr.keys()]);
  if (allKeys.size === 0) return 0;
  let changed = 0;
  for (const key of allKeys) {
    if (prev.get(key) !== curr.get(key)) changed += 1;
  }
  return changed / allKeys.size;
}

export type TmlProfileFetchOutcome =
  | { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string }
  | { readonly kind: 'not_found'; readonly url: string }
  | { readonly kind: 'rate_limited'; readonly url: string; readonly retryAfterMs?: number }
  | (FetchFailure & { readonly networkError?: boolean });

export type TmlProfileHtmlFetch = (url: string) => Promise<TmlProfileFetchOutcome>;

async function fetchTmlProfileViaFetcher(
  ctx: RunContext,
  url: string,
): Promise<TmlProfileFetchOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'TX',
      maxBytes: MAX_PROFILE_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      const ct = meta.contentType?.toLowerCase() ?? '';
      if (ct !== '' && !ct.includes('text/html') && !ct.includes('application/xhtml')) {
        return 'abort';
      }
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    if (res.kind === 'error' && res.status === 404) return { kind: 'not_found', url };
    if (res.kind === 'error' && res.status === 429) return { kind: 'rate_limited', url };
    const failure = failureOf(url, res);
    if (res.kind === 'error' && res.reason === 'network' && failure.kind === 'fetch_error') {
      return { ...failure, networkError: true };
    }
    return failure;
  }
  if (res.status === 404) return { kind: 'not_found', url };
  if (res.status === 429) return { kind: 'rate_limited', url };
  if (res.status !== 200 || res.aborted) return { kind: 'fetch_error', url };
  return { kind: 'ok', html: Buffer.concat(chunks).toString('utf8'), finalUrl: res.finalUrl };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchProfileWithRetry(
  fetchHtml: TmlProfileHtmlFetch,
  url: string,
  maxRetries: number,
  retryDelayMs: number,
  sleep: (ms: number) => Promise<void>,
): Promise<TmlProfileFetchOutcome> {
  let lastOutcome: TmlProfileFetchOutcome = { kind: 'fetch_error', url };
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const outcome = await fetchHtml(url);
    lastOutcome = outcome;
    if (
      outcome.kind === 'ok' ||
      outcome.kind === 'not_found' ||
      outcome.kind === 'refused' ||
      outcome.kind === 'deferred' ||
      (outcome.kind === 'fetch_error' && outcome.networkError === true)
    ) {
      return outcome;
    }
    if (attempt >= maxRetries) return outcome;
    const waitMs =
      outcome.kind === 'rate_limited' && outcome.retryAfterMs !== undefined
        ? outcome.retryAfterMs
        : retryDelayMs * 2 ** attempt;
    if (waitMs > 0) await sleep(waitMs);
  }
  return lastOutcome;
}

export type ReadTexasTmlOptions = {
  /** Override the list of numeric profile IDs to read (defaults to `TX_TML_KNOWN_PROFILE_IDS`). */
  readonly profileIds?: readonly number[];
  /** Walk a contiguous numeric range (e.g. `{ start: 1, end: 2000 }`) for ID discovery. */
  readonly discoverRange?: { readonly start: number; readonly end: number };
  /** Optional cap on profile fetches for incremental or test runs. */
  readonly maxProfiles?: number;
  /** Custom profile HTML fetcher (for testing or offline replay). */
  readonly fetchHtml?: TmlProfileHtmlFetch;
  /** Maximum retries for transient rate-limit / network errors (default 2). */
  readonly maxRetries?: number;
  /** Base retry delay in milliseconds (default 500). */
  readonly retryDelayMs?: number;
  /** Custom sleep function (injectable for deterministic tests). */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Minimum active cities required on a full catalog read (default 1150). */
  readonly minExpectedCities?: number;
  /** Maximum fraction of cities allowed to change vs `previousRead` before holding (default 0.03). */
  readonly maxDailyChangeRatio?: number;
  /** Optional last-good read preserved if the live read fails or triggers an anomaly guard. */
  readonly previousRead?: Extract<TmlDirectoryRead, { kind: 'ok' }>;
};

function buildTargetProfileIds(opts?: ReadTexasTmlOptions): readonly number[] {
  let ids: number[];
  if (opts?.discoverRange !== undefined) {
    const start = Math.max(1, Math.trunc(opts.discoverRange.start));
    const end = Math.max(start, Math.trunc(opts.discoverRange.end));
    ids = [];
    for (let id = start; id <= end; id += 1) ids.push(id);
  } else if (opts?.profileIds !== undefined) {
    ids = [...new Set(opts.profileIds.map((id) => Math.trunc(id)).filter((id) => id > 0))].sort(
      (a, b) => a - b,
    );
  } else {
    ids = [...TX_TML_KNOWN_PROFILE_IDS];
  }
  if (opts?.maxProfiles !== undefined) {
    return ids.slice(0, Math.max(0, Math.trunc(opts.maxProfiles)));
  }
  return ids;
}

function preservePreviousRead(
  previousRead: Extract<TmlDirectoryRead, { kind: 'ok' }>,
  reason: string,
): TmlDirectoryRead {
  return {
    ...previousRead,
    preservedLastGood: true,
    anomalyReason: reason,
  };
}

/**
 * Fetches and parses Texas Municipal League city profile pages by numeric ID without requiring a
 * session cookie. Reads the curated active Texas city profile IDs by default (or a discovery range
 * such as `1..2000`), skips empty/404 IDs cleanly, retries transient rate limits safely, and
 * preserves the last good read on failure or anomaly.
 */
export async function readTexasTmlMunicipal(
  ctx: RunContext,
  opts?: ReadTexasTmlOptions,
): Promise<TmlDirectoryRead> {
  const fetchHtml: TmlProfileHtmlFetch =
    opts?.fetchHtml ?? ((target) => fetchTmlProfileViaFetcher(ctx, target));
  const maxRetries = Math.max(0, opts?.maxRetries ?? DEFAULT_MAX_RETRIES);
  const retryDelayMs = Math.max(0, opts?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);
  const sleep = opts?.sleep ?? defaultSleep;
  const targetIds = buildTargetProfileIds(opts);

  if (targetIds.length === 0) {
    return opts?.previousRead
      ? preservePreviousRead(opts.previousRead, 'empty_target_ids')
      : { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: TX_TML_PROFILE_BASE_URL };
  }

  const isFullCatalogRead =
    opts?.profileIds === undefined &&
    opts?.discoverRange === undefined &&
    opts?.maxProfiles === undefined;
  const minExpectedCities =
    opts?.minExpectedCities ?? (isFullCatalogRead ? TX_TML_MIN_EXPECTED_CITIES : 1);
  const maxDailyChangeRatio = opts?.maxDailyChangeRatio ?? TX_TML_MAX_DAILY_CHANGE_RATIO;

  const parsedProfiles: ParsedTmlProfile[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let consecutiveFetchErrors = 0;

  for (const profileId of targetIds) {
    const profileUrl = txTmlProfileUrl(profileId);
    const outcome = await fetchProfileWithRetry(
      fetchHtml,
      profileUrl,
      maxRetries,
      retryDelayMs,
      sleep,
    );

    if (outcome.kind === 'not_found') {
      consecutiveFetchErrors = 0;
      parsedProfiles.push({ kind: 'empty', profileId, sourceUrl: profileUrl });
      continue;
    }

    if (outcome.kind === 'refused') {
      refused.push(profileUrl);
      break;
    }

    if (outcome.kind === 'deferred') {
      if (parsedProfiles.every((p) => p.kind === 'empty')) {
        return opts?.previousRead
          ? preservePreviousRead(opts.previousRead, 'deferred')
          : { kind: 'deferred', directory: TX_TML_MUNICIPAL.key };
      }
      break;
    }

    if (outcome.kind === 'rate_limited' || outcome.kind === 'fetch_error') {
      failed.push(profileUrl);
      consecutiveFetchErrors += 1;
      if ((documents === 0 && consecutiveFetchErrors >= 3) || consecutiveFetchErrors >= 10) {
        break;
      }
      continue;
    }

    consecutiveFetchErrors = 0;
    documents += 1;
    parsedProfiles.push(
      parseTmlProfilePage(outcome.html, {
        profileId,
        sourceUrl: outcome.finalUrl,
        readOn: ctx.today,
      }),
    );
  }

  if (parsedProfiles.every((p) => p.kind === 'empty') && refused.length > 0) {
    return opts?.previousRead
      ? preservePreviousRead(opts.previousRead, 'refused')
      : readFailure(TX_TML_MUNICIPAL.key, {
          kind: 'refused',
          url: refused[0] ?? TX_TML_PROFILE_BASE_URL,
          status: 403,
        });
  }

  const merged = mergeTmlProfiles(parsedProfiles, {
    sourceUrl: TX_TML_PROFILE_BASE_URL,
    readOn: ctx.today,
    documents,
    refused,
    failed,
  });

  if (merged.kind !== 'ok') {
    return opts?.previousRead ? preservePreviousRead(opts.previousRead, merged.kind) : merged;
  }

  const citiesRead = merged.citiesRead ?? 0;
  if (citiesRead < minExpectedCities) {
    const reason = `city_count_below_floor:${String(citiesRead)}<${String(minExpectedCities)}`;
    return opts?.previousRead
      ? preservePreviousRead(opts.previousRead, reason)
      : { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: TX_TML_PROFILE_BASE_URL };
  }

  if (opts?.previousRead !== undefined) {
    const changeRatio = computeTmlCityChangeRatio(opts.previousRead.rows, merged.rows);
    if (changeRatio > maxDailyChangeRatio) {
      return preservePreviousRead(
        opts.previousRead,
        `daily_change_above_threshold:${changeRatio.toFixed(4)}>${String(maxDailyChangeRatio)}`,
      );
    }
  }

  return merged;
}
