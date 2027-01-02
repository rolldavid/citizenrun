// Michigan and Wisconsin county books, municipal directories, and regional school board rosters.
//
// All HTML and PDF documents are streamed transiently in memory (`transientStream: true`).
// Street addresses, mailing boxes, telephone numbers, and email addresses are dropped at parse time
// so zero personal contact data enters any row or quote.
//
// Turnover guards:
// - Wisconsin towns and municipalities vote on 6 April 2027 and take office on 20 April 2027.
//   Pre-handover Wisconsin editions (`turnover_hold_on: '2027-04-20'`) hold town, village, city,
//   and school rows on or after 2027-04-20 unless the printed term end runs strictly past April
//   2027 (e.g. Iowa County's `(Term 26-28)` rows). County board rows (terms to April 2028) stay
//   valid.
// - Michigan school board terms turn over on 1 January 2027. Pre-2027 school directory editions
//   (`turnover_hold_on: '2027-01-01'`) hold school board rows without post-2026 printed term ends
//   on or after 2027-01-01 until a new edition is published.
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  isTermCurrentForElection,
  normalizeTermEndIso,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import { parseMiOttawaBookPages, parseWiOutagamieBookPages } from './mi-wi-extra-books.ts';
import {
  directoryRow,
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

/** Wisconsin spring election handover date after the 6 April 2027 vote. */
export const WI_SPRING_HANDOVER_DATE = '2027-04-20';

/** End of April 2027; only WI terms ending strictly after this date survive an unrefreshed pre-handover edition. */
export const WI_SPRING_HANDOVER_CUTOFF = '2027-04-30';

/** Michigan school board handover date following November 2026 elections. */
export const MI_SCHOOL_HANDOVER_DATE = '2027-01-01';

/** End of 2026; only MI school terms ending strictly after this date survive an unrefreshed pre-2027 edition. */
export const MI_SCHOOL_HANDOVER_CUTOFF = '2026-12-31';

/** Companion official Eau Claire County Treasurer page covering all 13 towns, 3 villages, and 3 cities. */
export const WI_EAU_CLAIRE_TREASURERS_URL =
  'https://eauclairecounty.gov/departments/treasurer/municipal_treasurers_and_assessors.php';

/** Companion official Eau Claire County Clerk polling places and municipal clerks PDF (updated 10/12/2026). */
export const WI_EAU_CLAIRE_CLERKS_PDF_URL =
  'https://eauclairecounty.gov/Documents/Departments/Elected%20Offices/County%20Clerk/Elections/EAU%20CLAIRE%20CO%20POLLING%20PLACES%20updated10122026.pdf';

const VACANT_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unfilled|pending|to\s+be\s+determined|appointment\s+in\s+process)$/iu;

const FIRM_RE =
  /\b(?:llc|l\.l\.c\.?|llp|l\.l\.p\.?|p\.c\.?|inc\.?|corp\.?|company|associates?|appraisal|appraisals|assessing|assessments|assessment|consulting|consultants?|partners?|law\s+office|law\s+firm|services|contract\s+with|equity\s+appraisal|bowmar|irwin|accurate\s+appraisal|chimney\s+rock|elk\s+river|timber\s+sky|magnan|becker\s+appraising|hart\s+appraisals|edge\s+professional|associated\s+appraisal)\b/iu;

const MONTHS_MAP: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * True when a Wisconsin local (non-county-board) row must be held on or after `2027-04-20`
 * because the edition predates the April 2027 handover and the row does not carry an explicit
 * term end strictly past April 2027 (`> '2027-04-30'`).
 */
export function isHeldByWiSpringTurnover(input: {
  readonly state: string;
  readonly unitKind: DirectoryUnitKind;
  readonly termEnd: string | null;
  readonly readOn: string;
  readonly turnoverHoldOn: string | null;
  readonly editionDate: string | null;
}): boolean {
  const { state, unitKind, termEnd, readOn, turnoverHoldOn, editionDate } = input;
  if (state !== 'WI' || turnoverHoldOn === null || unitKind === 'county') return false;
  if (readOn < turnoverHoldOn) return false;
  const editionIso =
    editionDate !== null ? (normalizeTermEndIso(editionDate) ?? editionDate) : null;
  if (editionIso !== null && editionIso >= turnoverHoldOn) return false;
  if (termEnd !== null) {
    const termIso = normalizeTermEndIso(termEnd, { state: 'WI', unitKind });
    if (termIso !== null && termIso > WI_SPRING_HANDOVER_CUTOFF) return false;
  }
  return true;
}

/**
 * True when a Michigan school board row must be held on or after `2027-01-01` because the edition
 * predates 2027 and the row does not carry an explicit term end strictly past 2026 (`> '2026-12-31'`).
 */
export function isHeldByMiSchoolTurnover(input: {
  readonly state: string;
  readonly unitKind: DirectoryUnitKind;
  readonly termEnd: string | null;
  readonly readOn: string;
  readonly turnoverHoldOn: string | null;
  readonly editionDate: string | null;
}): boolean {
  const { state, unitKind, termEnd, readOn, turnoverHoldOn, editionDate } = input;
  if (state !== 'MI' || unitKind !== 'school_district' || turnoverHoldOn === null) return false;
  if (readOn < turnoverHoldOn) return false;
  const editionIso =
    editionDate !== null ? (normalizeTermEndIso(editionDate) ?? editionDate) : null;
  if (editionIso !== null && editionIso >= turnoverHoldOn) return false;
  if (termEnd !== null) {
    const termIso = normalizeTermEndIso(termEnd, { state: 'MI', unitKind });
    if (termIso !== null && termIso > MI_SCHOOL_HANDOVER_CUTOFF) return false;
  }
  return true;
}

/** Michigan general village election day (MCL 168.642, 62.4-62.5). */
export const MI_VILLAGE_ELECTION_DATE = '2026-11-03';

/**
 * True when a Michigan village row must be held because the county book predates the November 3,
 * 2026 village election and the row does not print an explicit term end after that election day.
 */
export function isHeldByMiVillageTurnover(input: {
  readonly state: string;
  readonly unitKind: DirectoryUnitKind;
  readonly termEnd: string | null;
  readonly readOn: string;
  readonly editionDate: string | null;
}): boolean {
  const { state, unitKind, termEnd, readOn, editionDate } = input;
  if (state !== 'MI' || unitKind !== 'village') return false;
  if (readOn < MI_VILLAGE_ELECTION_DATE) return false;
  const editionIso =
    editionDate !== null ? (normalizeTermEndIso(editionDate) ?? editionDate) : null;
  if (editionIso === null || editionIso >= MI_VILLAGE_ELECTION_DATE) return false;
  if (termEnd !== null) {
    const termIso = normalizeTermEndIso(termEnd, { state: 'MI', unitKind });
    if (termIso !== null && termIso > MI_VILLAGE_ELECTION_DATE) return false;
  }
  return true;
}

/** Parses printed terms such as `(Term 25-27)`, `(Term 26-28)`, `November 20, 2028`, or `2028`. */
export function parseMiWiTermEnd(
  raw: string | null | undefined,
  state: 'MI' | 'WI',
): string | null {
  if (!raw) return null;
  const text = words(raw);
  if (text === '') return null;

  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[0] !== undefined) return iso[0];

  const slashMdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(text);
  if (slashMdy?.[1] && slashMdy[2] && slashMdy[3]) {
    return `${slashMdy[3]}-${slashMdy[1].padStart(2, '0')}-${slashMdy[2].padStart(2, '0')}`;
  }

  const namedFull =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedFull?.[1] && namedFull[2] && namedFull[3]) {
    const mm = MONTHS_MAP[namedFull[1].toLowerCase()];
    if (mm !== undefined) {
      return `${namedFull[3]}-${mm}-${namedFull[2].padStart(2, '0')}`;
    }
  }

  // Wisconsin short 2-digit term ranges: `(Term 25-27)` -> `2027-04`, `(Term 26-28)` -> `2028-04`.
  const shortTerm = /\bterm\s+(\d{2})\s*[-–—]\s*(\d{2})\b/iu.exec(text);
  if (shortTerm?.[2]) {
    const yr = Number(`20${shortTerm[2]}`);
    if (yr >= 2020 && yr <= 2039) {
      return state === 'WI' ? `${String(yr)}-04` : `${String(yr)}-12-31`;
    }
  }

  const fourRange = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  if (fourRange?.[1]) {
    return state === 'WI' ? `${fourRange[1]}-04` : `${fourRange[1]}-12-31`;
  }

  const bareYear = /\b(20[2-3]\d)\b/u.exec(text);
  if (bareYear?.[1]) {
    return state === 'WI' ? `${bareYear[1]}-04` : `${bareYear[1]}-12-31`;
  }

  return null;
}

function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  if (!cleaned.includes(',')) return cleaned;
  const parts = cleaned.split(',').map((p) => words(p));
  if (
    parts.length === 2 &&
    parts[0] &&
    parts[1] &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V|Ph\.?D\.?|Ed\.?D\.?|M\.?D\.?|CPA)$/iu.test(parts[1])
  ) {
    return `${parts[1]} ${parts[0]}`;
  }
  return cleaned;
}

function stripContactAndNoise(raw: string): string {
  return words(
    raw
      .replace(/[\u200b-\u200f\ufeff]/gu, ' ')
      .replace(/\[email\s*protected\]/giu, ' ')
      .replace(/\S+@\S+/gu, ' ')
      .replace(
        /\b(?:(?:e-?mail|phone|cell|home|work|office|fax|hall)\b\s*[:#]|ph\.\s*|(?:e-?mail|phone|ph\.?|cell|home|work|office|fax)\b\s+(?=(?:\(?\d{3}|\d{3}[-.\s]\d{4}|\S+@))).*$/iu,
        '',
      )
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b\d{3}\s*[-–—.]\s*\d{4}\b.*$/u, '')
      .replace(/\b(?:p\.?\s*o\.?\s*box|box\s+\d+)\b.*$/iu, '')
      .replace(/\b[NSEW]\d{2,6}\s+[A-Za-z0-9.'#-]+.*$/u, '')
      .replace(
        /\b\d{1,5}\s+[A-Za-z0-9.'#-]+(?:\s+[A-Za-z0-9.'#-]+){0,4}\s+(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|dr(?:ive)?|ln|lane|way|ct|court|pl|place|cir|circle|hwy|highway|trl|trail|pkwy|mi\b|wi\b)\b.*$/iu,
        '',
      )
      .replace(/\b\d{5}(?:-\d{4})?\b.*$/u, '')
      .replace(/\(\s*(?:notary|appointed|interim|acting|chief|alt\.?)\s*\)/giu, ' ')
      .replace(/\b(?:Ph\.?D\.?|Ed\.?D\.?|M\.?D\.?|MCAO|MAAO|MMAQ)\b/gu, ' ')
      .replace(/^(?:Dr\.?|Rev\.?|Bishop)\s+(?:Dr\.?\s+)?/iu, '')
      .replace(/[*†]+/gu, '')
      .replace(/\.{2,}/gu, ' ')
      .replace(/[,;:\-–—]+$/u, '')
      .replace(/^[,;:\-–—]+/u, ''),
  );
}

function parsePersonName(
  raw: string,
  opts: { readonly lastFirst?: boolean } = {},
): HolderName | null {
  let text = stripContactAndNoise(raw);
  if (text === '' || VACANT_RE.test(text) || FIRM_RE.test(text)) return null;
  if (opts.lastFirst) {
    text = flipLastFirst(text);
  }
  text = words(text.replace(/[“”"]/gu, '').replace(/\s*\([^)]*\)\s*/gu, ' '));
  if (text === '' || /\d/u.test(text) || VACANT_RE.test(text) || FIRM_RE.test(text)) return null;
  // Reject non-person role/place strings
  if (
    /^(?:city|town|village|township|county|district|school|board|clerk|treasurer|assessor|supervisor|president|mayor|chair|chairperson|trustee|alderman|office|none|vacant)\b/iu.test(
      text,
    )
  ) {
    return null;
  }
  // Preserve mixed-case names like `JodyLou Carlson`, `DeLaRossa`, `McCarthy`, `VanDeVoort`, `LaTrice`.
  const normalized = /^[A-Z\s.'-]+$/u.test(text) ? normalizeCase(text) : text;
  const parsed = cleanHolderWithNameFallback(normalized);
  if (parsed === null || FIRM_RE.test(parsed.full)) return null;
  return parsed;
}

function bandText(row: PdfLine, minX: number, maxX: number): string {
  return words(
    row
      .filter((it) => it.x >= minX && it.x < maxX)
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str)
      .join(' '),
  );
}

function fullLineText(row: PdfLine): string {
  return words(
    [...row]
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str)
      .join(' '),
  );
}

function decodeHtmlText(raw: string): string {
  return raw
    .replace(/&nbsp;|&#160;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'");
}

function normalizeUnitName(raw: string): string {
  const cleaned = words(
    raw
      .replace(/\s*\(continued\)\s*$/iu, '')
      .replace(/\s*\(Wards?[^)]*\)\s*$/iu, '')
      .replace(/\s*[-–—]\s*\d{2,3}\s*$/u, '')
      .replace(/\s*\(\d{3}\)\s*$/u, '')
      .replace(/\s+Caucus$/iu, '')
      .replace(/^(?:City|Village|Town|Township|Vil\.?)\s+of\s+/iu, '')
      .replace(/\s+(?:Charter\s+Township|Township|Twp\.?|City|Town)$/iu, '')
      .replace(/^Milbrook$/iu, 'Millbrook')
      .replace(/^McKINLEY$/u, 'McKinley'),
  );
  // Only strip trailing `Village` when it is not part of `Cross Village` (a Michigan township).
  const withoutVillage = /^Cross\s+Village$/iu.test(cleaned)
    ? cleaned
    : words(cleaned.replace(/\s+Village$/iu, ''));
  return /^[A-Z\s.'&-]+$/u.test(withoutVillage) ? normalizeCase(withoutVillage) : withoutVillage;
}

function normalizeSchoolDistrictName(raw: string): string {
  const cleaned = words(
    raw
      .replace(/\s*\(continued\)\s*$/iu, '')
      .replace(/\s*\([A-Za-z]+\s+County\)\s*$/iu, '')
      .replace(/^School\s+District\s+of\s+/iu, ''),
  );
  const cased = /^[A-Z0-9\s.'&-]+$/u.test(cleaned) ? normalizeCase(cleaned) : cleaned;
  if (/\b(?:School\s+District|Public\s+Schools?|Community\s+Schools?|Schools?)\b/iu.test(cased)) {
    return cased;
  }
  return `${cased} School District`;
}

type EmitContext = {
  readonly entry: CountyLocalDirectoryEntry;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly rows: DirectoryRow[];
  readonly unreadLines: string[];
  readonly seen: Set<string>;
  heldTurnoverRows: number;
  expiredTermRows: number;
};

function makeEmitContext(
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
  editionDate: string | null,
): EmitContext {
  return {
    entry,
    sourceUrl,
    readOn,
    editionDate,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };
}

function emitRow(
  ctx: EmitContext,
  input: {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly county?: string;
    readonly officeTitle: string;
    readonly bodyName?: string | null;
    readonly seat?: string | null;
    readonly role?: string | null;
    readonly party?: string | null;
    readonly holder: HolderName;
    readonly termEnd?: string | null;
    readonly sourceUrl?: string;
    readonly asOf?: string | null;
  },
): void {
  const { entry, readOn } = ctx;
  const county = input.county ?? entry.county;
  const termEnd = input.termEnd ?? null;
  const asOf = input.asOf !== undefined ? input.asOf : ctx.editionDate;
  const sourceUrl = input.sourceUrl ?? ctx.sourceUrl;

  if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
    ctx.expiredTermRows += 1;
    return;
  }

  if (
    isHeldByWiSpringTurnover({
      state: entry.state,
      unitKind: input.unitKind,
      termEnd,
      readOn,
      turnoverHoldOn: entry.turnover_hold_on ?? null,
      editionDate: asOf,
    }) ||
    isHeldByMiSchoolTurnover({
      state: entry.state,
      unitKind: input.unitKind,
      termEnd,
      readOn,
      turnoverHoldOn: entry.turnover_hold_on ?? null,
      editionDate: asOf,
    }) ||
    isHeldByMiVillageTurnover({
      state: entry.state,
      unitKind: input.unitKind,
      termEnd,
      readOn,
      editionDate: asOf,
    })
  ) {
    ctx.heldTurnoverRows += 1;
    return;
  }

  const dedupKey = [
    county.toLowerCase(),
    input.unitKind,
    input.unitName.toLowerCase(),
    input.officeTitle.toLowerCase(),
    (input.seat ?? '').toLowerCase(),
    input.holder.full.toLowerCase(),
  ].join('|');
  if (ctx.seen.has(dedupKey)) return;
  ctx.seen.add(dedupKey);

  const quoteParts = [
    input.unitName,
    input.officeTitle,
    input.seat ?? null,
    input.role ?? null,
    input.holder.full,
    input.party ?? null,
    termEnd ? `term ends ${termEnd}` : null,
  ].filter((part): part is string => part !== null && part !== '');

  const built = directoryRow({
    directory: entry.directory,
    unit: {
      state: entry.state,
      name: input.unitName,
      kind: input.unitKind,
      county,
    },
    officeTitle: input.officeTitle,
    bodyName: input.bodyName ?? null,
    seat: input.seat ?? null,
    holder: input.holder,
    role: input.role ?? null,
    party: input.party ?? null,
    termEnd,
    selection: 'elected',
    sourceUrl,
    quote: words(quoteParts.join(' | ')),
    readOn,
    asOf,
  });

  if (!rowCarriesContact(built)) {
    ctx.rows.push(built);
  }
}

export type MiWiBookParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
  readonly heldTurnoverRows: number;
  readonly expiredTermRows: number;
};

function finishParse(ctx: EmitContext): MiWiBookParseResult {
  return {
    rows: ctx.rows,
    unreadLines: withoutContact(ctx.unreadLines),
    heldTurnoverRows: ctx.heldTurnoverRows,
    expiredTermRows: ctx.expiredTermRows,
  };
}

/** Splits comma-separated board member lists, including occasional missing commas between 2 full names. */
function splitMemberNames(raw: string): HolderName[] {
  const cleaned = words(
    raw
      .replace(/\.{2,}/gu, ' ')
      .replace(/…+/gu, ' ')
      .replace(/^[:\-–—\s]+/u, ''),
  );
  if (cleaned === '') return [];
  const out: HolderName[] = [];
  for (const part of cleaned.split(/\s*,\s*/u)) {
    const trimmed = words(part);
    if (trimmed === '') continue;
    const tokens = trimmed.split(' ');
    // Handle a missing comma between two two-word names (`Kyle Downing Brian Long`).
    const [t0, t1, t2, t3] = tokens;
    if (
      tokens.length === 4 &&
      t0 !== undefined &&
      t1 !== undefined &&
      t2 !== undefined &&
      t3 !== undefined &&
      tokens.every((t) => /^[A-Z][a-z.'-]+$/u.test(t) && t.length >= 2) &&
      !/^(?:Jr\.?|Sr\.?|II|III|IV)$/iu.test(t3)
    ) {
      const first = parsePersonName(`${t0} ${t1}`);
      const second = parsePersonName(`${t2} ${t3}`);
      if (first !== null && second !== null) {
        out.push(first, second);
        continue;
      }
    }
    const person = parsePersonName(trimmed);
    if (person !== null) out.push(person);
  }
  return out;
}

// ============================================================================
// WISCONSIN COUNTY BOOKS & DIRECTORIES (7)
// ============================================================================

// --- 1. Price County WI Directory PDF ---

export function parseWiPriceBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2026-10-30');
  type Section = 'none' | 'county_board' | 'local' | 'schools';
  let section: Section = 'none';
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;
  let currentSchool: string | null = null;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '') continue;

      if (/^COUNTY\s+BOARD\s+OF\s+SUPERVISORS$/iu.test(full)) {
        section = 'county_board';
        continue;
      }
      if (/^COUNTY\s+BOARD\s+MEMBERSHIP\s+ON\s+COMMITTEES/iu.test(full)) {
        section = 'none';
        continue;
      }
      if (/^CITY,\s*VILLAGE\s+AND\s+TOWN\s+OFFICIALS$/iu.test(full)) {
        section = 'local';
        currentUnit = null;
        continue;
      }
      if (/^OTHER\s+TAXING\s+AUTHORITIES$/iu.test(full)) {
        section = 'schools';
        currentUnit = null;
        currentSchool = null;
        continue;
      }
      if (/^AREA\s+ZIP\s+CODES$/iu.test(full) || /^PRICE\s+COUNTY\s+DEPARTMENTS/iu.test(full)) {
        section = 'none';
        currentSchool = null;
        continue;
      }

      if (section === 'county_board') {
        const left = bandText(row, 0, 260);
        const m = /^(\d{1,2})\.\s+([A-Za-z][A-Za-z .'-]+?)(\*{1,2})?$/u.exec(left);
        if (m?.[1] && m[2]) {
          const holder = parsePersonName(m[2]);
          if (holder !== null) {
            const role = m[3] === '*' ? 'Chair' : m[3] === '**' ? 'Vice Chair' : null;
            emitRow(ctx, {
              unitName: 'Price County',
              unitKind: 'county',
              officeTitle: 'County Board Supervisor',
              bodyName: 'Board of Supervisors',
              seat: `District ${m[1]}`,
              role,
              holder,
              termEnd: entry.county_board?.term_end ?? '2028-04',
            });
          }
        }
        continue;
      }

      if (section === 'local') {
        const left = bandText(row, 0, 250);
        const right = bandText(row, 250, 620);

        const unitMatch = /^(CITY|VILLAGE|TOWN)\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(full);
        if (unitMatch?.[1] && unitMatch[2]) {
          const kind = unitMatch[1].toLowerCase() as 'city' | 'village' | 'town';
          currentUnit = { name: normalizeUnitName(unitMatch[2]), kind };
          continue;
        }
        if (currentUnit === null || left === '' || right === '') continue;

        const label = words(left.replace(/[.…]+$/u, ''));
        if (
          /^(?:e-?mail|phone|mailing|municipal|town\s+hall|village\s+hall|assessor|zoning|deputy|city\s+administrator|city\s+attorney|sanitary\s+district)/iu.test(
            label,
          )
        ) {
          continue;
        }

        const holder = parsePersonName(right);
        if (holder === null) continue;

        if (currentUnit.kind === 'city') {
          if (/^Mayor$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'city',
              officeTitle: 'Mayor',
              holder,
            });
          } else if (/\bAlderman\b/iu.test(label)) {
            const seat = words(label.replace(/\bAlderman\b/iu, ''));
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'city',
              officeTitle: 'Alderperson',
              bodyName: 'Common Council',
              seat: seat !== '' ? seat : null,
              holder,
            });
          } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'city',
              officeTitle: 'Clerk-Treasurer',
              holder,
            });
          } else if (/^Clerk$/iu.test(label) || /^Treasurer$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'city',
              officeTitle: normalizeCase(label),
              holder,
            });
          }
        } else if (currentUnit.kind === 'village') {
          if (/^President$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'village',
              officeTitle: 'Village President',
              bodyName: 'Village Board',
              role: 'President',
              holder,
            });
          } else if (/^Trustee$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'village',
              officeTitle: 'Trustee',
              bodyName: 'Village Board',
              holder,
            });
          } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'village',
              officeTitle: 'Clerk-Treasurer',
              holder,
            });
          } else if (/^Clerk$/iu.test(label) || /^Treasurer$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'village',
              officeTitle: normalizeCase(label),
              holder,
            });
          }
        } else if (currentUnit.kind === 'town') {
          if (/^Chair(?:person|man)?$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'town',
              officeTitle: 'Town Board Chair',
              bodyName: 'Town Board',
              role: 'Chair',
              holder,
            });
          } else if (/^Supervisor(?:\s*#?\s*(\d+))?$/iu.test(label)) {
            const num = /(\d+)/u.exec(label)?.[1] ?? null;
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'town',
              officeTitle: 'Supervisor',
              bodyName: 'Town Board',
              seat: num !== null ? `Supervisor ${num}` : null,
              holder,
            });
          } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'town',
              officeTitle: 'Clerk-Treasurer',
              holder,
            });
          } else if (/^Clerk$/iu.test(label) || /^Treasurer$/iu.test(label)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'town',
              officeTitle: normalizeCase(label),
              holder,
            });
          }
        }
        continue;
      }

      if (section === 'schools') {
        if (/Technical\s+College/iu.test(full)) {
          currentSchool = null;
          continue;
        }
        if (/School\s+District$/iu.test(full)) {
          currentSchool = normalizeSchoolDistrictName(full);
          continue;
        }
        if (currentSchool === null) continue;
        // Two columns: x < 240 and x >= 240; skip phones, emails, addresses, and city/state/zip.
        for (const [minX, maxX] of [
          [0, 240],
          [240, 620],
        ] as const) {
          const cell = bandText(row, minX, maxX);
          if (
            cell === '' ||
            /[@\d]/u.test(cell) ||
            /,\s*WI\b/iu.test(cell) ||
            /\b(?:PO\s+Box|St\.?|Rd\.?|Ave\.?|Hwy)\b/iu.test(cell)
          ) {
            continue;
          }
          const holder = parsePersonName(cell);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: currentSchool,
              unitKind: 'school_district',
              officeTitle: 'Board Member',
              bodyName: 'School Board',
              holder,
            });
          }
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 2. Trempealeau County WI Official Directory PDF ---

export function parseWiTrempealeauBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2026-06-26');
  type Section = 'none' | 'county_board' | 'local' | 'schools';
  let section: Section = 'none';
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;
  let currentBoardMode: 'supervisors' | 'trustees' | 'council' | 'school_members' | null = null;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^\d{1,2}$/u.test(full)) continue;

      if (/^COUNTY\s+BOARD\s+OF\s+SUPERVISORS$/iu.test(full)) {
        section = 'county_board';
        currentBoardMode = null;
        continue;
      }
      if (/^MEETINGS\s+OF\s+TREMPEALEAU\s+COUNTY/iu.test(full)) {
        section = 'none';
        continue;
      }
      if (
        /^ELECTION\s+POLLING\s+PLACES$/iu.test(full) ||
        /^TREMPEALEAU\s+COUNTY,\s+WISCONSIN$/iu.test(full)
      ) {
        section = 'none';
        currentUnit = null;
        currentBoardMode = null;
        continue;
      }
      if (/^TREMPEALEAU\s+COUNTY\s+SCHOOL\s+DISTRICTS$/iu.test(full)) {
        section = 'schools';
        currentUnit = null;
        currentBoardMode = null;
        continue;
      }
      if (/^ABSTRACTORS$/iu.test(full) || /^2025\s+Census/iu.test(full)) {
        section = 'none';
        currentUnit = null;
        currentBoardMode = null;
        continue;
      }

      if (section === 'county_board') {
        const m = /^(\d{1,2})\s+([A-Z][A-Z .'-]+)$/u.exec(full);
        if (m?.[1] && m[2]) {
          const holder = parsePersonName(m[2]);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: 'Trempealeau County',
              unitKind: 'county',
              officeTitle: 'County Board Supervisor',
              bodyName: 'Board of Supervisors',
              seat: `District ${m[1]}`,
              holder,
              termEnd: entry.county_board?.term_end ?? '2028-04',
            });
          }
        }
        continue;
      }

      // Detect start of Town/Village/City local section on p.29+
      const unitMatch = /^(TOWN|VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+?)(?:\s+\S+@\S+)?$/u.exec(
        full,
      );
      if (unitMatch?.[1] && unitMatch[2] && section !== 'schools') {
        section = 'local';
        const kind = unitMatch[1].toLowerCase() as 'town' | 'village' | 'city';
        currentUnit = { name: normalizeUnitName(unitMatch[2]), kind };
        currentBoardMode = null;
        continue;
      }

      if (section === 'local' && currentUnit !== null) {
        if (/SANITARY\s+DISTRICT$/iu.test(full)) {
          currentUnit = null;
          currentBoardMode = null;
          continue;
        }

        // Check if this line starts a new labeled office (dot leaders or colon)
        const multiBoard = /^(Supervisors|Trustees|Council\s+Members)[:.…\s]+([^:.…\s].*)$/iu.exec(
          full,
        );
        if (multiBoard?.[1] && multiBoard[2]) {
          const kindWord = multiBoard[1].toLowerCase();
          currentBoardMode = kindWord.startsWith('super')
            ? 'supervisors'
            : kindWord.startsWith('trust')
              ? 'trustees'
              : 'council';
          const officeTitle =
            currentBoardMode === 'supervisors'
              ? 'Supervisor'
              : currentBoardMode === 'trustees'
                ? 'Trustee'
                : 'Councilmember';
          const bodyName =
            currentBoardMode === 'supervisors'
              ? 'Town Board'
              : currentBoardMode === 'trustees'
                ? 'Village Board'
                : 'City Council';
          for (const holder of splitMemberNames(multiBoard[2])) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle,
              bodyName,
              holder,
            });
          }
          continue;
        }

        // Continuation lines for multi-name Supervisors / Trustees / Council Members
        if (currentBoardMode !== null) {
          const minX = Math.min(...row.map((it) => it.x));
          if (
            minX >= 50 &&
            !/[.…]{3,}|@|\d{3}-\d{4}/u.test(full) &&
            !/^(?:Assessor|Police|Chief|Clerk|Treasurer|Mayor|President|Chairman|Administrator)/iu.test(
              full,
            )
          ) {
            const officeTitle =
              currentBoardMode === 'supervisors'
                ? 'Supervisor'
                : currentBoardMode === 'trustees'
                  ? 'Trustee'
                  : 'Councilmember';
            const bodyName =
              currentBoardMode === 'supervisors'
                ? 'Town Board'
                : currentBoardMode === 'trustees'
                  ? 'Village Board'
                  : 'City Council';
            for (const holder of splitMemberNames(full)) {
              emitRow(ctx, {
                unitName: currentUnit.name,
                unitKind: currentUnit.kind,
                officeTitle,
                bodyName,
                holder,
              });
            }
            continue;
          }
          currentBoardMode = null;
        }

        // Single-officer dot-leader lines (`Chairman .... Name`, `Clerk/Treasurer .... Name`)
        const single =
          /^(Chairman|Chairperson|President|Mayor|City\s+Clerk[-/\s]*Treasurer|Clerk\s*\/\s*Treasurer|Clerk|Treasurer)\s*[.…][.…\s]*([^.…\s].*)$/iu.exec(
            full,
          );
        if (single?.[1] && single[2]) {
          const rawLabel = words(single[1]);
          const holder = parsePersonName(single[2]);
          if (holder === null) continue;
          if (/^Chair/iu.test(rawLabel) && currentUnit.kind === 'town') {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'town',
              officeTitle: 'Town Board Chair',
              bodyName: 'Town Board',
              role: 'Chair',
              holder,
            });
          } else if (/^President$/iu.test(rawLabel) && currentUnit.kind === 'village') {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'village',
              officeTitle: 'Village President',
              bodyName: 'Village Board',
              role: 'President',
              holder,
            });
          } else if (/^Mayor$/iu.test(rawLabel) && currentUnit.kind === 'city') {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'city',
              officeTitle: 'Mayor',
              holder,
            });
          } else if (/Clerk.*Treasurer/iu.test(rawLabel)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: 'Clerk-Treasurer',
              holder,
            });
          } else if (/^Clerk$/iu.test(rawLabel) || /^Treasurer$/iu.test(rawLabel)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: normalizeCase(rawLabel),
              holder,
            });
          }
        }
        continue;
      }

      if (section === 'schools') {
        const distHead = /^([A-Z][A-Z-]+)\s*[.…]+\s*\d{3}-\d{3}-\d{4}$/u.exec(full);
        if (distHead?.[1]) {
          currentUnit = {
            name: normalizeSchoolDistrictName(distHead[1]),
            kind: 'school_district',
          };
          currentBoardMode = null;
          continue;
        }
        if (currentUnit === null) continue;

        const memLine = /^(?:Board\s+)?Members?\s*[.…][.…\s]*([^.…\s].*)$/iu.exec(full);
        if (memLine?.[1]) {
          currentBoardMode = 'school_members';
          for (const holder of splitMemberNames(memLine[1])) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'school_district',
              officeTitle: 'Board Member',
              bodyName: 'School Board',
              holder,
            });
          }
          continue;
        }

        if (currentBoardMode === 'school_members') {
          const minX = Math.min(...row.map((it) => it.x));
          if (minX >= 50 && !/[.…]{3,}|\d{3}-\d{4}|Website/iu.test(full)) {
            for (const holder of splitMemberNames(full)) {
              emitRow(ctx, {
                unitName: currentUnit.name,
                unitKind: 'school_district',
                officeTitle: 'Board Member',
                bodyName: 'School Board',
                holder,
              });
            }
            continue;
          }
          currentBoardMode = null;
        }

        const officer =
          /^(President|Vice[-\s]President|Clerk|Treasurer)\s*[.…][.…\s]*([^.…\s].*)$/iu.exec(full);
        if (officer?.[1] && officer[2]) {
          const holder = parsePersonName(officer[2]);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'school_district',
              officeTitle: 'Board Member',
              bodyName: 'School Board',
              role: normalizeCase(officer[1].replace(/-/gu, ' ')),
              holder,
            });
          }
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 3. Eau Claire County WI Municipalities + Treasurers + Clerks ---

/** Parses inline Revize business directory cards from `eauclairecounty.gov/government/municipalities.php`. */
export function parseWiEauClaireMunicipalitiesHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);

  $(
    'article.rz-business-directory .rz-business-block, article.rz-business-directory .rz-business-desc',
  ).each((_idx, el) => {
    const node = $(el);
    const descEl = node.hasClass('rz-business-desc')
      ? node
      : node.find('.rz-business-desc').first();
    if (descEl.length === 0) return;
    // Avoid double-visiting when both `.rz-business-block` and `.rz-business-desc` match.
    if (node.hasClass('rz-business-desc') && node.closest('.rz-business-block').length > 0) return;

    const rawDescHtml = descEl.html() ?? '';
    const descParts = rawDescHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<div>${part}</div>`).text()))
      .filter(Boolean);
    const roleText = descParts[0] ?? '';
    const unitText = descParts[1] ?? '';

    const unitMatch = /^(Town|Village|City)\s+of\s+(.+)$/iu.exec(unitText);
    if (!unitMatch?.[1] || !unitMatch[2]) return;
    const unitKind = unitMatch[1].toLowerCase() as 'town' | 'village' | 'city';
    const unitName = normalizeUnitName(unitMatch[2]);

    const nameText = words(
      descEl.prevAll('h2, h3, h4, h5, a, strong').first().text() ||
        node.find('h2, h3, h4, h5').first().text(),
    );
    const holder = parsePersonName(nameText);
    if (holder === null) return;

    if (/^(?:Assessor|Maintenance|Town\s+Patrol|Animal\s+Patrol)/iu.test(roleText)) return;

    if (/^Chair(?:person|man)?$/iu.test(roleText)) {
      emitRow(ctx, {
        unitName,
        unitKind,
        officeTitle: 'Town Board Chair',
        bodyName: 'Town Board',
        role: 'Chair',
        holder,
      });
    } else if (/^First\s+Supervisor$/iu.test(roleText)) {
      emitRow(ctx, {
        unitName,
        unitKind,
        officeTitle: 'Supervisor',
        bodyName: 'Town Board',
        seat: 'Supervisor 1',
        holder,
      });
    } else if (/^Second\s+Supervisor$/iu.test(roleText)) {
      emitRow(ctx, {
        unitName,
        unitKind,
        officeTitle: 'Supervisor',
        bodyName: 'Town Board',
        seat: 'Supervisor 2',
        holder,
      });
    } else if (/^Supervisor$/iu.test(roleText)) {
      emitRow(ctx, {
        unitName,
        unitKind,
        officeTitle: 'Supervisor',
        bodyName: 'Town Board',
        holder,
      });
    } else if (/^Clerk$/iu.test(roleText)) {
      emitRow(ctx, { unitName, unitKind, officeTitle: 'Clerk', holder });
    } else if (/^Treasurer$/iu.test(roleText)) {
      emitRow(ctx, { unitName, unitKind, officeTitle: 'Treasurer', holder });
    }
  });

  return finishParse(ctx);
}

/** Parses all 13 towns, 3 villages, and 3 cities from `municipal_treasurers_and_assessors.php`. */
export function parseWiEauClaireTreasurersHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  // Extract structured blocks where a heading names `Town/Village/City of ...` and the next line has the Treasurer.
  const root = $('#post, main, .post, article, body').first();
  const lines = decodeHtmlText(root.html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|td|th)>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .split('\n')
    .map((line) => words(line))
    .filter(Boolean);

  let currentUnit: { name: string; kind: 'town' | 'village' | 'city' } | null = null;
  let awaitingTreasurer = false;

  for (const line of lines) {
    const unitMatch = /^(Town|Village|City)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(line);
    if (unitMatch?.[1] && unitMatch[2]) {
      currentUnit = {
        name: normalizeUnitName(unitMatch[2]),
        kind: unitMatch[1].toLowerCase() as 'town' | 'village' | 'city',
      };
      awaitingTreasurer = true;
      continue;
    }
    if (currentUnit !== null && awaitingTreasurer) {
      awaitingTreasurer = false;
      // Skip appointed Finance Directors (e.g. City of Eau Claire / City of Altoona).
      if (/\bFinance\s+Dir/iu.test(line)) continue;
      // Strip address/phone appended on the same line (`Juli Bethke PO Box 464...` or `Deb Heath W6265...`).
      const namePart = line.replace(
        /\s+(?:PO\s+Box|P\.?O\.?\s*Box|[NSEW]\d{2,6}|\d{2,5}\s+[A-Za-z]).*$/iu,
        '',
      );
      const holder = parsePersonName(namePart);
      if (holder !== null) {
        emitRow(ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: 'Treasurer',
          holder,
          sourceUrl,
        });
      }
    }
  }

  return finishParse(ctx);
}

/** Parses all 13 towns, 3 villages, and 3 cities from Eau Claire County's Polling Places / Municipal Clerks PDF. */
export function parseWiEauClaireClerksPdf(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const editionDate = /updated(\d{2})(\d{2})(\d{4})/iu.exec(sourceUrl);
  const asOf =
    editionDate?.[1] && editionDate[2] && editionDate[3]
      ? `${editionDate[3]}-${editionDate[1]}-${editionDate[2]}`
      : (entry.edition_date ?? '2026-10-12');
  const ctx = makeEmitContext(entry, sourceUrl, readOn, asOf);

  let pendingTown: { name: string; kind: 'town' | 'village' | 'city'; firstName: string } | null =
    null;

  for (const page of pages) {
    for (const row of page) {
      const left = bandText(row, 0, 155);
      const mid = bandText(row, 155, 250);

      // Handle wrapped clerk name (`Beverly` / `Christopherson` for Town of Union).
      if (pendingTown !== null) {
        if (left === '' && mid !== '' && !/\b(?:office|elections)\b/iu.test(mid)) {
          const holder = parsePersonName(`${pendingTown.firstName} ${mid}`);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: pendingTown.name,
              unitKind: pendingTown.kind,
              officeTitle: 'Clerk',
              holder,
              sourceUrl,
              asOf,
            });
          }
        }
        pendingTown = null;
        if (left === '') continue;
      }

      if (
        left === '' ||
        mid === '' ||
        /^Town,\s*Village/iu.test(left) ||
        /^Wards?\s+\d/iu.test(left)
      ) {
        continue;
      }
      if (/^follows:/iu.test(left) || /\bCity\s+Elections\b/iu.test(mid)) continue;

      let kind: 'town' | 'village' | 'city' = 'town';
      let rawName = left;
      if (/^Vil\.?\s+Of\s+/iu.test(left)) {
        kind = 'village';
        rawName = left.replace(/^Vil\.?\s+Of\s+/iu, '');
      } else if (/^City\s+of\s+/iu.test(left)) {
        kind = 'city';
        rawName = left.replace(/^City\s+of\s+/iu, '').replace(/\s+as$/iu, '');
      } else if (/^(?:Altoona|Augusta)\b/iu.test(left)) {
        kind = 'city';
      } else {
        rawName = left.replace(/^Town\s+of\s+/iu, '');
      }
      rawName = words(rawName.replace(/\s+W\d+(?:-\d+)?$/iu, ''));
      const unitName = normalizeUnitName(rawName);
      if (unitName === '') continue;

      // Single-word first name means the surname wraps to the next line.
      if (!mid.includes(' ') && /^[A-Z][a-z]+$/u.test(mid)) {
        pendingTown = { name: unitName, kind, firstName: mid };
        continue;
      }

      const holder = parsePersonName(mid);
      if (holder !== null) {
        emitRow(ctx, {
          unitName,
          unitKind: kind,
          officeTitle: 'Clerk',
          holder,
          sourceUrl,
          asOf,
        });
      }
    }
  }

  return finishParse(ctx);
}

// --- 4. Iowa County WI Directory PDF ---

export function parseWiIowaBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2026-05-19');
  type Section = 'none' | 'county_board' | 'local';
  let section: Section = 'none';
  let countyBoardTermEnd = entry.county_board?.term_end ?? '2028-04-18';
  let currentUnit: { name: string; kind: 'town' | 'village' | 'city' } | null = null;

  type ColState = {
    officeTitle: string;
    bodyName: string | null;
    seat: string | null;
    role: string | null;
    termEnd: string | null;
  } | null;

  let leftCol: ColState = null;
  let rightCol: ColState = null;

  const parseColumnHeader = (
    text: string,
    unitKind: 'town' | 'village' | 'city',
  ): { readonly state: ColState; readonly inlineHolder: string | null } | null => {
    const clean = words(text);
    if (clean === '') return null;

    if (
      /^(?:Assessor|Public\s+Works|Police|Deputy|City\s+Attorney|City\s+Administrator|Streets\s*&\s*Maintenance|Election\s+Deputies)/iu.test(
        clean,
      )
    ) {
      return { state: null, inlineHolder: null };
    }

    // City Aldermanic district header (`Wards 1, 2, 10 (Aldermanic Dist 1)`).
    const aldHeader = /\(Aldermanic\s+Dist(?:rict)?\s+(\d+)\)/iu.exec(clean);
    if (aldHeader?.[1] && unitKind === 'city') {
      return {
        state: {
          officeTitle: 'Alderperson',
          bodyName: 'Common Council',
          seat: `Aldermanic District ${aldHeader[1]}`,
          role: null,
          termEnd: null,
        },
        inlineHolder: null,
      };
    }

    const termEnd = parseMiWiTermEnd(clean, 'WI');
    const base = words(clean.replace(/\(\s*Term[^)]*\)/giu, ''));

    if (/^Chair(?:man|person)?$/iu.test(base) && unitKind === 'town') {
      return {
        state: {
          officeTitle: 'Town Board Chair',
          bodyName: 'Town Board',
          seat: null,
          role: 'Chair',
          termEnd,
        },
        inlineHolder: null,
      };
    }
    if (/^Supervisor$/iu.test(base) && unitKind === 'town') {
      return {
        state: {
          officeTitle: 'Supervisor',
          bodyName: 'Town Board',
          seat: null,
          role: null,
          termEnd,
        },
        inlineHolder: null,
      };
    }
    if (/^President$/iu.test(base) && unitKind === 'village') {
      return {
        state: {
          officeTitle: 'Village President',
          bodyName: 'Village Board',
          seat: null,
          role: 'President',
          termEnd,
        },
        inlineHolder: null,
      };
    }
    if (/^Trustee$/iu.test(base) && unitKind === 'village') {
      return {
        state: {
          officeTitle: 'Trustee',
          bodyName: 'Village Board',
          seat: null,
          role: null,
          termEnd,
        },
        inlineHolder: null,
      };
    }
    if (/^Mayor$/iu.test(base) && unitKind === 'city') {
      return {
        state: { officeTitle: 'Mayor', bodyName: null, seat: null, role: null, termEnd },
        inlineHolder: null,
      };
    }
    if (/^Clerk\s*\/\s*Treasurer$/iu.test(base)) {
      return {
        state: {
          officeTitle: 'Clerk-Treasurer',
          bodyName: null,
          seat: null,
          role: null,
          termEnd,
        },
        inlineHolder: null,
      };
    }
    if (/^Clerk$/iu.test(base) || /^Treasurer$/iu.test(base)) {
      return {
        state: {
          officeTitle: normalizeCase(base),
          bodyName: null,
          seat: null,
          role: null,
          termEnd,
        },
        inlineHolder: null,
      };
    }

    return null;
  };

  const processColCell = (cell: string, state: ColState): ColState => {
    if (currentUnit === null || cell === '') return state;
    const header = parseColumnHeader(cell, currentUnit.kind);
    if (header !== null) {
      return header.state;
    }
    if (state === null) return null;

    // City Alderman inline line: `(Term 26-28) - Roxanne Reynolds-Lair` or `(Term 26-28) Jared Weier`.
    const inlineTerm = /^\(\s*Term\s+\d{2}\s*[-–—]\s*\d{2}\s*\)\s*[-–—]?\s*(.+)$/iu.exec(cell);
    if (inlineTerm?.[1]) {
      const termEnd = parseMiWiTermEnd(cell, 'WI') ?? state.termEnd;
      const holder = parsePersonName(inlineTerm[1]);
      if (holder !== null) {
        emitRow(ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: state.officeTitle,
          bodyName: state.bodyName,
          seat: state.seat,
          role: state.role,
          holder,
          termEnd,
        });
      }
      return null;
    }

    if (VACANT_RE.test(cell)) return null;
    const holder = parsePersonName(cell);
    if (holder !== null) {
      emitRow(ctx, {
        unitName: currentUnit.name,
        unitKind: currentUnit.kind,
        officeTitle: state.officeTitle,
        bodyName: state.bodyName,
        seat: state.seat,
        role: state.role,
        holder,
        termEnd: state.termEnd,
      });
      return null;
    }
    return state;
  };

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^\d{1,2}$/u.test(full)) continue;

      if (/^County\s+Board\s+District\s+Supervisors$/iu.test(full)) {
        section = 'county_board';
        continue;
      }
      if (/^County\s+Board\s+Committees/iu.test(full)) {
        section = 'none';
        continue;
      }
      if (/^Town,\s*Village\s+and\s+City\s+Officers/iu.test(full)) {
        section = 'local';
        currentUnit = null;
        leftCol = null;
        rightCol = null;
        continue;
      }
      if (/^(?:Legislative|FEDERAL\s+OFFICIALS|STATE\s+GOVERNMENT)$/iu.test(full)) {
        section = 'none';
        currentUnit = null;
        leftCol = null;
        rightCol = null;
        continue;
      }

      if (section === 'county_board') {
        const termRange =
          /Term\s+[A-Za-z]+\s+\d{1,2},\s+\d{4}\s+to\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/iu.exec(full);
        if (termRange?.[1]) {
          countyBoardTermEnd = parseMiWiTermEnd(termRange[1], 'WI') ?? countyBoardTermEnd;
          continue;
        }
        const dist = /^District\s+(\d{1,2})\s*[-–—]\s*(.+)$/iu.exec(full);
        if (dist?.[1] && dist[2]) {
          const roleMatch =
            /\((Board\s+Chair|1(?:st)?\s*Vice-?Chair|2(?:nd)?\s*Vice-?Chair)\)/iu.exec(dist[2]);
          const namePart = dist[2].replace(/\([^)]*\)/gu, '');
          const holder = parsePersonName(namePart);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: 'Iowa County',
              unitKind: 'county',
              officeTitle: 'County Board Supervisor',
              bodyName: 'Board of Supervisors',
              seat: `District ${dist[1]}`,
              role: roleMatch?.[1] ? words(roleMatch[1]) : null,
              holder,
              termEnd: countyBoardTermEnd,
            });
          }
        }
        continue;
      }

      if (section === 'local') {
        const unitMatch = /^(TOWN|VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(full);
        if (unitMatch?.[1] && unitMatch[2]) {
          currentUnit = {
            name: normalizeUnitName(unitMatch[2]),
            kind: unitMatch[1].toLowerCase() as 'town' | 'village' | 'city',
          };
          leftCol = null;
          rightCol = null;
          continue;
        }
        if (currentUnit === null || /^\(202\d\s+(?:Iowa\s+Co\.\s+)?Population/iu.test(full)) {
          continue;
        }

        const left = bandText(row, 0, 190);
        const right = bandText(row, 190, 500);
        leftCol = processColCell(left, leftCol);
        rightCol = processColCell(right, rightCol);
      }
    }
  }

  return finishParse(ctx);
}

// --- 5. Oconto County WI Directory PDF (County Board, Villages, Cities, School Districts) ---

export function parseWiOcontoBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const firstText = (pages[0] ?? []).map(fullLineText).join(' ');
  const updatedMatch = /Update\s+(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(firstText);
  const asOf =
    updatedMatch?.[1] !== undefined
      ? (parseMiWiTermEnd(updatedMatch[1], 'WI') ?? entry.edition_date ?? '2026-11-23')
      : (entry.edition_date ?? '2026-11-23');
  const ctx = makeEmitContext(entry, sourceUrl, readOn, asOf);

  type Section = 'none' | 'county_board' | 'muni' | 'schools';
  let section: Section = 'none';
  let currentDistrict: string | null = null;
  let boardChairName: string | null = null;
  let boardViceChairName: string | null = null;
  let currentUnit: { name: string; kind: 'village' | 'city' } | null = null;
  let pendingOfficePrefix = '';
  let currentSchool: string | null = null;
  let inSchoolBoard = false;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^\d{1,2}$/u.test(full)) continue;

      if (/^COUNTY\s+BOARD\s+OF\s+SUPERVISORS$/iu.test(full)) {
        section = 'county_board';
        currentDistrict = null;
        continue;
      }
      if (
        /^(?:COUNTY\s+BOARD\s+)?STANDING\s+COMMITTEES/iu.test(full) ||
        /^TOWN,\s*VILLAGE\s*&\s*CITY\s+OFFICERS/iu.test(full) ||
        /^TOWN\s+OF\s+[A-Z]/u.test(full)
      ) {
        section = 'none';
        currentDistrict = null;
        currentUnit = null;
        continue;
      }
      if (/^SANITARY\s+DISTRICTS$/iu.test(full) || /^COUNTY\s+LIBRARIES$/iu.test(full)) {
        section = 'none';
        currentUnit = null;
        continue;
      }
      if (/^COUNTY\s+SCHOOL\s+DISTRICTS$/iu.test(full)) {
        section = 'schools';
        currentUnit = null;
        currentSchool = null;
        inSchoolBoard = false;
        continue;
      }
      if (/^COUNTY\s+POST\s+OFFICE\s+ZIP\s+CODES$/iu.test(full)) {
        section = 'none';
        currentSchool = null;
        inSchoolBoard = false;
        continue;
      }

      if (section === 'county_board') {
        const ch = /^Chair:\s*(.+)$/iu.exec(full);
        if (ch?.[1]) {
          boardChairName = parsePersonName(ch[1])?.full.toLowerCase() ?? null;
          continue;
        }
        const vc = /^Vice-?Chair:\s*(.+)$/iu.exec(full);
        if (vc?.[1]) {
          boardViceChairName = parsePersonName(vc[1])?.full.toLowerCase() ?? null;
          continue;
        }
        const dist = /^DISTRICT\s*#\s*(\d{1,2})$/iu.exec(full);
        if (dist?.[1]) {
          currentDistrict = `District ${dist[1]}`;
          continue;
        }
        if (currentDistrict !== null) {
          const left = bandText(row, 0, 260);
          const holder = parsePersonName(left);
          if (holder !== null) {
            const lower = holder.full.toLowerCase();
            const role =
              lower === boardChairName
                ? 'Chair'
                : lower === boardViceChairName
                  ? 'Vice Chair'
                  : null;
            emitRow(ctx, {
              unitName: 'Oconto County',
              unitKind: 'county',
              officeTitle: 'County Board Supervisor',
              bodyName: 'Board of Supervisors',
              seat: currentDistrict,
              role,
              holder,
              termEnd: entry.county_board?.term_end ?? '2028-04',
            });
            currentDistrict = null;
          }
        }
        continue;
      }

      // Start municipal section ONLY on VILLAGE OF / CITY OF (towns are read by wi-towns.ts).
      const muniHead = /^(VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(full);
      if (muniHead?.[1] && muniHead[2] && section !== 'schools') {
        section = 'muni';
        currentUnit = {
          name: normalizeUnitName(muniHead[2]),
          kind: muniHead[1].toLowerCase() as 'village' | 'city',
        };
        pendingOfficePrefix = '';
        continue;
      }

      if (section === 'muni' && currentUnit !== null) {
        const left = bandText(row, 0, 100);
        const mid = bandText(row, 100, 250);

        if (left !== '' && mid === '') {
          // Two-line office label (`Clerk/` then `Treasurer`, `Municipal` then `Judge`, `D e p u t y` then `Clerk`).
          pendingOfficePrefix = words(`${pendingOfficePrefix} ${left.replace(/\s+/gu, ' ')}`);
          continue;
        }

        if (mid !== '' && (left !== '' || pendingOfficePrefix !== '')) {
          const rawLabel = words(`${pendingOfficePrefix} ${left}`).replace(
            /\bD\s+e\s+p\s+u\s+t\s+y\b/iu,
            'Deputy',
          );
          pendingOfficePrefix = '';

          if (
            /\b(?:Deputy|Administrator|Police|Fire|Assessor|Attorney|Public\s+Works|Utility|Superintendent|Building|Zoning)\b/iu.test(
              rawLabel,
            )
          ) {
            continue;
          }

          const holder = parsePersonName(mid);
          if (holder === null) continue;

          if (/^President$/iu.test(rawLabel) && currentUnit.kind === 'village') {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'village',
              officeTitle: 'Village President',
              bodyName: 'Village Board',
              role: 'President',
              holder,
            });
          } else if (/^Mayor$/iu.test(rawLabel) && currentUnit.kind === 'city') {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'city',
              officeTitle: 'Mayor',
              holder,
            });
          } else if (/^Municipal\s+Judge$/iu.test(rawLabel)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: 'Municipal Judge',
              holder,
            });
          } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(rawLabel)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: 'Clerk-Treasurer',
              holder,
            });
          } else if (/^Clerk$/iu.test(rawLabel) || /^Treasurer$/iu.test(rawLabel)) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: normalizeCase(rawLabel),
              holder,
            });
          }
        }
        continue;
      }

      if (section === 'schools') {
        if (
          /^(?:[A-Z][A-Z .'-]+\s+SCHOOL\s+DISTRICT|SCHOOL\s+DISTRICT\s+OF\s+[A-Z][A-Z .'-]+)$/u.test(
            full,
          )
        ) {
          currentSchool = normalizeSchoolDistrictName(full);
          inSchoolBoard = false;
          continue;
        }
        if (currentSchool === null) continue;

        const left = bandText(row, 0, 120);
        const right = bandText(row, 120, 620);

        if (/^School\s+Board$/iu.test(left)) {
          inSchoolBoard = true;
          for (const holder of splitMemberNames(right)) {
            emitRow(ctx, {
              unitName: currentSchool,
              unitKind: 'school_district',
              officeTitle: 'Board Member',
              bodyName: 'School Board',
              holder,
            });
          }
          continue;
        }

        if (inSchoolBoard) {
          if (left === '' && right !== '' && !/[@\d]/u.test(right)) {
            for (const holder of splitMemberNames(right)) {
              emitRow(ctx, {
                unitName: currentSchool,
                unitKind: 'school_district',
                officeTitle: 'Board Member',
                bodyName: 'School Board',
                holder,
              });
            }
          } else {
            inSchoolBoard = false;
          }
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 6. Adams County WI Public Directory PDF (+ Drive Link Discovery) ---

function fixAdamsDropCaps(raw: string): string {
  return words(
    raw
      .replace(/\bC\s+HAIR\b/gu, 'CHAIR')
      .replace(/\bS\s+UPERVISOR\b/gu, 'SUPERVISOR')
      .replace(/\bC\s+LERK\b/gu, 'CLERK')
      .replace(/\bT\s+REASURER\b/gu, 'TREASURER')
      .replace(/\bP\s+RESIDENT\b/gu, 'PRESIDENT')
      .replace(/\bT\s+RUSTEE\b/gu, 'TRUSTEE')
      .replace(/\bM\s+AYOR\b/gu, 'MAYOR')
      .replace(/\bD\s+ISTRICT\b/gu, 'DISTRICT')
      .replace(/\bA\s+LDERPERSONS?\b/gu, 'ALDERPERSONS')
      .replace(/\bW\s+ARDS?\b/gu, 'WARDS')
      .replace(/\bC\s+ITY\b/gu, 'CITY')
      .replace(/\bA\s+DMINISTRATOR\b/gu, 'ADMINISTRATOR')
      .replace(/\bF\s+INANCE\b/gu, 'FINANCE')
      .replace(/\bD\s+IRECTOR\b/gu, 'DIRECTOR')
      .replace(/\bP\s+OLICE\b/gu, 'POLICE')
      .replace(/\bC\s+HIEF\b/gu, 'CHIEF'),
  );
}

/**
 * Discovers the current Google Drive download URL for the Adams County Public Directory from the
 * Adams County Clerk landing page (`https://www.co.adams.wi.us/departments/county-clerk`).
 */
export function discoverAdamsDriveDownloadUrl(html: string): string | null {
  const $ = load(html);
  const candidates: { readonly id: string; readonly year: number; readonly score: number }[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    const text = words($(el).text());
    const driveId =
      /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{15,})/iu.exec(href)?.[1] ??
      /drive\.google\.com\/(?:open|uc)\?[^#]*\bid=([A-Za-z0-9_-]{15,})/iu.exec(href)?.[1] ??
      null;
    if (driveId === null || seen.has(driveId)) return;
    if (!/\b(?:public\s+directory|county\s+directory|directory)\b/iu.test(text)) return;
    seen.add(driveId);
    const yearMatch = /\b(20[2-3]\d)\b/u.exec(text);
    candidates.push({
      id: driveId,
      year: yearMatch?.[1] ? Number(yearMatch[1]) : 0,
      score: /public\s+directory/iu.test(text) ? 2 : 1,
    });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.year - a.year || b.score - a.score);
  const best = candidates[0];
  return best !== undefined ? `https://drive.google.com/uc?export=download&id=${best.id}` : null;
}

export function parseWiAdamsBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2026');
  type Section = 'none' | 'county_board' | 'local';
  let section: Section = 'none';
  let currentDistrict: string | null = null;
  let currentUnit: { name: string; kind: 'town' | 'village' | 'city' } | null = null;
  let activeCityDistrict: string | null = null;
  let inAlderpersons = false;
  let lastUnmatchedName: string | null = null;

  for (const page of pages) {
    lastUnmatchedName = null;
    for (const row of page) {
      const full = fixAdamsDropCaps(fullLineText(row));
      if (
        full === '' ||
        /^A\s+DAMS\s+C\s+OUNTY/iu.test(full) ||
        /^\d{1,2}\s*\|\s*Page$/iu.test(full)
      ) {
        continue;
      }

      if (/^County\s+Board\s+Supervisors/iu.test(full)) {
        section = 'county_board';
        currentDistrict = null;
        continue;
      }
      if (/^Committee\s+Appointments$/iu.test(full)) {
        section = 'none';
        currentDistrict = null;
        continue;
      }
      if (/^Town\s+Officials$/iu.test(full)) {
        section = 'local';
        currentUnit = null;
        continue;
      }
      if (/^County\s+Assessors$/iu.test(full)) {
        section = 'none';
        currentUnit = null;
        continue;
      }

      if (section === 'county_board') {
        const dist = /^DISTRICT\s+(\d{1,2})$/iu.exec(full);
        if (dist?.[1]) {
          currentDistrict = `District ${dist[1]}`;
          continue;
        }
        if (currentDistrict !== null) {
          // Skip ward description lines (`Town of ...`, `City of ...`, `Village of ...`).
          if (/^(?:Towns?|City|Village)\s+of\b/iu.test(full)) continue;
          const roleMatch =
            /,\s*(County\s+Board\s+Chair|1st\s+Vice\s+Chair|2nd\s+Vice\s+Chair)/iu.exec(full);
          const beforeRole = roleMatch !== null ? full.slice(0, roleMatch.index) : full;
          const holder = parsePersonName(beforeRole);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: 'Adams County',
              unitKind: 'county',
              officeTitle: 'County Board Supervisor',
              bodyName: 'Board of Supervisors',
              seat: currentDistrict,
              role: roleMatch?.[1] ? words(roleMatch[1]) : null,
              holder,
              termEnd: entry.county_board?.term_end ?? '2028-04',
            });
            currentDistrict = null;
          }
        }
        continue;
      }

      if (section === 'local') {
        const unitMatch =
          /^(TOWN|VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+?)(?:\s+Caucus|\s+\(Wards?[^)]*\))?$/u.exec(
            full,
          );
        if (unitMatch?.[1] && unitMatch[2]) {
          currentUnit = {
            name: normalizeUnitName(unitMatch[2]),
            kind: unitMatch[1].toLowerCase() as 'town' | 'village' | 'city',
          };
          activeCityDistrict = null;
          inAlderpersons = false;
          lastUnmatchedName = null;
          continue;
        }
        if (currentUnit === null) continue;

        const left = fixAdamsDropCaps(bandText(row, 0, 102));
        const rightFull = bandText(row, 102, 420);
        const rightCol1 = bandText(row, 102, 225);
        const rightCol2 = bandText(row, 225, 420);

        if (/\b(?:ADMINISTRATOR|FINANCE\s+DIRECTOR|POLICE\s+CHIEF)\b/iu.test(left)) {
          activeCityDistrict = null;
          inAlderpersons = false;
          lastUnmatchedName = null;
          continue;
        }

        // Handle Town of Rome where `CARL HASDAL` sits on the line immediately above `C HAIR`.
        if (left === '' && rightFull !== '' && activeCityDistrict === null && !inAlderpersons) {
          if (
            !/[@\d]|^Town\s+Hall|^Village\s+Hall|^City\s+Hall|^Phone|^Website|^Vacant/iu.test(
              rightFull,
            )
          ) {
            lastUnmatchedName = rightFull;
          }
          continue;
        }

        const emitColNames = (
          officeTitle: string,
          bodyName: string | null,
          seat: string | null,
          role: string | null,
        ) => {
          // Check whether there are two side-by-side names (`NADINE ASHWORTH` + `MELVIN WALLER` or `CINDY SCOTT` + `WALKER KIERSTYN`).
          const candidates =
            rightCol1 !== '' &&
            rightCol2 !== '' &&
            !/[@\d]|^\(Appointed\)|^\(Wards?/iu.test(rightCol2)
              ? [rightCol1, rightCol2]
              : [rightFull];

          for (const rawCand of candidates) {
            if (/\(Appointed\)/iu.test(rawCand) || VACANT_RE.test(words(rawCand))) continue;
            const holder = parsePersonName(rawCand);
            if (holder !== null && currentUnit !== null) {
              emitRow(ctx, {
                unitName: currentUnit.name,
                unitKind: currentUnit.kind,
                officeTitle,
                bodyName,
                seat,
                role,
                holder,
              });
            }
          }
        };

        if (/^CHAIR$/iu.test(left) && currentUnit.kind === 'town') {
          activeCityDistrict = null;
          inAlderpersons = false;
          const target = rightFull !== '' ? rightFull : (lastUnmatchedName ?? '');
          lastUnmatchedName = null;
          if (!/\(Appointed\)/iu.test(target)) {
            const holder = parsePersonName(target);
            if (holder !== null) {
              emitRow(ctx, {
                unitName: currentUnit.name,
                unitKind: 'town',
                officeTitle: 'Town Board Chair',
                bodyName: 'Town Board',
                role: 'Chair',
                holder,
              });
            }
          }
        } else if (/^SUPERVISOR(?:\s+([IVX\d]+))?$/iu.test(left) && currentUnit.kind === 'town') {
          activeCityDistrict = null;
          inAlderpersons = false;
          lastUnmatchedName = null;
          const numeral = /^SUPERVISOR\s+([IVX\d]+)$/iu.exec(left)?.[1] ?? null;
          const seatMap: Readonly<Record<string, string>> = {
            I: 'Supervisor 1',
            II: 'Supervisor 2',
            III: 'Supervisor 3',
            IV: 'Supervisor 4',
            '1': 'Supervisor 1',
            '2': 'Supervisor 2',
            '3': 'Supervisor 3',
            '4': 'Supervisor 4',
          };
          emitColNames(
            'Supervisor',
            'Town Board',
            numeral !== null ? (seatMap[numeral.toUpperCase()] ?? null) : null,
            null,
          );
        } else if (/^CLERK(?:\s*\/\s*TREASURER|\s*\/)?$/iu.test(left)) {
          activeCityDistrict = null;
          inAlderpersons = false;
          lastUnmatchedName = null;
          const title = /TREASURER/iu.test(left) ? 'Clerk-Treasurer' : 'Clerk';
          emitColNames(title, null, null, null);
        } else if (/^TREASURER$/iu.test(left)) {
          activeCityDistrict = null;
          inAlderpersons = false;
          lastUnmatchedName = null;
          emitColNames('Treasurer', null, null, null);
        } else if (/^PRESIDENT$/iu.test(left) && currentUnit.kind === 'village') {
          activeCityDistrict = null;
          inAlderpersons = false;
          emitColNames('Village President', 'Village Board', null, 'President');
        } else if (/^TRUSTEE$/iu.test(left) && currentUnit.kind === 'village') {
          activeCityDistrict = null;
          inAlderpersons = false;
          emitColNames('Trustee', 'Village Board', null, null);
        } else if (/^MAYOR$/iu.test(left) && currentUnit.kind === 'city') {
          activeCityDistrict = null;
          inAlderpersons = false;
          emitColNames('Mayor', null, null, null);
        } else if (/^DISTRICT\s+(\d+)$/iu.test(left) && currentUnit.kind === 'city') {
          inAlderpersons = false;
          const num = /(\d+)/u.exec(left)?.[1] ?? '';
          activeCityDistrict = `District ${num}`;
          emitColNames('Alderperson', 'Common Council', activeCityDistrict, null);
        } else if (/^ALDERPERSONS$/iu.test(left) && currentUnit.kind === 'city') {
          activeCityDistrict = null;
          inAlderpersons = true;
          const cleaned = rightFull.replace(/\(Wards?[^)]*\)/giu, '');
          const holder = parsePersonName(cleaned);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'city',
              officeTitle: 'Alderperson',
              bodyName: 'Common Council',
              holder,
            });
          }
        } else if (left === '' && activeCityDistrict !== null && currentUnit.kind === 'city') {
          // Second councilmember on a separate line under the same City of Adams District (`NORMAN AUSTIN`).
          if (!/[@\d]|^Phone|^Adams,|^PO\b/iu.test(rightFull)) {
            const holder = parsePersonName(rightFull);
            if (holder !== null) {
              emitRow(ctx, {
                unitName: currentUnit.name,
                unitKind: 'city',
                officeTitle: 'Alderperson',
                bodyName: 'Common Council',
                seat: activeCityDistrict,
                holder,
              });
            }
          }
        } else if (left === '' && inAlderpersons && currentUnit.kind === 'city') {
          // Subsequent alderpersons for Wisconsin Dells (`DAN ANCHOR (Wards 3, 6 & 9)`).
          if (/\(Wards?[^)]*\)/iu.test(rightFull)) {
            const cleaned = rightFull.replace(/\(Wards?[^)]*\)/giu, '');
            const holder = parsePersonName(cleaned);
            if (holder !== null) {
              emitRow(ctx, {
                unitName: currentUnit.name,
                unitKind: 'city',
                officeTitle: 'Alderperson',
                bodyName: 'Common Council',
                holder,
              });
            }
          }
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 7. Barron County WI Municipal Officers HTML ---

export function parseWiBarronHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);
  $('script, style').remove();

  const lines = decodeHtmlText($('body').html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|td|th)>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .split('\n')
    .map((line) => words(line))
    .filter(Boolean);

  let currentUnit: { name: string; kind: 'town' | 'village' | 'city' } | null = null;
  let pendingOffice: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
  } | null = null;

  for (const line of lines) {
    const unitMatch = /^(City|Village|Town)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(line);
    if (unitMatch?.[1] && unitMatch[2]) {
      currentUnit = {
        name: normalizeUnitName(unitMatch[2]),
        kind: unitMatch[1].toLowerCase() as 'town' | 'village' | 'city',
      };
      pendingOffice = null;
      continue;
    }
    if (currentUnit === null) continue;

    if (
      /^(?:Assessor|Attorney|Administrator|Fire\s+Chief|Police\s+Chief|San\s+Dist|Website|Population|Val:|Deputy|Zoning|Building|Public\s+Works)/iu.test(
        line,
      )
    ) {
      pendingOffice = null;
      continue;
    }

    if (/^Mayor$/iu.test(line) && currentUnit.kind === 'city') {
      pendingOffice = { officeTitle: 'Mayor', bodyName: null, seat: null, role: null };
      continue;
    }
    if (/^President$/iu.test(line) && currentUnit.kind === 'village') {
      pendingOffice = {
        officeTitle: 'Village President',
        bodyName: 'Village Board',
        seat: null,
        role: 'President',
      };
      continue;
    }
    if (/^Chair(?:person|man)?$/iu.test(line) && currentUnit.kind === 'town') {
      pendingOffice = {
        officeTitle: 'Town Board Chair',
        bodyName: 'Town Board',
        seat: null,
        role: 'Chair',
      };
      continue;
    }
    const aldMatch = /^Ald(?:erman|erperson)?\s+(.+)$/iu.exec(line);
    if (aldMatch?.[1] && currentUnit.kind === 'city') {
      pendingOffice = {
        officeTitle: 'Alderperson',
        bodyName: 'Common Council',
        seat: words(aldMatch[1]),
        role: null,
      };
      continue;
    }
    if (/^Trustee$/iu.test(line) && currentUnit.kind === 'village') {
      pendingOffice = {
        officeTitle: 'Trustee',
        bodyName: 'Village Board',
        seat: null,
        role: null,
      };
      continue;
    }
    if (/^Supervisor(?:\s+(\d+))?$/iu.test(line) && currentUnit.kind === 'town') {
      const num = /(\d+)/u.exec(line)?.[1] ?? null;
      pendingOffice = {
        officeTitle: 'Supervisor',
        bodyName: 'Town Board',
        seat: num !== null ? `Supervisor ${num}` : null,
        role: null,
      };
      continue;
    }
    if (/^Clerk\s*\/\s*Treas(?:urer)?$/iu.test(line)) {
      pendingOffice = { officeTitle: 'Clerk-Treasurer', bodyName: null, seat: null, role: null };
      continue;
    }
    if (/^Clerk$/iu.test(line)) {
      pendingOffice = { officeTitle: 'Clerk', bodyName: null, seat: null, role: null };
      continue;
    }
    if (/^Treasurer$/iu.test(line)) {
      pendingOffice = { officeTitle: 'Treasurer', bodyName: null, seat: null, role: null };
      continue;
    }
    if (/^Municipal\s+Judge$/iu.test(line)) {
      pendingOffice = { officeTitle: 'Municipal Judge', bodyName: null, seat: null, role: null };
      continue;
    }

    if (pendingOffice !== null) {
      const holder = parsePersonName(line, { lastFirst: true });
      if (holder !== null) {
        emitRow(ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle: pendingOffice.officeTitle,
          bodyName: pendingOffice.bodyName,
          seat: pendingOffice.seat,
          role: pendingOffice.role,
          holder,
        });
      }
      pendingOffice = null;
    }
  }

  return finishParse(ctx);
}

// ============================================================================
// MICHIGAN COUNTY BOOKS, DIRECTORIES & SCHOOL ROSTERS (12)
// ============================================================================

// --- 8. Antrim County MI 2026 Directory PDF ---

const ANTRIM_TOWNSHIPS: ReadonlySet<string> = new Set([
  'banks',
  'central lake',
  'chestonia',
  'custer',
  'echo',
  'elk rapids',
  'forest home',
  'helena',
  'jordan',
  'kearney',
  'mancelona',
  'milton',
  'star',
  'torch lake',
  'warner',
]);

export function parseMiAntrimBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2026');
  type Section = 'none' | 'county_board' | 'schools' | 'villages' | 'townships';
  let section: Section = 'none';
  let currentDistrict: string | null = null;
  let currentSchool: string | null = null;
  let inSchoolBoard = false;
  let pendingSchoolMember: { holder: HolderName; role: string | null } | null = null;
  let currentVillage: string | null = null;
  let inVillageStaff = false;
  let pendingVillageMember: {
    holder: HolderName;
    officeTitle: string;
    role: string | null;
  } | null = null;
  let inVillageCouncilList = false;
  let currentTownship: string | null = null;

  const flushPendingSchool = (termEnd: string | null) => {
    if (pendingSchoolMember === null || currentSchool === null) return;
    const item = pendingSchoolMember;
    pendingSchoolMember = null;
    emitRow(ctx, {
      unitName: currentSchool,
      unitKind: 'school_district',
      officeTitle: 'Board Member',
      bodyName: 'Board of Education',
      role: item.role,
      holder: item.holder,
      termEnd,
    });
  };

  const flushPendingVillage = (termEnd: string | null) => {
    if (pendingVillageMember === null || currentVillage === null) return;
    const item = pendingVillageMember;
    pendingVillageMember = null;
    emitRow(ctx, {
      unitName: currentVillage,
      unitKind: 'village',
      officeTitle: item.officeTitle,
      bodyName: 'Village Council',
      role: item.role,
      holder: item.holder,
      termEnd,
    });
  };

  const lines = pages.flatMap((p) => p.map(fullLineText)).filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';

    if (/^COUNTY\s+BOARD$/iu.test(line) && /^OF\s+COMMISSIONERS$/iu.test(lines[i + 1] ?? '')) {
      section = 'county_board';
      currentDistrict = null;
      i += 1;
      continue;
    }
    if (/^BOARDS\s*&\s*COMMISSIONS$/iu.test(line)) {
      section = 'none';
      currentDistrict = null;
      continue;
    }
    if (/^COUNTY\s+SCHOOL$/iu.test(line)) {
      section = 'schools';
      currentSchool = null;
      inSchoolBoard = false;
      continue;
    }
    if (/^EBENEZER\s+CHRISTIAN\s+SCHOOL$/iu.test(line)) {
      flushPendingSchool(null);
      section = 'none';
      currentSchool = null;
      inSchoolBoard = false;
      continue;
    }
    if (/^VILLAGE\s+OF\s+([A-Za-z][A-Za-z .'-]+?)(?:\s*\(continued\))?$/iu.test(line)) {
      flushPendingSchool(null);
      flushPendingVillage(null);
      section = 'villages';
      const isContinued = /\(continued\)/iu.test(line);
      const name = normalizeUnitName(line);
      if (!isContinued || currentVillage === null) {
        currentVillage = name;
        inVillageStaff = false;
        inVillageCouncilList = false;
      }
      continue;
    }
    if (/^TOWNSHIPS$/iu.test(line) && i > 100) {
      flushPendingVillage(null);
      section = 'townships';
      currentVillage = null;
      currentTownship = null;
      continue;
    }

    if (section === 'county_board') {
      const dist = /^DISTRICT\s+NO\.?\s*(\d{1,2})$/iu.exec(line);
      if (dist?.[1]) {
        currentDistrict = `District ${dist[1]}`;
        continue;
      }
      if (currentDistrict !== null) {
        const roleMatch = /[-–—]\s*(Chairman|Chair|Vice[\s-]+Chair)\b/iu.exec(line);
        const namePart = roleMatch !== null ? line.slice(0, roleMatch.index) : line;
        const holder = parsePersonName(namePart);
        if (holder !== null) {
          emitRow(ctx, {
            unitName: 'Antrim County',
            unitKind: 'county',
            officeTitle: 'County Commissioner',
            bodyName: 'Board of Commissioners',
            seat: currentDistrict,
            role: roleMatch?.[1] ? normalizeCase(roleMatch[1]) : null,
            holder,
          });
          currentDistrict = null;
        }
      }
      continue;
    }

    if (section === 'schools') {
      if (
        /^(?:ALBA\s+PUBLIC\s+SCHOOL\s+DISTRICT|BELLAIRE\s+PUBLIC\s+SCHOOLS|CENTRAL\s+LAKE\s+PUBLIC\s+SCHOOLS|ELK\s+RAPIDS\s+SCHOOLS|ELLSWORTH\s+COMMUNITY\s+SCHOOL|MANCELONA\s+PUBLIC\s+SCHOOLS)$/iu.test(
          line,
        )
      ) {
        flushPendingSchool(null);
        currentSchool = normalizeSchoolDistrictName(line);
        inSchoolBoard = false;
        continue;
      }
      if (currentSchool === null) continue;
      if (
        /^School\s+Board(?:\s+Members?)?\s*:?$/iu.test(line) ||
        /^Board\s+of\s+Education\s*:?$/iu.test(line)
      ) {
        inSchoolBoard = true;
        continue;
      }
      if (!inSchoolBoard) continue;
      if (/^(?:ELEMENTARY|MIDDLE|HIGH\s+SCHOOL|SUPERINTENDENT|Email:|Ph:|Fax:)/iu.test(line)) {
        flushPendingSchool(null);
        inSchoolBoard = false;
        continue;
      }

      // Wrapped term line (`Term Expires 2028`, `Term Expires: 12/31/2030`, or `Expires 2026`).
      if (/^(?:Term\s+)?Expires\b/iu.test(line)) {
        flushPendingSchool(parseMiWiTermEnd(line, 'MI'));
        continue;
      }

      // `Name, Role` or `Name - Role` (optionally with trailing `Term` or `Term Expires YYYY`).
      const mem =
        /^([A-Za-z][A-Za-z .'"()-]+?)(?:,\s*|\s+[-–—]\s+)(President|Vice[\s-]+President|Treasurer|Secretary|Trustee)(?:\s+(Term.*))?$/iu.exec(
          line,
        );
      if (mem?.[1] && mem[2]) {
        flushPendingSchool(null);
        const holder = parsePersonName(mem[1]);
        if (holder !== null) {
          const inlineTerm = mem[3] ? parseMiWiTermEnd(mem[3], 'MI') : null;
          if (inlineTerm !== null) {
            emitRow(ctx, {
              unitName: currentSchool,
              unitKind: 'school_district',
              officeTitle: 'Board Member',
              bodyName: 'Board of Education',
              role: normalizeCase(mem[2]),
              holder,
              termEnd: inlineTerm,
            });
          } else {
            pendingSchoolMember = { holder, role: normalizeCase(mem[2]) };
          }
        }
        continue;
      }

      // `Role - Name` / `Role: Name` format.
      const altMem =
        /^(President|Vice[\s-]+President|Treasurer|Secretary|Trustee)\s*[:\-–—]\s*(.+)$/iu.exec(
          line,
        );
      if (altMem?.[1] && altMem[2]) {
        flushPendingSchool(null);
        const holder = parsePersonName(altMem[2]);
        if (holder !== null) {
          pendingSchoolMember = { holder, role: normalizeCase(altMem[1]) };
        }
        continue;
      }

      // Bare name followed by `Term Expires` on the next line (e.g. Ellsworth Community School).
      if (/^(?:Term\s+)?Expires\b/iu.test(lines[i + 1] ?? '') && !/[@\d]/u.test(line)) {
        flushPendingSchool(null);
        const holder = parsePersonName(line);
        if (holder !== null) {
          pendingSchoolMember = { holder, role: null };
        }
      }
      continue;
    }

    if (section === 'villages' && currentVillage !== null) {
      if (
        /^(?:DEPARTMENT\s+HEADS|Downtown\s+Development|Chief\s+of\s+Police|Department\s+of\s+Public\s+Works)/iu.test(
          line,
        )
      ) {
        flushPendingVillage(null);
        inVillageStaff = true;
        inVillageCouncilList = false;
        continue;
      }
      if (inVillageStaff) continue;

      if (/^Term\s+Expires\b/iu.test(line)) {
        flushPendingVillage(parseMiWiTermEnd(line, 'MI'));
        continue;
      }

      if (/^Council\s+Member\s*s?\s*[:\-–—]?$/iu.test(line)) {
        flushPendingVillage(null);
        inVillageCouncilList = true;
        continue;
      }
      if (inVillageCouncilList) {
        if (
          /[:\-–—]/u.test(line) ||
          /\b(?:Chief|Police|Officer|Department|Email|Phone)\b/iu.test(line)
        ) {
          inVillageCouncilList = false;
        } else {
          for (const holder of splitMemberNames(line)) {
            emitRow(ctx, {
              unitName: currentVillage,
              unitKind: 'village',
              officeTitle: 'Trustee',
              bodyName: 'Village Council',
              holder,
            });
          }
          continue;
        }
      }

      // `Name, President` / `Name, Trustee` (Bellaire)
      const commaFmt = /^([A-Za-z][A-Za-z .'-]+?),\s*(President|Trustee)$/iu.exec(line);
      if (commaFmt?.[1] && commaFmt[2]) {
        flushPendingVillage(null);
        const holder = parsePersonName(commaFmt[1]);
        if (holder !== null) {
          const isPres = /^President$/iu.test(commaFmt[2]);
          pendingVillageMember = {
            holder,
            officeTitle: isPres ? 'Village President' : 'Trustee',
            role: isPres ? 'President' : null,
          };
        }
        continue;
      }

      // `Village President – Name`, `President Pro-Tem – Name`, `Trustee – Name`, `Treasurer – Name`
      const dashFmt =
        /^(Village\s+President|President\s+Pro-?Tem|President|Trustee|Clerk|Treasurer)\s*[:\-–—]\s*(.+)$/iu.exec(
          line,
        );
      if (dashFmt?.[1] && dashFmt[2]) {
        flushPendingVillage(null);
        const lbl = words(dashFmt[1]);
        const holder = parsePersonName(dashFmt[2]);
        if (holder !== null) {
          if (/President\s+Pro/iu.test(lbl)) {
            emitRow(ctx, {
              unitName: currentVillage,
              unitKind: 'village',
              officeTitle: 'Trustee',
              bodyName: 'Village Council',
              role: 'President Pro-Tem',
              holder,
            });
          } else if (/President/iu.test(lbl)) {
            emitRow(ctx, {
              unitName: currentVillage,
              unitKind: 'village',
              officeTitle: 'Village President',
              bodyName: 'Village Council',
              role: 'President',
              holder,
            });
          } else if (/^Trustee$/iu.test(lbl)) {
            emitRow(ctx, {
              unitName: currentVillage,
              unitKind: 'village',
              officeTitle: 'Trustee',
              bodyName: 'Village Council',
              holder,
            });
          } else {
            emitRow(ctx, {
              unitName: currentVillage,
              unitKind: 'village',
              officeTitle: normalizeCase(lbl),
              holder,
            });
          }
        }
      }
      continue;
    }

    if (section === 'townships') {
      const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township(?:\s*\(Continued\))?$/iu.exec(line);
      if (twpMatch?.[1]) {
        const key = words(twpMatch[1]).toLowerCase();
        if (ANTRIM_TOWNSHIPS.has(key)) {
          currentTownship = normalizeUnitName(twpMatch[1]);
          continue;
        }
      }
      if (currentTownship === null) continue;

      if (
        /^(?:Deputy|Assessor|Zoning|Planning|Fire|Ordinance|Officer|Ambulance|Township\s+Hall|Email|Phone|Cell|Office|Fax|Meetings)/iu.test(
          line,
        )
      ) {
        continue;
      }

      const twpOff = /^(Supervisor|Clerk|Treasurer|Trustee)\s*[:\-–—]\s*(.+)$/iu.exec(line);
      if (twpOff?.[1] && twpOff[2]) {
        const lbl = normalizeCase(twpOff[1]);
        const holder = parsePersonName(twpOff[2]);
        if (holder !== null) {
          emitRow(ctx, {
            unitName: currentTownship,
            unitKind: 'township',
            officeTitle: lbl,
            bodyName: lbl === 'Trustee' ? 'Township Board' : null,
            holder,
          });
        }
      }
    }
  }

  flushPendingSchool(null);
  flushPendingVillage(null);
  return finishParse(ctx);
}

// --- 9. Chippewa County MI via Eastern Upper Peninsula 2026 Directory PDF ---

export function parseMiChippewaEupPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2026-02');
  let inChippewa = false;

  for (const page of pages) {
    if (page.length === 0) continue;
    const headerLines = page.slice(0, 3).map(fullLineText);
    const headJoin = words(headerLines.join(' '));

    // Skip Table of Contents pages
    if (/Table\s+of\s+Contents|\.{6,}/iu.test(headJoin)) continue;

    if (
      /^Chippewa\s+County\b/iu.test(headerLines[0] ?? '') &&
      !/Township/iu.test(headerLines[0] ?? '')
    ) {
      inChippewa = true;
      continue;
    }
    if (
      /^Luce\s+County\b/iu.test(headerLines[0] ?? '') ||
      /^Mackinac\s+County\b/iu.test(headerLines[0] ?? '')
    ) {
      inChippewa = false;
      break;
    }
    if (!inChippewa) continue;

    // Skip tribal sovereign government pages (`Bay Mills Indian Community`, `Sault Tribe of Chippewa Indians`).
    if (/\b(?:Indian\s+Community|Tribe\s+of)\b/iu.test(headJoin)) continue;

    // Identify local unit from page title (first line or first two lines).
    const firstLine = headerLines[0] ?? '';
    let unitKind: 'township' | 'village' | 'city' | null = null;
    let unitName = '';
    if (/\bTownship$/iu.test(firstLine)) {
      unitKind = 'township';
      unitName = normalizeUnitName(firstLine);
    } else if (/^City\s+of\s+/iu.test(firstLine) || /\bCity$/iu.test(firstLine)) {
      unitKind = 'city';
      unitName = normalizeUnitName(firstLine);
    } else if (/^Village\s+of\s+/iu.test(firstLine) || /\bVillage$/iu.test(firstLine)) {
      unitKind = 'village';
      unitName = normalizeUnitName(firstLine);
    }
    if (unitKind === null || unitName === '') continue;

    // Find the `Office | Official | Address | Telephone` table header row.
    const tableStartIdx = page.findIndex((r) => {
      const t = fullLineText(r);
      return /\bOffice\b/iu.test(t) && /\bOfficial\b/iu.test(t);
    });
    if (tableStartIdx === -1) continue;

    const headerRow = page[tableStartIdx];
    if (headerRow === undefined) continue;
    const addrItem = headerRow.find((it) => /\bAddress\b/iu.test(it.str));
    // Office labels consistently align around x=78 and official names start around x=140..190.
    const officeMaxX = 132;
    const nameMaxX = addrItem ? Math.max(275, addrItem.x - 55) : 290;

    // Collect office labels and candidate names with their y-coordinates.
    const dataRows = page.slice(tableStartIdx + 1);
    const offices: { readonly label: string; readonly y: number }[] = [];
    const names: { readonly text: string; readonly y: number }[] = [];

    for (const row of dataRows) {
      const y = row[0]?.y ?? 0;
      const left = bandText(row, 0, officeMaxX);
      const mid = bandText(row, officeMaxX, nameMaxX);

      if (left !== '') {
        // Merge consecutive wrapped office labels (`President` + `Pro-Tem` or `Planning` + `Commission`).
        const prev = offices.at(-1);
        if (
          prev !== undefined &&
          Math.abs(prev.y - y) <= 18 &&
          /^(?:Pro-?Tem|Commission|Director|Clerk|Treasurer|Member|Manager|Commissioner|Board)$/iu.test(
            left,
          )
        ) {
          offices[offices.length - 1] = {
            label: words(`${prev.label} ${left}`),
            y: (prev.y + y) / 2,
          };
        } else {
          offices.push({ label: left, y });
        }
      }
      if (mid !== '' && !/@|\d{3}[-.\s]\d{4}|^www\.|^http/iu.test(mid)) {
        names.push({ text: mid, y });
      }
    }

    const usedNames = new Set<number>();
    for (const off of offices) {
      const lbl = words(off.label);
      if (
        /\b(?:Assessor|Fire|Planning|Zoning|Manager|Superintendent|Attorney|Police|Ambulance|Deputy|Engineer|Public\s+Works|Harbormaster|Sexton|Inspector)\b/iu.test(
          lbl,
        )
      ) {
        continue;
      }

      // Match closest unused name by y coordinate (within 20pt).
      let bestIdx = -1;
      let bestDist = 22;
      for (let ni = 0; ni < names.length; ni++) {
        if (usedNames.has(ni)) continue;
        const dist = Math.abs((names[ni]?.y ?? 0) - off.y);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = ni;
        }
      }
      if (bestIdx === -1) continue;
      const matchedName = names[bestIdx];
      if (!matchedName) continue;
      const holder = parsePersonName(matchedName.text);
      if (holder === null) continue;
      usedNames.add(bestIdx);

      if (unitKind === 'township') {
        if (/^(?:Supervisor|Clerk|Treasurer|Trustee)$/iu.test(lbl)) {
          const title = normalizeCase(lbl);
          emitRow(ctx, {
            unitName,
            unitKind: 'township',
            officeTitle: title,
            bodyName: title === 'Trustee' ? 'Township Board' : null,
            holder,
          });
        }
      } else if (unitKind === 'village') {
        if (/^President\s+Pro-?Tem$/iu.test(lbl)) {
          emitRow(ctx, {
            unitName,
            unitKind: 'village',
            officeTitle: 'Trustee',
            bodyName: 'Village Council',
            role: 'President Pro-Tem',
            holder,
          });
        } else if (/^President$/iu.test(lbl)) {
          emitRow(ctx, {
            unitName,
            unitKind: 'village',
            officeTitle: 'Village President',
            bodyName: 'Village Council',
            role: 'President',
            holder,
          });
        } else if (/^Trustee$/iu.test(lbl)) {
          emitRow(ctx, {
            unitName,
            unitKind: 'village',
            officeTitle: 'Trustee',
            bodyName: 'Village Council',
            holder,
          });
        } else if (/^(?:Clerk|Treasurer)$/iu.test(lbl)) {
          emitRow(ctx, {
            unitName,
            unitKind: 'village',
            officeTitle: normalizeCase(lbl),
            holder,
          });
        }
      } else {
        if (/^Mayor$/iu.test(lbl)) {
          emitRow(ctx, { unitName, unitKind: 'city', officeTitle: 'Mayor', holder });
        } else if (/^(?:Commissioner|Council\s*member|Mayor\s+Pro-?Tem)$/iu.test(lbl)) {
          emitRow(ctx, {
            unitName,
            unitKind: 'city',
            officeTitle: 'Commissioner',
            bodyName: 'City Commission',
            role: /Pro-?Tem/iu.test(lbl) ? 'Mayor Pro-Tem' : null,
            holder,
          });
        } else if (/^(?:Clerk|Treasurer)$/iu.test(lbl)) {
          emitRow(ctx, { unitName, unitKind: 'city', officeTitle: normalizeCase(lbl), holder });
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 10. Emmet County MI HTML Directory ---

const EMMET_CITIES: ReadonlySet<string> = new Set(['harbor springs', 'petoskey']);
const EMMET_VILLAGES: ReadonlySet<string> = new Set([
  'alanson',
  'mackinaw',
  'mackinaw city',
  'pellston',
]);

export function parseMiEmmetHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);
  // Remove Cloudflare email-obfuscation spans before extracting text.
  $('a.__cf_email__, span.__cf_email__').remove();

  // Extract section heading before each table by inspecting raw HTML offsets or preceding elements.
  const tables = $('table').toArray();

  // Map each table to its section title by looking at preceding heading/anchor text in the DOM.
  for (const tbl of tables) {
    const firstRowText = words(
      $(tbl)
        .find('tr')
        .first()
        .find('th, td')
        .map((_i, c) => $(c).text())
        .get()
        .join(' '),
    );

    // County Commissioners table (`COMMISSIONER DISTRICT 1 ...`).
    if (/^COMMISSIONER\s+DISTRICT\s+\d+/iu.test(firstRowText)) {
      $(tbl)
        .find('tr')
        .each((_idx, tr) => {
          const firstCell = $(tr).find('td, th').first();
          const lines = (firstCell.html() ?? '')
            .replace(/<br\s*\/?>/giu, '\n')
            .replace(/<\/(?:p|div)>/giu, '\n')
            .replace(/<[^>]+>/gu, ' ')
            .split('\n')
            .map((l) => words(l))
            .filter(Boolean);
          const distMatch = /^COMMISSIONER\s+DISTRICT\s+(\d{1,2})$/iu.exec(lines[0] ?? '');
          if (!distMatch?.[1]) return;
          const nameLine = lines[1] ?? '';
          const partyMatch = /[-–—]\s*([RD])\b/iu.exec(nameLine);
          const namePart = partyMatch !== null ? nameLine.slice(0, partyMatch.index) : nameLine;
          const holder = parsePersonName(namePart);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: 'Emmet County',
              unitKind: 'county',
              officeTitle: 'County Commissioner',
              bodyName: 'Board of Commissioners',
              seat: `District ${distMatch[1]}`,
              party: partyMatch?.[1] ? normalizeParty(partyMatch[1]) : null,
              holder,
            });
          }
        });
      continue;
    }

    // Local Unit Officials tables start with `TOWNSHIP | <ROLE> | ADDRESS | PHONE & FAX`.
    if (!/^TOWNSHIP\b/iu.test(firstRowText)) continue;

    // Identify section from the nearest preceding heading/text node in parent flow.
    let sectionTitle = '';
    let prev = $(tbl).prev();
    let hops = 0;
    while (prev.length > 0 && hops < 6) {
      const txt = words(prev.text());
      if (/LOCAL\s+UNIT\s+OFFICIALS/iu.test(txt)) {
        sectionTitle = txt;
        break;
      }
      prev = prev.prev();
      hops += 1;
    }

    let officeTitle: 'Clerk' | 'Supervisor' | 'Treasurer' | null = null;
    if (/CLERKS/iu.test(sectionTitle) || /\bCLERK\b/iu.test(firstRowText)) {
      officeTitle = 'Clerk';
    } else if (/TREASURERS/iu.test(sectionTitle)) {
      officeTitle = 'Treasurer';
    } else if (/SUPERVISORS/iu.test(sectionTitle)) {
      officeTitle = 'Supervisor';
    } else {
      // Skip Assessors and Land Division Officers tables.
      continue;
    }

    $(tbl)
      .find('tr')
      .slice(2)
      .each((_idx, tr) => {
        const cells = $(tr).find('td');
        if (cells.length < 2) return;
        const rawUnit = words($(cells[0]).text());
        if (rawUnit === '' || /^key:/iu.test(rawUnit) || /^C\s*=\s*City/iu.test(rawUnit)) return;

        // First line of cell 1 is the officer's name (emails/extra notes come after `<br>`).
        const nameCellHtml = $(cells[1]).html() ?? '';
        const firstNameLine =
          nameCellHtml
            .replace(/<br\s*\/?>/giu, '\n')
            .replace(/<\/(?:p|div)>/giu, '\n')
            .replace(/<[^>]+>/gu, ' ')
            .split('\n')
            .map((l) => words(l))
            .find(Boolean) ?? '';

        const rawUnitName = normalizeUnitName(rawUnit);
        const low = rawUnitName.toLowerCase();
        const unitName = low === 'mackinaw' ? 'Mackinaw City' : rawUnitName;
        const unitKind: DirectoryUnitKind = EMMET_CITIES.has(low)
          ? 'city'
          : EMMET_VILLAGES.has(low)
            ? 'village'
            : 'township';

        // In the `SUPERVISORS & MANAGERS` table, cities and villages list appointed Managers — skip them.
        if (officeTitle === 'Supervisor' && unitKind !== 'township') return;

        const holder = parsePersonName(firstNameLine);
        if (holder !== null) {
          emitRow(ctx, {
            unitName,
            unitKind,
            officeTitle,
            holder,
          });
        }
      });
  }

  return finishParse(ctx);
}

// --- 11. Isabella County MI Townships HTML ---

export function parseMiIsabellaHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  // Structured DynoLink township cards (`.dynolink-no_link_title` + `.dynolink-group-name` / `.dynolink-group-title`).
  let currentTownship: string | null = null;
  const structuredFields = $('.dynolink-municipality');
  if (structuredFields.length > 0) {
    structuredFields.each((_idx, el) => {
      const node = $(el);
      const titleEl = node.find('.dynolink-no_link_title').first();
      if (titleEl.length > 0) {
        const heading = words(titleEl.text());
        const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(heading);
        if (twpMatch?.[1]) {
          currentTownship = normalizeUnitName(twpMatch[1]);
        }
        return;
      }
      if (currentTownship === null) return;
      const nameText = words(node.find('.dynolink-group-name').first().text());
      const roleText = words(node.find('.dynolink-group-title').first().text());
      if (nameText === '' || roleText === '') return;
      if (!/^(?:Supervisor|Clerk|Treasurer|Trustee)$/iu.test(roleText)) return;
      const holder = parsePersonName(nameText);
      if (holder === null) return;
      const title = normalizeCase(roleText);
      emitRow(ctx, {
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: title,
        bodyName: title === 'Trustee' ? 'Township Board' : null,
        holder,
      });
    });
    return finishParse(ctx);
  }

  // Fallback for simplified HTML fixtures without DynoLink wrappers.
  const lines = decodeHtmlText(
    $('main, .entry-content, article, #content, body').first().html() ?? '',
  )
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|span)>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .split('\n')
    .map((s) => words(s))
    .filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const twpHead = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(line);
    if (twpHead?.[1] && !/\b(?:Hall|Office|Board|Meeting|Assessor|Website)\b/iu.test(line)) {
      currentTownship = normalizeUnitName(twpHead[1]);
      continue;
    }
    if (currentTownship === null) continue;
    if (/^(?:Supervisor|Clerk|Treasurer|Trustee)$/iu.test(line)) {
      const holder = parsePersonName(lines[i - 1] ?? '');
      if (holder !== null) {
        const title = normalizeCase(line);
        emitRow(ctx, {
          unitName: currentTownship,
          unitKind: 'township',
          officeTitle: title,
          bodyName: title === 'Trustee' ? 'Township Board' : null,
          holder,
        });
      }
    }
  }

  return finishParse(ctx);
}

// --- 12. Mackinac County MI Townships HTML ---

export function parseMiMackinacHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);
  $('a.__cf_email__, span.__cf_email__').remove();

  $('table').each((_idx, tbl) => {
    // Heading sits on the accordion/container immediately preceding the table's parent.
    const headingText = words(
      $(tbl).prevAll('h1, h2, h3, h4').first().text() ||
        $(tbl).parent().prevAll('h1, h2, h3, h4').first().text(),
    );
    const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(headingText);
    if (!twpMatch?.[1]) return;
    const unitName = normalizeUnitName(twpMatch[1]);

    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr).find('td, th');
        if (cells.length < 2) return;
        const pos = words($(cells[0]).text());
        const rawName = words($(cells[1]).text());
        if (!/^(?:Supervisor|Clerk|Treasurer|Trustee)$/iu.test(pos)) return;
        const holder = parsePersonName(rawName);
        if (holder === null) return;
        const title = normalizeCase(pos);
        emitRow(ctx, {
          unitName,
          unitKind: 'township',
          officeTitle: title,
          bodyName: title === 'Trustee' ? 'Township Board' : null,
          holder,
        });
      });
  });

  return finishParse(ctx);
}

// --- 13. Luce County MI Township Contact List HTML ---

export function parseMiLuceHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);
  $('script, style').remove();

  const lines = decodeHtmlText($('body').html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .split('\n')
    .map((l) => words(l.replace(/[\u200b-\u200f\ufeff]/gu, '')))
    .filter(Boolean);

  let currentUnit: { name: string; kind: 'township' | 'village' } | null = null;
  let currentRole: 'Supervisor' | 'Clerk' | 'Treasurer' | 'Trustee' | 'skip' | null = null;

  for (const line of lines) {
    const twp = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP\s*-\s*\d+$/u.exec(line);
    if (twp?.[1]) {
      currentUnit = { name: normalizeUnitName(twp[1]), kind: 'township' };
      currentRole = null;
      continue;
    }
    const vil = /^VILLAGE\s+OF\s+([A-Z][A-Z .'-]+?)\s*-\s*\d+$/u.exec(line);
    if (vil?.[1]) {
      currentUnit = { name: normalizeUnitName(vil[1]), kind: 'village' };
      currentRole = null;
      continue;
    }
    if (currentUnit === null) continue;

    if (/^Assessor$/iu.test(line)) {
      currentRole = 'skip';
      continue;
    }
    if (/^Supervisor$/iu.test(line)) {
      currentRole = 'Supervisor';
      continue;
    }
    if (/^Clerk$/iu.test(line)) {
      currentRole = 'Clerk';
      continue;
    }
    if (/^Treasurer$/iu.test(line)) {
      currentRole = 'Treasurer';
      continue;
    }
    if (/^Township\s+Trustees?$/iu.test(line)) {
      currentRole = 'Trustee';
      continue;
    }
    if (/^(?:Equalization\s+Home|©\s*20\d\d)/iu.test(line)) {
      currentUnit = null;
      currentRole = null;
      continue;
    }

    if (currentRole === null || currentRole === 'skip') continue;
    if (/[@\d]|^P\.?\s*O\.?\s*Box|,\s*MI\b/iu.test(line)) continue;

    const holder = parsePersonName(line);
    if (holder !== null) {
      emitRow(ctx, {
        unitName: currentUnit.name,
        unitKind: currentUnit.kind,
        officeTitle: currentRole,
        bodyName: currentRole === 'Trustee' ? 'Township Board' : null,
        holder,
      });
      if (currentRole !== 'Trustee') {
        currentRole = null;
      }
    }
  }

  return finishParse(ctx);
}

// --- 14. Houghton County MI Township & City Contact PDF ---

export function parseMiHoughtonPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const allText = pages.flatMap((p) => p.map(fullLineText)).join(' ');
  const updated = /Updated\s+as\s+of\s+(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(allText);
  const asOf =
    updated?.[1] !== undefined
      ? (parseMiWiTermEnd(updated[1], 'MI') ?? entry.edition_date ?? '2026-12-10')
      : (entry.edition_date ?? '2026-12-10');
  const ctx = makeEmitContext(entry, sourceUrl, readOn, asOf);

  let currentUnit: { name: string; kind: 'township' | 'city' } | null = null;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '') continue;

      const twp = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(full);
      if (twp?.[1]) {
        currentUnit = { name: normalizeUnitName(twp[1]), kind: 'township' };
        continue;
      }
      const city = /^City\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(full);
      if (city?.[1]) {
        currentUnit = { name: normalizeUnitName(city[1]), kind: 'city' };
        continue;
      }
      if (currentUnit === null) continue;

      const left = bandText(row, 0, 315);
      const right = bandText(row, 315, 620);

      for (const cell of [left, right]) {
        const m = /^(Supervisor|Clerk|Treasurer)\s*:\s*(.+)$/iu.exec(cell);
        if (m?.[1] && m[2]) {
          const title = normalizeCase(m[1]);
          if (title === 'Supervisor' && currentUnit.kind !== 'township') continue;
          const holder = parsePersonName(m[2]);
          if (holder !== null) {
            emitRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: title,
              holder,
            });
          }
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 15. Mecosta County MI Townships HTML ---

export function parseMiMecostaHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  const lines = decodeHtmlText($('#post, main, .post, article, body').first().html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .split('\n')
    .map((l) => words(l))
    .filter(Boolean);

  let currentTownship: string | null = null;
  let currentRole: 'Supervisor' | 'Clerk' | 'Treasurer' | 'Trustee' | null = null;

  for (const line of lines) {
    const twp = /^([A-Za-z][A-Za-z .'-]+?)\s+Township\s*-\s*\d{2}$/iu.exec(line);
    if (twp?.[1]) {
      currentTownship = normalizeUnitName(twp[1]);
      currentRole = null;
      continue;
    }
    if (currentTownship === null) continue;

    if (/^(?:Township\s+Hall|Monthly\s+Meeting|Office\s+Hours|Share\s+this\s+page)/iu.test(line)) {
      currentRole = null;
      continue;
    }

    if (/^Supervisor$/iu.test(line)) {
      currentRole = 'Supervisor';
      continue;
    }
    if (/^Clerk$/iu.test(line)) {
      currentRole = 'Clerk';
      continue;
    }
    if (/^Treasurer$/iu.test(line)) {
      currentRole = 'Treasurer';
      continue;
    }
    if (/^Trustees?$/iu.test(line)) {
      currentRole = 'Trustee';
      continue;
    }

    if (currentRole === null) continue;

    // Note: in Grant Township, `Clerk` can be glued to the end of Supervisor's address line!
    const nextRoleAtEnd = /\b(Clerk|Treasurer|Trustees?)$/u.exec(line);
    const cleaned = line
      .replace(/\b(?:Hall\s+Rentals|Sexton)\s*:.*$/iu, '')
      .replace(
        /\s*(?:\d{1,5}\s+[A-Za-z0-9]|PO\s+Box|P\.?O\.?\s*Box|\(\d{3}\)|\d{3}-\d{3}-\d{4}|email).*$/iu,
        '',
      );
    const holder = parsePersonName(cleaned);
    if (holder !== null) {
      emitRow(ctx, {
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: currentRole,
        bodyName: currentRole === 'Trustee' ? 'Township Board' : null,
        holder,
      });
    }
    if (nextRoleAtEnd?.[1]) {
      const r = nextRoleAtEnd[1].toLowerCase();
      currentRole = r.startsWith('clerk')
        ? 'Clerk'
        : r.startsWith('treas')
          ? 'Treasurer'
          : 'Trustee';
    } else if (currentRole !== 'Trustee') {
      currentRole = null;
    }
  }

  return finishParse(ctx);
}

// --- 16. Presque Isle County MI Township Treasurers HTML ---

export function parseMiPresqueIsleHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? null);
  const $ = load(html);

  $('table td').each((_idx, td) => {
    const rawHtml = decodeHtmlText($(td).html() ?? '');
    const lines = rawHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/(?:p|div)>/giu, '\n')
      .replace(/<[^>]+>/gu, ' ')
      .split('\n')
      .map((l) => words(l))
      .filter(Boolean);
    if (lines.length === 0) return;

    const first = lines[0] ?? '';
    const head =
      /^(City\s+of\s+[A-Za-z][A-Za-z .'-]+?|[A-Za-z][A-Za-z .'-]+?\s+Township)\s*:\s*[\d-]+(?:\s+(.+))?$/iu.exec(
        first,
      );
    if (!head?.[1]) return;

    const isCity = /^City\s+of\s+/iu.test(head[1]);
    const unitName = normalizeUnitName(head[1]);
    const unitKind: 'city' | 'township' = isCity ? 'city' : 'township';

    const rawName = (head[2] ?? lines[1] ?? '').replace(
      /\s*(?:\d{1,5}\s+[A-Za-z]|P\.?\s*O\.?\s*Box|\b[PCH]:\s*\d{3}).*$/iu,
      '',
    );
    const holder = parsePersonName(rawName);
    if (holder !== null) {
      emitRow(ctx, {
        unitName,
        unitKind,
        officeTitle: 'Treasurer',
        holder,
      });
    }
  });

  return finishParse(ctx);
}

// --- 17. Muskegon County MI CivicEngage Directory ---

export type MuskegonMunicipalLink = {
  readonly unitName: string;
  readonly unitKind: 'township' | 'city' | 'village';
  readonly url: string;
};

/** Discovers all township, city, and village department links from Muskegon County's directory page. */
export function parseMiMuskegonDirectoryHtml(
  html: string,
  baseUrl: string,
): readonly MuskegonMunicipalLink[] {
  const $ = load(html);
  const out: MuskegonMunicipalLink[] = [];
  const seen = new Set<string>();

  $('a[href*="department?did="]').each((_idx, el) => {
    const rawHref = $(el).attr('href')?.trim() ?? '';
    const text = words($(el).text());
    if (rawHref === '' || text === '' || /^Local\s+Units$/iu.test(text)) return;

    let unitKind: 'township' | 'city' | 'village' | null = null;
    if (/\bTownship$/iu.test(text)) unitKind = 'township';
    else if (/^City\s+of\s+/iu.test(text)) unitKind = 'city';
    else if (/^Village\s+of\s+/iu.test(text)) unitKind = 'village';
    if (unitKind === null) return;

    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;
    seen.add(safe);
    out.push({ unitName: normalizeUnitName(text), unitKind, url: safe });
  });

  return out;
}

/** Parses one Muskegon County municipal department page (`did=...`) for elected officers. */
export function parseMiMuskegonDepartmentHtml(
  html: string,
  unit: MuskegonMunicipalLink,
  entry: CountyLocalDirectoryEntry,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, unit.url, readOn, entry.edition_date ?? null);
  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  const lines = decodeHtmlText($('main, #content, body').first().html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|dd|dt|span)>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .split('\n')
    .map((l) => words(l))
    .filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (!/^(?:Treasurer|Clerk(?:\s*[-/]\s*Treasurer)?|Supervisor|Mayor|President)$/iu.test(line)) {
      continue;
    }
    if (line.toLowerCase() === 'supervisor' && unit.unitKind !== 'township') continue;
    // Skip breadcrumb `Treasurer` before `Local Units`.
    if (/^Local\s+Units$/iu.test(lines[i + 1] ?? '')) continue;

    // Look immediately above for the person's name (CivicPlus mobile card puts initials, then Full Name, then Title).
    const prev = lines[i - 1] ?? '';
    if (
      /^(?:Treasurer|Clerk(?:\s*[-/]\s*Treasurer)?|Supervisor|Mayor|President|Phone\s+Number|Physical\s+Address)$/iu.test(
        prev,
      )
    ) {
      continue;
    }
    const holder = parsePersonName(prev);
    if (holder !== null) {
      const title = /^Clerk\s*[-/]\s*Treasurer$/iu.test(line)
        ? 'Clerk-Treasurer'
        : /^President$/iu.test(line) && unit.unitKind === 'village'
          ? 'Village President'
          : normalizeCase(line);
      emitRow(ctx, {
        unitName: unit.unitName,
        unitKind: unit.unitKind,
        officeTitle: title,
        bodyName: title === 'Village President' ? 'Village Council' : null,
        role: title === 'Village President' ? 'President' : null,
        holder,
        sourceUrl: unit.url,
      });
    }
  }

  return finishParse(ctx);
}

// --- 18. Wayne County MI RESA 2026-2027 Schools Directory PDF ---

export type MiStaggeredSchoolHoldOptions = {
  /**
   * Optional per-district expiring-member names (normalized or raw) identified from the November
   * 2026 school board canvass so only seats actually up in 2026 are held on 2027-01-01 while
   * continuing staggered board members stay visible.
   */
  readonly expiringMembersByDistrict?: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * Optional per-district November 2026 certified canvass winners (normalized or raw). When
   * supplied alongside `expiringMembersByDistrict`, re-elected incumbents matching a certified
   * winner are retained instead of held.
   */
  readonly canvassWinnersByDistrict?: ReadonlyMap<string, ReadonlySet<string>>;
};

function normMiSchoolKey(value: string): string {
  return words(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function setMatchesName(set: ReadonlySet<string> | undefined, name: string): boolean {
  if (set === undefined || set.size === 0) return false;
  const target = normMiSchoolKey(name);
  if (target === '') return false;
  for (const item of set) {
    if (normMiSchoolKey(item) === target) return true;
  }
  return false;
}

function extractMiSchoolNameAndTermEnd(raw: string): {
  readonly nameText: string;
  readonly termEnd: string | null;
} {
  const termEnd = parseMiWiTermEnd(raw, 'MI');
  if (termEnd === null) return { nameText: raw, termEnd: null };
  const stripped = words(
    raw
      .replace(
        /\(?\s*(?:term(?:\s+ends?|\s+expir(?:es|ing))?\s*[:#-]?\s*)?(?:\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{1,2},?\s+20\d{2}|20\d{2}\s*[-–—]\s*20\d{2}|20[2-3]\d)\s*\)?/giu,
        ' ',
      )
      .replace(/[-–—:,]+\s*$/u, ''),
  );
  return { nameText: stripped === '' ? raw : stripped, termEnd };
}

function isExpiringMiSchoolSeatHeld(input: {
  readonly districtName: string;
  readonly holderFull: string;
  readonly readOn: string;
  readonly options?: MiStaggeredSchoolHoldOptions | undefined;
}): boolean {
  if (input.readOn < MI_SCHOOL_HANDOVER_DATE) return false;
  const expMap = input.options?.expiringMembersByDistrict;
  if (expMap === undefined || expMap.size === 0) return false;
  const districtKey = normMiSchoolKey(input.districtName);
  let expiring: ReadonlySet<string> | undefined;
  for (const [k, v] of expMap) {
    if (normMiSchoolKey(k) === districtKey) {
      expiring = v;
      break;
    }
  }
  if (!setMatchesName(expiring, input.holderFull)) return false;
  const winMap = input.options?.canvassWinnersByDistrict;
  if (winMap !== undefined) {
    for (const [k, v] of winMap) {
      if (normMiSchoolKey(k) === districtKey && setMatchesName(v, input.holderFull)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Holds ONLY the expiring/voted seats on a staggered Michigan school board on or after 2027-01-01
 * (matching expiring term ends or November 2026 canvass seats) while retaining all continuing
 * staggered board members and re-elected incumbents.
 */
export function filterMiStaggeredSchoolRows(
  rows: readonly DirectoryRow[],
  input: {
    readonly readOn: string;
    readonly expiringMembersByDistrict?: ReadonlyMap<string, ReadonlySet<string>>;
    readonly canvassWinnersByDistrict?: ReadonlyMap<string, ReadonlySet<string>>;
  },
): { readonly kept: readonly DirectoryRow[]; readonly held: readonly DirectoryRow[] } {
  const kept: DirectoryRow[] = [];
  const held: DirectoryRow[] = [];
  for (const row of rows) {
    const expiredByPrintedTerm =
      input.readOn >= MI_SCHOOL_HANDOVER_DATE &&
      row.termEnd !== null &&
      (normalizeTermEndIso(row.termEnd, { state: 'MI', unitKind: 'school_district' }) ??
        row.termEnd) <= MI_SCHOOL_HANDOVER_CUTOFF;
    const heldByExpiringSeat =
      row.holder !== null &&
      isExpiringMiSchoolSeatHeld({
        districtName: row.unit.name,
        holderFull: row.holder.full,
        readOn: input.readOn,
        options: {
          ...(input.expiringMembersByDistrict !== undefined
            ? { expiringMembersByDistrict: input.expiringMembersByDistrict }
            : {}),
          ...(input.canvassWinnersByDistrict !== undefined
            ? { canvassWinnersByDistrict: input.canvassWinnersByDistrict }
            : {}),
        },
      });
    if (expiredByPrintedTerm || heldByExpiringSeat) {
      held.push(row);
    } else {
      kept.push(row);
    }
  }
  return { kept, held };
}

export function parseMiWayneResaPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
  options?: MiStaggeredSchoolHoldOptions,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2026-09-01');
  let currentDistrict: string | null = null;
  let inBoard = false;
  let inTrustees = false;

  for (const page of pages) {
    const firstFull = fullLineText(page[0] ?? []);
    // Stop at Public School Academies (charters) or non-public schools.
    if (/^PUBLIC\s+SCHOOL\s+ACADEMIES$/iu.test(firstFull)) break;

    // Check whether this page starts a Local Education Agency (has `Code No: 82-XXX` where XXX != 000).
    const pageText = page.slice(0, 6).map(fullLineText).join(' ');
    const codeMatch = /Code\s+No:\s*82-(\d{3})/iu.exec(pageText);
    if (codeMatch?.[1]) {
      if (codeMatch[1] === '000') {
        // Skip Wayne RESA ISD board (intermediate school district).
        currentDistrict = null;
        inBoard = false;
        inTrustees = false;
        continue;
      }
      const distTitle = words(
        bandText(page[0] ?? [], 0, 430).replace(
          /\s+[A-Za-z0-9.-]+\.(?:com|org|net|edu|gov|us|education)\b.*$/iu,
          '',
        ),
      );
      if (distTitle !== '') {
        currentDistrict = normalizeSchoolDistrictName(distTitle);
        inBoard = false;
        inTrustees = false;
      }
    }

    if (currentDistrict === null) continue;

    for (const row of page) {
      // Read ONLY the left column (x < 305) so school principals on the right column are never read.
      const left = bandText(row, 0, 305);
      if (left === '') continue;

      if (/^BOARD\s+OF\s+EDUCATION\s+MEMBERS$/iu.test(left)) {
        inBoard = true;
        inTrustees = false;
        continue;
      }
      if (/^ADMINISTRATIVE\s+(?:PERSONNEL|SUPPORT|STAFF)/iu.test(left)) {
        inBoard = false;
        inTrustees = false;
        continue;
      }
      if (!inBoard) continue;
      if (/\(\d{3}\)\s*\d{3}-\d{4}|^FAX:/iu.test(left)) continue;

      const labeled =
        /^(President|Vice[-\s]President|Secretary(?:\s*(?:&|and)\s*Sergeant\s+(?:at|of)\s+Arms)?|Treasurers?|Trustees?|Trusteees|Board\s+Members?|Members?)\s*:?\s+(.+)$/iu.exec(
          left,
        );
      if (labeled?.[1] && labeled[2]) {
        const lbl = words(labeled[1]);
        const isMulti = /^(?:Trustees?|Trusteees|Board\s+Members?|Members?)$/iu.test(lbl);
        inTrustees = isMulti;
        const role = isMulti
          ? null
          : /^Treasurers?$/iu.test(lbl)
            ? 'Treasurer'
            : /^Secretary\b/iu.test(lbl)
              ? 'Secretary'
              : normalizeCase(lbl.replace(/-/gu, ' '));
        const { nameText, termEnd } = extractMiSchoolNameAndTermEnd(labeled[2]);
        const holder = parsePersonName(nameText);
        if (holder !== null) {
          if (
            isExpiringMiSchoolSeatHeld({
              districtName: currentDistrict,
              holderFull: holder.full,
              readOn,
              options,
            })
          ) {
            ctx.heldTurnoverRows += 1;
          } else {
            emitRow(ctx, {
              unitName: currentDistrict,
              unitKind: 'school_district',
              officeTitle: 'Board Member',
              bodyName: 'Board of Education',
              role,
              holder,
              termEnd,
            });
          }
        }
        continue;
      }

      if (inTrustees) {
        const { nameText, termEnd } = extractMiSchoolNameAndTermEnd(left);
        const holder = parsePersonName(nameText);
        if (holder !== null) {
          if (
            isExpiringMiSchoolSeatHeld({
              districtName: currentDistrict,
              holderFull: holder.full,
              readOn,
              options,
            })
          ) {
            ctx.heldTurnoverRows += 1;
          } else {
            emitRow(ctx, {
              unitName: currentDistrict,
              unitKind: 'school_district',
              officeTitle: 'Board Member',
              bodyName: 'Board of Education',
              holder,
              termEnd,
            });
          }
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 19. Marquette-Alger RESA (MARESA) Regional Directory PDF ---

export function parseMiMaresaPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
  options?: MiStaggeredSchoolHoldOptions,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2025-10-02');

  for (const page of pages) {
    const lines = page.map(fullLineText).filter(Boolean);
    if (lines.length === 0) continue;
    const topText = lines.slice(0, 10).join(' ');

    // Only constituent public school district pages carry `Code: 02-XXX` (Alger) or `Code: 52-XXX` (Marquette).
    const codeMatch = /Code:\s*(02|52)-(\d{3})/iu.exec(topText);
    if (!codeMatch?.[1] || !codeMatch[2]) continue;
    const county = codeMatch[1] === '02' ? 'Alger' : 'Marquette';
    const districtName = normalizeSchoolDistrictName(lines[0] ?? '');
    if (districtName === '') continue;

    let inBoard = false;
    for (const line of lines) {
      if (/^BOARD\s+OF\s+EDUCATION$/iu.test(line)) {
        inBoard = true;
        continue;
      }
      if (
        /^(?:Board\s+Meetings|ADMINISTRATIVE\s+(?:AND\s+SUPERVISORY\s+)?STAFF|TEACHING\s+STAFF)/iu.test(
          line,
        )
      ) {
        inBoard = false;
        continue;
      }
      if (!inBoard) continue;

      const m =
        /^(President|Vice[-\s]President|Treasurer|Secretary|Trustee)\s*(?:[-–—]+|[.…]{2,})\s*(.+)$/iu.exec(
          line,
        );
      if (m?.[1] && m[2]) {
        const role = /^Trustee$/iu.test(m[1]) ? null : normalizeCase(m[1].replace(/-/gu, ' '));
        // Strip street address after comma or digits (`Molly Carmody, P.O. Box 478...` or `Joseph Routhier 752 Mather Ave...`).
        const namePart = m[2].replace(/,.*$/u, '').replace(/\s+\d{1,5}\s+.*$/u, '');
        const { nameText, termEnd } = extractMiSchoolNameAndTermEnd(namePart);
        const holder = parsePersonName(nameText);
        if (holder !== null) {
          if (
            isExpiringMiSchoolSeatHeld({
              districtName,
              holderFull: holder.full,
              readOn,
              options,
            })
          ) {
            ctx.heldTurnoverRows += 1;
          } else {
            emitRow(ctx, {
              unitName: districtName,
              unitKind: 'school_district',
              county,
              officeTitle: 'Board Member',
              bodyName: 'Board of Education',
              role,
              holder,
              termEnd,
            });
          }
        }
      }
    }
  }

  return finishParse(ctx);
}

// --- 20. Charlevoix-Emmet ISD (Char-Em ISD) Educational Directory PDF ---

const CHAREM_DISTRICT_NAMES: Readonly<Record<string, { name: string; county: string }>> = {
  '05035': { name: 'Central Lake Public Schools', county: 'Antrim' },
  '05065': { name: 'Ellsworth Community School', county: 'Antrim' },
  '15010': { name: 'Beaver Island Community School', county: 'Charlevoix' },
  '15020': { name: 'Boyne City Public Schools', county: 'Charlevoix' },
  '15030': { name: 'Boyne Falls Public School District', county: 'Charlevoix' },
  '15050': { name: 'Charlevoix Public Schools', county: 'Charlevoix' },
  '15060': { name: 'East Jordan Public Schools', county: 'Charlevoix' },
  '24030': { name: 'Alanson Public Schools', county: 'Emmet' },
  '24040': { name: 'Pellston Public Schools', county: 'Emmet' },
  '24070': { name: 'Public Schools of Petoskey', county: 'Emmet' },
  '24020': { name: 'Harbor Springs School District', county: 'Emmet' },
};

const CHAREM_COUNTY_BY_PREFIX: Readonly<Record<string, string>> = {
  '05': 'Antrim',
  '15': 'Charlevoix',
  '24': 'Emmet',
};

export function parseMiCharemIsdPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2025-10');

  for (const page of pages) {
    const lines = page.map(fullLineText).filter(Boolean);
    if (lines.length === 0) continue;

    // Constituent public K-12 school districts carry a 5-digit Michigan district code (`05xxx`, `15xxx`, `24xxx`)
    // followed by `K-12`. Skip the appointed ISD board and Concord Academy charter schools.
    let codeIdx = -1;
    let code = '';
    for (let i = 0; i < Math.min(lines.length, 10); i += 1) {
      const m = /^((?:05|15|24)\d{3})\s+K-12\b/iu.exec(lines[i] ?? '');
      if (m?.[1]) {
        codeIdx = i;
        code = m[1];
        break;
      }
    }
    if (codeIdx === -1) continue;

    const known = CHAREM_DISTRICT_NAMES[code];
    const county = known?.county ?? CHAREM_COUNTY_BY_PREFIX[code.slice(0, 2)] ?? entry.county;
    let districtName = known?.name ?? '';
    if (districtName === '') {
      const headingParts = lines
        .slice(0, codeIdx)
        .filter((ln) => /^[A-Z][A-Z\s'-]+$/u.test(ln) && !/^—/.test(ln));
      districtName = normalizeSchoolDistrictName(headingParts.join(' '));
    }
    if (districtName === '') continue;

    let inBoard = false;
    let inTrustees = false;
    for (const line of lines.slice(codeIdx + 1)) {
      if (/^Board\s+of\s+Education$/iu.test(line)) {
        inBoard = true;
        inTrustees = false;
        continue;
      }
      if (!inBoard) continue;

      const dotted = /^([^.…]+?)\s*[.…]{3,}\s*(.+)$/u.exec(line);
      if (dotted?.[1] && dotted[2]) {
        const officeLabel = words(dotted[1]);
        const boardRole =
          /^(President|(?:(?:1st|2nd)\s+)?Vice[-\s]President|Secretary|Treasurer|Trustees?)$/iu.exec(
            officeLabel,
          );
        if (!boardRole?.[1]) {
          // Non-board staff line (`Superintendent`, `Administrative Assistant`, etc.) closes the board block.
          inBoard = false;
          inTrustees = false;
          continue;
        }
        const isTrustee = /^Trustees?$/iu.test(boardRole[1]);
        inTrustees = isTrustee;
        const role = isTrustee ? null : normalizeCase(boardRole[1].replace(/-/gu, ' '));
        const namePart = dotted[2].replace(/,.*$/u, '').replace(/\s+\d{1,5}\s+.*$/u, '');
        const holder = parsePersonName(namePart);
        if (holder !== null) {
          emitRow(ctx, {
            unitName: districtName,
            unitKind: 'school_district',
            county,
            officeTitle: 'Board Member',
            bodyName: 'Board of Education',
            role,
            holder,
          });
        }
        continue;
      }

      if (inTrustees) {
        if (
          /\b(?:superintendent|principal|director|coordinator|counselor|secretary|assistant|elementary|middle|high\s+school|academy|business\s+manager|transportation|athletic)\b/iu.test(
            line,
          ) ||
          /^\d|@|\(\d{3}\)|\d{3}[-.]\d{3}/u.test(line)
        ) {
          inBoard = false;
          inTrustees = false;
          continue;
        }
        const namePart = line.replace(/,.*$/u, '').trim();
        const holder = parsePersonName(namePart);
        if (holder !== null) {
          emitRow(ctx, {
            unitName: districtName,
            unitKind: 'school_district',
            county,
            officeTitle: 'Board Member',
            bodyName: 'Board of Education',
            role: null,
            holder,
          });
        }
      }
    }
  }

  return finishParse(ctx);
}

// ============================================================================
// NETWORKED DISPATCHER FOR `shape: 'mi_wi_county_book'`
// ============================================================================

// --- 21. Menominee County MI 2025 County Directory PDF ---

function splitTrailingParty(raw: string): {
  readonly name: string;
  readonly party: string | null;
} {
  const m = /^(.+?)\s*\(\s*(R|D|NPA|I|L|G|Rep|Dem)\s*\)\s*$/iu.exec(words(raw));
  if (m?.[1] && m[2]) {
    const code = m[2].toUpperCase();
    const party = code === 'NPA' ? 'Nonpartisan' : normalizeParty(code);
    return { name: words(m[1]), party };
  }
  return { name: words(raw), party: null };
}

export function parseMiMenomineeBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiBookParseResult {
  const ctx = makeEmitContext(entry, sourceUrl, readOn, entry.edition_date ?? '2025');
  type Section = 'none' | 'county_board' | 'city' | 'village' | 'township' | 'school';
  let section: Section = 'none';
  let countyTermEnd = entry.county_board?.term_end ?? '2028-12-31';
  let currentDistrictNum: string | null = null;
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;
  let cityInDeptHeads = false;
  let townshipTermEnd = '2028-11-20';
  let schoolInMembers = false;

  for (const page of pages) {
    for (const row of page) {
      const full = fullLineText(row);
      if (full === '' || /^\d{1,2}$/u.test(full)) continue;

      if (/^MENOMINEE\s+COUNTY\s+BOARD\s+OF\s+COMMISSIONERS$/iu.test(full)) {
        section = 'county_board';
        currentDistrictNum = null;
        continue;
      }
      if (
        /^(?:2025\s+Committee\s+Members|COUNTY\s+BOARD\s+MEETINGS|MENOMINEE\s+COUNTY\s+COURTHOUSE|MUNICIPALITIES\s+WITH\s+ZONING|TOWNSHIP\s*&\s*CITY\s+ASSESSORS|NOTES)$/iu.test(
          full,
        )
      ) {
        section = 'none';
        currentUnit = null;
        currentDistrictNum = null;
        schoolInMembers = false;
        continue;
      }

      if (/4\s+YEAR\s+TERMS\s+EXPIRE/iu.test(full) && section === 'county_board') {
        const parsedTerm = parseMiWiTermEnd(full, 'MI');
        if (parsedTerm !== null) countyTermEnd = parsedTerm;
        continue;
      }

      if (/Current\s+terms\s+expire\s+in\s+(20\d{2})/iu.test(full)) {
        const yr = /(20\d{2})/u.exec(full)?.[1];
        if (yr) townshipTermEnd = `${yr}-11-20`;
        continue;
      }

      const cityHead = /^CITY\s+OF\s+([A-Z][A-Z .'-]+?)\s+OFFICIALS$/iu.exec(full);
      if (cityHead?.[1]) {
        section = 'city';
        currentUnit = { name: normalizeUnitName(cityHead[1]), kind: 'city' };
        cityInDeptHeads = false;
        continue;
      }

      const villageHead = /^VILLAGE\s+OF\s+([A-Z][A-Z .'-]+?)\s+OFFICIALS$/iu.exec(full);
      if (villageHead?.[1]) {
        section = 'village';
        let name = normalizeUnitName(villageHead[1]);
        if (/^Power$/iu.test(name)) name = 'Powers';
        currentUnit = { name, kind: 'village' };
        continue;
      }

      const twpHead = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/iu.exec(full);
      if (twpHead?.[1] && (row[0]?.x ?? 0) >= 80 && !/ASSESSORS/iu.test(full)) {
        section = 'township';
        currentUnit = { name: normalizeUnitName(twpHead[1]), kind: 'township' };
        continue;
      }

      const schoolHead = /^([A-Z][A-Z0-9 .'-]+?PUBLIC\s+SCHOOLS?)$/iu.exec(full);
      if (schoolHead?.[1] && (row[0]?.x ?? 0) >= 60) {
        section = 'school';
        currentUnit = {
          name: normalizeSchoolDistrictName(schoolHead[1]),
          kind: 'school_district',
        };
        schoolInMembers = false;
        continue;
      }

      if (section === 'county_board') {
        const dist = /^DISTRICT\s+(\d{1,2})$/iu.exec(full);
        if (dist?.[1]) {
          currentDistrictNum = dist[1];
          continue;
        }
        if (currentDistrictNum === null) continue;
        const left = bandText(row, 0, 175);
        if (
          left === '' ||
          left.startsWith('(') ||
          /@/u.test(left) ||
          /^The\s+Menominee/iu.test(left) ||
          /^Tuesday\s+of/iu.test(left)
        ) {
          continue;
        }
        const { name, party } = splitTrailingParty(left);
        const holder = parsePersonName(name);
        if (holder !== null) {
          emitRow(ctx, {
            unitName: 'Menominee County',
            unitKind: 'county',
            officeTitle: 'County Commissioner',
            bodyName: 'Board of Commissioners',
            seat: `District ${currentDistrictNum}`,
            party,
            holder,
            termEnd: countyTermEnd,
          });
          currentDistrictNum = null;
        }
        continue;
      }

      if (section === 'city' && currentUnit !== null) {
        if (/^Department\s+Heads\s*:?$/iu.test(full)) {
          cityInDeptHeads = true;
          continue;
        }
        if (cityInDeptHeads) continue;
        const nameCol = bandText(row, 0, 110);
        const roleCol = bandText(row, 108, 212);
        const termCol = bandText(row, 210, 400);
        if (nameCol === '' || roleCol === '' || !/Term\s+expires/iu.test(termCol)) continue;
        const holder = parsePersonName(nameCol);
        const termEnd = parseMiWiTermEnd(termCol, 'MI');
        if (holder === null) continue;

        if (/^Mayor\s+Pro[- ]?Te(?:r)?m/iu.test(roleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'city',
            officeTitle: 'Councilmember',
            bodyName: 'City Council',
            role: 'Mayor Pro Tem',
            holder,
            termEnd,
          });
        } else if (/^Mayor\b/iu.test(roleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'city',
            officeTitle: 'Mayor',
            holder,
            termEnd,
          });
        } else if (/^(First|Second|Third|Fourth|Fifth|Sixth)\s+Ward/iu.test(roleCol)) {
          const ward =
            /^(First|Second|Third|Fourth|Fifth|Sixth)\s+Ward/iu.exec(roleCol)?.[0] ?? null;
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'city',
            officeTitle: 'Councilmember',
            bodyName: 'City Council',
            seat: ward !== null ? normalizeCase(ward) : null,
            holder,
            termEnd,
          });
        } else if (/^Council\s+Member/iu.test(roleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'city',
            officeTitle: 'Councilmember',
            bodyName: 'City Council',
            holder,
            termEnd,
          });
        }
        continue;
      }

      if (section === 'village' && currentUnit !== null) {
        const nameCol = bandText(row, 0, 200);
        const titleCol = bandText(row, 200, 400);
        if (nameCol === '' || titleCol === '') continue;
        const holder = parsePersonName(nameCol);
        if (holder === null) continue;
        if (/^President$/iu.test(titleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'village',
            officeTitle: 'Village President',
            bodyName: 'Village Council',
            role: 'President',
            holder,
          });
        } else if (/^Vice[-\s]President$/iu.test(titleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'village',
            officeTitle: 'Trustee',
            bodyName: 'Village Council',
            role: 'Vice President',
            holder,
          });
        } else if (/^(?:Trustee|Council\s+Members?)$/iu.test(titleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'village',
            officeTitle: 'Trustee',
            bodyName: 'Village Council',
            holder,
          });
        } else if (/^Clerk\s*\/\s*Treasurer$/iu.test(titleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'village',
            officeTitle: 'Clerk-Treasurer',
            holder,
          });
        } else if (/^(?:Clerk|Treasurer)$/iu.test(titleCol)) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'village',
            officeTitle: normalizeCase(titleCol),
            holder,
          });
        }
        continue;
      }

      if (section === 'township' && currentUnit !== null) {
        const left = bandText(row, 0, 208);
        const m = /^(Supervisor|Clerk|Tre(?:a)?surer|Trustee)\s*[~–—-]\s*(.+)$/iu.exec(left);
        if (!m?.[1] || !m[2]) continue;
        const rawRole = m[1].toLowerCase();
        const officeTitle = rawRole.startsWith('tre') ? 'Treasurer' : normalizeCase(rawRole);
        const { name, party } = splitTrailingParty(m[2]);
        const holder = parsePersonName(name);
        if (holder !== null) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'township',
            officeTitle,
            bodyName: 'Township Board',
            party,
            holder,
            termEnd: townshipTermEnd,
          });
        }
        continue;
      }

      if (section === 'school' && currentUnit !== null) {
        if (/^SCHOOL\s+BOARD\s+MEMBERS\s*:?/iu.test(full)) {
          schoolInMembers = true;
          continue;
        }
        if (!schoolInMembers) continue;
        const nameCol = bandText(row, 0, 280);
        const yearCol = bandText(row, 280, 400);
        if (nameCol === '' || !/^20\d{2}$/u.test(yearCol)) continue;
        const holder = parsePersonName(nameCol);
        if (holder !== null) {
          emitRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'school_district',
            officeTitle: 'Board Member',
            bodyName: 'Board of Education',
            holder,
            termEnd: `${yearCol}-12-31`,
          });
        }
      }
    }
  }

  return finishParse(ctx);
}

// ============================================================================
// NETWORKED DISPATCHER FOR `shape: 'mi_wi_county_book'`
// ============================================================================

export async function readMiWiCountyBook(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }

  // Eau Claire WI: combine municipalities.php (4 full boards), treasurers page (all 13 towns + 6 cities/villages),
  // and county clerk polling-places PDF (all 13 towns + 6 cities/villages clerks).
  if (entry.directory === 'wi-eau-claire-local-directory') {
    const muniRes = await streamTransient(ctx, entry.edition_link.direct_url, 'WI');
    if (muniRes.kind !== 'ok') return readFailure(entry.directory, muniRes);
    const allRows: DirectoryRow[] = [];
    const unread: string[] = [];
    let docs = 1;

    const p1 = parseWiEauClaireMunicipalitiesHtml(
      muniRes.bytes.toString('utf8'),
      entry,
      muniRes.finalUrl,
      readOn,
    );
    allRows.push(...p1.rows);
    unread.push(...p1.unreadLines);

    const treasRes = await streamTransient(ctx, WI_EAU_CLAIRE_TREASURERS_URL, 'WI');
    if (treasRes.kind === 'ok') {
      docs += 1;
      const p2 = parseWiEauClaireTreasurersHtml(
        treasRes.bytes.toString('utf8'),
        entry,
        treasRes.finalUrl,
        readOn,
      );
      allRows.push(...p2.rows);
      unread.push(...p2.unreadLines);
    }

    const clerksRes = await streamTransient(ctx, WI_EAU_CLAIRE_CLERKS_PDF_URL, 'WI');
    if (clerksRes.kind === 'ok' && isPdfBytes(clerksRes.bytes)) {
      docs += 1;
      const pages = await pdfPageLines(clerksRes.bytes);
      const p3 = parseWiEauClaireClerksPdf(pages, entry, clerksRes.finalUrl, readOn);
      allRows.push(...p3.rows);
      unread.push(...p3.unreadLines);
    }

    // Deduplicate across the three official Eau Claire pages (preserving first-seen full-board row).
    const deduped: DirectoryRow[] = [];
    const seen = new Set<string>();
    for (const row of allRows) {
      const key = `${row.unit.kind ?? ''}|${row.unit.name.toLowerCase()}|${(row.officeTitle ?? '').toLowerCase()}|${(row.seat ?? '').toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(row);
    }

    return finalizeDirectoryRead(entry.directory, muniRes.finalUrl, deduped, docs, unread);
  }

  // Muskegon MI: discover municipal department pages from CivicEngage directory and stream each.
  if (entry.directory === 'mi-muskegon-local-directory') {
    const landing = await streamTransient(ctx, entry.edition_link.direct_url, 'MI');
    if (landing.kind !== 'ok') return readFailure(entry.directory, landing);
    const links = parseMiMuskegonDirectoryHtml(landing.bytes.toString('utf8'), landing.finalUrl);
    if (links.length === 0) {
      return { kind: 'format', directory: entry.directory, url: landing.finalUrl };
    }
    const allRows: DirectoryRow[] = [];
    const unread: string[] = [];
    let docs = 1;
    for (const link of links) {
      const dept = await streamTransient(ctx, link.url, 'MI');
      if (dept.kind !== 'ok') continue;
      docs += 1;
      const parsed = parseMiMuskegonDepartmentHtml(
        dept.bytes.toString('utf8'),
        link,
        entry,
        readOn,
      );
      allRows.push(...parsed.rows);
      unread.push(...parsed.unreadLines);
    }
    return finalizeDirectoryRead(entry.directory, landing.finalUrl, allRows, docs, unread);
  }

  // Adams WI: discover current Google Drive download link from the County Clerk landing page,
  // falling back to `direct_url`.
  let targetUrl = entry.edition_link.direct_url;
  let documents = 0;
  if (entry.directory === 'wi-adams-local-directory' && entry.landing_url !== targetUrl) {
    const landing = await streamTransient(ctx, entry.landing_url, 'WI');
    if (landing.kind === 'ok') {
      documents += 1;
      const discovered = discoverAdamsDriveDownloadUrl(landing.bytes.toString('utf8'));
      if (discovered !== null) {
        targetUrl = discovered;
      }
    }
  }

  const fetched = await streamTransient(ctx, targetUrl, entry.state, entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  let result: MiWiBookParseResult;
  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    switch (entry.directory) {
      case 'wi-price-local-directory':
        result = parseWiPriceBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-trempealeau-local-directory':
        result = parseWiTrempealeauBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-iowa-local-directory':
        result = parseWiIowaBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-oconto-local-directory':
        result = parseWiOcontoBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-adams-local-directory':
        result = parseWiAdamsBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-antrim-local-directory':
        result = parseMiAntrimBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-chippewa-local-directory':
        result = parseMiChippewaEupPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-houghton-local-directory':
        result = parseMiHoughtonPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-wayne-school-boards':
        result = parseMiWayneResaPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-maresa-school-boards':
        result = parseMiMaresaPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-charemisd-school-boards':
        result = parseMiCharemIsdPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-menominee-directory':
        result = parseMiMenomineeBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-outagamie-local-directory':
        result = parseWiOutagamieBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-ottawa-local-directory':
        result = parseMiOttawaBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  } else {
    const html = fetched.bytes.toString('utf8');
    switch (entry.directory) {
      case 'wi-barron-local-directory':
        result = parseWiBarronHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-emmet-local-directory':
        result = parseMiEmmetHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-isabella-local-directory':
        result = parseMiIsabellaHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-mackinac-local-directory':
        result = parseMiMackinacHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-luce-local-directory':
        result = parseMiLuceHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-mecosta-local-directory':
        result = parseMiMecostaHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'mi-presque-isle-local-directory':
        result = parseMiPresqueIsleHtml(html, entry, fetched.finalUrl, readOn);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  }

  return finalizeDirectoryRead(
    entry.directory,
    fetched.finalUrl,
    result.rows,
    documents,
    result.unreadLines,
  );
}
