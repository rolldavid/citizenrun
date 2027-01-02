// Reusable Ohio county township, municipal, and school board directory reader driven by
// `data/county-local-directories.yaml` (`shape: 'oh_county_book'`).
//
// Design & safety invariants:
// - All HTML, PDF, and CSV documents are streamed transiently in memory (`transientStream: true`).
//   Home addresses, street numbers, PO boxes, phone numbers, fax numbers, and emails are discarded
//   at parse time and every emitted row is checked against `rowCarriesContact`.
// - Elected-only filtering: zoning inspectors/officers, zoning boards, road foremen/superintendents,
//   cemetery sextons, fire/police chiefs, administrators, village fiscal officers (appointed under
//   R.C. 733.262 unless elected clerk-treasurer), school superintendents/treasurers, and standalone
//   Regional Planning Commission (RPC) citizen representatives are never emitted.
// - Ohio township seat-count guard (R.C. 505.01 & 507.01): every township elects at most 3 Trustees
//   and 1 Fiscal Officer. Any township office exceeding its statutory seat count is held back.
// - Meeting schedule extraction: when a county list prints a board's recurring meeting schedule,
//   street addresses, building locations, and contact details are stripped and the cleaned schedule
//   is validated with `meetingClassesOf` before being attached to governing board rows.
// - Pre-election freshness guard: lists whose edition date predates the November 4, 2025 Ohio
//   township election (e.g., Brown County's 2024-09-05 page) emit zero names until refreshed.
import { load } from 'cheerio';
import { meetingClassesOf } from '../../crawlers/parsers/bodies/sentences.ts';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  isDirectoryEditionCurrent,
  normalizeTermEndIso,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  rangeX,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  parseButlerPdfPages,
  parseGalliaHtml,
  parseMuskingumTownshipsHtml,
  parseMuskingumVillagesHtml,
  parseNobleHtml,
  parsePauldingHtml,
  parseWayneHtml,
  parseWyandotPdfPages,
} from './midwest-oh-directories.ts';
import {
  OH_MORROW_VILLAGES_URL,
  parseMahoningHtml,
  parseMedinaCountyPdfPages,
  parseMorrowTrusteesPdfPages,
  parseMorrowVillagesPdfPages,
  parseOttawaBoePdfPages,
  parseSanduskyVillagesPdfPages,
  parseTrumbullSchoolBoardsPdfPages,
} from './oh-local-directories.ts';
import {
  directoryRow,
  isExplicitVacancyText,
  isTermEndBeyondReaderFloor,
  officialUrl,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export {
  OH_ASHTABULA_INDEX_URL,
  OH_ASHTABULA_TOWNSHIPS,
  OH_FRANKLIN_FCTA_URL,
  OH_FRANKLIN_TOWNSHIPS,
  OH_TOWNSHIP_FISCAL_TERM_START_2028,
  OH_TOWNSHIP_NEXT_VOTE_2027,
  OH_TOWNSHIP_PETITION_DEADLINE_2027,
  OH_TOWNSHIP_TRUSTEE_TERM_START_2028,
  OH_TOWNSHIP_WRITEIN_WINDOW_2027,
  attachSubsequentDatedService,
  buildOhTownshipWatchPlan,
  corroborateFranklinWithDirectTownship,
  extractAshtabulaTownshipIndexLinks,
  hasMalformedNameSuffix,
  parseAshtabulaDirectTownshipHtml,
  parseAshtabulaTownshipPdf,
  parseFranklinFctaHtml,
  parseGenevaTownshipMinutesRoll,
  parseVanlueMayorMeetingHeader,
  readOhAshtabulaTownships,
  readOhFranklinTownships,
  upgradeApprovedHttpMinutesUrl,
  type AshtabulaIndexEntry,
  type AshtabulaTownshipParseAudit,
  type FranklinAssociationObservation,
  type FranklinFctaParseResult,
  type OhComparedAppearance,
  type OhSeparatedTermServiceRecord,
  type OhServiceAppearance,
  type OhTermServiceStatus,
  type OhTownshipWatchEntry,
} from './oh-township-service-reconcile.ts';

/** Statutory maximum elected trustees per Ohio township (R.C. 505.01). */
export const OH_TOWNSHIP_MAX_TRUSTEES = 3;
/** Statutory maximum elected fiscal officers per Ohio township (R.C. 507.01). */
export const OH_TOWNSHIP_MAX_FISCAL_OFFICERS = 1;

/** Census name normalization for Ohio townships and villages printed with fused or misspelled names. */
const OH_UNIT_ALIASES: Readonly<Record<string, string>> = {
  'coshocton|millcreek': 'Mill Creek',
  'holmes|saltcreek': 'Salt Creek',
  'holmes|walnutcreek': 'Walnut Creek',
  'holmes|washinton': 'Washington',
  'knox|brinkhaven/gann': 'Gann',
  'knox|brinkhaven': 'Gann',
  'putnam|ft. jennings': 'Fort Jennings',
  'putnam|ft jennings': 'Fort Jennings',
  'putnam|miller': 'Miller City',
  'warren|pleasant plain': 'Pleasant Plain',
};

const VACANT_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|to\s+be\s+determined|unfilled|pending|no\s+one|not\s+filled|no\s+zoning|unknown)$/iu;

const NON_PERSON_RE =
  /\b(?:township|twp\.?|county|village|city\s+of|school\s+district|board\s+of|zoning|cemetery|fire\s+dept|fire\s+department|police\s+dept|police\s+department|sheriff|garage|city\s+hall|town\s+hall|township\s+hall|memorial\s+hall|municipal\s+building|township\s+building|township\s+house|courthouse|department|administrator|superintendent|manager|foreman|sexton|inspector|commissioner|engineer|treasurer|auditor|recorder|prosecutor|coroner|clerk\s+to\s+council|law\s+director|director|chief|highway|state\s+route|county\s+road|township\s+road|p\.?o\.?\s+box|ohio|phone|fax|email|website|www\.|http|meetings?|trustees?|fiscal\s+officer|not\s+members|unzoned|contact)\b/iu;

const CONTACT_SIGNAL_RE =
  /(?:@|https?:\/\/|www\.|\b\d{3}[-.)\s]+\d{3}[-.\s]+\d{4}\b|\b\d{3}-\d{4}\b|\bp\.?\s*o\.?\s*box\b|\b\d{2,5}\s+[A-Za-z0-9.]+\s+(?:rd\.?|road|st\.?|street|ave\.?|avenue|dr\.?|drive|ln\.?|lane|ct\.?|court|blvd\.?|hwy\.?|highway|pike|pkwy\.?|parkway|way|cir\.?|circle|tr\.?|trl\.?|trail|pl\.?|place)\b|\b(?:sr|st\.?\s*rt\.?|state\s+route|cr|co\.?\s*rd\.?|county\s+road|tr|twp\.?\s*rd\.?|township\s+road|us|u\.s\.?)\s*\d+\b|\b4[3-5]\d{3}\b)/iu;

const ORDINAL_DAY_START_RE =
  /\b(?:(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last|every\s+other|every)\s+(?:and\s+|&\s+|\/\s*)?(?:(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last)\s+)?(?:mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thurs?(?:day)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\.?s?|(?:mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thurs?(?:day)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\.?s?\b)/iu;

export function normalizeOhioUnitName(county: string, raw: string): string {
  const cleaned = words(raw)
    .replace(/[,.:;]+$/u, '')
    .replace(/^(?:city|village|township)\s+of\s+/iu, '')
    .replace(/\s+(?:township|twp\.?|village|city)$/iu, '')
    .replace(/[,.:;]+$/u, '')
    .trim();
  const aliasKey = `${county.toLowerCase()}|${cleaned.toLowerCase()}`;
  const aliased = OH_UNIT_ALIASES[aliasKey];
  if (aliased !== undefined) return aliased;
  // Preserve "St. Marys" and "McArthur" casing nicely.
  if (/^st\.?\s+marys$/iu.test(cleaned)) return 'St. Marys';
  if (/^mcarthur$/iu.test(cleaned)) return 'McArthur';
  if (/^mcdonald$/iu.test(cleaned)) return 'McDonald';
  if (/^clearcreek$/iu.test(cleaned)) return 'Clearcreek';
  if (/^turtlecreek$/iu.test(cleaned)) return 'Turtlecreek';
  if (/^rushcreek$/iu.test(cleaned)) return 'Rushcreek';
  if (/^bokescreek$/iu.test(cleaned)) return 'Bokescreek';
  return normalizeCase(cleaned === cleaned.toLowerCase() ? cleaned.toUpperCase() : cleaned);
}

/**
 * Cleans a printed Ohio board meeting schedule into a pure day/time string with all street
 * addresses, road numbers, building names, phone numbers, and emails stripped, and validates
 * it with `meetingClassesOf` so it flows cleanly into `meeting_times` facts with zero PII.
 */
export function sanitizeOhioMeetingSchedule(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let text = raw
    .replace(/\u00a0/gu, ' ')
    .replace(/\u200b/gu, '')
    .replace(/[\r\n]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (text === '') return null;

  // Repair PDF superscript ordinals (`1 st` -> `1st`, `2 nd` -> `2nd`, `3 rd` -> `3rd`, `4 th` -> `4th`).
  text = text
    .replace(/\b([1-5])\s+(st|nd|rd|th)\b/giu, '$1$2')
    .replace(/\b([1-5](?:st|nd|rd|th))\s*\/\s*([1-5](?:st|nd|rd|th))\b/giu, '$1 and $2')
    .replace(/\b([1-5])\s*&\s*([1-5](?:st|nd|rd|th))\b/giu, '$1st & $2')
    .replace(/\b1st\s*&\s*3\b/giu, '1st & 3rd')
    .replace(/\b2nd\s*&\s*4\b/giu, '2nd & 4th');

  // Strip prefix labels and leading location/address blobs (e.g. Holmes "Meeting place & time: ... 446102nd Monday...").
  text = text
    .replace(
      /^meetings?\s*(?:place\s*&\s*time|time|held|are\s+held)?\s*:?\s*(?:on\s+the\s+|the\s+)?/iu,
      '',
    )
    .replace(
      /^the\s+(?:[A-Za-z.\s]+?\s+)?(?:board\s+of\s+)?(?:trustees|council)\s+meets?\s*(?:on\s+the\s+|the\s+)?/iu,
      '',
    )
    .replace(/^meets?\s*(?:on\s+the\s+|the\s+)?/iu, '');

  // If an address + zip precedes the recurrence (e.g. "...Ohio 446102nd Monday..."), jump straight to the recurrence.
  const zipGlue =
    /\b4[3-5]\d{3}\s*,?\s*((?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last|every)\b.+)$/iu.exec(
      text,
    );
  if (zipGlue?.[1] !== undefined) {
    text = zipGlue[1];
  } else {
    // Handle Holmes "Walnut Creek Township GarageSecond Wednesday@ 7:30 am" or "St. Rt. 241Second Monday..."
    const gluedStart =
      /(?:Garage|Building|Hall|House|Center|Ohio|OH|\d)\s*,?\s*((?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last)\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun).+)$/iu.exec(
        text,
      );
    if (gluedStart?.[1] !== undefined) {
      text = gluedStart[1];
    }
  }

  // Normalize compact times & weekday abbreviations (never touch already-colonized `7:00 PM`).
  text = text
    .replace(/\s*@\s*/gu, ' at ')
    .replace(/(?<![:\d])\b(\d{1,2})(\d{2})\s*(a\.?m\.?|p\.?m\.?)(?![A-Za-z])/giu, '$1:$2 $3')
    .replace(/(?<![:\d])\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![A-Za-z])/giu, '$1:00 $2')
    .replace(
      /\b(\d{1,2}:\d{2})\s*(a\.?m\.?|p\.?m\.?)/giu,
      (_, hm: string, ap: string) => `${hm} ${ap.toLowerCase().startsWith('a') ? 'AM' : 'PM'} `,
    )
    .replace(/\b(AM|PM)\s*\.(?=\s*[a-z])/gu, '$1 ')
    .replace(/\bMon\b\.?/giu, 'Monday')
    .replace(/\bTues?\b\.?/giu, 'Tuesday')
    .replace(/\bWed\b\.?/giu, 'Wednesday')
    .replace(/\bThurs?\b\.?/giu, 'Thursday')
    .replace(/\bFri\b\.?/giu, 'Friday')
    .replace(/\bSat\b\.?/giu, 'Saturday')
    .replace(/\bSun\b\.?/giu, 'Sunday')
    .replace(/\b(1st|2nd|3rd|4th|5th)\./giu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();

  // Cut off anything after location/venue markers or addresses (never cut `at 7:00 PM`).
  const cutPatterns: readonly RegExp[] = [
    /\s*[-–—]\s*(?:Twp\.?|Township|Town\s*hall|Fire|Church|Community|Municipal|Village|City|Council|Government|\d{2,5}\s+[A-Za-z]|Corner|Across|PO\s+Box|P\.?O\.?\s*Box|[A-Z][a-z]+\s+(?:Center|Hall|Building|Church|Fire))/iu,
    /\s*,\s*(?:Twp\.?|Township|Town\s*hall|Fire|Church|Community|Municipal|Village|City|Council|Government|Tri-Community|Firelands|located\b|\d{2,5}\s+[A-Za-z]|Corner|Across|PO\s+Box|P\.?O\.?\s*Box|College\s+Township|[A-Z][a-z]+\s+Township\s+(?:Hall|Building|House|Garage|Office))/iu,
    /\s*,?\s+(?:at|in)\s*,?\s*(?:the\s+)?(?:Twp\.?|Township|Town\s*hall|Fire|Church|Community|Municipal|Village|City|Council|Government|Grove|Blanchard|Crescent|Bethesda|Kirkwood|College|Clearcreek|Massie|Deerfield|Harlan|Hamilton|Salem|Turtlecreek|Union|Washington|Wayne|Cessna|Franklin|Lebanon|Loveland|Mason|Middletown|Monroe|Springboro|South\s+Lebanon|Butlerville|Corwin|Harveysburg|Maineville|Morrow|Pleasant\s+Plain|Waynesville|\d{2,5}\s+[A-Za-z])/iu,
    /\s+(?:at|in),?\s+the\s+[A-Z][A-Za-z]+/u,
    /\s*\.\s*(?:MAYOR|TRUSTEES|COUNCIL|CLERK|FISCAL|Trustees\s+can\s+be|Council\s+members\s+can\s+be)\b/iu,
    /\s+(?:Twp\.?|Township)\s+(?:House|Hall|Building|Office|Garage|Room)\b/iu,
    /\s+located\s+at\b/iu,
    /\s*\(Date\s+Changed[^)]*\)/iu,
    /\s+Follow\s+on\s+FaceBook\b/iu,
    /\s*Website\s*:/iu,
    /\s*Township\s+Trustees\b/iu,
    /\s+Work\s+Sessions?\b/iu,
    /\s+with\s+Work\s+Sessions?\b/iu,
    /\s+\d{2,5}\s+[A-Za-z]/u,
    /\s+P\.?O\.?\s*Box\b/iu,
    /\s+Phone\s*:/iu,
  ];
  for (const cutRe of cutPatterns) {
    const idx = text.search(cutRe);
    if (idx > 0) text = text.slice(0, idx);
  }

  // Also strip trailing street/route fragments or dangling punctuation.
  text = text
    .replace(/\b(?:DST|EST|EDT)\b.*$/u, '')
    .replace(
      /\b\d{1,2}:\d{2}\s*(?:AM|PM)\s+Summer\s*\/\s*\d{1,2}:\d{2}\s*(?:AM|PM)\s+Winter\b/iu,
      (m) => m,
    )
    .replace(/\s*[,;:\-–—.]+\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (text === '' || text.length > 160) return null;
  if (CONTACT_SIGNAL_RE.test(text)) return null;
  if (!ORDINAL_DAY_START_RE.test(text) && !/\b(?:AM|PM)\b/iu.test(text)) return null;

  // Verify `meetingClassesOf` can classify this schedule into daytime/evenings/weekends.
  const classified = meetingClassesOf(text);
  if (!('classes' in classified)) return null;
  return text;
}

/** Parses an Ohio officer name and strips optional board roles/markers (`+`, `*`, `(VC)`, `President`, etc.). */
export function parseOhioOfficerName(raw: string): {
  readonly holder: HolderName | null;
  readonly role: string | null;
  readonly isFiscalOfficer: boolean;
} {
  let text = words(raw)
    .replace(/\u200b/gu, '')
    .replace(/^(?:Mr\.|Mrs\.|Ms\.|Miss|Dr\.)\s+/iu, '')
    .trim();
  if (text === '' || VACANT_RE.test(text)) {
    return { holder: null, role: null, isFiscalOfficer: false };
  }

  let isFiscalOfficer = false;
  let role: string | null = null;

  if (/\(\s*F\s*\)\s*$/iu.test(text) || /\*\s*$/u.test(text)) {
    isFiscalOfficer = true;
    text = text
      .replace(/\(\s*F\s*\)\s*$/iu, '')
      .replace(/\*\s*$/u, '')
      .trim();
  }
  if (/,\s*Fiscal\s+Officer\b/iu.test(text) || /\s*[-–—]\s*Fiscal\s+Officer\b/iu.test(text)) {
    isFiscalOfficer = true;
    text = text
      .replace(/,\s*Fiscal\s+Officer\b.*$/iu, '')
      .replace(/\s*[-–—]\s*Fiscal\s+Officer\b.*$/iu, '')
      .trim();
  }

  if (/\+\s*$/u.test(text)) {
    role = 'Chair';
    text = text.replace(/\+\s*$/u, '').trim();
  }
  if (/\(\s*VC\s*\)\s*$/iu.test(text)) {
    role = 'Vice Chair';
    text = text.replace(/\(\s*VC\s*\)\s*$/iu, '').trim();
  }

  // Strip ward / at-large / district labels (`Stephen Harding – At Large`, `Jerry Ferris – Ward 1`)
  text = text
    .replace(/\s*[-–—]\s*(?:At[- ]?Large|Ward\s+\d+|District\s+\d+|Dist\.?\s+\d+)\s*$/iu, '')
    .trim();

  const roleSuffix =
    /(?:,\s*|\s*[-–—]\s*|\s*\(\s*)(Vice\s*[- ]?President|President|Vice\s*[- ]?Chair(?:person|man|woman)?|Chair(?:person|man|woman)?|Mayor|Deputy\s+Mayor|Vice\s+Mayor|Trustee)\s*\)?$/iu.exec(
      text,
    );
  if (roleSuffix?.[1] !== undefined) {
    const matched = roleSuffix[1].toLowerCase().replace(/\s+/gu, ' ');
    if (matched.includes('vice') && matched.includes('president')) role = 'Vice President';
    else if (matched === 'president') role = 'President';
    else if (matched.includes('vice') && matched.includes('chair')) role = 'Vice Chair';
    else if (matched.includes('chair')) role = 'Chair';
    else if (matched === 'deputy mayor') role = 'Deputy Mayor';
    else if (matched === 'vice mayor') role = 'Vice Mayor';
    text = text.slice(0, roleSuffix.index).trim();
  }

  // Remove inline quoted nicknames or parenthetical nicknames (`Paul "Matt" Merryman`, `Robert (Bob) Knott`, `Jerold E (Skip) Wiford II`)
  // and trailing phones/emails if accidentally glued.
  text = text
    .replace(/\s+\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
    .replace(/\s*\(\d{3}\)\s*\d{3}[-.\s]\d{4}.*$/u, '')
    .replace(/\s+["“”][^"“”]{1,20}["“”]\s+/gu, ' ')
    .replace(/\s*\([A-Za-z.]{2,15}\)\s*/gu, ' ')
    .replace(/[,;:\-–—]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (
    text === '' ||
    VACANT_RE.test(text) ||
    CONTACT_SIGNAL_RE.test(text) ||
    NON_PERSON_RE.test(text)
  ) {
    return { holder: null, role, isFiscalOfficer };
  }

  // Handle single-word initials like "P.C. Clark" or "D. John Cummins" or "L. Duane Tooman"
  const normalized = normalizeCase(text);
  const holder = cleanHolderWithNameFallback(normalized);
  if (holder === null) return { holder: null, role, isFiscalOfficer };
  if (NON_PERSON_RE.test(holder.full) || CONTACT_SIGNAL_RE.test(holder.full)) {
    return { holder: null, role, isFiscalOfficer };
  }
  return { holder, role, isFiscalOfficer };
}

function parseSlashDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return normalizeTermEndIso(iso) !== null ? iso : null;
}

/**
 * Enforces Ohio statutory township seat limits (max 3 Trustees, max 1 Fiscal Officer per township),
 * deduplicates identical rows, and ensures 100% of emitted rows pass `!rowCarriesContact(row)`.
 */
export function finalizeOhioRows(rows: readonly DirectoryRow[]): DirectoryRow[] {
  const deduped: DirectoryRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (rowCarriesContact(row)) continue;
    // Preserve multiple explicit unlabeled vacancy seats on the same council/board.
    if (row.vacant === true && row.holder === null && row.seat === null) {
      deduped.push(row);
      continue;
    }
    const key = [
      row.unit.name.toLowerCase(),
      row.unit.kind,
      (row.officeTitle ?? '').toLowerCase(),
      (row.seat ?? '').toLowerCase(),
      row.holder?.full.toLowerCase() ?? '',
      row.vacant === true ? 'vacant' : '',
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }

  // Count township trustees and fiscal officers per township; drop any office exceeding statutory seats.
  const twpCounts = new Map<string, number>();
  for (const row of deduped) {
    if (row.unit.kind !== 'township') continue;
    const key = `${row.unit.name.toLowerCase()}|${(row.officeTitle ?? '').toLowerCase()}`;
    twpCounts.set(key, (twpCounts.get(key) ?? 0) + 1);
  }

  return deduped.filter((row) => {
    if (row.unit.kind !== 'township') return true;
    const key = `${row.unit.name.toLowerCase()}|${(row.officeTitle ?? '').toLowerCase()}`;
    const count = twpCounts.get(key) ?? 0;
    if (row.officeTitle === 'Trustee' && count > OH_TOWNSHIP_MAX_TRUSTEES) return false;
    if (row.officeTitle === 'Fiscal Officer' && count > OH_TOWNSHIP_MAX_FISCAL_OFFICERS)
      return false;
    return true;
  });
}

function makeOhVacantRow(opts: {
  readonly directory: string;
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat?: string | null;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf: string | null;
}): DirectoryRow | null {
  const quoteParts = [
    `${opts.unitName}${opts.unitKind === 'township' ? ' Township' : ''}`,
    opts.officeTitle,
    'Vacant',
  ];
  if (opts.termStart && opts.termEnd) {
    quoteParts.push(`term ${opts.termStart} to ${opts.termEnd}`);
  } else if (opts.termEnd) {
    quoteParts.push(`term ends ${opts.termEnd}`);
  }
  const row = directoryRow({
    directory: opts.directory,
    unit: {
      state: 'OH',
      name: opts.unitName,
      kind: opts.unitKind,
      county: opts.county,
    },
    officeTitle: opts.officeTitle,
    bodyName: opts.bodyName,
    seat: opts.seat ?? null,
    holder: null,
    vacant: true,
    selection: 'elected',
    termStart: opts.termStart ?? null,
    termEnd: opts.termEnd ?? null,
    sourceUrl: opts.sourceUrl,
    quote: quoteParts.join(' | '),
    readOn: opts.readOn,
    asOf: opts.asOf ?? opts.readOn,
  });
  return rowCarriesContact(row) ? null : row;
}

function makeOhRow(opts: {
  readonly directory: string;
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly holder: HolderName;
  readonly role?: string | null;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly meetingSchedule?: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf?: string | null;
}): DirectoryRow | null {
  const schedule = opts.meetingSchedule ?? null;
  const quoteParts = [
    `${opts.unitName}${opts.unitKind === 'township' ? ' Township' : ''}`,
    opts.officeTitle,
    opts.holder.full,
  ];
  if (opts.termEnd) quoteParts.push(`term ends ${opts.termEnd}`);
  if (schedule) quoteParts.push(`meetings: ${schedule}`);
  const row = directoryRow({
    directory: opts.directory,
    unit: {
      state: 'OH',
      name: opts.unitName,
      kind: opts.unitKind,
      county: opts.county,
    },
    officeTitle: opts.officeTitle,
    bodyName: opts.bodyName,
    holder: opts.holder,
    role: opts.role ?? null,
    termStart: opts.termStart ?? null,
    termEnd: opts.termEnd ?? null,
    meetingSchedule: schedule,
    sourceUrl: opts.sourceUrl,
    quote: quoteParts.join(' | '),
    readOn: opts.readOn,
    asOf: opts.asOf ?? null,
  });
  return rowCarriesContact(row) ? null : row;
}

/** Splits an HTML fragment into clean text lines while inserting newlines at block boundaries and `<br>`. */
function htmlToBlockLines(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, svg').remove();
  $('br').replaceWith('\n');
  $('p, div, li, tr, h1, h2, h3, h4, h5, h6, td, th, dt, dd, section, article').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  return $.text()
    .split('\n')
    .map((l) =>
      l
        .replace(/\u200b/gu, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter((l) => l !== '');
}

// ============================================================================
// 1. AUGLAIZE COUNTY — 14 township subpages on www2.auglaizecounty.org
// ============================================================================

export function extractAuglaizeLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const baseHost = new URL(baseUrl).hostname.toLowerCase();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null) return;
    const parsed = new URL(safe);
    if (parsed.hostname.toLowerCase() !== baseHost) return;
    if (
      /\/county-info\/township-trustees\/[a-z0-9-]+-township-trustees\/?$/iu.test(parsed.pathname)
    ) {
      seen.add(safe);
    }
  });
  return [...seen].sort();
}

export function parseAuglaizeTownshipPage(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-auglaize-townships-directory',
): DirectoryRow[] {
  const lines = htmlToBlockLines(html);
  const headingLine = lines.find((l) => /^[A-Za-z.\s]+Township\s+Trustees$/iu.test(l));
  if (!headingLine) return [];
  const unitName = normalizeOhioUnitName('Auglaize', headingLine.replace(/\s+Trustees$/iu, ''));
  const startIdx = lines.indexOf(headingLine);

  // Extract meeting schedule from the section under "<Township> Meetings".
  let meetingSchedule: string | null = null;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/Zoning\s+Inspector/iu.test(line)) break;
    if (/^Meetings\s+held\b/iu.test(line)) {
      meetingSchedule = sanitizeOhioMeetingSchedule(line);
      break;
    }
  }

  const rows: DirectoryRow[] = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/Township\s+Meetings$/iu.test(line) || /Zoning\s+Inspector/iu.test(line)) break;
    // Strip any glued leading phone number (`Phone: (419)305-4106Grant Shaner - Trustee`)
    const cleanedLine = line.replace(/^Phone\s*:\s*[\d()\s-]+(?=[A-Z])/iu, '').trim();
    const m = /^(.+?)\s*[-–—]\s*(Trustee|Fiscal\s+Officer)\s*$/iu.exec(cleanedLine);
    if (!m?.[1] || !m[2]) continue;
    const isFo = /fiscal/iu.test(m[2]);
    const parsed = parseOhioOfficerName(m[1]);
    if (parsed.holder === null) continue;
    const row = makeOhRow({
      directory,
      county: 'Auglaize',
      unitName,
      unitKind: 'township',
      officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
      bodyName: isFo ? null : 'Board of Trustees',
      holder: parsed.holder,
      role: parsed.role,
      meetingSchedule: isFo ? null : meetingSchedule,
      sourceUrl,
      readOn,
    });
    if (row) rows.push(row);
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 2. BELMONT COUNTY — Page 2 8-column x 2-row grid PDF (16 townships)
// ============================================================================

export function parseBelmontPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-belmont-townships-directory',
  asOf: string | null = '2026-10-01',
): DirectoryRow[] {
  // Page 1 is road foremen / garage contacts only; Page 2 holds the 16-township directory grid.
  const page2 = pages.find((p) =>
    p.some((ln) => ln.some((it) => /BELMONT COUNTY TOWNSHIP TRUSTEES/iu.test(it.str))),
  );
  if (!page2) return [];

  // Find the two township header rows (lines with multiple uppercase township names above "TOWNSHIP").
  const colStarts: number[] = [];
  const headerRows: {
    readonly y: number;
    readonly names: { readonly x: number; readonly name: string }[];
  }[] = [];

  for (let i = 0; i < page2.length; i++) {
    const ln = page2[i];
    const nextLn = page2[i + 1];
    if (!ln || !nextLn) continue;
    const twpCount = nextLn.filter((it) => /^TOWNSHIP$/iu.test(it.str.trim())).length;
    if (twpCount >= 4) {
      const names = ln
        .map((it) => ({ x: it.x, name: words(it.str) }))
        .filter((item) => /^[A-Z][A-Z\s]{2,}$/u.test(item.name));
      headerRows.push({ y: ln[0]?.y ?? 0, names });
      if (colStarts.length === 0) {
        const xs = nextLn
          .filter((it) => /^TOWNSHIP$/iu.test(it.str.trim()))
          .map((it) => it.x)
          .sort((a, b) => a - b);
        for (const x of xs) colStarts.push(x);
      }
    }
  }
  if (headerRows.length === 0 || colStarts.length === 0) return [];

  // Compute column x-boundaries midway between column headers.
  const colBounds: { readonly minX: number; readonly maxX: number }[] = colStarts.map((x, idx) => {
    const prevX = colStarts[idx - 1];
    const nextX = colStarts[idx + 1];
    const prev = prevX === undefined ? -100 : (prevX + x) / 2 - 5;
    const next = nextX === undefined ? 2000 : (x + nextX) / 2 - 5;
    return { minX: prev, maxX: next };
  });

  const rows: DirectoryRow[] = [];
  for (let bandIdx = 0; bandIdx < headerRows.length; bandIdx++) {
    const band = headerRows[bandIdx];
    if (!band) continue;
    const nextBand = headerRows[bandIdx + 1];
    const yTop = band.y + 5;
    const yBottom = nextBand !== undefined ? nextBand.y + 5 : -1000;
    const bandLines = page2.filter((ln) => {
      const y = ln[0]?.y ?? 0;
      return y <= yTop && y > yBottom;
    });

    for (const bound of colBounds) {
      const colLines: string[] = [];
      for (const ln of bandLines) {
        const cell = words(rangeX(ln, bound.minX, bound.maxX));
        if (cell !== '') colLines.push(cell);
      }
      if (colLines.length < 3) continue;
      const rawName = colLines[0] ?? '';
      if (!/^[A-Z][A-Z\s]+$/u.test(rawName)) continue;
      const unitName = normalizeOhioUnitName('Belmont', rawName);

      // Extract meeting schedule from lines starting with "Meet".
      const meetIdx = colLines.findIndex((l) => /^Meet\b/iu.test(l));
      const meetingSchedule =
        meetIdx >= 0
          ? sanitizeOhioMeetingSchedule(colLines.slice(meetIdx, meetIdx + 3).join(' '))
          : null;

      let currentRole: 'Fiscal Officer' | 'Trustee' | null = null;
      for (let i = 1; i < colLines.length; i++) {
        const line = colLines[i] ?? '';
        if (/^TOWNSHIP$/iu.test(line)) continue;
        if (/^Meet\b/iu.test(line)) break;
        if (/^Fiscal\s+Officer$/iu.test(line)) {
          currentRole = 'Fiscal Officer';
          continue;
        }
        if (/^Trustee$/iu.test(line)) {
          currentRole = 'Trustee';
          continue;
        }
        if (currentRole !== null && !CONTACT_SIGNAL_RE.test(line)) {
          const parsed = parseOhioOfficerName(line);
          if (parsed.holder !== null) {
            const row = makeOhRow({
              directory,
              county: 'Belmont',
              unitName,
              unitKind: 'township',
              officeTitle: currentRole,
              bodyName: currentRole === 'Trustee' ? 'Board of Trustees' : null,
              holder: parsed.holder,
              role: parsed.role,
              meetingSchedule: currentRole === 'Trustee' ? meetingSchedule : null,
              sourceUrl,
              readOn,
              asOf,
            });
            if (row) rows.push(row);
            currentRole = null;
          }
        }
      }
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 3. CLINTON COUNTY — 2-page PDF (13 townships + meeting schedules)
// ============================================================================

export function parseClintonPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-clinton-townships-directory',
  asOf: string | null = '2026',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;
  let pending: {
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly holder: HolderName;
    readonly role: string | null;
  }[] = [];
  let currentSchedule: string | null = null;

  const flush = () => {
    if (!currentTownship) return;
    for (const item of pending) {
      const row = makeOhRow({
        directory,
        county: 'Clinton',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: item.officeTitle,
        bodyName: item.officeTitle === 'Trustee' ? 'Board of Trustees' : null,
        holder: item.holder,
        role: item.role,
        meetingSchedule: item.officeTitle === 'Trustee' ? currentSchedule : null,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
    pending = [];
    currentSchedule = null;
  };

  for (const page of pages) {
    for (const ln of page) {
      const full = words(ln.map((it) => it.str).join(' '));
      const left = words(rangeX(ln, 0, 265));
      if (/^TOWNSHIP\s+TRUSTEES$/iu.test(full) || /^202\d\s*[-–—]\s*Township/iu.test(full)) {
        continue;
      }
      if (/^Meet\b/iu.test(full)) {
        currentSchedule = sanitizeOhioMeetingSchedule(full);
        continue;
      }
      const twpMatch = /^([A-Za-z.\s]+?)\s+Township\b/iu.exec(left);
      if (twpMatch?.[1] !== undefined && !/,/u.test(left)) {
        flush();
        currentTownship = normalizeOhioUnitName('Clinton', twpMatch[1]);
        continue;
      }
      if (!currentTownship || left === '') continue;
      const parsed = parseOhioOfficerName(left);
      if (parsed.holder === null) continue;
      pending.push({
        officeTitle: parsed.isFiscalOfficer ? 'Fiscal Officer' : 'Trustee',
        holder: parsed.holder,
        role: parsed.role,
      });
    }
  }
  flush();
  return finalizeOhioRows(rows);
}

// ============================================================================
// 4. COSHOCTON COUNTY — 3-page PDF (22 townships)
// ============================================================================

export function parseCoshoctonPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-coshocton-townships-directory',
  asOf: string | null = '2026-07',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;

  for (const page of pages) {
    for (const ln of page) {
      const full = words(ln.map((it) => it.str).join(' '));
      if (/^202\d\s+TOWNSHIP\s+TRUSTEES/iu.test(full)) continue;
      // Centered township header (single cell around x=240..310, all caps)
      if (ln.length === 1 && (ln[0]?.x ?? 0) > 200 && /^[A-Z][A-Z\s]+$/u.test(full)) {
        currentTownship = normalizeOhioUnitName('Coshocton', full);
        continue;
      }
      if (!currentTownship) continue;
      const nameRaw = words(rangeX(ln, 0, 135));
      const roleRaw = words(rangeX(ln, 440, 620));
      if (nameRaw === '' || roleRaw === '') continue;
      const isFo = /^Fiscal\s+Officer$/iu.test(roleRaw);
      const isTrustee = /^Trustee$/iu.test(roleRaw);
      if (!isFo && !isTrustee) continue;
      const parsed = parseOhioOfficerName(nameRaw);
      if (parsed.holder === null) continue;
      const row = makeOhRow({
        directory,
        county: 'Coshocton',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
        bodyName: isTrustee ? 'Board of Trustees' : null,
        holder: parsed.holder,
        role: parsed.role,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 5. DEFIANCE COUNTY — 2-page 3-column PDF (12 townships + meeting schedules)
// ============================================================================

export function parseDefiancePdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-defiance-townships-directory',
  asOf: string | null = '2026-06-10',
): DirectoryRow[] {
  const colBands = [
    { minX: 0, maxX: 270 },
    { minX: 270, maxX: 525 },
    { minX: 525, maxX: 900 },
  ] as const;

  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    for (const band of colBands) {
      // Collect items in this column, merging PDF superscript ordinals (`2 nd`) that sit 2-5pt above the baseline.
      const colItems = page
        .flatMap((ln) => ln.filter((it) => it.x >= band.minX && it.x < band.maxX))
        .sort((a, b) => b.y - a.y || a.x - b.x);

      const colLines: { y: number; items: { x: number; str: string }[] }[] = [];
      for (const it of colItems) {
        const last = colLines.at(-1);
        if (last !== undefined && Math.abs(last.y - it.y) <= 4.5) {
          last.items.push({ x: it.x, str: it.str });
        } else {
          colLines.push({ y: it.y, items: [{ x: it.x, str: it.str }] });
        }
      }
      const textLines = colLines.map((cl) =>
        words(
          cl.items
            .sort((a, b) => a.x - b.x)
            .map((i) => i.str)
            .join(' '),
        ),
      );

      let currentTownship: string | null = null;
      let section: 'trustees' | 'fiscal' | 'other' | null = null;
      let pending: {
        readonly officeTitle: 'Trustee' | 'Fiscal Officer';
        readonly holder: HolderName;
      }[] = [];
      let schedule: string | null = null;

      const flush = () => {
        if (!currentTownship) return;
        for (const item of pending) {
          const row = makeOhRow({
            directory,
            county: 'Defiance',
            unitName: currentTownship,
            unitKind: 'township',
            officeTitle: item.officeTitle,
            bodyName: item.officeTitle === 'Trustee' ? 'Board of Trustees' : null,
            holder: item.holder,
            meetingSchedule: item.officeTitle === 'Trustee' ? schedule : null,
            sourceUrl,
            readOn,
            asOf,
          });
          if (row) rows.push(row);
        }
        pending = [];
        schedule = null;
      };

      for (let i = 0; i < textLines.length; i++) {
        const line = textLines[i] ?? '';
        // Skip county-officer listings (Page 2 col 1)
        const twpMatch = /^([A-Za-z\s]+?)\s+Township\b(?:\s*[-–—]|\s|$)/iu.exec(line);
        if (
          twpMatch?.[1] !== undefined &&
          !/^(?:Defiance\s+County|Meeting|Zoning|Trustees|Fiscal)/iu.test(line)
        ) {
          flush();
          currentTownship = normalizeOhioUnitName('Defiance', twpMatch[1]);
          section = null;
          continue;
        }
        if (!currentTownship) continue;

        if (/^Trustees\s*:/iu.test(line)) {
          section = 'trustees';
          const rest = line
            .replace(/^Trustees\s*:\s*/iu, '')
            .replace(/\b\d{3}-\d{3}-\d{4}.*$/u, '')
            .trim();
          if (rest !== '') {
            const parsed = parseOhioOfficerName(rest);
            if (parsed.holder) pending.push({ officeTitle: 'Trustee', holder: parsed.holder });
          }
          continue;
        }
        if (/^Fiscal\s+Officer\s*:/iu.test(line)) {
          section = 'fiscal';
          const rest = line
            .replace(/^Fiscal\s+Officer\s*:\s*/iu, '')
            .replace(/\b\d{3}-\d{3}-\d{4}.*$/u, '')
            .trim();
          if (rest !== '') {
            const parsed = parseOhioOfficerName(rest);
            if (parsed.holder) {
              pending.push({ officeTitle: 'Fiscal Officer', holder: parsed.holder });
              section = 'other';
            }
          }
          continue;
        }
        if (/^Zoning\s*:/iu.test(line)) {
          section = 'other';
          continue;
        }
        if (/^Meeting\s*:/iu.test(line)) {
          section = 'other';
          const combined = `${line} ${textLines[i + 1] ?? ''}`;
          schedule = sanitizeOhioMeetingSchedule(combined);
          continue;
        }

        if (section === 'trustees' || section === 'fiscal') {
          // Strip trailing phone number on the same line (`Jane Doe 555-555-0101`)
          const beforePhone = line.replace(/\s+\d{3}-\d{3}-\d{4}.*$/u, '').trim();
          if (
            beforePhone === '' ||
            /^\d/.test(beforePhone) ||
            CONTACT_SIGNAL_RE.test(beforePhone)
          ) {
            continue;
          }
          // Skip city/state/zip lines (`Hicksville, OH 43526`)
          if (/,\s*OH\b/iu.test(beforePhone)) continue;
          const parsed = parseOhioOfficerName(beforePhone);
          if (parsed.holder) {
            pending.push({
              officeTitle: section === 'fiscal' ? 'Fiscal Officer' : 'Trustee',
              holder: parsed.holder,
            });
            if (section === 'fiscal') section = 'other';
          }
        }
      }
      flush();
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 6. HARDIN COUNTY — 15-page PDF (1 township/page + meeting schedules)
// ============================================================================

export function parseHardinPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-hardin-townships-directory',
  asOf: string | null = '2026-11-09',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    const pageTexts = page.map((ln) => words(ln.map((it) => it.str).join(' ')));
    const twpLine = pageTexts.find((l) => /^[A-Z][A-Z\s]+TOWNSHIP$/u.test(l));
    if (!twpLine) continue;
    const unitName = normalizeOhioUnitName('Hardin', twpLine);

    // Meeting sentence spans 1-3 lines starting with "The <Name> Township Board of Trustees meet(s)"
    const meetIdx = pageTexts.findIndex((l) => /\bBoard\s+of\s+Trustees\s+meets?\b/iu.test(l));
    const meetingSchedule =
      meetIdx >= 0
        ? sanitizeOhioMeetingSchedule(pageTexts.slice(meetIdx, meetIdx + 3).join(' '))
        : null;

    // Locate every role label item (`Fiscal Officer`, `Trustee`, `Zoning Officer`, `Cemetery Sexton`)
    // and pair each elected role with the nearest text item directly underneath within ±70pt horizontally.
    const allItems = page.flatMap((ln) => ln);
    for (const label of allItems) {
      const labelText = words(label.str);
      const isFo = /^Fiscal\s+Officer$/iu.test(labelText);
      const isTrustee = /^Trustee$/iu.test(labelText);
      if (!isFo && !isTrustee) continue;

      // Find items directly below this label (y smaller by 5..26pt, x within ±65pt)
      const candidates = allItems
        .filter(
          (it) =>
            it.y < label.y - 4 &&
            it.y >= label.y - 26 &&
            Math.abs(it.x - label.x) <= 65 &&
            !/^(?:Fiscal\s+Officer|Trustee|Zoning|Cemetery|Road)/iu.test(words(it.str)),
        )
        .sort((a, b) => b.y - a.y || a.x - b.x);

      const firstCandidate = candidates[0];
      if (!firstCandidate) continue;
      // Group the topmost line beneath the label
      const topY = firstCandidate.y;
      const nameText = words(
        candidates
          .filter((it) => Math.abs(it.y - topY) <= 3)
          .sort((a, b) => a.x - b.x)
          .map((it) => it.str)
          .join(' '),
      );
      const parsed = parseOhioOfficerName(nameText);
      if (parsed.holder === null) continue;
      const row = makeOhRow({
        directory,
        county: 'Hardin',
        unitName,
        unitKind: 'township',
        officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
        bodyName: isTrustee ? 'Board of Trustees' : null,
        holder: parsed.holder,
        role: parsed.role,
        meetingSchedule: isTrustee ? meetingSchedule : null,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 7. HOCKING COUNTY — 2-page 3-column brochure PDF (11 townships)
// ============================================================================

export function parseHockingPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-hocking-townships-directory',
  asOf: string | null = '2026',
): DirectoryRow[] {
  const colBands = [
    { minX: 0, maxX: 255 },
    { minX: 255, maxX: 520 },
    { minX: 520, maxX: 900 },
  ] as const;

  const rows: DirectoryRow[] = [];
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    if (!page) continue;
    // Page 2 columns 2 and 3 are County Engineer's Office staff & cover — only col 1 has townships!
    const bands = pIdx === 0 ? colBands : [colBands[0]];
    for (const band of bands) {
      let currentTownship: string | null = null;
      for (const ln of page) {
        // Keep only the left sub-band of each column (exclude right-aligned phone numbers at colStart+170)
        const nameBand = words(rangeX(ln, band.minX, band.minX + 175));
        if (nameBand === '') continue;
        const twpMatch = /^([A-Z][A-Z\s]+?)\s+TOWNSHIP$/u.exec(nameBand);
        if (twpMatch?.[1] !== undefined) {
          currentTownship = normalizeOhioUnitName('Hocking', twpMatch[1]);
          continue;
        }
        if (!currentTownship) continue;
        // Skip street addresses (`123 Main St`, `PO Box 1`) and city/state/zip (`Logan, Ohio 43138`)
        if (
          /^\d/u.test(nameBand) ||
          /^PO\s+BOX\b/iu.test(nameBand) ||
          /,\s*Ohio\b/iu.test(nameBand) ||
          /,\s*OH\b/iu.test(nameBand)
        ) {
          continue;
        }
        // Only all-caps officer lines (`CINDY HUFFMAN, FISCAL OFFICER` or `JOE EVELAND`)
        if (!/^[A-Z][A-Z.\s,'-]+$/u.test(nameBand)) continue;
        const parsed = parseOhioOfficerName(nameBand);
        if (parsed.holder === null) continue;
        const row = makeOhRow({
          directory,
          county: 'Hocking',
          unitName: currentTownship,
          unitKind: 'township',
          officeTitle: parsed.isFiscalOfficer ? 'Fiscal Officer' : 'Trustee',
          bodyName: parsed.isFiscalOfficer ? null : 'Board of Trustees',
          holder: parsed.holder,
          role: parsed.role,
          sourceUrl,
          readOn,
          asOf,
        });
        if (row) rows.push(row);
      }
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 8. HOLMES COUNTY — Single HTML page (14 townships + meeting schedules)
// ============================================================================

export function parseHolmesHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-holmes-townships-directory',
  asOf: string | null = '2026',
): DirectoryRow[] {
  const lines = htmlToBlockLines(html);
  const rows: DirectoryRow[] = [];

  let currentTownship: string | null = null;
  let currentRole: 'Trustee' | 'Fiscal Officer' | null = null;
  let pending: {
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly holder: HolderName;
  }[] = [];
  let schedule: string | null = null;
  let sawTrusteesForCurrent = 0;

  const flush = () => {
    if (!currentTownship) return;
    for (const item of pending) {
      const row = makeOhRow({
        directory,
        county: 'Holmes',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: item.officeTitle,
        bodyName: item.officeTitle === 'Trustee' ? 'Board of Trustees' : null,
        holder: item.holder,
        meetingSchedule: item.officeTitle === 'Trustee' ? schedule : null,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
    pending = [];
    schedule = null;
    sawTrusteesForCurrent = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/^©\s*202\d/u.test(line)) break;

    if (/^Meeting\s+place\s*&\s*time\s*:/iu.test(line)) {
      const meetChunk: string[] = [line];
      let j = i + 1;
      while (j < lines.length && j < i + 8) {
        const nextL = lines[j] ?? '';
        if (
          /^©\s*202\d/u.test(nextL) ||
          /^[A-Za-z\s]+TOWNSHIP\s+(?:TRUSTEE|FISCAL\s+OFFICER)$/iu.test(nextL) ||
          (/^[A-Za-z]+$/u.test(nextL) &&
            /^TOWNSHIP\s+(?:TRUSTEE|FISCAL\s+OFFICER)$/iu.test(lines[j + 1] ?? ''))
        ) {
          break;
        }
        meetChunk.push(nextL);
        j += 1;
      }
      schedule = sanitizeOhioMeetingSchedule(meetChunk.join(' '));
      flush();
      currentTownship = null;
      currentRole = null;
      i = j - 1;
      continue;
    }

    // Inline heading: "BERLIN TOWNSHIP TRUSTEE" or "BERLIN TOWNSHIP FISCAL OFFICER"
    const inlineHeading = /^([A-Za-z\s]+?)\s+TOWNSHIP\s+(TRUSTEE|FISCAL\s+OFFICER)$/iu.exec(line);
    if (inlineHeading?.[1] !== undefined && inlineHeading[2] !== undefined) {
      const twp = normalizeOhioUnitName('Holmes', inlineHeading[1]);
      if (currentTownship !== null && currentTownship !== twp) flush();
      currentTownship = twp;
      const isFo = /fiscal/iu.test(inlineHeading[2]);
      // Guard against Holmes' Mechanic Township typo where the Fiscal Officer heading prints "TOWNSHIP TRUSTEE"
      if (!isFo && sawTrusteesForCurrent >= OH_TOWNSHIP_MAX_TRUSTEES) {
        currentRole = null;
      } else {
        currentRole = isFo ? 'Fiscal Officer' : 'Trustee';
      }
      continue;
    }

    // Two-line heading: "MONROE" followed by "TOWNSHIP TRUSTEE" or "TOWNSHIP FISCAL OFFICER"
    const nextLine = lines[i + 1] ?? '';
    if (/^[A-Za-z]+$/u.test(line) && /^TOWNSHIP\s+(TRUSTEE|FISCAL\s+OFFICER)$/iu.test(nextLine)) {
      const twp = normalizeOhioUnitName('Holmes', line);
      if (currentTownship !== null && currentTownship !== twp) flush();
      currentTownship = twp;
      const isFo = /fiscal/iu.test(nextLine);
      if (!isFo && sawTrusteesForCurrent >= OH_TOWNSHIP_MAX_TRUSTEES) {
        currentRole = null;
      } else {
        currentRole = isFo ? 'Fiscal Officer' : 'Trustee';
      }
      i += 1;
      continue;
    }

    if (!currentTownship || !currentRole) continue;
    // Skip address/phone/email lines
    if (
      /^\d/u.test(line) ||
      /Phone|Ohio\s+\d{5}|OH\s+\d{5}|@/iu.test(line) ||
      CONTACT_SIGNAL_RE.test(line)
    ) {
      continue;
    }
    const parsed = parseOhioOfficerName(line);
    if (parsed.holder) {
      pending.push({ officeTitle: currentRole, holder: parsed.holder });
      if (currentRole === 'Trustee') sawTrusteesForCurrent += 1;
    }
  }
  flush();
  return finalizeOhioRows(rows);
}

// ============================================================================
// 9. HURON COUNTY — Single HTML page (19 townships + terms + meeting schedules)
// ============================================================================

export function parseHuronHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-huron-townships-directory',
): DirectoryRow[] {
  const lines = htmlToBlockLines(html);
  const startIdx = lines.findIndex((l) => /HURON\s+COUNTY\s+TOWNSHIPS/iu.test(l));
  if (startIdx < 0) return [];

  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;
  let currentSchedule: string | null = null;
  let activeOfficer: {
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly holder: HolderName;
    readonly role: string | null;
  } | null = null;

  const commitOfficer = (termStart: string | null, termEnd: string | null) => {
    if (!currentTownship || !activeOfficer) return;
    // Under R.C. 507.01, Ohio township fiscal officer terms run April 1 – March 31, while
    // trustee terms (R.C. 505.01) run January 1 – December 31. Use the statutory term dates
    // when a Huron township row omits the "(F)" marker (e.g. Peru and Ripley).
    const isStatutoryFo =
      activeOfficer.officeTitle === 'Fiscal Officer' ||
      (termEnd !== null && termEnd.endsWith('-03-31')) ||
      (termStart !== null && termStart.endsWith('-04-01'));
    const officeTitle = isStatutoryFo ? 'Fiscal Officer' : 'Trustee';
    const row = makeOhRow({
      directory,
      county: 'Huron',
      unitName: currentTownship,
      unitKind: 'township',
      officeTitle,
      bodyName: officeTitle === 'Trustee' ? 'Board of Trustees' : null,
      holder: activeOfficer.holder,
      role: activeOfficer.role,
      termStart,
      termEnd,
      meetingSchedule: officeTitle === 'Trustee' ? currentSchedule : null,
      sourceUrl,
      readOn,
    });
    if (row) rows.push(row);
    activeOfficer = null;
  };

  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (
      /^Department$/iu.test(line) ||
      /^Services$/iu.test(line) ||
      /^Popular\s+Links$/iu.test(line)
    ) {
      commitOfficer(null, null);
      break;
    }
    if (/^F\s*=\s*Fiscal\s+Officer$/iu.test(line)) continue;

    // Township header line: "BRONSONMeetings: Last Wednesday..." or "BRONSON" followed by "Meetings: ..."
    const gluedHeader = /^([A-Z][A-Z\s]+?)Meetings\s*:\s*(.+)$/u.exec(line);
    if (gluedHeader?.[1] !== undefined && gluedHeader[2] !== undefined) {
      commitOfficer(null, null);
      currentTownship = normalizeOhioUnitName('Huron', gluedHeader[1]);
      currentSchedule = sanitizeOhioMeetingSchedule(gluedHeader[2]);
      continue;
    }
    const nextLine = lines[i + 1] ?? '';
    if (/^[A-Z][A-Z\s]{2,25}$/u.test(line) && /^Meetings\s*:/iu.test(nextLine)) {
      commitOfficer(null, null);
      currentTownship = normalizeOhioUnitName('Huron', line);
      currentSchedule = sanitizeOhioMeetingSchedule(nextLine);
      i += 1;
      continue;
    }

    if (!currentTownship) continue;

    if (/^Commences\s*:/iu.test(line)) {
      const startMatch = /Commences\s*:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(line);
      const endMatch = /Expires\s*:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(line);
      const nextEnd =
        endMatch === null ? /Expires\s*:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(nextLine) : null;
      commitOfficer(parseSlashDate(startMatch?.[1]), parseSlashDate(endMatch?.[1] ?? nextEnd?.[1]));
      if (nextEnd !== null) i += 1;
      continue;
    }
    if (/^Expires\s*:/iu.test(line)) {
      const endMatch = /Expires\s*:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(line);
      commitOfficer(null, parseSlashDate(endMatch?.[1]));
      continue;
    }
    if (
      /^\d/u.test(line) ||
      /Phone:|Email:|,\s*OH\s+\d{5}/iu.test(line) ||
      CONTACT_SIGNAL_RE.test(line)
    ) {
      continue;
    }

    // Name line (ALL CAPS, optionally ending with `(F)` or `*Appointed*`)
    const withoutAppt = line.replace(/\s*\*?\s*Appointed\s*\*?\s*$/iu, '').trim();
    if (/^[A-Z][A-Z.\s'-]+(?:\s*\(F\))?$/u.test(withoutAppt)) {
      commitOfficer(null, null);
      const parsed = parseOhioOfficerName(withoutAppt);
      if (parsed.holder) {
        activeOfficer = {
          officeTitle: parsed.isFiscalOfficer ? 'Fiscal Officer' : 'Trustee',
          holder: parsed.holder,
          role: parsed.role,
        };
      }
    }
  }
  commitOfficer(null, null);
  return finalizeOhioRows(rows);
}

// ============================================================================
// 10. JACKSON COUNTY — 2-page PDF (12 townships + term start/end)
// ============================================================================

export function parseJacksonPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-jackson-townships-directory',
  asOf: string | null = '2026-08',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;

  for (const page of pages) {
    for (const ln of page) {
      const full = words(ln.map((it) => it.str).join(' '));
      if (/^202\d\s+Elected\s+Officials/iu.test(full) || /^OFFICE\s+NAME\b/iu.test(full)) {
        continue;
      }
      const officeRaw = words(rangeX(ln, 0, 108));
      const nameRaw = words(rangeX(ln, 108, 225));
      const termStartRaw = words(rangeX(ln, 225, 275));
      const termEndRaw = words(rangeX(ln, 275, 325));

      if (
        officeRaw !== '' &&
        nameRaw === '' &&
        !/^(?:Trustee|Fiscal\s+Officer)$/iu.test(officeRaw)
      ) {
        currentTownship = normalizeOhioUnitName('Jackson', officeRaw);
        continue;
      }
      if (!currentTownship) continue;
      const isFo = /^Fiscal\s+Officer$/iu.test(officeRaw);
      const isTrustee = /^Trustee$/iu.test(officeRaw);
      if (!isFo && !isTrustee) continue;
      const parsed = parseOhioOfficerName(nameRaw);
      if (parsed.holder === null) continue;
      const row = makeOhRow({
        directory,
        county: 'Jackson',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
        bodyName: isTrustee ? 'Board of Trustees' : null,
        holder: parsed.holder,
        role: parsed.role,
        termStart: parseSlashDate(termStartRaw),
        termEnd: parseSlashDate(termEndRaw),
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 11. KNOX COUNTY — 4-page PDF (22 townships + 6 villages + 1 city + meetings)
// ============================================================================

export function parseKnoxPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-knox-local-directory',
  asOf: string | null = '2026-12-14',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentSchedule: string | null = null;

  for (const page of pages) {
    for (const ln of page) {
      const full = words(ln.map((it) => it.str).join(' '));
      if (
        /^202\d\s+RPC\s+Representatives/iu.test(full) ||
        /^UNZONED\b/iu.test(full) ||
        /^\d+$/u.test(full)
      ) {
        continue;
      }

      // Unit headers sit at x≈20 and start with "<NAME> TOWNSHIP" or "VILLAGE OF <NAME>" or "CITY OF <NAME>"
      const twpHeader = /^([A-Z][A-Z\s]+?)\s+TOWNSHIP\b(.*)$/u.exec(full);
      if (twpHeader?.[1] !== undefined) {
        currentUnit = {
          name: normalizeOhioUnitName('Knox', twpHeader[1]),
          kind: 'township',
        };
        const rest = twpHeader[2] ?? '';
        const meetMatch = /Meetings\s*:\s*(.+)$/iu.exec(rest);
        currentSchedule = meetMatch?.[1] ? sanitizeOhioMeetingSchedule(meetMatch[1]) : null;
        continue;
      }
      const muniHeader =
        /^(VILLAGE|CITY)\s+OF\s+([A-Z][A-Z/\s]+?)(?:,|\s+NOT\s+MEMBERS|$)(.*)$/u.exec(full);
      if (muniHeader?.[1] !== undefined && muniHeader[2] !== undefined) {
        currentUnit = {
          name: normalizeOhioUnitName('Knox', muniHeader[2]),
          kind: muniHeader[1].toLowerCase() === 'city' ? 'city' : 'village',
        };
        const meetMatch = /Meetings\s*:\s*(.+)$/iu.exec(full);
        currentSchedule = meetMatch?.[1] ? sanitizeOhioMeetingSchedule(meetMatch[1]) : null;
        continue;
      }

      if (!currentUnit) continue;
      const roleCol = words(rangeX(ln, 0, 140));
      const nameCol = words(rangeX(ln, 140, 232));
      if (roleCol === '' || nameCol === '') continue;

      // Skip appointed/non-elected roles
      if (/Zoning|Development|Town\s+Hall|Fire\s+District|COJFD|contact/iu.test(roleCol)) {
        continue;
      }

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let attachSchedule = false;

      if (currentUnit.kind === 'township') {
        if (/\bTrustee\b/iu.test(roleCol)) {
          officeTitle = 'Trustee';
          bodyName = 'Board of Trustees';
          attachSchedule = true;
        } else if (/\bFiscal\s+Officer\b/iu.test(roleCol)) {
          officeTitle = 'Fiscal Officer';
          bodyName = null;
        }
      } else {
        if (/\bMayor\b/iu.test(roleCol)) {
          officeTitle = 'Mayor';
          bodyName = null;
        } else if (/\bCouncil\b/iu.test(roleCol)) {
          officeTitle = 'Council Member';
          bodyName = currentUnit.kind === 'city' ? 'City Council' : 'Village Council';
          attachSchedule = true;
        } else if (currentUnit.kind === 'city' && /\bTreasurer\b/iu.test(roleCol)) {
          officeTitle = 'Treasurer';
          bodyName = null;
        }
      }

      if (officeTitle === null) continue;
      const parsed = parseOhioOfficerName(nameCol);
      if (parsed.holder === null) continue;
      const row = makeOhRow({
        directory,
        county: 'Knox',
        unitName: currentUnit.name,
        unitKind: currentUnit.kind,
        officeTitle,
        bodyName,
        holder: parsed.holder,
        role: parsed.role,
        meetingSchedule: attachSchedule ? currentSchedule : null,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 12. LOGAN COUNTY — LUC Regional Planning Commission township subpages
// ============================================================================

export function extractLoganLucLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const baseHost = new URL(baseUrl).hostname.toLowerCase();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null) return;
    const parsed = new URL(safe);
    if (parsed.hostname.toLowerCase() !== baseHost) return;
    if (/^\/[a-z-]+township\/?$/iu.test(parsed.pathname)) {
      seen.add(safe);
    }
  });
  return [...seen].sort();
}

export function parseLoganTownshipPage(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-logan-townships-directory',
): DirectoryRow[] {
  const lines = htmlToBlockLines(html);
  // Derive township name from the page's "<Name> Township," title line (NOT the nav menu's "Union Township")
  // or fall back to the URL slug (`bloomfieldtownship` -> `Bloomfield`).
  const slug = new URL(sourceUrl).pathname.replace(/^\/|\/$/gu, '').replace(/-?township$/iu, '');
  const heading = lines.find((l) => /^[A-Za-z.\s]+Township,\s*$/iu.test(l));
  const rawName = heading !== undefined ? heading : slug.replace(/-/gu, ' ');
  if (rawName === '') return [];
  const unitName = normalizeOhioUnitName('Logan', rawName);

  // Extract meeting schedule
  const meetIdx = lines.findIndex((l) => /Meeting\s+Time\s*:/iu.test(l));
  let meetingSchedule: string | null = null;
  if (meetIdx >= 0) {
    for (let j = meetIdx; j <= Math.min(lines.length - 1, meetIdx + 3); j++) {
      const candidate = sanitizeOhioMeetingSchedule(lines[j]);
      if (candidate !== null) {
        meetingSchedule = candidate;
        break;
      }
    }
  }

  const rows: DirectoryRow[] = [];
  let section: 'trustees' | 'fiscal' | null = null;
  for (const line of lines) {
    if (/Trustees\s+Information/iu.test(line)) {
      section = 'trustees';
      continue;
    }
    if (/Fiscal\s+Officer\s+Information/iu.test(line)) {
      section = 'fiscal';
      continue;
    }
    if (
      /Zoning\s+Officer|Zoning\s+Commission|Board\s+of\s+Zoning|Meeting\s+Time|is\s+zoned|PUBLIC\s+NOTICE|Special\s+Meetings/iu.test(
        line,
      )
    ) {
      section = null;
      continue;
    }
    if (!section) continue;
    if (/^Email\s*:/iu.test(line) || /@/u.test(line)) continue;

    // Lines look like: "Jane Doe, Chairperson, 555-555-0101" or "John Smith, (555) 555-0102, Vice-President"
    // Extract optional role before stripping phone number!
    let role: string | null = null;
    if (/\bVice[- ]?President\b/iu.test(line)) role = 'Vice President';
    else if (/\bPresident\b/iu.test(line)) role = 'President';
    else if (/\bVice[- ]?Chair(?:person|man|woman)?\b/iu.test(line)) role = 'Vice Chair';
    else if (/\bChair(?:person|man|woman)?\b/iu.test(line)) role = 'Chair';

    const nameOnly = line
      .replace(/,?\s*\(?\d{3}\)?[-.\s]+\d{3}[-.\s]+\d{4}.*$/u, '')
      .replace(
        /,?\s*\(?(?:Vice[- ]?President|President|Vice[- ]?Chair(?:person|man|woman)?|Chair(?:person|man|woman)?|Trustee)\)?.*$/iu,
        '',
      )
      .trim();
    const parsed = parseOhioOfficerName(nameOnly);
    if (parsed.holder === null) continue;
    const row = makeOhRow({
      directory,
      county: 'Logan',
      unitName,
      unitKind: 'township',
      officeTitle: section === 'fiscal' ? 'Fiscal Officer' : 'Trustee',
      bodyName: section === 'fiscal' ? null : 'Board of Trustees',
      holder: parsed.holder,
      role: role ?? parsed.role,
      meetingSchedule: section === 'fiscal' ? null : meetingSchedule,
      sourceUrl,
      readOn,
    });
    if (row) rows.push(row);
    if (section === 'fiscal') section = null;
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 13. MARION COUNTY — 15 township subpages on www.co.marion.oh.us
// ============================================================================

export function extractMarionLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const baseHost = new URL(baseUrl).hostname.toLowerCase();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null) return;
    const parsed = new URL(safe);
    if (parsed.hostname.toLowerCase() !== baseHost) return;
    if (/\/community\/townships\/(?!index\.php)[a-z_]+\.php$/iu.test(parsed.pathname)) {
      seen.add(safe);
    }
  });
  return [...seen].sort();
}

export function parseMarionTownshipPage(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-marion-townships-directory',
): DirectoryRow[] {
  const slug =
    new URL(sourceUrl).pathname
      .split('/')
      .pop()
      ?.replace(/\.php$/iu, '') ?? '';
  if (slug === '' || slug.toLowerCase() === 'index') return [];
  const unitName = normalizeOhioUnitName('Marion', slug.replace(/_/gu, ' '));

  const lines = htmlToBlockLines(html);
  const startIdx = lines.findIndex((l) => /(?:^|[\s/])Township\s+Trustees$/iu.test(l));
  if (startIdx < 0) return [];

  // Look on or just before "Township Trustees" for a "Meetings:" line
  let meetingSchedule: string | null = null;
  for (let i = Math.max(0, startIdx - 5); i <= startIdx; i++) {
    const l = lines[i] ?? '';
    if (/^Meetings?\s*:/iu.test(l)) {
      meetingSchedule = sanitizeOhioMeetingSchedule(l);
      break;
    }
  }

  const rows: DirectoryRow[] = [];
  let section: 'trustees' | 'fiscal' = 'trustees';
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (
      /^Zoning\s+Inspector/iu.test(line) ||
      /^View\s+All\s+News/iu.test(line) ||
      /^Road\s+/iu.test(line)
    ) {
      break;
    }
    if (/(?:^|[\s\d])Fiscal\s+Officer$/iu.test(line)) {
      section = 'fiscal';
      continue;
    }
    if (
      /^\d/u.test(line) ||
      /^(?:Phone|Email|Fax|P\.?O\.?\s*Box|Address|Website|Web)/iu.test(line)
    ) {
      continue;
    }
    if (/,\s*(?:Ohio|OH)\b/iu.test(line) || CONTACT_SIGNAL_RE.test(line)) continue;

    const parsed = parseOhioOfficerName(line);
    if (parsed.holder === null) continue;
    const row = makeOhRow({
      directory,
      county: 'Marion',
      unitName,
      unitKind: 'township',
      officeTitle: section === 'fiscal' ? 'Fiscal Officer' : 'Trustee',
      bodyName: section === 'fiscal' ? null : 'Board of Trustees',
      holder: parsed.holder,
      role: parsed.role,
      meetingSchedule: section === 'fiscal' ? null : meetingSchedule,
      sourceUrl,
      readOn,
    });
    if (row) rows.push(row);
    if (section === 'fiscal') break;
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 14. PUTNAM COUNTY — 2-page PDF (15 townships + meeting schedules)
// ============================================================================

export function parsePutnamPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-putnam-townships-directory',
  asOf: string | null = '2026-11',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;
  let pending: {
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly holder: HolderName;
    readonly role: string | null;
  }[] = [];
  let meetParts: string[] = [];

  const flush = () => {
    if (!currentTownship) return;
    // Lines 1-2 of right column are day + time; lines 3-4 are address + phone (ignored)
    const schedule = sanitizeOhioMeetingSchedule(meetParts.slice(0, 2).join(' '));
    for (const item of pending) {
      const row = makeOhRow({
        directory,
        county: 'Putnam',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: item.officeTitle,
        bodyName: item.officeTitle === 'Trustee' ? 'Board of Trustees' : null,
        holder: item.holder,
        role: item.role,
        meetingSchedule: item.officeTitle === 'Trustee' ? schedule : null,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
    pending = [];
    meetParts = [];
  };

  for (const page of pages) {
    for (const ln of page) {
      const twpCol = words(rangeX(ln, 0, 110));
      const nameCol = words(rangeX(ln, 110, 225));
      const meetCol = words(rangeX(ln, 540, 900));

      if (
        /^TOWNSHIP$/iu.test(twpCol) ||
        /^PUTNAM\s+COUNTY/iu.test(twpCol) ||
        /\*\s*=\s*Fiscal/iu.test(nameCol)
      ) {
        continue;
      }

      if (twpCol !== '' && /^[A-Z][A-Z\s]+$/u.test(twpCol)) {
        flush();
        currentTownship = normalizeOhioUnitName('Putnam', twpCol);
      }
      if (!currentTownship) continue;

      if (
        meetCol !== '' &&
        meetParts.length < 2 &&
        !/^Ph:/iu.test(meetCol) &&
        !/^P\.?O\.?\s*Box/iu.test(meetCol)
      ) {
        meetParts.push(meetCol);
      }

      if (nameCol !== '') {
        const parsed = parseOhioOfficerName(nameCol);
        if (parsed.holder) {
          pending.push({
            officeTitle: parsed.isFiscalOfficer ? 'Fiscal Officer' : 'Trustee',
            holder: parsed.holder,
            role: parsed.role,
          });
        }
      }
    }
  }
  flush();
  return finalizeOhioRows(rows);
}

// ============================================================================
// 14B. PUTNAM COUNTY — 2026 Village Officials PDF (15 villages: Mayor & Council)
// ============================================================================

/**
 * Parses Putnam County's 2-page `2026 PUTNAM COUNTY VILLAGE OFFICIALS` sheet covering all 15
 * villages. Emits Mayor and Village Council Members while skipping appointed village Fiscal
 * Officers (R.C. 733.262), Village Administrators, home/office phones, emails, and street
 * addresses. Deduplicates any mayor who is also printed in the village's council column (such as
 * Kalida), and emits explicit `Vacant` lines as empty seats.
 */
export function parsePutnamVillagesPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-putnam-villages-directory',
  asOf: string | null = '2026-07',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentVillage: string | null = null;
  let currentMayorKey: string | null = null;
  let mayorCaptured = false;

  for (const page of pages) {
    for (const ln of page) {
      const villageCol = words(rangeX(ln, 0, 79));
      const mayorCol = words(rangeX(ln, 80, 185));
      // Fiscal Officer (186..300), Village Office (301..400), Administrator/Other (401..494),
      // Council phones (565..649), and Council emails (>=650) are strictly ignored.
      const councilCol = words(rangeX(ln, 495, 564));

      if (
        /^VILLAGE$/iu.test(villageCol) ||
        /^202\d\s+PUTNAM\s+COUNTY/iu.test(words(rangeX(ln, 0, 700))) ||
        (/^MAYOR$/iu.test(mayorCol) && /^COUNCIL$/iu.test(words(rangeX(ln, 495, 650))))
      ) {
        continue;
      }

      if (
        villageCol !== '' &&
        /^[A-Z][A-Z\s.'-]+$/u.test(villageCol) &&
        !CONTACT_SIGNAL_RE.test(villageCol)
      ) {
        currentVillage = normalizeOhioUnitName('Putnam', villageCol);
        currentMayorKey = null;
        mayorCaptured = false;
      }
      if (!currentVillage) continue;

      if (!mayorCaptured && mayorCol !== '') {
        if (isExplicitVacancyText(mayorCol)) {
          const vacantMayor = makeOhVacantRow({
            directory,
            county: 'Putnam',
            unitName: currentVillage,
            unitKind: 'village',
            officeTitle: 'Mayor',
            bodyName: null,
            sourceUrl,
            readOn,
            asOf,
          });
          if (vacantMayor) rows.push(vacantMayor);
          mayorCaptured = true;
        } else if (!CONTACT_SIGNAL_RE.test(mayorCol)) {
          const parsedMayor = parseOhioOfficerName(mayorCol);
          if (parsedMayor.holder !== null) {
            currentMayorKey = parsedMayor.holder.full.toLowerCase();
            const row = makeOhRow({
              directory,
              county: 'Putnam',
              unitName: currentVillage,
              unitKind: 'village',
              officeTitle: 'Mayor',
              bodyName: null,
              holder: parsedMayor.holder,
              role: parsedMayor.role,
              sourceUrl,
              readOn,
              asOf,
            });
            if (row) rows.push(row);
            mayorCaptured = true;
          }
        }
      }

      if (councilCol !== '') {
        if (isExplicitVacancyText(councilCol)) {
          const vacantCouncil = makeOhVacantRow({
            directory,
            county: 'Putnam',
            unitName: currentVillage,
            unitKind: 'village',
            officeTitle: 'Village Council Member',
            bodyName: 'Village Council',
            sourceUrl,
            readOn,
            asOf,
          });
          if (vacantCouncil) rows.push(vacantCouncil);
        } else if (!CONTACT_SIGNAL_RE.test(councilCol)) {
          const parsedCouncil = parseOhioOfficerName(councilCol);
          if (parsedCouncil.holder !== null) {
            // Avoid double-seating a mayor whose name is also repeated inside the council column.
            if (
              currentMayorKey !== null &&
              parsedCouncil.holder.full.toLowerCase() === currentMayorKey
            ) {
              continue;
            }
            const row = makeOhRow({
              directory,
              county: 'Putnam',
              unitName: currentVillage,
              unitKind: 'village',
              officeTitle: 'Village Council Member',
              bodyName: 'Village Council',
              holder: parsedCouncil.holder,
              role: parsedCouncil.role,
              sourceUrl,
              readOn,
              asOf,
            });
            if (row) rows.push(row);
          }
        }
      }
    }
  }

  return finalizeOhioRows(rows);
}

// ============================================================================
// 14C. WYANDOT COUNTY — BOE City, Village & School Officials PDF (with term start/end & VACANT)
// ============================================================================

function parseWyandotDateRange(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const matches = [...raw.matchAll(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/gu)];
  const dates: string[] = [];
  for (const m of matches) {
    const iso = parseSlashDate(m[0]);
    if (iso !== null) dates.push(iso);
  }
  if (dates.length >= 2) {
    return { termStart: dates[0] ?? null, termEnd: dates[1] ?? null };
  }
  if (dates.length === 1) {
    return { termStart: null, termEnd: dates[0] ?? null };
  }
  return { termStart: null, termEnd: null };
}

/**
 * Parses the Wyandot County Board of Elections `Election_VillageOfficials.pdf` covering the city
 * of Upper Sandusky, seven villages, and two school boards with explicit term start and term end
 * dates. Primary source for village council seats (including seats filled without a contested
 * race), emitting explicit `VACANT` rows with `holder: null, vacant: true, asOf`, deduplicating
 * repeated mayor lines, dropping expired terms, and stripping all home addresses and phones.
 */
export function parseWyandotVillagesPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-wyandot-villages-directory',
  asOf: string | null = '2026-11-23',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let currentOffice: 'Mayor' | 'Council' | 'Board of Education' | 'skip' | null = null;
  let currentSeat: string | null = null;
  let detectedAsOf = asOf;

  for (const page of pages) {
    for (const ln of page) {
      const full = words(rangeX(ln, 0, 800));
      if (full === '') continue;

      const updatedHeader = /(?:updated|as\s+of|revised)\D{0,20}(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(
        full,
      );
      if (updatedHeader?.[1] !== undefined) {
        detectedAsOf = parseSlashDate(updatedHeader[1]) ?? detectedAsOf;
        continue;
      }
      if (
        /^(?:office|title|position)\s+(?:name|official|holder)/iu.test(full) ||
        /^wyandot\s+county\s+board\s+of\s+elections/iu.test(full)
      ) {
        continue;
      }

      // Detect jurisdiction headings (one body after another: City, Village, or School District).
      const cityMatch =
        /^(?:CITY\s+OF\s+([A-Z][A-Za-z .'-]+)|([A-Z][A-Za-z .'-]+?)\s+CITY)$/iu.exec(full);
      if (cityMatch !== null && !/\d/u.test(full) && !/SCHOOL/iu.test(full)) {
        currentUnit = {
          kind: 'city',
          name: normalizeOhioUnitName('Wyandot', cityMatch[1] ?? cityMatch[2] ?? ''),
        };
        currentOffice = null;
        currentSeat = null;
        continue;
      }
      const villageMatch =
        /^(?:VILLAGE\s+OF\s+([A-Z][A-Za-z .'-]+)|([A-Z][A-Za-z .'-]+?)\s+VILLAGE)$/iu.exec(full);
      if (villageMatch !== null && !/\d/u.test(full) && !/SCHOOL/iu.test(full)) {
        currentUnit = {
          kind: 'village',
          name: normalizeOhioUnitName('Wyandot', villageMatch[1] ?? villageMatch[2] ?? ''),
        };
        currentOffice = null;
        currentSeat = null;
        continue;
      }
      if (
        /\b(?:EXEMPTED\s+VILLAGE|LOCAL|CITY)?\s*SCHOOL(?:S|\s+DISTRICT)\b/iu.test(full) &&
        !/\d{3}[-.\s]\d{4}|@|term/iu.test(full)
      ) {
        const cleanSchool = normalizeCase(words(full.replace(/\s+BOARD\s+OF\s+EDUCATION$/iu, '')));
        currentUnit = { kind: 'school_district', name: cleanSchool };
        currentOffice = 'Board of Education';
        currentSeat = null;
        continue;
      }

      if (currentUnit === null) continue;

      const officeCol = words(rangeX(ln, 0, 175));
      const nameCol = words(rangeX(ln, 175, 360));
      const termCol = words(rangeX(ln, 360, 800));

      // Check for an office label in the left column (or standalone office sub-heading).
      if (officeCol !== '') {
        if (
          /\b(?:fiscal\s+officer|clerk[-\s/]treasurer|clerk|treasurer|auditor|law\s+director|administrator|solicitor|superintendent|zoning)\b/iu.test(
            officeCol,
          )
        ) {
          currentOffice = 'skip';
          currentSeat = null;
        } else if (/\bmayor\b/iu.test(officeCol)) {
          currentOffice = 'Mayor';
          currentSeat = null;
        } else if (/\bcouncil\b|\bward\s+\d+\b|\bat[-\s]?large\b/iu.test(officeCol)) {
          currentOffice = 'Council';
          const wardMatch = /\b(Ward\s+\d+|At[-\s]?Large)\b/iu.exec(officeCol);
          currentSeat = wardMatch?.[1] !== undefined ? words(wardMatch[1]) : null;
        } else if (/\bboard\s+of\s+education\b|\bschool\s+board\b/iu.test(officeCol)) {
          currentOffice = 'Board of Education';
          currentSeat = null;
        }
      }

      if (currentOffice === null || currentOffice === 'skip') continue;

      // Determine candidate name/vacancy cell and term dates (supports either multi-column layout
      // or inline `Name  1/1/2026 - 12/31/2029` when name sits in the left/mid column).
      let rawHolder = nameCol;
      let rawDates = termCol;
      if (
        rawHolder === '' &&
        officeCol !== '' &&
        !/^(?:mayor|council|board\s+of\s+education)/iu.test(officeCol)
      ) {
        rawHolder = officeCol;
        rawDates = full;
      }
      if (rawHolder === '') continue;

      const { termStart, termEnd } = parseWyandotDateRange(rawDates !== '' ? rawDates : full);
      if (isTermEndBeyondReaderFloor(termEnd, readOn)) continue;

      const officeTitle =
        currentOffice === 'Mayor'
          ? 'Mayor'
          : currentOffice === 'Board of Education'
            ? 'Board of Education Member'
            : currentUnit.kind === 'city'
              ? 'City Council Member'
              : 'Village Council Member';
      const bodyName =
        currentOffice === 'Mayor'
          ? null
          : currentOffice === 'Board of Education'
            ? 'Board of Education'
            : currentUnit.kind === 'city'
              ? 'City Council'
              : 'Village Council';

      // Strip any trailing street address/phone before inspecting name or VACANT token.
      const cleanToken = words(rawHolder.split(',')[0] ?? '');
      if (isExplicitVacancyText(cleanToken)) {
        const vacantRow = makeOhVacantRow({
          directory,
          county: 'Wyandot',
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle,
          bodyName,
          seat: currentSeat,
          termStart,
          termEnd,
          sourceUrl,
          readOn,
          asOf: detectedAsOf,
        });
        if (vacantRow) rows.push(vacantRow);
        continue;
      }

      if (CONTACT_SIGNAL_RE.test(cleanToken)) continue;
      const parsed = parseOhioOfficerName(cleanToken);
      if (parsed.holder === null) continue;

      const row = makeOhRow({
        directory,
        county: 'Wyandot',
        unitName: currentUnit.name,
        unitKind: currentUnit.kind,
        officeTitle,
        bodyName,
        holder: parsed.holder,
        role: parsed.role,
        termStart,
        termEnd,
        sourceUrl,
        readOn,
        asOf: detectedAsOf,
      });
      if (row) rows.push(row);
    }
  }

  return finalizeOhioRows(rows);
}

// ============================================================================
// 15. SCIOTO COUNTY — Single HTML page (16 townships; skips pioneer history)
// ============================================================================

export function parseSciotoHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-scioto-townships-directory',
): DirectoryRow[] {
  const lines = htmlToBlockLines(html);
  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;
  let section: 'trustees' | 'fiscal' | null = null;

  for (const line of lines) {
    const trusteeHeading = /^([A-Za-z.\s]+?)\s+Township\s+Trustees$/iu.exec(line);
    if (trusteeHeading?.[1] !== undefined) {
      currentTownship = normalizeOhioUnitName('Scioto', trusteeHeading[1]);
      section = 'trustees';
      continue;
    }
    const foHeading = /^([A-Za-z.\s]+?)\s+Township\s+Fiscal\s+Officer$/iu.exec(line);
    if (foHeading?.[1] !== undefined) {
      currentTownship = normalizeOhioUnitName('Scioto', foHeading[1]);
      section = 'fiscal';
      continue;
    }
    // Immediately close on "Up to date information" / "CONTACT INFORMATION" / "Back to map" so pioneer prose is NEVER read
    if (/Up\s+to\s+date\s+information|CONTACT\s+INFORMATION|Back\s+to\s+map/iu.test(line)) {
      section = null;
      continue;
    }
    if (!currentTownship || !section) continue;
    const parsed = parseOhioOfficerName(line);
    if (parsed.holder === null) continue;
    const row = makeOhRow({
      directory,
      county: 'Scioto',
      unitName: currentTownship,
      unitKind: 'township',
      officeTitle: section === 'fiscal' ? 'Fiscal Officer' : 'Trustee',
      bodyName: section === 'fiscal' ? null : 'Board of Trustees',
      holder: parsed.holder,
      role: parsed.role,
      sourceUrl,
      readOn,
    });
    if (row) rows.push(row);
    if (section === 'fiscal') section = null;
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 16. UNION COUNTY — 2-page PDF (14 townships + meeting schedules)
// ============================================================================

export function parseUnionPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-union-townships-directory',
  asOf: string | null = '2026-09-22',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;
  let currentSchedule: string | null = null;

  for (const page of pages) {
    for (const ln of page) {
      const firstItemX = ln[0]?.x ?? 999;
      const full = words(ln.map((it) => it.str).join(' '));
      if (/^Union\s+County|Updated|Revised|First\s+Last/iu.test(full)) continue;

      // Township header lines start at x≈19 with township name at x<100 and meeting schedule at x>=100
      const roleCol = words(rangeX(ln, 115, 190));
      if (
        firstItemX < 21 &&
        !/^(?:Fiscal\s+Officer|Trustee|Zoning)$/iu.test(roleCol) &&
        ln.length <= 3
      ) {
        const twpRaw = words(rangeX(ln, 0, 100));
        const meetRaw = words(rangeX(ln, 100, 900));
        if (twpRaw !== '' && /^[A-Za-z\s]+$/u.test(twpRaw) && meetRaw !== '') {
          currentTownship = normalizeOhioUnitName('Union', twpRaw);
          currentSchedule = sanitizeOhioMeetingSchedule(meetRaw);
          continue;
        }
      }

      if (!currentTownship) continue;
      const isFo = /^Fiscal\s+Officer$/iu.test(roleCol);
      const isTrustee = /^Trustee$/iu.test(roleCol);
      if (!isFo && !isTrustee) continue; // Skips Zoning cleanly!

      const firstName = words(rangeX(ln, 15, 62));
      const lastName = words(rangeX(ln, 62, 118));
      const parsed = parseOhioOfficerName(`${firstName} ${lastName}`);
      if (parsed.holder === null) continue;
      const row = makeOhRow({
        directory,
        county: 'Union',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
        bodyName: isTrustee ? 'Board of Trustees' : null,
        holder: parsed.holder,
        role: parsed.role,
        meetingSchedule: isTrustee ? currentSchedule : null,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
  }
  return finalizeOhioRows(rows);
}

// ============================================================================
// 17. VINTON COUNTY — Single HTML page (12 townships, 3-on-a-line trustees + terms)
// ============================================================================

export function parseVintonHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-vinton-townships-directory',
): DirectoryRow[] {
  // Preserve multi-space / &nbsp; column separators BEFORE normalizing spaces!
  const $ = load(html);
  $('script, style, noscript, svg').remove();
  $('br').replaceWith('\n');
  $('p, div, li, tr, h1, h2, h3, h4, h5, h6').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  const rawLines = $.text()
    .split('\n')
    .map((l) => l.replace(/\u200b/gu, '').trim())
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  let currentTownship: string | null = null;
  let section: 'trustees' | 'fiscal' | null = null;
  let pendingTrustees: HolderName[] = [];
  let pendingFo: HolderName | null = null;

  const flushTrustees = (dates: (string | null)[]) => {
    if (!currentTownship || pendingTrustees.length === 0) return;
    for (let idx = 0; idx < pendingTrustees.length; idx++) {
      const holder = pendingTrustees[idx];
      if (!holder) continue;
      const row = makeOhRow({
        directory,
        county: 'Vinton',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        holder,
        termEnd: dates[idx] ?? null,
        sourceUrl,
        readOn,
      });
      if (row) rows.push(row);
    }
    pendingTrustees = [];
  };

  const flushFo = (date: string | null) => {
    if (!currentTownship || !pendingFo) return;
    const row = makeOhRow({
      directory,
      county: 'Vinton',
      unitName: currentTownship,
      unitKind: 'township',
      officeTitle: 'Fiscal Officer',
      bodyName: null,
      holder: pendingFo,
      termEnd: date,
      sourceUrl,
      readOn,
    });
    if (row) rows.push(row);
    pendingFo = null;
  };

  for (const rawLine of rawLines) {
    const collapsed = rawLine.replace(/[\u00a0\s]+/gu, ' ').trim();
    const twpMatch = /^([A-Za-z.\s]+?)\s+Township\s*:$/iu.exec(collapsed);
    if (twpMatch?.[1] !== undefined) {
      flushTrustees([]);
      flushFo(null);
      currentTownship = normalizeOhioUnitName('Vinton', twpMatch[1]);
      section = null;
      continue;
    }
    if (!currentTownship) continue;

    if (/^Trustees\s*:$/iu.test(collapsed)) {
      flushTrustees([]);
      flushFo(null);
      section = 'trustees';
      continue;
    }
    if (/^Fiscal\s+Officer\s*:$/iu.test(collapsed)) {
      flushTrustees([]);
      flushFo(null);
      section = 'fiscal';
      continue;
    }

    if (/Term\s+Ends\s*:/iu.test(collapsed)) {
      const dates = [
        ...collapsed.matchAll(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/gu),
      ].map((m) => parseSlashDate(m[0]));
      if (section === 'trustees') {
        flushTrustees(dates);
      } else if (section === 'fiscal') {
        flushFo(dates[0] ?? null);
      }
      section = null;
      continue;
    }

    if (section === 'trustees' && pendingTrustees.length === 0) {
      // Strip any trailing phone numbers if glued on the same block (`... John Smith, Sr. 555-555-0103 ...`)
      const namesPart = rawLine.replace(/\s+\d{3}-\d{3}-\d{4}.*$/u, '').trim();
      // Split on runs of 2+ spaces/NBSPs (the Wix visual column separator)
      const chunks = namesPart
        .split(/(?:[\u00a0 ]{2,})/u)
        .map((c) => words(c))
        .filter((c) => c !== '');
      for (const chunk of chunks) {
        const parsed = parseOhioOfficerName(chunk);
        if (parsed.holder) pendingTrustees.push(parsed.holder);
      }
      continue;
    }

    if (section === 'fiscal' && pendingFo === null) {
      if (CONTACT_SIGNAL_RE.test(collapsed)) continue;
      const parsed = parseOhioOfficerName(collapsed);
      if (parsed.holder) pendingFo = parsed.holder;
    }
  }
  flushTrustees([]);
  flushFo(null);
  return finalizeOhioRows(rows);
}

// ============================================================================
// 18. WARREN COUNTY — 48-page Public Officials Directory PDF
//     (11 townships + 9 cities + 7 villages + school boards + meeting schedules)
// ============================================================================

export function parseWarrenPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'oh-warren-local-directory',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    const topLines = page.slice(0, 12).map((ln) => words(ln.map((it) => it.str).join(' ')));
    const firstHeader = topLines[0] ?? '';

    // --- School Boards pages (`BOARD OF EDUCATION OFFICIALS`) ---
    if (/^BOARD\s+OF\s+EDUCATION\s+OFFICIALS/iu.test(firstHeader)) {
      const colBands = [
        { minX: 0, maxX: 215 },
        { minX: 215, maxX: 395 },
        { minX: 395, maxX: 700 },
      ] as const;
      let currentSchool: string | null = null;
      for (const ln of page.slice(1)) {
        const full = words(ln.map((it) => it.str).join(' '));
        if (/^\d+$/u.test(full) || /^www\./iu.test(full)) continue;
        if (/EDUCATIONAL\s+SERVICE\s+CENTER|CAREER\s+CENTER/iu.test(full)) {
          currentSchool = null;
          continue;
        }
        if (/SCHOOL\s+(?:BOARD|DISTRICT)/iu.test(full) && !/@/u.test(full)) {
          currentSchool = normalizeCase(
            full.toUpperCase().replace(/\bSCHOOL\s+BOARD\b/u, 'SCHOOL DISTRICT'),
          );
          continue;
        }
        if (!currentSchool) continue;
        if (/@/u.test(full)) continue;
        for (const band of colBands) {
          const cell = words(rangeX(ln, band.minX, band.maxX));
          if (cell === '' || /@|www\./iu.test(cell)) continue;
          const parsed = parseOhioOfficerName(cell);
          if (parsed.holder === null) continue;
          const row = makeOhRow({
            directory,
            county: 'Warren',
            unitName: currentSchool,
            unitKind: 'school_district',
            officeTitle: 'Board Member',
            bodyName: 'Board of Education',
            holder: parsed.holder,
            role: parsed.role,
            sourceUrl,
            readOn,
          });
          if (row) rows.push(row);
        }
      }
      continue;
    }

    // --- Township, City, and Village pages ---
    let unitKind: DirectoryUnitKind | null = null;
    let unitName: string | null = null;
    const muniMatch = /^(CITY|VILLAGE)\s+OF\s+([A-Z][A-Z\s]+)$/u.exec(firstHeader);
    const twpMatch = /^([A-Z][A-Z\s]+?)\s+TOWNSHIP$/u.exec(firstHeader);
    if (muniMatch?.[1] !== undefined && muniMatch[2] !== undefined) {
      unitKind = muniMatch[1].toLowerCase() === 'city' ? 'city' : 'village';
      unitName = normalizeOhioUnitName('Warren', muniMatch[2]);
    } else if (twpMatch?.[1] !== undefined) {
      unitKind = 'township';
      unitName = normalizeOhioUnitName('Warren', twpMatch[1]);
    }
    if (!unitKind || !unitName) continue;

    // Merge PDF superscript ordinals (`2 nd`) and extract meeting schedule paragraph near top of page
    const mergedTop = mergePdfSuperscripts(page.filter((ln) => (ln[0]?.y ?? 0) >= 605));
    const meetLineIdx = mergedTop.findIndex((l) => /\bmeets?\b/iu.test(l));
    const meetingSchedule =
      meetLineIdx >= 0
        ? sanitizeOhioMeetingSchedule(mergedTop.slice(meetLineIdx, meetLineIdx + 3).join(' '))
        : null;

    // Split page below header/meeting paragraph into left column (x < 305) and right column (x >= 305)
    const leftLines: string[] = [];
    const rightLines: string[] = [];
    for (const ln of page) {
      const y = ln[0]?.y ?? 0;
      if (y > 640 || y < 40) continue;
      const left = words(rangeX(ln, 0, 305));
      const right = words(rangeX(ln, 305, 700));
      if (left !== '') leftLines.push(left);
      if (right !== '') rightLines.push(right);
    }

    if (unitKind === 'township') {
      // Parse TRUSTEES and FISCAL OFFICER from either column (most Warren townships put
      // FISCAL OFFICER in the right column; Turtlecreek and Wayne put it below TRUSTEES on the left).
      const parseTownshipColumn = (colLines: readonly string[]) => {
        let colSection: 'trustees' | 'fiscal' | null = null;
        for (const line of colLines) {
          if (/^TRUSTEES$/iu.test(line)) {
            colSection = 'trustees';
            continue;
          }
          if (/^FISCAL\s+OFFICER$/iu.test(line)) {
            colSection = 'fiscal';
            continue;
          }
          if (
            /^(?:TOWNSHIP\s+ADMINISTRATOR|ADMINISTRATOR|ADMINISTRATIVE\s+ASSISTANT|POLICE|FIRE|ZONING|ROAD|SERVICE|PUBLIC\s+WORKS|CEMETERY|DIRECTOR|CLERK)/iu.test(
              line,
            )
          ) {
            colSection = null;
            continue;
          }
          if (!colSection) continue;
          if (
            /^\d/u.test(line) ||
            /,\s*(?:Ohio|OH)\b|@|P\.?O\.?\s*Box/iu.test(line) ||
            CONTACT_SIGNAL_RE.test(line)
          ) {
            continue;
          }
          const parsed = parseOhioOfficerName(line);
          if (parsed.holder) {
            const isFo = colSection === 'fiscal';
            const row = makeOhRow({
              directory,
              county: 'Warren',
              unitName,
              unitKind: 'township',
              officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
              bodyName: isFo ? null : 'Board of Trustees',
              holder: parsed.holder,
              role: parsed.role,
              meetingSchedule: isFo ? null : meetingSchedule,
              sourceUrl,
              readOn,
            });
            if (row) rows.push(row);
            if (isFo) colSection = null;
          }
        }
      };
      parseTownshipColumn(leftLines);
      parseTownshipColumn(rightLines);
    } else {
      // Cities & Villages: Left column ONLY for MAYOR, DEPUTY MAYOR / VICE MAYOR, COUNCIL
      // (Right column holds Clerk to Council, City Manager, Police/Fire Chiefs — all appointed!)
      let section: 'mayor' | 'deputy_mayor' | 'council' | null = null;
      const councilBody = unitKind === 'city' ? 'City Council' : 'Village Council';
      for (const line of leftLines) {
        if (/^MAYOR$/iu.test(line)) {
          section = 'mayor';
          continue;
        }
        if (/^(?:DEPUTY|VICE)\s+MAYOR$/iu.test(line)) {
          section = 'deputy_mayor';
          continue;
        }
        if (/^(?:CITY\s+|VILLAGE\s+)?COUNCIL(?:\s+MEMBERS?)?$/iu.test(line)) {
          section = 'council';
          continue;
        }
        if (
          /^(?:CLERK|MANAGER|ADMINISTRATOR|POLICE|FIRE|LAW\s+DIRECTOR|FINANCE|TAX|SERVICE|ENGINEER|ZONING|SOLICITOR|FISCAL\s+OFFICER)/iu.test(
            line,
          )
        ) {
          section = null;
          continue;
        }
        if (!section) continue;
        if (
          /^\d/u.test(line) ||
          /,\s*(?:Ohio|OH)\b|@|P\.?O\.?\s*Box|www\./iu.test(line) ||
          CONTACT_SIGNAL_RE.test(line)
        ) {
          continue;
        }
        const parsed = parseOhioOfficerName(line);
        if (parsed.holder === null) continue;
        const officeTitle = section === 'mayor' ? 'Mayor' : 'Council Member';
        const role = section === 'deputy_mayor' ? (parsed.role ?? 'Vice Mayor') : parsed.role;
        const row = makeOhRow({
          directory,
          county: 'Warren',
          unitName,
          unitKind,
          officeTitle,
          bodyName: officeTitle === 'Council Member' ? councilBody : null,
          holder: parsed.holder,
          role,
          meetingSchedule: officeTitle === 'Council Member' ? meetingSchedule : null,
          sourceUrl,
          readOn,
        });
        if (row) rows.push(row);
        if (section === 'mayor' || section === 'deputy_mayor') section = null;
      }
    }
  }
  return finalizeOhioRows(rows);
}

function mergePdfSuperscripts(lines: readonly PdfLine[]): string[] {
  const items = lines.flatMap((ln) => ln).sort((a, b) => b.y - a.y || a.x - b.x);
  const grouped: { y: number; items: { x: number; str: string }[] }[] = [];
  for (const it of items) {
    const last = grouped.at(-1);
    if (last !== undefined && Math.abs(last.y - it.y) <= 4.5) {
      last.items.push({ x: it.x, str: it.str });
    } else {
      grouped.push({ y: it.y, items: [{ x: it.x, str: it.str }] });
    }
  }
  return grouped.map((g) =>
    words(
      g.items
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str)
        .join(' '),
    ),
  );
}

// ============================================================================
// 19. WASHINGTON COUNTY — Google Sheets CSV (22 townships + terms + meetings)
// ============================================================================

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i);
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseOhioTermRange(
  raw: string,
  isFiscalOfficer: boolean,
): { readonly termStart: string | null; readonly termEnd: string | null } {
  const m = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2]) return { termStart: null, termEnd: null };
  const startYear = Number(m[1]);
  const endYear = Number(m[2]);
  if (isFiscalOfficer) {
    // Ohio township fiscal officer terms run April 1 – March 31 (R.C. 507.01)
    return { termStart: `${String(startYear)}-04-01`, termEnd: `${String(endYear)}-03-31` };
  }
  // Ohio township trustee terms run January 1 – December 31 of the preceding year (e.g., 2024-2028 => ends 2027-12-31)
  return { termStart: `${String(startYear)}-01-01`, termEnd: `${String(endYear - 1)}-12-31` };
}

export function parseWashingtonCsv(
  csv: string,
  sourceUrl: string,
  readOn: string,
  directory = 'oh-washington-townships-directory',
  asOf: string | null = '2026',
): DirectoryRow[] {
  const lines = csv.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n').split('\n');
  const rows: DirectoryRow[] = [];

  let currentTownship: string | null = null;
  let pending: {
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly holder: HolderName;
    readonly role: string | null;
    readonly termStart: string | null;
    readonly termEnd: string | null;
  }[] = [];
  let meetDay: string | null = null;
  let meetTime: string | null = null;

  const flush = () => {
    if (!currentTownship) return;
    const schedule = sanitizeOhioMeetingSchedule(
      [meetDay, meetTime].filter((p): p is string => p !== null && p !== '').join(' '),
    );
    for (const item of pending) {
      const row = makeOhRow({
        directory,
        county: 'Washington',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: item.officeTitle,
        bodyName: item.officeTitle === 'Trustee' ? 'Board of Trustees' : null,
        holder: item.holder,
        role: item.role,
        termStart: item.termStart,
        termEnd: item.termEnd,
        meetingSchedule: item.officeTitle === 'Trustee' ? schedule : null,
        sourceUrl,
        readOn,
        asOf,
      });
      if (row) rows.push(row);
    }
    pending = [];
    meetDay = null;
    meetTime = null;
  };

  for (const rawLine of lines) {
    if (rawLine.trim() === '') continue;
    const cols = parseCsvLine(rawLine);
    const c0 = cols[0] ?? '';
    const c1 = cols[1] ?? '';
    const c2 = cols[2] ?? '';
    const c3 = cols[3] ?? '';
    const c9 = cols[9] ?? '';

    if (/^202\d\s+WASHINGTON\s+COUNTY/iu.test(c0) || /^TOWNSHIP$/iu.test(c0)) continue;

    // Township header row: col 0 is ALL-CAPS township name, col 1 is empty
    if (c0 !== '' && c1 === '' && /^[A-Z][A-Z\s]+$/u.test(c0)) {
      flush();
      currentTownship = normalizeOhioUnitName('Washington', c0);
      continue;
    }
    if (!currentTownship || c0 === '' || c1 === '') continue;

    // Capture meeting day & time from col 9 (rows 1-2 of each township; skip street addresses/building names)
    if (
      c9 !== '' &&
      !CONTACT_SIGNAL_RE.test(c9) &&
      !/\b(?:TWP|Twp|Building|Hall|Garage|House|Church|Fire|School|miles)\b/iu.test(c9)
    ) {
      if (ORDINAL_DAY_START_RE.test(c9) && meetDay === null) {
        meetDay = c9;
      } else if (/\b\d{1,2}:?\d{2}\s*(?:a\.?m\.?|p\.?m\.?)\b/iu.test(c9) && meetTime === null) {
        meetTime = c9;
      }
    }

    const isFo = /^FO$/iu.test(c2) || /^Fiscal\s+Officer$/iu.test(c2);
    const parsed = parseOhioOfficerName(`${c0} ${c1}`);
    if (parsed.holder === null) continue;
    const { termStart, termEnd } = parseOhioTermRange(c3, isFo);
    pending.push({
      officeTitle: isFo ? 'Fiscal Officer' : 'Trustee',
      holder: parsed.holder,
      role: parsed.role,
      termStart,
      termEnd,
    });
  }
  flush();
  return finalizeOhioRows(rows);
}

// ============================================================================
// Live reader dispatcher for `shape: 'oh_county_book'`
// ============================================================================

/** Reads an Ohio county local directory entry through the pipeline's transient streamer. */
export async function readOhCountyDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.today;

  // Pre-election edition freshness guard (e.g., Brown County 2024-09-05 < 2025-11-04)
  if (
    entry.edition_date !== null &&
    entry.last_election_date !== null &&
    !isDirectoryEditionCurrent(entry.edition_date, entry.last_election_date)
  ) {
    return finalizeDirectoryRead(entry.directory, entry.edition_link.direct_url, [], 0, []);
  }

  // Turnover hold guard (post-2027 election handover on 2028-01-01)
  if (
    entry.turnover_hold_on !== null &&
    readOn >= entry.turnover_hold_on &&
    (entry.edition_date === null || entry.edition_date < entry.turnover_hold_on)
  ) {
    return finalizeDirectoryRead(entry.directory, entry.edition_link.direct_url, [], 0, []);
  }

  let targetUrl = entry.edition_link.direct_url;
  let extraDocs = 0;

  // Dynamic edition link discovery when pick === 'newest_year' (e.g., Ottawa County BOE landing page)
  if (entry.edition_link.pick === 'newest_year' && entry.edition_link.href_pattern !== null) {
    const landing = await streamTransient(
      ctx,
      entry.landing_url,
      'OH',
      entry.max_bytes ?? undefined,
    );
    if (landing.kind === 'ok') {
      extraDocs += 1;
      const $landing = load(landing.bytes.toString('utf8'));
      const hrefRe = new RegExp(entry.edition_link.href_pattern, 'iu');
      const found: string[] = [];
      $landing('a[href]').each((_, el) => {
        const rawHref = $landing(el).attr('href')?.trim();
        if (!rawHref) return;
        try {
          const resolved = new URL(rawHref, landing.finalUrl).toString();
          const safe = officialUrl(resolved);
          if (safe !== null && hrefRe.test(safe)) found.push(safe);
        } catch {
          // ignore malformed href
        }
      });
      if (found.length > 0) {
        found.sort((a, b) => b.localeCompare(a));
        targetUrl = found[0] ?? targetUrl;
      }
    }
  }

  const fetched = await streamTransient(ctx, targetUrl, 'OH', entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  // Two-PDF county directory (Morrow County: Trustees PDF + Village Officials PDF)
  if (entry.directory === 'oh-morrow-local-directory') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const twpPages = await pdfPageLines(fetched.bytes);
    const allRows: DirectoryRow[] = [
      ...parseMorrowTrusteesPdfPages(
        twpPages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      ),
    ];
    let documents = 1 + extraDocs;
    const vilFetched = await streamTransient(
      ctx,
      OH_MORROW_VILLAGES_URL,
      'OH',
      entry.max_bytes ?? undefined,
    );
    if (vilFetched.kind === 'ok' && isPdfBytes(vilFetched.bytes)) {
      documents += 1;
      const vilPages = await pdfPageLines(vilFetched.bytes);
      allRows.push(
        ...parseMorrowVillagesPdfPages(
          vilPages,
          vilFetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        ),
      );
    }
    const safeRows = finalizeOhioRows(allRows).filter(
      (r) => !rowCarriesContact(r) && withoutContact([r.quote]).length === 1,
    );
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, safeRows, documents, []);
  }

  // Multi-page same-host county directories (Auglaize, Logan, Marion)
  if (
    entry.directory === 'oh-auglaize-townships-directory' ||
    entry.directory === 'oh-logan-townships-directory' ||
    entry.directory === 'oh-marion-townships-directory'
  ) {
    const indexHtml = fetched.bytes.toString('utf8');
    const links =
      entry.directory === 'oh-auglaize-townships-directory'
        ? extractAuglaizeLinks(indexHtml, fetched.finalUrl)
        : entry.directory === 'oh-logan-townships-directory'
          ? extractLoganLucLinks(indexHtml, fetched.finalUrl)
          : extractMarionLinks(indexHtml, fetched.finalUrl);

    if (links.length === 0) {
      return { kind: 'not_found', directory: entry.directory, url: fetched.finalUrl };
    }

    const allRows: DirectoryRow[] = [];
    let documents = 1;
    for (const subUrl of links) {
      const sub = await streamTransient(ctx, subUrl, 'OH', entry.max_bytes ?? undefined);
      if (sub.kind !== 'ok') continue;
      documents += 1;
      const subHtml = sub.bytes.toString('utf8');
      const subRows =
        entry.directory === 'oh-auglaize-townships-directory'
          ? parseAuglaizeTownshipPage(subHtml, sub.finalUrl, readOn, entry.directory)
          : entry.directory === 'oh-logan-townships-directory'
            ? parseLoganTownshipPage(subHtml, sub.finalUrl, readOn, entry.directory)
            : parseMarionTownshipPage(subHtml, sub.finalUrl, readOn, entry.directory);
      allRows.push(...subRows);
    }
    const clean = finalizeOhioRows(allRows);
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, clean, documents, []);
  }

  // Single-document CSV (Washington)
  if (entry.format === 'csv') {
    const rows = parseWashingtonCsv(
      fetched.bytes.toString('utf8'),
      fetched.finalUrl,
      readOn,
      entry.directory,
      entry.edition_date,
    );
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
  }

  // Single-document HTML (Holmes, Huron, Scioto, Vinton)
  if (entry.format === 'html') {
    const html = fetched.bytes.toString('utf8');
    let rows: DirectoryRow[];
    switch (entry.directory) {
      case 'oh-holmes-townships-directory':
        rows = parseHolmesHtml(html, fetched.finalUrl, readOn, entry.directory, entry.edition_date);
        break;
      case 'oh-huron-townships-directory':
        rows = parseHuronHtml(html, fetched.finalUrl, readOn, entry.directory);
        break;
      case 'oh-scioto-townships-directory':
        rows = parseSciotoHtml(html, fetched.finalUrl, readOn, entry.directory);
        break;
      case 'oh-vinton-townships-directory':
        rows = parseVintonHtml(html, fetched.finalUrl, readOn, entry.directory);
        break;
      case 'oh-gallia-local-directory':
        rows = parseGalliaHtml(html, fetched.finalUrl, readOn, entry.directory, entry.edition_date);
        break;
      case 'oh-muskingum-villages-directory':
        rows = parseMuskingumVillagesHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      case 'oh-muskingum-townships-directory':
        rows = parseMuskingumTownshipsHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      case 'oh-noble-townships-directory':
        rows = parseNobleHtml(html, fetched.finalUrl, readOn, entry.directory, entry.edition_date);
        break;
      case 'oh-paulding-townships-directory':
        rows = parsePauldingHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      case 'oh-wayne-townships-directory':
        rows = parseWayneHtml(html, fetched.finalUrl, readOn, entry.directory, entry.edition_date);
        break;
      case 'oh-mahoning-local-directory':
        rows = parseMahoningHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      default:
        rows = [];
    }
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1 + extraDocs, []);
  }

  // Single-document PDF (Belmont, Clinton, Coshocton, Defiance, Hardin, Hocking, Jackson, Knox, Putnam, Union, Warren)
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  const pages = await pdfPageLines(fetched.bytes);
  let rows: DirectoryRow[];
  switch (entry.directory) {
    case 'oh-belmont-townships-directory':
      rows = parseBelmontPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-clinton-townships-directory':
      rows = parseClintonPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-coshocton-townships-directory':
      rows = parseCoshoctonPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-defiance-townships-directory':
      rows = parseDefiancePdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-hardin-townships-directory':
      rows = parseHardinPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-hocking-townships-directory':
      rows = parseHockingPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-jackson-townships-directory':
      rows = parseJacksonPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-knox-local-directory':
      rows = parseKnoxPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-putnam-townships-directory':
      rows = parsePutnamPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-putnam-villages-directory':
      rows = parsePutnamVillagesPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-union-townships-directory':
      rows = parseUnionPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-warren-local-directory':
      rows = parseWarrenPdfPages(pages, fetched.finalUrl, readOn, entry.directory);
      break;
    case 'oh-butler-local-directory':
      rows = parseButlerPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-wyandot-townships-directory':
      rows = parseWyandotPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-wyandot-villages-directory':
      rows = parseWyandotVillagesPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-ottawa-local-directory':
      rows = parseOttawaBoePdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-sandusky-villages-directory':
      rows = parseSanduskyVillagesPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-trumbull-school-boards':
      rows = parseTrumbullSchoolBoardsPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'oh-medina-local-directory':
      rows = parseMedinaCountyPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    default:
      rows = [];
  }
  // Ensure zero contact leakage via withoutContact check on quotes
  const safeRows = rows.filter(
    (r) => !rowCarriesContact(r) && withoutContact([r.quote]).length === 1,
  );
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, safeRows, 1 + extraDocs, []);
}
