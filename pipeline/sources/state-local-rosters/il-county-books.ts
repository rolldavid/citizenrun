// Illinois county books, township/village directories, highway commissioner lists, and the
// Rock Island / Mercer portion of the Bi-State Regional Commission public officials directory.
//
// All documents are streamed transiently in memory (`transientStream: true`). Street addresses,
// phone numbers, and email addresses are dropped at parse time so zero personal contact data
// enters any row or quote. Every Illinois township is capped at 4 trustees and 8 total elected
// holders (60 ILCS 1/50-5), and municipal/district rows carry the post-April 6, 2027 turnover hold.
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  isDirectoryEditionCurrent,
  isTermCurrentForElection,
  normalizeTermEndIso,
  resolveBareYearTermEndIso,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';
import {
  isIlCountyAssessorDirectory,
  readIlCountyAssessorDirectory,
} from './il-county-assessors.ts';
import {
  isIlSingleOfficeDirectory,
  readIlSingleOfficeDirectory,
} from './il-township-single-office.ts';

/** Maximum elected trustees on an Illinois township board (60 ILCS 1/50-5). */
export const IL_TOWNSHIP_MAX_TRUSTEES = 4;

/** Maximum total elected holders in an Illinois township (Supervisor, Clerk, Assessor, Highway Commissioner, 4 Trustees). */
export const IL_TOWNSHIP_MAX_HOLDERS = 8;

/** Illinois consolidated election date whose municipal/district winners take office in May 2027. */
export const IL_MUNICIPAL_ELECTION_DATE = '2027-04-06';

/** End of the May 2027 municipal handover window; only terms ending strictly after this date survive an unrefreshed pre-election edition. */
export const IL_MUNICIPAL_MAY_HANDOVER_CUTOFF = '2027-05-31';

const IL_MUNICIPAL_TURNOVER_KINDS: ReadonlySet<DirectoryUnitKind> = new Set([
  'city',
  'village',
  'town',
  'municipality',
  'school_district',
  'special_district',
]);

const ADAMS_VILLAGE_PAGES: readonly {
  readonly path: string;
  readonly heading: string;
  readonly officeTitle: string;
  readonly bodyName: string | null;
}[] = [
  { path: 'trustees/', heading: 'Trustees', officeTitle: 'Trustee', bodyName: 'Village Board' },
  {
    path: 'mayors-presidents/',
    heading: 'Mayors & Presidents',
    officeTitle: 'Village President',
    bodyName: 'Village Board',
  },
  { path: 'clerks/', heading: 'Clerks', officeTitle: 'Clerk', bodyName: null },
];

const HENRY_CITIES: ReadonlySet<string> = new Set(['colona', 'galva', 'geneseo', 'kewanee']);
const WHITESIDE_CITIES: ReadonlySet<string> = new Set([
  'fulton',
  'morrison',
  'prophetstown',
  'rock falls',
  'sterling',
]);
const MACON_CITIES: ReadonlySet<string> = new Set(['decatur', 'macon', 'maroa']);
const CASS_CITIES: ReadonlySet<string> = new Set(['beardstown', 'virginia']);

const VACANT_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unfilled|position\s+is\s+currently\s+vacant|pending)$/iu;
const FIRM_RE =
  /\b(?:llc|l\.l\.c\.?|llp|l\.l\.p\.?|p\.c\.?|inc\.?|corp\.?|company|associates?|partners?|law\s+office|services\s+llc)\b/iu;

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

/** Parses Illinois printed term ends (`YYYY`, `YYYY-YYYY`, `April 2027`, `5/27`, `05/2027`, ISO). */
export function parseIlTermEnd(
  raw: string | null | undefined,
  unitKind: DirectoryUnitKind,
): string | null {
  if (!raw) return null;
  const text = words(raw);
  if (text === '') return null;

  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[0] !== undefined) return iso[0];

  const slashMdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(text);
  if (slashMdy?.[1] !== undefined && slashMdy[2] !== undefined && slashMdy[3] !== undefined) {
    return `${slashMdy[3]}-${slashMdy[1].padStart(2, '0')}-${slashMdy[2].padStart(2, '0')}`;
  }

  const slashMy4 = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(text);
  if (slashMy4?.[1] !== undefined && slashMy4[2] !== undefined) {
    return `${slashMy4[2]}-${slashMy4[1].padStart(2, '0')}`;
  }

  // Bi-State short `M/YY` format (e.g. `5/27` -> `2027-05`, `5/29` -> `2029-05`, `5/25` -> `2025-05`).
  const slashMy2 = /(?:^|[\s.(])(0?[1-9]|1[0-2])\/([1-3]\d)(?:$|[\s.)])/u.exec(text);
  if (slashMy2?.[1] !== undefined && slashMy2[2] !== undefined) {
    return `20${slashMy2[2]}-${slashMy2[1].padStart(2, '0')}`;
  }

  const namedMy =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedMy?.[1] !== undefined && namedMy[2] !== undefined) {
    const mm = MONTHS_MAP[namedMy[1].toLowerCase()];
    if (mm !== undefined) return `${namedMy[2]}-${mm}`;
  }

  const range = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  if (range?.[1] !== undefined) {
    return resolveBareYearTermEndIso(Number(range[1]), 'IL', unitKind) ?? range[1];
  }

  const bareYears = [...text.matchAll(/\b(20[2-3]\d)\b/gu)]
    .map((m) => m[1])
    .filter((y): y is string => y !== undefined);
  const lastYear = bareYears.at(-1);
  if (lastYear !== undefined) {
    return resolveBareYearTermEndIso(Number(lastYear), 'IL', unitKind) ?? lastYear;
  }

  return null;
}

/**
 * True when an Illinois municipal or district row must be held after the April 6, 2027 vote /
 * May 2027 handover because the edition predates the handover and the row does not carry a term
 * ending strictly after May 2027 (`2027-05-31`). Illinois townships (elected 2025, serving until
 * May 2029) are never held by the 2027 municipal turnover guard.
 */
export function isHeldByIlMunicipalTurnover(input: {
  readonly unitKind: DirectoryUnitKind;
  readonly termEnd: string | null;
  readonly readOn: string;
  readonly turnoverHoldOn: string | null;
  readonly editionDate: string | null;
}): boolean {
  const { unitKind, termEnd, readOn, turnoverHoldOn, editionDate } = input;
  if (turnoverHoldOn === null || !IL_MUNICIPAL_TURNOVER_KINDS.has(unitKind)) return false;
  if (readOn < turnoverHoldOn) return false;
  const editionIso =
    editionDate !== null ? (normalizeTermEndIso(editionDate) ?? editionDate) : null;
  if (editionIso !== null && editionIso >= turnoverHoldOn) return false;
  if (termEnd !== null) {
    const termIso = normalizeTermEndIso(termEnd, { state: 'IL', unitKind });
    if (termIso !== null && termIso > IL_MUNICIPAL_MAY_HANDOVER_CUTOFF) return false;
  }
  return true;
}

function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  if (!cleaned.includes(',')) return cleaned;
  const parts = cleaned.split(',').map((p) => words(p));
  if (
    parts.length === 2 &&
    parts[0] !== undefined &&
    parts[1] !== undefined &&
    parts[0] !== '' &&
    parts[1] !== '' &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(parts[1])
  ) {
    return `${parts[1]} ${parts[0]}`;
  }
  return cleaned;
}

function stripContactAndNoise(raw: string): string {
  return words(
    raw
      .replace(/[\u2190-\u27bf\uf000-\uf8ff]/gu, ' ')
      .replace(/\S+@\S+/gu, ' ')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b\d{3}\s*[-–—]\s*\d{4}\b.*$/u, '')
      .replace(/\b(?:phone|cell|home|work|office|fax|email|e-mail|mailing|shop)\b.*$/iu, '')
      .replace(/\b(?:p\.?o\.?\s*box|box\s+\d+|r\.?r\.?\s*#?\d+)\b.*$/iu, '')
      .replace(
        /\b\d{1,5}\s+[A-Za-z0-9.'#-]+(?:\s+[A-Za-z0-9.'#-]+){0,4}\s+(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|dr(?:ive)?|ln|lane|way|ct|court|pl|place|cir|circle|hwy|highway|trl|trail|pkwy|rt|rte|route|blacktop)\b.*$/iu,
        '',
      )
      .replace(/\b\d{1,5}\s+[NSEW]\.?\s+\d+/iu, '')
      .replace(/\b\d{5}(?:-\d{4})?\b.*$/u, '')
      .replace(/\(\s*(?:unexpired\s+term\s*)?20\d{2}(?:\s*[-–—]\s*20\d{2})?\s*\)/giu, ' ')
      .replace(/\(\s*(?:2yr|4yr|W-\d+|V|H|C|R\.I\.\s*Co\.?|UEX)\s*\)/giu, ' ')
      .replace(/\b(?:20\d{2}\s*[-–—]\s*20\d{2}|20\d{2})\b/gu, ' ')
      .replace(/\b(?:N\/A|Vacant|Vacancy)\b/giu, ' ')
      .replace(/\.{2,}.*$/u, '')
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
  // Remove parenthetical nicknames like `(Bill)` or `“Kim”` only if cleanHolder rejects them.
  if (opts.lastFirst) {
    text = flipLastFirst(text);
  }
  text = words(text.replace(/[“”"]/gu, '').replace(/\s*\([^)]*\)\s*/gu, ' '));
  if (text === '' || /\d/u.test(text) || VACANT_RE.test(text) || FIRM_RE.test(text)) return null;
  const direct = cleanHolder(text) ?? holderName(normalizeCase(text));
  if (direct === null || FIRM_RE.test(direct.full)) return null;
  return direct;
}

function normalizeTownshipName(raw: string): string {
  const cleaned = words(
    raw
      .replace(/^\d+\)\s*Road\s+District\s*:\s*/iu, '')
      .replace(/\s*\(\d+\)\s*$/u, '')
      .replace(/\s+(?:township|twp\.?)$/iu, '')
      .replace(/\s+trustees$/iu, '')
      .replace(/^Cr\s+Creek$/iu, 'Crooked Creek')
      .replace(/^Springpoint$/iu, 'Spring Point')
      .replace(/^Mt\.?\s+/iu, 'Mount '),
  );
  return normalizeCase(cleaned);
}

function normalizeMunicipalityName(raw: string): string {
  const cleaned = words(
    raw
      .replace(/^(?:city|village|town)\s+of\s+/iu, '')
      .replace(/\s+(?:aldermen|alderpersons|councilmen|councilmembers|trustees)$/iu, '')
      .replace(/^LAPRAIRIE$/iu, 'La Prairie')
      .replace(/^Mt\.?\s+/iu, 'Mount '),
  );
  return normalizeCase(cleaned);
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

function emitIlRow(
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
  },
): void {
  const { entry, sourceUrl, readOn, editionDate } = ctx;
  const county = input.county ?? entry.county;
  const termEnd = input.termEnd ?? null;

  if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
    ctx.expiredTermRows += 1;
    return;
  }

  if (
    isHeldByIlMunicipalTurnover({
      unitKind: input.unitKind,
      termEnd,
      readOn,
      turnoverHoldOn: entry.turnover_hold_on ?? null,
      editionDate,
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
    input.holder.full,
    termEnd ? `term ends ${termEnd}` : null,
  ].filter((part): part is string => part !== null && part !== '');

  const built = directoryRow({
    directory: entry.directory,
    unit: {
      state: 'IL',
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
    asOf: editionDate,
  });

  if (!rowCarriesContact(built)) {
    ctx.rows.push(built);
  }
}

/**
 * Enforces the Illinois statutory township seat cap (60 ILCS 1/50-5):
 * - At most 4 Trustees per township
 * - At most 1 holder per single-seat township office (Supervisor, Clerk, Assessor, Highway Commissioner)
 * - At most 8 total elected holders per township
 * Any individual township office exceeding its statutory cap (for instance when a county page mixes
 * outgoing and incoming officers) is refused cleanly so remaining clean seats still load and no
 * township ever exceeds 8 elected holders.
 */
export function enforceIlTownshipSeatCaps(rows: readonly DirectoryRow[]): {
  readonly rows: readonly DirectoryRow[];
  readonly refusedTownshipOffices: readonly string[];
} {
  const byTownshipOffice = new Map<string, DirectoryRow[]>();
  const nonTownship: DirectoryRow[] = [];

  for (const row of rows) {
    if (row.unit.kind !== 'township') {
      nonTownship.push(row);
      continue;
    }
    const officeKey = (row.officeTitle ?? '').toLowerCase();
    const key = `${(row.unit.county ?? '').toLowerCase()}|${row.unit.name.toLowerCase()}|${officeKey}`;
    const list = byTownshipOffice.get(key) ?? [];
    list.push(row);
    byTownshipOffice.set(key, list);
  }

  const refusedTownshipOffices: string[] = [];
  const keptByTownship = new Map<string, DirectoryRow[]>();

  for (const [key, group] of byTownshipOffice) {
    const officeTitle = (group[0]?.officeTitle ?? '').toLowerCase();
    const cap = officeTitle === 'trustee' ? IL_TOWNSHIP_MAX_TRUSTEES : 1;
    const uniqueHolders = new Set(group.map((r) => (r.holder?.full ?? '').toLowerCase()));
    if (uniqueHolders.size > cap) {
      refusedTownshipOffices.push(`${key} (${String(uniqueHolders.size)} > ${String(cap)})`);
      continue;
    }
    const twpKey = `${(group[0]?.unit.county ?? '').toLowerCase()}|${(group[0]?.unit.name ?? '').toLowerCase()}`;
    const twpRows = keptByTownship.get(twpKey) ?? [];
    twpRows.push(...group);
    keptByTownship.set(twpKey, twpRows);
  }

  const acceptedTownship: DirectoryRow[] = [];
  for (const [twpKey, twpRows] of keptByTownship) {
    if (twpRows.length > IL_TOWNSHIP_MAX_HOLDERS) {
      refusedTownshipOffices.push(
        `${twpKey} (total ${String(twpRows.length)} > ${String(IL_TOWNSHIP_MAX_HOLDERS)})`,
      );
      continue;
    }
    acceptedTownship.push(...twpRows);
  }

  return {
    rows: [...nonTownship, ...acceptedTownship],
    refusedTownshipOffices,
  };
}

function pdfLinesToStrings(pages: readonly (readonly PdfLine[])[]): string[] {
  const out: string[] = [];
  for (const page of pages) {
    for (const row of page) {
      const sorted = [...row].sort((a, b) => a.x - b.x);
      const text = words(sorted.map((item) => item.str).join(' '));
      if (text !== '') out.push(text);
    }
  }
  return out;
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

// --- 1. Henry County Handbook PDF ---

export function parseIlHenryBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const lines = pdfLinesToStrings(pages);
  const editionDate = entry.edition_date ?? '2026-12-02';
  const ctx: EmitContext = {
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

  type Section =
    | 'none'
    | 'mayors'
    | 'muni_clerks'
    | 'muni_boards'
    | 'twp_sup'
    | 'twp_clerk'
    | 'twp_hwy'
    | 'twp_assessor'
    | 'twp_trustees'
    | 'libraries'
    | 'parks'
    | 'schools';

  let section: Section = 'none';
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;
  let currentSeat: string | null = null;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^\[\s*\d+\s*\]$/u.test(line)) continue;

    // Top-level section switches
    if (/^MAYOR\s+OR\s+VILLAGE\s+PRESIDENT$/iu.test(line)) {
      section = 'mayors';
      currentUnit = null;
      currentSeat = null;
      continue;
    }
    if (/^CLERKS$/iu.test(line)) {
      section = 'muni_clerks';
      currentUnit = null;
      continue;
    }
    if (/^CLERKS\s+OFFICES$/iu.test(line)) {
      section = 'none';
      currentUnit = null;
      continue;
    }
    if (/^CITIES\s+AND\s+VILLAGES$/iu.test(line)) {
      section = 'muni_boards';
      currentUnit = null;
      currentSeat = null;
      continue;
    }
    if (/^TOWNSHIP\s+SUPERVISORS$/iu.test(line)) {
      section = 'twp_sup';
      currentUnit = null;
      continue;
    }
    if (/^TOWNSHIP\s+CLERKS?$/iu.test(line)) {
      section = 'twp_clerk';
      currentUnit = null;
      continue;
    }
    if (/^TOWNSHIP\s+HIGHWAY\s+COMMISSIONERS$/iu.test(line)) {
      section = 'twp_hwy';
      currentUnit = null;
      continue;
    }
    if (/^TOWNSHIP\s+ASSESSORS/iu.test(line)) {
      section = 'twp_assessor';
      currentUnit = null;
      continue;
    }
    if (/^TOWNSHIP\s+TRUSTEES$/iu.test(line)) {
      section = 'twp_trustees';
      currentUnit = null;
      continue;
    }
    if (/^TOWNSHIP\s+OFFICES$/iu.test(line)) {
      section = 'none';
      currentUnit = null;
      continue;
    }
    if (/^LIBRARY\s+DISTRICTS?$/iu.test(line) || /^PUBLIC\s+LIBRARIES$/iu.test(line)) {
      section = 'libraries';
      currentUnit = null;
      continue;
    }
    if (/^PARK\s+COMMISSIONERS$/iu.test(line)) {
      section = 'parks';
      currentUnit = null;
      continue;
    }
    if (
      /^FIRE\s+(?:PROTECTION\s+)?DISTRICTS?/iu.test(line) ||
      /^FIRE\s+DISTRICT\s+TRUSTEES/iu.test(line)
    ) {
      section = 'none';
      currentUnit = null;
      continue;
    }
    if (/^SCHOOL\s+BOARDS?$/iu.test(line)) {
      section = 'schools';
      currentUnit = null;
      continue;
    }
    if (
      /^(?:REGIONAL\s+SUPERINTENDENT|REPUBLICAN\s+OFFICERS|DEMOCRATIC\s+OFFICERS|E\s*A\s*V\b|ELECTION\s+SCHEDULE|CAMBRIDGE\s+COMMUNITY\s+HALL)/iu.test(
        line,
      )
    ) {
      section = 'none';
      currentUnit = null;
      continue;
    }

    // Library district heading can start libraries section directly
    if (
      /^(?:[A-Za-z][A-Za-z .'-]+)\s+(?:Public\s+Library\s+District|Library\s+District|Township\s+Public\s+Library|Township\s+Library)$/iu.test(
        line,
      ) &&
      !/\bwith\b/iu.test(line)
    ) {
      section = 'libraries';
      currentUnit = { name: normalizeCase(line), kind: 'special_district' };
      continue;
    }

    // School district heading (`DISTRICT 228 - GENESEO C.U.S.D.`)
    if (/^DISTRICT\s+\d+\s*[-–—]\s*.+/iu.test(line)) {
      section = 'schools';
      currentUnit = { name: normalizeCase(line), kind: 'school_district' };
      continue;
    }

    if (section === 'mayors') {
      const m = /^([A-Z][A-Z .'-]+?)\s*[-–—]{2,}\s*(.+)$/u.exec(line);
      if (m?.[1] && m[2]) {
        const place = normalizeMunicipalityName(m[1]);
        const kind: DirectoryUnitKind = HENRY_CITIES.has(place.toLowerCase()) ? 'city' : 'village';
        const termEnd = parseIlTermEnd(m[2], kind);
        const holder = parsePersonName(m[2]);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: place,
            unitKind: kind,
            officeTitle: kind === 'city' ? 'Mayor' : 'Village President',
            bodyName: kind === 'village' ? 'Village Board' : null,
            role: kind === 'village' ? 'President' : null,
            holder,
            termEnd,
          });
        }
      }
      continue;
    }

    if (section === 'muni_clerks') {
      if (/\(A\)/u.test(line) || /\bappointed\b/iu.test(line)) continue;
      const m = /^\(([CVHT])\)\s*([A-Z][A-Z .'-]+?)\s*[-–—]{2,}\s*(.+)$/u.exec(line);
      if (m?.[1] && m[2] && m[3]) {
        const place = normalizeMunicipalityName(m[2]);
        const kind: DirectoryUnitKind =
          m[1] === 'C' || HENRY_CITIES.has(place.toLowerCase()) ? 'city' : 'village';
        const termEnd = parseIlTermEnd(m[3], kind);
        const holder = parsePersonName(m[3]);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: place,
            unitKind: kind,
            officeTitle: 'Clerk',
            holder,
            termEnd,
          });
        }
      }
      continue;
    }

    if (section === 'muni_boards') {
      const cityHead =
        /^(City|Village|Town)\s+of\s+([A-Za-z][A-Za-z .'-]+?)(?:\s+(Aldermen|Councilmen|Trustees))?$/iu.exec(
          line,
        );
      if (cityHead?.[1] && cityHead[2]) {
        const kind = cityHead[1].toLowerCase() as 'city' | 'village' | 'town';
        currentUnit = { name: normalizeMunicipalityName(cityHead[2]), kind };
        currentSeat = null;
        continue;
      }
      const ward = /^Ward\s+(\d+)$/iu.exec(line);
      if (ward?.[1]) {
        currentSeat = `Ward ${ward[1]}`;
        continue;
      }
      if (
        currentUnit === null ||
        /^(?:TRUSTEES|ALDERMEN|COUNCILMEN|City\s+Administrator|Village\s+Administrator|\(Vacancy\))/iu.test(
          line,
        ) ||
        !/\b20[2-3]\d\b/u.test(line)
      ) {
        continue;
      }
      const termEnd = parseIlTermEnd(line, currentUnit.kind);
      const holder = parsePersonName(line);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle:
            currentUnit.kind === 'village'
              ? 'Trustee'
              : currentSeat !== null
                ? 'Alderperson'
                : 'Councilmember',
          bodyName: currentUnit.kind === 'village' ? 'Village Board' : 'City Council',
          seat: currentSeat,
          holder,
          termEnd,
        });
      }
      continue;
    }

    if (
      section === 'twp_sup' ||
      section === 'twp_clerk' ||
      section === 'twp_hwy' ||
      section === 'twp_assessor'
    ) {
      if (section === 'twp_assessor' && /multi[- ]?twp|multi[- ]?township|\//iu.test(line)) {
        continue;
      }
      const m = /^([A-Z][A-Z .'-]+?)\s*[-–—]{2,}\s*(.+)$/u.exec(line);
      if (m?.[1] && m[2]) {
        const twp = normalizeTownshipName(m[1]);
        if (section === 'twp_assessor' && /\b(?:contracted|appointed|multi)\b/iu.test(m[2])) {
          continue;
        }
        const holder = parsePersonName(m[2]);
        if (holder !== null) {
          const officeTitle =
            section === 'twp_sup'
              ? 'Supervisor'
              : section === 'twp_clerk'
                ? 'Clerk'
                : section === 'twp_hwy'
                  ? 'Highway Commissioner'
                  : 'Assessor';
          emitIlRow(ctx, {
            unitName: twp,
            unitKind: 'township',
            officeTitle,
            holder,
            termEnd: parseIlTermEnd('2029', 'township'),
          });
        }
      }
      continue;
    }

    if (section === 'twp_trustees') {
      const twpHead = /^([A-Z][A-Za-z .'-]+?)\s+Trustees$/u.exec(line);
      if (twpHead?.[1]) {
        currentUnit = { name: normalizeTownshipName(twpHead[1]), kind: 'township' };
        continue;
      }
      if (currentUnit === null) continue;
      // Only lines with phone or N/A are trustee rows (address lines follow underneath).
      if (!/(?:\(\d{3}\)|\d{3}[-.]\d{4}|\bN\/A\b)/u.test(line)) continue;
      const holder = parsePersonName(line);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentUnit.name,
          unitKind: 'township',
          officeTitle: 'Trustee',
          bodyName: 'Township Board',
          holder,
          termEnd: parseIlTermEnd('2029', 'township'),
        });
      }
      continue;
    }

    if (section === 'libraries' && currentUnit !== null) {
      if (
        /\b(?:Library\s+Director|Assistant\s+Librarian|Head\s+Librarian|Director)\b/iu.test(line)
      ) {
        continue;
      }
      if (!/\(\s*20[2-3]\d\s*\)/u.test(line)) continue;
      const termEnd = parseIlTermEnd(line, 'special_district');
      const roleMatch =
        /[-–—]\s*(President|Vice[\s-]+President|Secretary\/Treasurer|Secretary|Treasurer|Trustee)\b/iu.exec(
          line,
        );
      const namePart = roleMatch !== null ? line.slice(0, roleMatch.index) : line;
      const holder = parsePersonName(namePart);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentUnit.name,
          unitKind: 'special_district',
          officeTitle: 'Trustee',
          bodyName: 'Library Board',
          role: roleMatch?.[1] ? normalizeCase(roleMatch[1]) : null,
          holder,
          termEnd,
        });
      }
      continue;
    }

    if (section === 'parks') {
      if (/^[A-Z][A-Z .'-]+\s+PARK\s+DISTRICT$/u.test(line)) {
        currentUnit = { name: normalizeCase(line), kind: 'special_district' };
        continue;
      }
      if (currentUnit === null) continue;
      if (/\b(?:Director|Superintendent|Sec\/Treasurer)\b/iu.test(line)) continue;
      if (!/\(\s*(?:20\d{2}\s*[-–—]\s*)?20[2-3]\d\s*\)/u.test(line)) continue;
      const termEnd = parseIlTermEnd(line, 'special_district');
      const roleMatch =
        /[-–—]\s*(President|Vice[\s-]+President|Secretary|Treasurer|Commissioner)\b/iu.exec(line);
      const namePart = roleMatch !== null ? line.slice(0, roleMatch.index) : line;
      const holder = parsePersonName(namePart);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentUnit.name,
          unitKind: 'special_district',
          officeTitle: 'Commissioner',
          bodyName: 'Board of Park Commissioners',
          role:
            roleMatch?.[1] && !/^commissioner$/iu.test(roleMatch[1])
              ? normalizeCase(roleMatch[1])
              : null,
          holder,
          termEnd,
        });
      }
      continue;
    }

    if (section === 'schools' && currentUnit !== null) {
      if (/\b(?:Superintendent|Secretary|Principal|Director)\b/iu.test(line)) continue;
      const m = /^([A-Za-z][A-Za-z .'-]+?)\s+(20[2-3]\d)$/u.exec(line);
      if (m?.[1] && m[2]) {
        const holder = parsePersonName(m[1]);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'school_district',
            officeTitle: 'Board Member',
            bodyName: 'School Board',
            holder,
            termEnd: parseIlTermEnd(m[2], 'school_district'),
          });
        }
      }
    }
  }

  return {
    rows: enforceIlTownshipSeatCaps(ctx.rows).rows,
    unreadLines: withoutContact(ctx.unreadLines),
  };
}

// --- 2. Livingston County Yearbook PDF ---

export function parseIlLivingstonBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const lines = pdfLinesToStrings(pages);
  const editionDate = entry.edition_date ?? '2026-08';
  const ctx: EmitContext = {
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

  let section: 'none' | 'townships' | 'municipalities' = 'none';
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;
  let expectingList: 'twp_trustees' | 'muni_board' | 'alderpersons' | null = null;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^\d{1,3}$/u.test(line)) continue;

    if (/^TOWNSHIP\s+OFFICIALS$/iu.test(line)) {
      section = 'townships';
      currentUnit = null;
      expectingList = null;
      continue;
    }
    if (/^CITY\s+AND\s+VILLAGE\s+OFFICIALS$/iu.test(line)) {
      section = 'municipalities';
      currentUnit = null;
      expectingList = null;
      continue;
    }
    if (
      /^(?:MABAS\s+DIVISION|DISTRICT\s+SUPERINTENDENTS|BAR\s+ASSOCIATION|CEMETERIES\s+BY\s+TOWNSHIP)/iu.test(
        line,
      )
    ) {
      section = 'none';
      currentUnit = null;
      expectingList = null;
      continue;
    }
    if (section === 'none') continue;

    if (section === 'townships') {
      const twpHead = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(line);
      if (twpHead?.[1]) {
        currentUnit = { name: normalizeTownshipName(twpHead[1]), kind: 'township' };
        expectingList = null;
        continue;
      }
      if (currentUnit === null) continue;
      if (/^Trustees:?$/iu.test(line)) {
        expectingList = 'twp_trustees';
        continue;
      }
      if (expectingList === 'twp_trustees') {
        for (const piece of line.split(/,/u)) {
          const holder = parsePersonName(piece);
          if (holder !== null) {
            emitIlRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'township',
              officeTitle: 'Trustee',
              bodyName: 'Township Board',
              holder,
            });
          }
        }
        expectingList = null;
        continue;
      }
      const dot = /^(Supervisor|Clerk|Highway\s+Commissioner|Assessor)\s*\.{3,}\s*(.+)$/iu.exec(
        line,
      );
      if (dot?.[1] && dot[2]) {
        const office = normalizeCase(dot[1]).replace(
          /^Highway\s+Commissioner$/iu,
          'Highway Commissioner',
        );
        const holder = parsePersonName(dot[2]);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'township',
            officeTitle: office,
            holder,
          });
        }
      }
      continue;
    }

    // Municipalities section
    const muniHead = /^(CITY|VILLAGE|TOWN)\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(line);
    if (muniHead?.[1] && muniHead[2]) {
      const kind = muniHead[1].toLowerCase() as 'city' | 'village' | 'town';
      currentUnit = { name: normalizeMunicipalityName(muniHead[2]), kind };
      expectingList = null;
      continue;
    }
    if (currentUnit === null) continue;

    if (/^Alderpersons:?$/iu.test(line)) {
      expectingList = 'alderpersons';
      continue;
    }
    if (/^(?:Board\s+of\s+Trustees|City\s+Council\s+Members):?$/iu.test(line)) {
      expectingList = 'muni_board';
      continue;
    }

    if (expectingList === 'alderpersons') {
      const wardLine = /^Ward\s+(\d+)\s*\.{3,}\s*(.+)$/iu.exec(line);
      if (wardLine?.[1] && wardLine[2]) {
        const seat = `Ward ${wardLine[1]}`;
        for (const piece of wardLine[2].split(/\s*&\s*|,/u)) {
          const holder = parsePersonName(piece);
          if (holder !== null) {
            emitIlRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: 'Alderperson',
              bodyName: 'City Council',
              seat,
              holder,
            });
          }
        }
        continue;
      }
      expectingList = null;
    }

    if (expectingList === 'muni_board') {
      for (const piece of line.split(/,/u)) {
        const holder = parsePersonName(piece);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: currentUnit.kind,
            officeTitle: currentUnit.kind === 'city' ? 'Councilmember' : 'Trustee',
            bodyName: currentUnit.kind === 'city' ? 'City Council' : 'Village Board',
            holder,
          });
        }
      }
      expectingList = null;
      continue;
    }

    const dot = /^(Mayor|President|Clerk|Treasurer)\s*\.{3,}\s*(.+)$/iu.exec(line);
    if (dot?.[1] && dot[2]) {
      const rawRole = dot[1].toLowerCase();
      const officeTitle =
        rawRole === 'mayor'
          ? 'Mayor'
          : rawRole === 'president'
            ? 'Village President'
            : rawRole === 'clerk'
              ? 'Clerk'
              : 'Treasurer';
      const holder = parsePersonName(dot[2]);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentUnit.name,
          unitKind: currentUnit.kind,
          officeTitle,
          bodyName: rawRole === 'president' ? 'Village Board' : null,
          role: rawRole === 'president' ? 'President' : null,
          holder,
        });
      }
    }
  }

  return {
    rows: enforceIlTownshipSeatCaps(ctx.rows).rows,
    unreadLines: withoutContact(ctx.unreadLines),
  };
}

// --- 3. Macon County Handbook PDF ---

export function parseIlMaconBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const lines = pdfLinesToStrings(pages);
  const editionDate = entry.edition_date ?? '2025-04-24';
  const ctx: EmitContext = {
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

  type Section =
    | 'none'
    | 'decatur'
    | 'muni_clerks'
    | 'muni_mayors'
    | 'twp_clerks'
    | 'twp_assessors'
    | 'twp_hwy'
    | 'twp_sup'
    | 'twp_trustees';

  let section: Section = 'none';
  let decaturCouncil = false;
  let currentPlace: string | null = null;
  let pendingAssessor: { place: string; holder: HolderName } | null = null;

  const flushAssessor = (elected: boolean) => {
    if (pendingAssessor !== null && elected) {
      emitIlRow(ctx, {
        unitName: pendingAssessor.place,
        unitKind: 'township',
        officeTitle: 'Assessor',
        holder: pendingAssessor.holder,
      });
    }
    pendingAssessor = null;
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^\d{1,3}$/u.test(line)) continue;

    if (
      /^CITY\s+O\s*OF\s*F\s+DECATUR\s+OFFICIALS$/iu.test(line) ||
      /^CITY\s+OF\s+DECATUR\s+OFFICIALS$/iu.test(line)
    ) {
      flushAssessor(false);
      section = 'decatur';
      decaturCouncil = false;
      continue;
    }
    if (/^STATE\s*&\s*NATIONAL\s+OFFICERS$/iu.test(line)) {
      flushAssessor(false);
      section = 'none';
      continue;
    }
    if (/^VILLAGE\s*&\s*CITY\s+CLERKS$/iu.test(line)) {
      flushAssessor(false);
      section = 'muni_clerks';
      currentPlace = null;
      continue;
    }
    if (/^VILLAGE\s+BOARD\s+PRESIDENTS\/MAYORS?$/iu.test(line)) {
      flushAssessor(false);
      section = 'muni_mayors';
      currentPlace = null;
      continue;
    }
    if (/^TOWNSHIP\s+CLERKS$/iu.test(line)) {
      flushAssessor(false);
      section = 'twp_clerks';
      currentPlace = null;
      continue;
    }
    if (/^TOWNSHIP\s+ASSESSORS$/iu.test(line)) {
      flushAssessor(false);
      section = 'twp_assessors';
      currentPlace = null;
      continue;
    }
    if (/^FARMLAND\s+ASSESSMENT\s+REVIEW\s+COMMITTEE$/iu.test(line)) {
      flushAssessor(false);
      section = 'none';
      currentPlace = null;
      continue;
    }
    if (/^TOWNSHIP\s+HIGHWAY\s+COMMISSIONERS$/iu.test(line)) {
      flushAssessor(false);
      section = 'twp_hwy';
      currentPlace = null;
      continue;
    }
    if (/^TOWNSHIP\s+SUPERVISORS$/iu.test(line)) {
      flushAssessor(false);
      section = 'twp_sup';
      currentPlace = null;
      continue;
    }
    if (/^TOWNSHIP\s+TRUSTEES$/iu.test(line)) {
      flushAssessor(false);
      section = 'twp_trustees';
      currentPlace = null;
      continue;
    }
    if (/^(?:FIRE\s+PROTECTION|DEMOCRAT\s+PRECINCT|REPUBLICAN\s+PRECINCT)/iu.test(line)) {
      flushAssessor(false);
      section = 'none';
      currentPlace = null;
      continue;
    }

    if (section === 'decatur') {
      if (/^(?:Meetings:|QUORUM|CITY\s+OFFICERS:)/iu.test(line)) {
        decaturCouncil = false;
        if (/^CITY\s+OFFICERS:/iu.test(line)) section = 'none';
        continue;
      }
      const mayor = /^Mayor:\s*(.+)$/iu.exec(line);
      if (mayor?.[1]) {
        const holder = parsePersonName(mayor[1]);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: 'Decatur',
            unitKind: 'city',
            officeTitle: 'Mayor',
            holder,
          });
        }
        continue;
      }
      const cm = /^City\s+Council\s+Members:\s*(.+)$/iu.exec(line);
      if (cm?.[1]) {
        decaturCouncil = true;
        const holder = parsePersonName(cm[1]);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: 'Decatur',
            unitKind: 'city',
            officeTitle: 'Councilmember',
            bodyName: 'City Council',
            holder,
          });
        }
        continue;
      }
      if (decaturCouncil) {
        const holder = parsePersonName(line);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: 'Decatur',
            unitKind: 'city',
            officeTitle: 'Councilmember',
            bodyName: 'City Council',
            holder,
          });
        }
      }
      continue;
    }

    if (section === 'none') continue;

    // Uppercase place heading (`AUSTIN`, `MT. ZION`, `SOUTH WHEATLAND`, etc.)
    if (
      /^[A-Z][A-Z .'-]{2,26}$/u.test(line) &&
      !/^(?:PRESIDENT|VICE\s+PRESIDENT|MAYOR|CLERK|VACANT|ELECTED|CONTRACTED)$/iu.test(line)
    ) {
      flushAssessor(false);
      currentPlace =
        section === 'muni_clerks' || section === 'muni_mayors'
          ? normalizeMunicipalityName(line)
          : normalizeTownshipName(line);
      continue;
    }

    if (currentPlace === null) continue;

    if (section === 'twp_assessors') {
      if (/-\s*Elected\b/iu.test(line)) {
        if (pendingAssessor !== null) {
          flushAssessor(true);
        } else {
          const namePart = line.split(/,|[-–—]/u)[0] ?? '';
          const holder = parsePersonName(namePart);
          if (holder !== null) {
            emitIlRow(ctx, {
              unitName: currentPlace,
              unitKind: 'township',
              officeTitle: 'Assessor',
              holder,
            });
          }
        }
        continue;
      }
      if (/-\s*Contracted\b/iu.test(line)) {
        flushAssessor(false);
        continue;
      }
      if (pendingAssessor === null && !/^(?:phone|email|mailing)/iu.test(line)) {
        const namePart = line.split(/,|[-–—]/u)[0] ?? '';
        const holder = parsePersonName(namePart);
        if (holder !== null) {
          pendingAssessor = { place: currentPlace, holder };
        }
      }
      continue;
    }

    if (/^(?:phone|email|mailing|fax|office|po\s+box|\d)/iu.test(line)) continue;
    if (/^Vacant\b/iu.test(line)) continue;

    if (section === 'muni_mayors' || section === 'muni_clerks') {
      const kind: DirectoryUnitKind = MACON_CITIES.has(currentPlace.toLowerCase())
        ? 'city'
        : 'village';
      const namePart = line.split(/,\s*(?:Mayor|President|Clerk)\b|\s*[-–—]\s*/iu)[0] ?? '';
      const holder = parsePersonName(namePart);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentPlace,
          unitKind: kind,
          officeTitle:
            section === 'muni_clerks' ? 'Clerk' : kind === 'city' ? 'Mayor' : 'Village President',
          bodyName: section === 'muni_mayors' && kind === 'village' ? 'Village Board' : null,
          role: section === 'muni_mayors' && kind === 'village' ? 'President' : null,
          holder,
        });
      }
      continue;
    }

    // Township Clerks, Highway Commissioners, Supervisors, Trustees: `<Name>, <Address>` or `<Name> – <Address>`
    const nameMatch =
      /^([^,–—]+(?:,\s*(?:Jr\.?|Sr\.?|II|III|IV))?)(?:,|\s+[-–—]\s*|\s+Mailing\b)/iu.exec(line);
    const rawName = nameMatch?.[1] ?? line.split(/,/u)[0] ?? '';
    const holder = parsePersonName(rawName);
    if (holder !== null) {
      const officeTitle =
        section === 'twp_clerks'
          ? 'Clerk'
          : section === 'twp_hwy'
            ? 'Highway Commissioner'
            : section === 'twp_sup'
              ? 'Supervisor'
              : 'Trustee';
      emitIlRow(ctx, {
        unitName: currentPlace,
        unitKind: 'township',
        officeTitle,
        bodyName: section === 'twp_trustees' ? 'Township Board' : null,
        holder,
      });
    }
  }

  flushAssessor(false);
  return {
    rows: enforceIlTownshipSeatCaps(ctx.rows).rows,
    unreadLines: withoutContact(ctx.unreadLines),
  };
}

// --- 4. LaSalle County Municipality Officials PDF (x-band table) ---

export function parseIlLaSalleBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const editionDate = entry.edition_date ?? '2026-07-08';
  const ctx: EmitContext = {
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

  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;

  for (const page of pages) {
    for (const row of page) {
      const muniBand = bandText(row, 0, 128);
      const titleBand = bandText(row, 128, 214);
      const nameBand = bandText(row, 214, 315);

      if (/^MUNICIPALITY/iu.test(muniBand) && /^TITLE/iu.test(titleBand)) continue;

      const muniMatch = /^(City|Village|Town)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(muniBand);
      if (muniMatch?.[1] && muniMatch[2]) {
        currentUnit = {
          name: normalizeMunicipalityName(muniMatch[2]),
          kind: muniMatch[1].toLowerCase() as 'city' | 'village' | 'town',
        };
      }

      if (currentUnit === null || titleBand === '' || nameBand === '') continue;
      if (
        /deputy|appointed|manager|administrator|attorney|engineer|chief|superintendent/iu.test(
          titleBand,
        )
      ) {
        continue;
      }

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let seat: string | null = null;
      let role: string | null = null;

      if (/^Mayor$/iu.test(titleBand)) {
        officeTitle = currentUnit.kind === 'village' ? 'Village President' : 'Mayor';
        bodyName = currentUnit.kind === 'village' ? 'Village Board' : null;
        role = currentUnit.kind === 'village' ? 'President' : null;
      } else if (/^(?:Village\s+)?President$/iu.test(titleBand)) {
        officeTitle = 'Village President';
        bodyName = 'Village Board';
        role = 'President';
      } else if (/^(?:City\s+|Village\s+)?Clerk$/iu.test(titleBand)) {
        officeTitle = 'Clerk';
      } else if (/^(?:City\s+|Village\s+)?Treasurer$/iu.test(titleBand)) {
        officeTitle = 'Treasurer';
      } else if (/^Commissioner$/iu.test(titleBand)) {
        officeTitle = 'Commissioner';
        bodyName = currentUnit.kind === 'city' ? 'City Commission' : 'Village Board';
      } else if (/^Trustee$/iu.test(titleBand)) {
        officeTitle = 'Trustee';
        bodyName = 'Village Board';
      } else if (/^Alder(?:person|man|woman)/iu.test(titleBand)) {
        officeTitle = 'Alderperson';
        bodyName = 'City Council';
        const w = /Ward\s*(\d+)/iu.exec(titleBand) ?? /^(\d+)\s+/u.exec(nameBand);
        if (w?.[1]) seat = `Ward ${w[1]}`;
      } else if (/^Council\s*member$/iu.test(titleBand)) {
        officeTitle = 'Councilmember';
        bodyName = 'City Council';
      }

      if (officeTitle === null) continue;
      const cleanedNameBand = nameBand.replace(/^\d+\s+/u, '');
      const holder = parsePersonName(cleanedNameBand, { lastFirst: cleanedNameBand.includes(',') });
      if (holder !== null) {
        emitIlRow(ctx, {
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
  }

  return { rows: ctx.rows, unreadLines: withoutContact(ctx.unreadLines) };
}

// --- 5. Carroll County Yearbook PDF ---

export function parseIlCarrollBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const lines = pdfLinesToStrings(pages);
  const editionDate = entry.edition_date ?? '2026';
  const ctx: EmitContext = {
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

  let mode: 'none' | 'muni' | 'township' = 'none';
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^\d{1,3}$/u.test(line)) continue;

    if (/^Carroll\s+County\s+Township\s+Officials$/iu.test(line)) {
      mode = 'township';
      currentUnit = null;
      continue;
    }

    const muniHead = /^(City|Village|Town)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/u.exec(line);
    if (muniHead?.[1] && muniHead[2]) {
      mode = 'muni';
      currentUnit = {
        name: normalizeMunicipalityName(muniHead[2]),
        kind: muniHead[1].toLowerCase() as 'city' | 'village' | 'town',
      };
      continue;
    }

    const twpHead = /^([A-Z][A-Z /.'-]+?)\s+TOWNSHIP$/u.exec(line);
    if (twpHead?.[1] && !/\bCONSISTING\s+OF\b/iu.test(line)) {
      mode = 'township';
      currentUnit = { name: normalizeTownshipName(twpHead[1]), kind: 'township' };
      continue;
    }

    if (mode === 'muni' && currentUnit !== null) {
      const dot = /^(Mayor|President|Clerk)\s*\.{3,}\s*(.+)$/iu.exec(line);
      if (dot?.[1] && dot[2]) {
        const holder = parsePersonName(dot[2]);
        if (holder !== null) {
          const isPres = /^president$/iu.test(dot[1]);
          const isMayor = /^mayor$/iu.test(dot[1]);
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: currentUnit.kind,
            officeTitle: isPres ? 'Village President' : isMayor ? 'Mayor' : 'Clerk',
            bodyName: isPres ? 'Village Board' : null,
            role: isPres ? 'President' : null,
            holder,
          });
        }
      }
      continue;
    }

    if (mode === 'township' && currentUnit !== null) {
      const abbr = /^(S|C|HC|T|A):\s*(.+)$/u.exec(line);
      if (abbr?.[1] && abbr[2]) {
        const code = abbr[1];
        // Cut trailing street number / PO Box / phone
        const rawPerson = abbr[2].replace(/\s+\d+.*$/u, '').replace(/\s+P\.?O\.?\s*Box.*$/iu, '');
        const holder = parsePersonName(rawPerson);
        if (holder !== null) {
          const officeTitle =
            code === 'S'
              ? 'Supervisor'
              : code === 'C'
                ? 'Clerk'
                : code === 'HC'
                  ? 'Highway Commissioner'
                  : code === 'T'
                    ? 'Trustee'
                    : 'Assessor';
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'township',
            officeTitle,
            bodyName: code === 'T' ? 'Township Board' : null,
            holder,
          });
        }
      }
    }
  }

  return {
    rows: enforceIlTownshipSeatCaps(ctx.rows).rows,
    unreadLines: withoutContact(ctx.unreadLines),
  };
}

// --- 6. Whiteside County Yearbook PDF (Municipalities ONLY; townships handled by il-whiteside-townships) ---

export function parseIlWhitesideMunicipalPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const lines = pdfLinesToStrings(pages);
  const editionDate = entry.edition_date ?? '2026';
  const ctx: EmitContext = {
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

  let section: 'none' | 'mayors' | 'clerks' = 'none';
  let currentPlace: string | null = null;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^\d{1,3}$/u.test(line)) continue;

    if (/^MAYORS\s+OF\s+WHITESIDE\s+COUNTY$/iu.test(line)) {
      section = 'mayors';
      currentPlace = null;
      continue;
    }
    if (/^CITY\s+CLERKS$/iu.test(line)) {
      section = 'clerks';
      currentPlace = null;
      continue;
    }
    if (
      /^(?:CITY\s+MANAGERS|ECONOMIC\s+DEVELOPMENT|BLACKHAWK\s+WATERWAYS|EMERGENCY\s+TELEPHONE|ENTERPRISE\s+ZONE|TOWNSHIP\s+)/iu.test(
        line,
      )
    ) {
      section = 'none';
      currentPlace = null;
      continue;
    }
    if (section === 'none') continue;
    if (/^(?:Phone:|Fax:|Email:|612\d{2}\b|\d)/iu.test(line)) continue;

    if (!line.includes(',') && /^[A-Z][A-Za-z .'-]{2,24}$/u.test(line)) {
      currentPlace = normalizeMunicipalityName(line);
      continue;
    }

    if (currentPlace !== null && line.includes(',')) {
      const rawName = line.split(',')[0] ?? '';
      const holder = parsePersonName(rawName);
      if (holder !== null) {
        const kind: DirectoryUnitKind = WHITESIDE_CITIES.has(currentPlace.toLowerCase())
          ? 'city'
          : 'village';
        emitIlRow(ctx, {
          unitName: currentPlace,
          unitKind: kind,
          officeTitle:
            section === 'clerks' ? 'Clerk' : kind === 'city' ? 'Mayor' : 'Village President',
          bodyName: section === 'mayors' && kind === 'village' ? 'Village Board' : null,
          role: section === 'mayors' && kind === 'village' ? 'President' : null,
          holder,
        });
      }
    }
  }

  return { rows: ctx.rows, unreadLines: withoutContact(ctx.unreadLines) };
}

// --- 7. Cass County Directory PDF ---

export function parseIlCassBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const editionDate = entry.edition_date ?? '2026-10-21';
  const ctx: EmitContext = {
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

  type Section =
    | 'none'
    | 'twp_sup'
    | 'twp_clerk'
    | 'twp_hwy'
    | 'twp_trustees'
    | 'muni_officers'
    | 'muni_boards'
    | 'libraries';

  let section: Section = 'none';
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;
  let pendingMuniOfficer: {
    unitName: string;
    unitKind: DirectoryUnitKind;
    officeTitle: string;
    bodyName: string | null;
    role: string | null;
    holder: HolderName;
    termEnd: string | null;
  } | null = null;

  const flushPendingMuni = (appointed: boolean) => {
    if (pendingMuniOfficer !== null && !appointed) {
      emitIlRow(ctx, pendingMuniOfficer);
    }
    pendingMuniOfficer = null;
  };

  for (const page of pages) {
    for (const row of page) {
      const full = words(
        [...row]
          .sort((a, b) => a.x - b.x)
          .map((i) => i.str)
          .join(' '),
      );
      if (full === '' || /^\d{1,3}$/u.test(full) || /^\(cont\.\)$/iu.test(full)) continue;

      if (/^TOWNSHIP\s+SUPERVISOR$/iu.test(full)) {
        flushPendingMuni(false);
        section = 'twp_sup';
        continue;
      }
      if (/^TOWNSHIP\s+CLERK$/iu.test(full)) {
        flushPendingMuni(false);
        section = 'twp_clerk';
        continue;
      }
      if (/^HIGHWAY\s+COMMISSIONERS?$/iu.test(full)) {
        flushPendingMuni(false);
        section = 'twp_hwy';
        continue;
      }
      if (/^TRUSTEES$/iu.test(full) && (section === 'twp_hwy' || section === 'twp_trustees')) {
        flushPendingMuni(false);
        section = 'twp_trustees';
        currentUnit = null;
        continue;
      }
      if (/^ASSESSOR\/MULTI-TOWNSHIP\s+ASSESSOR$/iu.test(full)) {
        flushPendingMuni(false);
        section = 'none';
        currentUnit = null;
        continue;
      }
      if (/^CITY\s*&\s*VILLAGE\s+OFFICIALS$/iu.test(full)) {
        flushPendingMuni(false);
        section = 'muni_officers';
        currentUnit = null;
        continue;
      }
      if (/^ALDERMEN\/TRUSTEES$/iu.test(full)) {
        flushPendingMuni(false);
        section = 'muni_boards';
        currentUnit = null;
        continue;
      }
      if (/^LIBRARIES$/iu.test(full)) {
        flushPendingMuni(false);
        section = 'libraries';
        currentUnit = null;
        continue;
      }
      if (
        /^RURAL\s+FIRE\s+PROTECTION\s+DISTRICTS$/iu.test(full) ||
        /^SCHOOL\s+DISTRICTS$/iu.test(full)
      ) {
        flushPendingMuni(false);
        section = 'none';
        currentUnit = null;
        continue;
      }

      if (section === 'twp_sup' || section === 'twp_clerk' || section === 'twp_hwy') {
        if (/^TOWNSHIP\s+OFFICIALS$/iu.test(full)) continue;
        const left = bandText(row, 0, 200);
        const mid = bandText(row, 200, 365);
        if (left === '' || mid === '' || /\(Appt\)|Vacancy/iu.test(mid)) continue;
        const holder = parsePersonName(mid);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: normalizeTownshipName(left),
            unitKind: 'township',
            officeTitle:
              section === 'twp_sup'
                ? 'Supervisor'
                : section === 'twp_clerk'
                  ? 'Clerk'
                  : 'Highway Commissioner',
            holder,
          });
        }
        continue;
      }

      if (section === 'twp_trustees') {
        if (/^TOWNSHIP\s+BOARDS$/iu.test(full)) continue;
        const left = bandText(row, 0, 225);
        if (/^[A-Z][A-Z .'-]{2,24}$/u.test(full) && !/\bVACANCY\b/iu.test(full)) {
          currentUnit = { name: normalizeTownshipName(full), kind: 'township' };
          continue;
        }
        if (currentUnit === null || left === '' || /\(A\)|Vacancy/iu.test(left)) continue;
        const holder = parsePersonName(left);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'township',
            officeTitle: 'Trustee',
            bodyName: 'Township Board',
            holder,
          });
        }
        continue;
      }

      if (section === 'muni_officers') {
        const muniHead = /^(VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+?)(?:\s*[-–—]|$)/u.exec(full);
        if (muniHead?.[1] && muniHead[2]) {
          flushPendingMuni(false);
          currentUnit = {
            name: normalizeMunicipalityName(muniHead[2]),
            kind: muniHead[1].toLowerCase() as 'city' | 'village',
          };
          continue;
        }
        if (currentUnit === null) continue;
        const col0 = bandText(row, 0, 192);
        const col1 = bandText(row, 192, 300);
        const colTerm = bandText(row, 430, 600);
        if (/^\(Appointed\)$/iu.test(col0)) {
          flushPendingMuni(true);
          continue;
        }
        if (/^Village\s+Board$/iu.test(col0)) continue;

        let officeTitle: string | null = null;
        let bodyName: string | null = null;
        let role: string | null = null;
        if (/^President(?:\s+of)?$/iu.test(col0)) {
          officeTitle = 'Village President';
          bodyName = 'Village Board';
          role = 'President';
        } else if (/^Mayor$/iu.test(col0)) {
          officeTitle = 'Mayor';
        } else if (/^(?:Village|City)\s+Clerk$/iu.test(col0)) {
          officeTitle = 'Clerk';
        } else if (/^(?:Village|City)\s+Treasurer$/iu.test(col0)) {
          officeTitle = 'Treasurer';
        }
        if (officeTitle !== null && col1 !== '') {
          flushPendingMuni(false);
          const holder = parsePersonName(col1);
          if (holder !== null) {
            pendingMuniOfficer = {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle,
              bodyName,
              role,
              holder,
              termEnd: parseIlTermEnd(colTerm, currentUnit.kind),
            };
          }
        }
        continue;
      }

      if (section === 'muni_boards') {
        if (/^CITY\s*&\s*VILLAGE\s+BOARDS$/iu.test(full)) continue;
        const head = /^([A-Z][A-Z .'-]{2,22})(?:\s+Term\s+Expires)?$/u.exec(full);
        if (head?.[1] && !/\d/u.test(head[1])) {
          const name = normalizeMunicipalityName(head[1]);
          const kind: DirectoryUnitKind = CASS_CITIES.has(name.toLowerCase()) ? 'city' : 'village';
          currentUnit = { name, kind };
          continue;
        }
        if (currentUnit === null) continue;
        const nameCol = bandText(row, 0, 200);
        const termCol = bandText(row, 440, 600);
        if (nameCol === '') continue;
        const ward = /\(W-(\d+)\)/iu.exec(nameCol);
        const holder = parsePersonName(nameCol);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: currentUnit.kind,
            officeTitle: currentUnit.kind === 'city' ? 'Alderperson' : 'Trustee',
            bodyName: currentUnit.kind === 'city' ? 'City Council' : 'Village Board',
            seat: ward?.[1] ? `Ward ${ward[1]}` : null,
            holder,
            termEnd: parseIlTermEnd(termCol, currentUnit.kind),
          });
        }
        continue;
      }

      if (section === 'libraries') {
        if (/^[A-Z][A-Z .'-]+\s+(?:LIBRARY\s+DISTRICT|LIBRARY)$/u.test(full)) {
          currentUnit = { name: normalizeCase(full), kind: 'special_district' };
          continue;
        }
        if (currentUnit === null) continue;
        const roleCol = bandText(row, 0, 260);
        const nameCol = bandText(row, 260, 375);
        if (!/^Library\s+Board/iu.test(roleCol) || nameCol === '') continue;
        const roleMatch = /(President|Vice-?President|Treasurer|Secretary)/iu.exec(roleCol);
        const termEnd = parseIlTermEnd(full, 'special_district');
        const holder = parsePersonName(nameCol);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'special_district',
            officeTitle: 'Trustee',
            bodyName: 'Library Board',
            role: roleMatch?.[1] ? normalizeCase(roleMatch[1]) : null,
            holder,
            termEnd,
          });
        }
      }
    }
  }

  flushPendingMuni(false);
  return {
    rows: enforceIlTownshipSeatCaps(ctx.rows).rows,
    unreadLines: withoutContact(ctx.unreadLines),
  };
}

// --- 8. Montgomery County Township Officials PDF ---

export function parseIlMontgomeryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  let currentTownship: string | null = null;
  for (const page of pages) {
    for (const row of page) {
      const full = words(
        [...row]
          .sort((a, b) => a.x - b.x)
          .map((i) => i.str)
          .join(' '),
      );
      if (
        full === '' ||
        /^Position\s+Name\b/iu.test(full) ||
        /^Township\s+Officials$/iu.test(full)
      ) {
        continue;
      }
      const twpHead = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(full);
      if (twpHead?.[1]) {
        currentTownship = normalizeTownshipName(twpHead[1]);
        continue;
      }
      if (currentTownship === null) continue;
      const pos = bandText(row, 0, 158);
      const name = bandText(row, 158, 272);
      if (pos === '' || name === '') continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      if (/^Supervisor$/iu.test(pos)) officeTitle = 'Supervisor';
      else if (/^Clerk$/iu.test(pos)) officeTitle = 'Clerk';
      else if (/^(?:Highway|Road|Hwy)\s+Comm/iu.test(pos)) officeTitle = 'Highway Commissioner';
      else if (/^Assessor$/iu.test(pos)) officeTitle = 'Assessor';
      else if (/^Trustee$/iu.test(pos)) {
        officeTitle = 'Trustee';
        bodyName = 'Township Board';
      }
      if (officeTitle === null) continue;

      const holder = parsePersonName(name, { lastFirst: true });
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentTownship,
          unitKind: 'township',
          officeTitle,
          bodyName,
          holder,
        });
      }
    }
  }

  return {
    rows: enforceIlTownshipSeatCaps(ctx.rows).rows,
    unreadLines: withoutContact(ctx.unreadLines),
  };
}

// --- 9. Cumberland County Yearbook PDF (90-degree rotated two-half booklet) ---

function rotatedBookletLines(items: readonly PdfItem[]): string[] {
  const splitHalf = (subset: readonly PdfItem[]): string[] => {
    const buckets: { x: number; items: PdfItem[] }[] = [];
    for (const it of subset) {
      const found = buckets.find((b) => Math.abs(b.x - it.x) <= 3);
      if (found !== undefined) {
        found.items.push(it);
      } else {
        buckets.push({ x: it.x, items: [it] });
      }
    }
    buckets.sort((a, b) => a.x - b.x);
    return buckets
      .map((b) => {
        b.items.sort((a, b2) => a.y - b2.y);
        return words(b.items.map((i) => i.str).join(' '));
      })
      .filter((s) => s !== '');
  };
  return [
    ...splitHalf(items.filter((i) => i.y < 396)),
    ...splitHalf(items.filter((i) => i.y >= 396)),
  ];
}

export function parseIlCumberlandItems(
  itemPages: readonly (readonly PdfItem[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const editionDate = entry.edition_date ?? '2025';
  const ctx: EmitContext = {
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

  type Section = 'none' | 'twp_sup' | 'twp_clerk' | 'twp_hwy' | 'twp_trustees' | 'muni' | 'special';
  let section: Section = 'none';
  let currentUnit: { name: string; kind: DirectoryUnitKind } | null = null;
  let inMuniTrustees = false;

  const twpPrefixRe =
    /^(Cottonwood|Crooked\s+Creek|Cr\s+Creek|Greenup|Neoga|Spring\s*Point|Springpoint|Sumpter|Union|Woodbury)\s+(.+)$/iu;

  for (const pageItems of itemPages) {
    const lines = rotatedBookletLines(pageItems);
    for (const line of lines) {
      if (
        /^(?:STATE\s+GOVERNMENT|DEMOCRATIC\s+PRECINCT|REPUBLICAN\s+PRECINCT|JUDGES|CIRCUIT\s+CLERKS|COUNTY\s+TREASURERS|COUNTY\s+CLERKS|SHERIFFS|CORONERS|Fire\s+Protection\s+Districts|TOWNSHIP\s+ASSESSORS)/iu.test(
          line,
        )
      ) {
        section = 'none';
        currentUnit = null;
        inMuniTrustees = false;
        continue;
      }

      if (/^TOWNSHIP\s+SUPERVISORS$/iu.test(line)) {
        section = 'twp_sup';
        continue;
      }
      if (/^TOWNSHIP\s+CLERKS$/iu.test(line)) {
        section = 'twp_clerk';
        continue;
      }
      if (/^TOWNSHIP\s+ROAD\s+COMMISSIONERS$/iu.test(line)) {
        section = 'twp_hwy';
        continue;
      }
      if (/^TOWNSHIP\s+TRUSTEES$/iu.test(line)) {
        section = 'twp_trustees';
        currentUnit = null;
        continue;
      }

      const muniHead = /^(VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(line);
      if (muniHead?.[1] && muniHead[2]) {
        section = 'muni';
        currentUnit = {
          name: normalizeMunicipalityName(muniHead[2]),
          kind: muniHead[1].toLowerCase() as 'city' | 'village',
        };
        inMuniTrustees = false;
        continue;
      }

      if (
        /^(?:SUMPTER|NEOGA|GREENUP)\s+(?:TOWNSHIP\s+PARK\s+TRUSTEES|TOWNSHIP\s+(?:PUBLIC\s+)?LIBRARY|DISTRICT\s+LIBRARY)$/iu.test(
          line,
        )
      ) {
        section = 'special';
        currentUnit = {
          name: normalizeCase(line.replace(/\s+TRUSTEES$/iu, ' District')),
          kind: 'special_district',
        };
        continue;
      }

      if (section === 'twp_sup' || section === 'twp_clerk' || section === 'twp_hwy') {
        const m = twpPrefixRe.exec(line);
        if (m?.[1] && m[2]) {
          const twp = normalizeTownshipName(m[1]);
          const beforeAddr = m[2]
            .replace(/,\s*(?:\d+|PO\s+Box).*$/iu, '')
            .replace(/\s+-\s+/gu, '-');
          const holder = parsePersonName(beforeAddr);
          if (holder !== null) {
            emitIlRow(ctx, {
              unitName: twp,
              unitKind: 'township',
              officeTitle:
                section === 'twp_sup'
                  ? 'Supervisor'
                  : section === 'twp_clerk'
                    ? 'Clerk'
                    : 'Highway Commissioner',
              holder,
              termEnd: parseIlTermEnd('2029', 'township'),
            });
          }
        }
        continue;
      }

      if (section === 'twp_trustees') {
        if (
          /^(?:Cottonwood|Crooked\s+Creek|Greenup|Neoga|Spring\s*Point|Springpoint|Sumpter|Union|Woodbury)$/iu.test(
            line,
          )
        ) {
          currentUnit = { name: normalizeTownshipName(line), kind: 'township' };
          continue;
        }
        if (currentUnit === null || /^All\s+up\s+for\s+election/iu.test(line)) continue;
        const beforeAddr = line.replace(/,\s*(?:\d+|PO\s+Box).*$/iu, '');
        const holder = parsePersonName(beforeAddr);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentUnit.name,
            unitKind: 'township',
            officeTitle: 'Trustee',
            bodyName: 'Township Board',
            holder,
            termEnd: parseIlTermEnd('2029', 'township'),
          });
        }
        continue;
      }

      if (section === 'muni' && currentUnit !== null) {
        if (/^(?:Village\s+Trustees|Commissioners)$/iu.test(line)) {
          inMuniTrustees = true;
          continue;
        }
        if (
          /\b(?:Attorney|Utilities|Public\s+Works|Fax:|PO\s+Box|Adminstrator|Administrator|Secretary|LLP)\b/iu.test(
            line,
          )
        ) {
          continue;
        }
        if (inMuniTrustees) {
          const m = /^(20[2-3]\d)\s+(.+)$/u.exec(line);
          if (m?.[1] && m[2]) {
            const nameOnly = m[2].replace(/\s+\d{3}\s*[-–—]\s*\d{3,4}.*$/u, '');
            const holder = parsePersonName(nameOnly);
            if (holder !== null) {
              emitIlRow(ctx, {
                unitName: currentUnit.name,
                unitKind: currentUnit.kind,
                officeTitle: currentUnit.kind === 'city' ? 'Commissioner' : 'Trustee',
                bodyName: currentUnit.kind === 'city' ? 'City Commission' : 'Village Board',
                holder,
                termEnd: parseIlTermEnd(m[1], currentUnit.kind),
              });
            }
          }
          continue;
        }

        const off =
          /^(Mayor|Village\s+Clerk|Village\s+Treasurer|City\s+Treasurer|Dept\s+of\s+(?:Finance|Streets|Pub\s+Hlth\s*&\s*Safety|Public\s+Property))(?:\s+(20[2-3]\d))?\s+(.+)$/iu.exec(
            line,
          );
        if (off?.[1] && off[3]) {
          const rawRole = off[1].toLowerCase();
          const nameOnly = off[3].replace(/\s+\d{3}\s*[-–—]\s*\d{3,4}.*$/u, '');
          const holder = parsePersonName(nameOnly);
          if (holder !== null) {
            const isDeptComm = rawRole.startsWith('dept of ');
            emitIlRow(ctx, {
              unitName: currentUnit.name,
              unitKind: currentUnit.kind,
              officeTitle: isDeptComm
                ? 'Commissioner'
                : rawRole === 'mayor'
                  ? currentUnit.kind === 'village'
                    ? 'Village President'
                    : 'Mayor'
                  : rawRole.includes('clerk')
                    ? 'Clerk'
                    : 'Treasurer',
              bodyName: isDeptComm
                ? 'City Commission'
                : rawRole === 'mayor' && currentUnit.kind === 'village'
                  ? 'Village Board'
                  : null,
              role: rawRole === 'mayor' && currentUnit.kind === 'village' ? 'President' : null,
              holder,
              termEnd: off[2] ? parseIlTermEnd(off[2], currentUnit.kind) : null,
            });
          }
        }
        continue;
      }

      if (section === 'special' && currentUnit !== null) {
        // Pair format: `Kristen Flood 2027 McKenzi Easton 2029` or `Alex Walk, Pres 2027`
        const matches = [...line.matchAll(/([A-Z][A-Za-z .,'-]+?)\s+(20[2-3]\d)\b/gu)];
        for (const m of matches) {
          if (!m[1] || !m[2]) continue;
          const cleanName = m[1]
            .replace(/,\s*(?:Pres|VP\/Sec|Treas|Sec)\.?$/iu, '')
            .replace(/\s+-\s+/gu, '-');
          const holder = parsePersonName(cleanName);
          if (holder !== null) {
            emitIlRow(ctx, {
              unitName: currentUnit.name,
              unitKind: 'special_district',
              officeTitle: 'Trustee',
              bodyName: /library/iu.test(currentUnit.name) ? 'Library Board' : 'Park Board',
              holder,
              termEnd: parseIlTermEnd(m[2], 'special_district'),
            });
          }
        }
      }
    }
  }

  return {
    rows: enforceIlTownshipSeatCaps(ctx.rows).rows,
    unreadLines: withoutContact(ctx.unreadLines),
  };
}

// --- 10. Adams County Villages (3 HTML pages: trustees, mayors-presidents, clerks) ---

export function parseIlAdamsVillageHtml(
  html: string,
  pageSpec: { readonly officeTitle: string; readonly bodyName: string | null },
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  $('table')
    .first()
    .find('tr')
    .slice(1)
    .each((_idx, tr) => {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.length < 5) return;
      const rawPlace = cells[0] ?? '';
      const rawName = cells[1] ?? '';
      const rawTerm = cells[4] ?? '';
      if (rawPlace === '' || rawName === '' || /NOT\s+ELECTED|APPOINTED/iu.test(rawTerm)) return;
      const holder = parsePersonName(rawName);
      if (holder === null) return;
      emitIlRow(ctx, {
        unitName: normalizeMunicipalityName(rawPlace),
        unitKind: 'village',
        officeTitle: pageSpec.officeTitle,
        bodyName: pageSpec.bodyName,
        role: pageSpec.officeTitle === 'Village President' ? 'President' : null,
        holder,
        termEnd: parseIlTermEnd(rawTerm, 'village'),
      });
    });

  return ctx.rows;
}

// --- 11. Bond County Township Supervisors HTML ---

export function parseIlBondHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  $('h1,h2,h3,h4').each((_idx, el) => {
    if (!/^Township\s+Supervisor/iu.test(words($(el).text()))) return;
    const table = $(el).nextAll('table').first();
    table.find('tr').each((_ri, tr) => {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.length < 2) return;
      const twp = cells[0] ?? '';
      const name = cells[1] ?? '';
      if (twp === '' || name === '' || /^township$/iu.test(twp)) return;
      const holder = parsePersonName(name);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: normalizeTownshipName(twp),
          unitKind: 'township',
          officeTitle: 'Supervisor',
          holder,
        });
      }
    });
  });

  return enforceIlTownshipSeatCaps(ctx.rows).rows;
}

// --- 12. Marion County Township Officials HTML ---

export function parseIlMarionHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  let currentTownship: string | null = null;
  $('table')
    .first()
    .find('tr')
    .each((_idx, tr) => {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const col0 = cells[0] ?? '';
      const col1 = cells[1] ?? '';
      if (col0 === '' || /^POSITION$/iu.test(col0)) return;

      if (col1 === '') {
        if (/MULTI/iu.test(col0) || /\//u.test(col0)) {
          currentTownship = null;
          return;
        }
        if (/TOWNSHIP$/iu.test(col0)) {
          currentTownship = normalizeTownshipName(col0);
        }
        return;
      }

      if (currentTownship === null) return;
      if (/CEMETERY|CMTY/iu.test(col0)) return;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      if (/^SUPERVISOR$/iu.test(col0)) officeTitle = 'Supervisor';
      else if (/^(?:CLERK|CLK)$/iu.test(col0)) officeTitle = 'Clerk';
      else if (/^ASSESSOR$/iu.test(col0)) officeTitle = 'Assessor';
      else if (/^TRUSTEE$/iu.test(col0)) {
        officeTitle = 'Trustee';
        bodyName = 'Township Board';
      } else if (/^(?:HWY|HIGHWAY|ROAD|RD|BOARD)\s+COMMIS?SION(?:ER)?$/iu.test(col0)) {
        officeTitle = 'Highway Commissioner';
      }
      if (officeTitle === null) return;

      const holder = parsePersonName(col1, { lastFirst: true });
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentTownship,
          unitKind: 'township',
          officeTitle,
          bodyName,
          holder,
        });
      }
    });

  return enforceIlTownshipSeatCaps(ctx.rows).rows;
}

// --- 13. Hancock County Township Officials HTML ---

export function parseIlHancockHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('script,style,nav,footer,header').remove();
  const blockHtml = ($.root().html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:h[1-6]|p|div|li|tr)>/giu, '\n');
  const lines = load(blockHtml)
    .root()
    .text()
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  let inSection = false;
  let currentTownship: string | null = null;
  let currentOffice: string | null = null;

  for (const line of lines) {
    if (/^Township\s+Officials$/iu.test(line)) {
      inSection = true;
      continue;
    }
    if (!inSection) continue;
    if (/^Site\s+Proudly\s+Designed/iu.test(line)) break;

    if (
      /^[A-Z][A-Z .'-]{2,26}$/u.test(line) &&
      !/^(?:CLERK|SUPERVISOR|ROAD\s+COMMISSIONER|ASSESSOR|VACANT)$/iu.test(line)
    ) {
      currentTownship = normalizeTownshipName(line);
      currentOffice = null;
      continue;
    }
    if (currentTownship === null) continue;

    if (/^Clerk$/iu.test(line)) {
      currentOffice = 'Clerk';
      continue;
    }
    if (/^Supervisor$/iu.test(line)) {
      currentOffice = 'Supervisor';
      continue;
    }
    if (/^(?:Road|Highway)\s+Commissioner$/iu.test(line)) {
      currentOffice = 'Highway Commissioner';
      continue;
    }
    if (/^Assessor$/iu.test(line)) {
      currentOffice = 'Assessor';
      continue;
    }

    if (currentOffice !== null) {
      const holder = parsePersonName(line);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: currentTownship,
          unitKind: 'township',
          officeTitle: currentOffice,
          holder,
        });
      }
      currentOffice = null;
    }
  }

  return enforceIlTownshipSeatCaps(ctx.rows).rows;
}

// --- 14. Scott County Villages & Townships HTML ---

export function parseIlScottHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  $('h2').each((_idx, h2) => {
    const title = words($(h2).text());
    const match = /^(Village|Town|City)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(title);
    if (!match?.[1] || !match[2]) return;
    const unitKind = match[1].toLowerCase() as 'city' | 'village' | 'town';
    const unitName = normalizeMunicipalityName(match[2]);

    const blockHtml = $(h2)
      .nextUntil('h2')
      .toArray()
      .map((el) => $(el).html() ?? '')
      .join('\n');
    const lines = blockHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/(?:p|div|li)>/giu, '\n')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&nbsp;/giu, ' ')
      .replace(/&amp;/giu, '&')
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '');

    let inBoard = false;
    for (const line of lines) {
      const m = /^(Mayor|President|Clerk|Treasurer|Board\s+Members)\s*:\s*(.*)$/iu.exec(line);
      if (m?.[1]) {
        const label = m[1].toLowerCase();
        const rest = words(m[2] ?? '');
        if (label.startsWith('board')) {
          inBoard = true;
          if (rest !== '') emitScottBoardLine(ctx, unitName, unitKind, rest);
          continue;
        }
        inBoard = false;
        if (rest === '' || /appointed|vacant/iu.test(rest)) continue;
        const holder = parsePersonName(rest);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName,
            unitKind,
            officeTitle:
              label === 'mayor'
                ? unitKind === 'village'
                  ? 'Village President'
                  : 'Mayor'
                : label === 'president'
                  ? 'Village President'
                  : label === 'clerk'
                    ? 'Clerk'
                    : 'Treasurer',
            bodyName:
              (label === 'mayor' || label === 'president') && unitKind === 'village'
                ? 'Village Board'
                : null,
            role:
              (label === 'mayor' || label === 'president') && unitKind === 'village'
                ? 'President'
                : null,
            holder,
          });
        }
        continue;
      }

      if (inBoard) {
        emitScottBoardLine(ctx, unitName, unitKind, line);
      }
    }
  });

  return ctx.rows;
}

function emitScottBoardLine(
  ctx: EmitContext,
  unitName: string,
  unitKind: DirectoryUnitKind,
  line: string,
): void {
  const wardMatches = [...line.matchAll(/Ward\s*#?(\d+)\s*[-–—:]\s*([^W]+?)(?=Ward\s*#?\d+|$)/giu)];
  if (wardMatches.length > 0) {
    for (const wm of wardMatches) {
      if (!wm[1] || !wm[2]) continue;
      const seat = `Ward ${wm[1]}`;
      for (const piece of wm[2].split(/\s*&\s*|,/u)) {
        const holder = parsePersonName(piece);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName,
            unitKind,
            officeTitle: unitKind === 'city' ? 'Alderperson' : 'Trustee',
            bodyName: unitKind === 'city' ? 'City Council' : 'Village Board',
            seat,
            holder,
          });
        }
      }
    }
    return;
  }

  for (const piece of line.split(/,/u)) {
    if (/vacant|position/iu.test(piece)) continue;
    const holder = parsePersonName(piece);
    if (holder !== null) {
      emitIlRow(ctx, {
        unitName,
        unitKind,
        officeTitle: unitKind === 'city' ? 'Alderperson' : 'Trustee',
        bodyName: unitKind === 'city' ? 'City Council' : 'Village Board',
        holder,
      });
    }
  }
}

// --- 15. Mercer County Townships HTML (Supervisor + Highway Commissioner) ---

export function parseIlMercerTownshipsHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  let currentTownship: string | null = null;
  $('table').each((_ti, table) => {
    const header = $(table)
      .find('tr')
      .first()
      .children('th,td')
      .toArray()
      .map((c) => words($(c).text()))
      .join(' ');
    if (!/Township\s+Name/iu.test(header)) return;
    $(table)
      .find('tr')
      .slice(1)
      .each((_ri, tr) => {
        const cells = $(tr)
          .children('td,th')
          .toArray()
          .map((c) => words($(c).text()));
        if (cells.length === 1 && cells[0] !== undefined && cells[0] !== '') {
          currentTownship = normalizeTownshipName(cells[0]);
          return;
        }
        if (currentTownship === null || cells.length < 2) return;
        const role = cells[0] ?? '';
        const name = cells[1] ?? '';
        let officeTitle: string | null = null;
        if (/^Supervisor$/iu.test(role)) officeTitle = 'Supervisor';
        else if (/^(?:Road|Highway)\s+Commissioner$/iu.test(role)) {
          officeTitle = 'Highway Commissioner';
        }
        if (officeTitle === null) return;
        const holder = parsePersonName(name);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentTownship,
            unitKind: 'township',
            officeTitle,
            holder,
          });
        }
      });
  });

  return enforceIlTownshipSeatCaps(ctx.rows).rows;
}

// --- 16–28. Highway Commissioner lists (PDF & HTML; 1 Highway Commissioner per township) ---

export function parseIlHighwayCommissionersPdf(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  if (entry.directory === 'il-fulton-highway-commissioners') {
    for (const page of pages) {
      for (const row of page) {
        const twpCol = bandText(row, 0, 140);
        const nameCol = bandText(row, 140, 242);
        if (
          twpCol === '' ||
          nameCol === '' ||
          /^ROAD\s+DISTRICT$/iu.test(twpCol) ||
          /^FULTON\s+COUNTY/iu.test(twpCol)
        ) {
          continue;
        }
        const holder = parsePersonName(nameCol);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: normalizeTownshipName(twpCol),
            unitKind: 'township',
            officeTitle: 'Highway Commissioner',
            holder,
          });
        }
      }
    }
    return enforceIlTownshipSeatCaps(ctx.rows).rows;
  }

  // Lee County (`01) Road District: Alto Twp` or `Road District: East Grove Twp` followed by `[08)] <Name>`)
  let currentTownship: string | null = null;
  for (const page of pages) {
    for (const row of page) {
      const left = bandText(row, 0, 320);
      const rd = /^(?:\d+\)\s*)?Road\s+District\s*:\s*(.+)$/iu.exec(left);
      if (rd?.[1]) {
        currentTownship = normalizeTownshipName(rd[1]);
        continue;
      }
      if (currentTownship !== null && left !== '' && !/^(?:Township\s+Hwy|Mileage:)/iu.test(left)) {
        const cleanedLeft = left.replace(/^\d+\)\s*/u, '');
        const holder = parsePersonName(cleanedLeft);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: currentTownship,
            unitKind: 'township',
            officeTitle: 'Highway Commissioner',
            holder,
          });
          currentTownship = null;
        }
      }
    }
  }

  return enforceIlTownshipSeatCaps(ctx.rows).rows;
}

export function parseIlHighwayCommissionersHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  const emitHwy = (rawTwp: string, rawName: string) => {
    const twp = normalizeTownshipName(rawTwp);
    const holder = parsePersonName(rawName);
    if (twp !== '' && holder !== null) {
      emitIlRow(ctx, {
        unitName: twp,
        unitKind: 'township',
        officeTitle: 'Highway Commissioner',
        holder,
      });
    }
  };

  if (entry.directory === 'il-schuyler-highway-commissioners') {
    // Strictly read `<h4>...Township</h4>` + sibling `<p>` so injected spam in title/h1 and solar tables are ignored.
    $('h4').each((_idx, el) => {
      const heading = words($(el).text());
      if (!/Township$/iu.test(heading)) return;
      const pText = words($(el).next('p').text());
      if (pText === '') return;
      const namePart = pText.split(/\s+\d{1,5}\s+|\s+PO\s+Box|\|/iu)[0] ?? '';
      emitHwy(heading, namePart);
    });
    return enforceIlTownshipSeatCaps(ctx.rows).rows;
  }

  if (entry.directory === 'il-clay-highway-commissioners') {
    $('p').each((_idx, el) => {
      const line = words($(el).text());
      const m = /^([A-Za-z][A-Za-z .'-]{1,28})\s+[–—-]\s+([A-Za-z][A-Za-z .'-]+)$/u.exec(line);
      if (m?.[1] && m[2]) emitHwy(m[1], m[2]);
    });
    return enforceIlTownshipSeatCaps(ctx.rows).rows;
  }

  if (entry.directory === 'il-crawford-highway-commissioners') {
    $('script,style,nav,footer').remove();
    const lines = $.root()
      .text()
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '');
    const startIdx = lines.findIndex((l) => /^Road\s+Commissioners$/iu.test(l));
    if (startIdx >= 0) {
      let pendingTwp: string | null = null;
      for (const line of lines.slice(startIdx + 1)) {
        if (/^(?:FAQ|Departments|Report\s+A\s+Concern|Contact\s+Info)/iu.test(line)) break;
        if (/Township$/iu.test(line) && !/\d/u.test(line)) {
          pendingTwp = line;
          continue;
        }
        if (pendingTwp !== null && !/^(?:Work:|Cell:|Home:|Shop:|\d)/iu.test(line)) {
          emitHwy(pendingTwp, line);
          pendingTwp = null;
        }
      }
    }
    return enforceIlTownshipSeatCaps(ctx.rows).rows;
  }

  if (entry.directory === 'il-piatt-highway-commissioners') {
    $('table td').each((_idx, td) => {
      const cellHtml = $(td).html() ?? '';
      const parts = cellHtml
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(/<\/(?:strong|p|div)>/giu, '\n')
        .replace(/<[^>]+>/gu, ' ')
        .split('\n')
        .map((s) => words(s))
        .filter((s) => s !== '');
      if (parts.length >= 2 && parts[0] !== undefined && parts[1] !== undefined) {
        emitHwy(parts[0], parts[1]);
      }
    });
    return enforceIlTownshipSeatCaps(ctx.rows).rows;
  }

  // Standard HTML tables: McLean, Fayette, Jackson, De Witt, Franklin (3 tables), Moultrie, Putnam.
  $('table').each((_ti, table) => {
    const trs = $(table).find('tr').toArray();
    let twpIdx = 0;
    let nameIdx = 1;
    let startRow = 0;

    if (trs[0] !== undefined) {
      const headerCells = $(trs[0])
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()).toLowerCase());
      const foundTwp = headerCells.findIndex((h) => /^(?:township|road\s+district)$/u.test(h));
      const foundName = headerCells.findIndex((h) =>
        /^(?:commissioner|road\s+commissioner|highway\s+commissioner|name)$/u.test(h),
      );
      if (foundTwp >= 0 && foundName >= 0) {
        twpIdx = foundTwp;
        nameIdx = foundName;
        startRow = 1;
      }
    }

    for (const tr of trs.slice(startRow)) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawTwp = cells[twpIdx] ?? '';
      const rawName = cells[nameIdx] ?? '';
      if (rawTwp === '' || rawName === '') continue;
      if (/^(?:township|road\s+district|sort)$/iu.test(rawTwp)) continue;
      emitHwy(rawTwp, rawName);
    }
  });

  return enforceIlTownshipSeatCaps(ctx.rows).rows;
}

// --- 29. Bi-State Regional Commission / Quad Cities Directory PDF (Rock Island & Mercer IL ONLY) ---

const BI_STATE_ALLOWED_COUNTY_RE = /^(Rock Island|Mercer)\s+County,\s*Illinois$/iu;
const BI_STATE_TOWNSHIP_COUNTY_RE = /^(Henry|Mercer|Rock Island)\s+County\s+Townships$/iu;

function classifyBiStateTownshipRole(
  rawRole: string,
): { readonly officeTitle: string; readonly termEnd: string } | null {
  const role = words(rawRole);
  // Skip interim, appointed, or contracted/hired assessor & supervisor annotations.
  if (/\b(?:interim|appointed|contracted)\b/iu.test(role)) return null;
  if (/^Supervisor$/iu.test(role)) {
    return { officeTitle: 'Supervisor', termEnd: '2029-05' };
  }
  if (/^Clerk$/iu.test(role)) {
    return { officeTitle: 'Clerk', termEnd: '2029-05' };
  }
  if (/^(?:Road|Highway)\s+Commissioner$/iu.test(role)) {
    return { officeTitle: 'Highway Commissioner', termEnd: '2029-05' };
  }
  if (/^Assessor(?:\s*\((?:elected|multiple\s+township(?:\s*-\s*elected)?)\))?$/iu.test(role)) {
    return { officeTitle: 'Assessor', termEnd: '2029-12-31' };
  }
  return null;
}

function cleanBiStateTownshipHeading(line: string): string | null {
  const cleaned = words(line)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s+https?:\/\/\S+.*$/iu, '')
    .replace(/\s+www\.\S+.*$/iu, '')
    .replace(/\s+\b(?:township|twp\.?)\b$/iu, '')
    .trim();
  if (cleaned === '' || cleaned.length < 2 || cleaned.length > 45) return null;
  if (/\d|@|\.{2,}/u.test(cleaned)) return null;
  if (
    /^(?:Township\s+Officials|Terms\s+become|except\s+township|January\s+1|Illinois\s+Only|Supervisor|Clerk|Assessor|Road\s+Commissioner|Highway\s+Commissioner|County\s+Townships)/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (!/^[A-Za-z][A-Za-z .'-]+$/u.test(cleaned)) return null;
  return normalizeCase(cleaned);
}

function splitBiStateColumnLines(page: readonly PdfLine[]): string[] {
  const out: string[] = [];
  for (const row of page) {
    const left = bandText(row, 0, 275);
    const right = bandText(row, 275, 620);
    // Split side-by-side office columns (e.g. Silvis: `Mayor, 4-Year Term` | `City Clerk, 4-Year Term`)
    const rightLooksLikeOfficeHeader =
      /^(?:City|Village)\s+(?:Clerk|Treasurer|Administrator|Manager)\b/iu.test(right);
    const leftLooksLikeOfficeHeader =
      /^(?:Mayor|President|City\s+Administrator|Village\s+Administrator)\b/iu.test(left);
    if (leftLooksLikeOfficeHeader && rightLooksLikeOfficeHeader) {
      out.push(`__SPLIT_HDR__${left}|||${right}`);
      continue;
    }
    const full = words(
      [...row]
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str)
        .join(' '),
    );
    if (full !== '') out.push(full);
  }
  return out;
}

/**
 * Parses the Bi-State Regional Commission Public Officials Directory PDF:
 * - Municipalities section: strictly Rock Island County and Mercer County in Illinois (Henry
 *   County municipalities and all Iowa counties are excluded so Henry stays on its county handbook).
 * - Townships section (`Township Officials (Illinois Only)`): Rock Island, Mercer, and Henry
 *   County townships in Illinois, each tagged with its own county (`Rock Island`, `Mercer`, or
 *   `Henry`) rather than Rock Island's FIPS, reading elected Supervisor, Clerk, Highway
 *   Commissioner (`Road Commissioner`), and Assessor rows with terms to 2029.
 */
export function parseIlQuadCitiesPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const editionDate = entry.edition_date ?? '2026-04';
  const ctx: EmitContext = {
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

  let activeTownshipCounty: string | null = null;
  let activeTownshipName: string | null = null;

  for (const page of pages) {
    const rawLines = splitBiStateColumnLines(page);
    if (rawLines.length < 3) continue;

    // Township Officials (Illinois Only) pages: Henry, Mercer, and Rock Island counties.
    if (
      entry.expected_kinds.includes('township') &&
      rawLines.some((l) => /^Township\s+Officials\s*\(Illinois\s+Only\)$/iu.test(l))
    ) {
      for (const line of rawLines) {
        if (/^Township\s+Officials\s*\(Illinois\s+Only\)$/iu.test(line)) continue;
        if (/^\d{1,3}$/u.test(line)) continue;
        if (
          /^(?:Terms\s+become\s+effective|except\s+township\s+assessor|succeeding\s+January)/iu.test(
            line,
          )
        ) {
          continue;
        }
        const countyMatch = BI_STATE_TOWNSHIP_COUNTY_RE.exec(line);
        if (countyMatch?.[1] !== undefined) {
          activeTownshipCounty = normalizeCase(countyMatch[1]);
          activeTownshipName = null;
          continue;
        }
        if (activeTownshipCounty === null) continue;

        const roleMatch =
          /^(Supervisor(?:\s*\([^)]*\))?|Clerk|Road\s+Commissioner|Highway\s+Commissioner|Assessor(?:\s*\([^)]*\))?)\s*\.{2,}\s*(.+)$/iu.exec(
            line,
          );
        if (roleMatch?.[1] !== undefined && roleMatch[2] !== undefined) {
          if (activeTownshipName === null) continue;
          const classified = classifyBiStateTownshipRole(roleMatch[1]);
          if (classified === null) continue;
          const rest = roleMatch[2];
          // Name sits before the next dotted leader, email, or phone token.
          const rawName = (rest.split(/\.{2,}/u)[0] ?? rest)
            .replace(/\S+@\S+/gu, '')
            .replace(/\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/gu, '')
            .trim();
          if (rawName === '' || /^Vacant\b/iu.test(rawName)) continue;
          const holder = parsePersonName(rawName);
          if (holder !== null) {
            emitIlRow(ctx, {
              unitName: activeTownshipName,
              unitKind: 'township',
              county: activeTownshipCounty,
              officeTitle: classified.officeTitle,
              bodyName: null,
              seat: null,
              role: null,
              holder,
              termEnd: classified.termEnd,
            });
          }
          continue;
        }

        const townHeading = cleanBiStateTownshipHeading(line);
        if (townHeading !== null) {
          activeTownshipName = townHeading;
        }
      }
      continue;
    }

    if (rawLines.length < 4 || rawLines[0] !== 'Municipalities') continue;

    const countyIdx = rawLines.findIndex((l) => /Count(?:y|ies),\s*(?:Illinois|Iowa)$/iu.test(l));
    if (countyIdx < 1) continue;

    const countyLine = rawLines[countyIdx] ?? '';
    const allowedMatch = BI_STATE_ALLOWED_COUNTY_RE.exec(countyLine);
    if (allowedMatch?.[1] === undefined) {
      // Strictly exclude Henry County, `Henry & Rock Island Counties`, and all Iowa counties.
      continue;
    }
    const countyName = normalizeCase(allowedMatch[1]);
    const placeRaw = rawLines[countyIdx - 1] ?? '';
    if (placeRaw === '' || /^Municipalities$/iu.test(placeRaw)) continue;
    const placeName = normalizeMunicipalityName(placeRaw);

    const pageText = rawLines.join('\n');
    const unitKind: DirectoryUnitKind =
      /\b(?:Village\s+Hall|Village\s+Board|Village\s+of\b|President,\s*Village\s+Board)/iu.test(
        pageText,
      )
        ? 'village'
        : 'city';

    type ActiveOffice = {
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly role: string | null;
      readonly multiMember: boolean;
      readonly byWard: boolean;
    };

    let activeOffice: ActiveOffice | null = null;
    let splitRightOffice: ActiveOffice | null = null;

    const classifyBiStateOffice = (hdr: string): ActiveOffice | 'closed' | null => {
      if (
        /\b(?:Appointed|Manager|Administrator|Departments|Boards\s+and\s+Commissions|Deputy)\b/iu.test(
          hdr,
        )
      ) {
        return 'closed';
      }
      if (/^Mayor\b/iu.test(hdr)) {
        return {
          officeTitle: 'Mayor',
          bodyName: null,
          role: null,
          multiMember: false,
          byWard: false,
        };
      }
      if (/^President,\s*Village\s+Board/iu.test(hdr)) {
        return {
          officeTitle: 'Village President',
          bodyName: 'Village Board',
          role: 'President',
          multiMember: false,
          byWard: false,
        };
      }
      if (/^(?:City|Village)\s+Clerk\b/iu.test(hdr)) {
        return {
          officeTitle: 'Clerk',
          bodyName: null,
          role: null,
          multiMember: false,
          byWard: false,
        };
      }
      if (/^(?:City|Village)\s+Treasurer\b/iu.test(hdr)) {
        return {
          officeTitle: 'Treasurer',
          bodyName: null,
          role: null,
          multiMember: false,
          byWard: false,
        };
      }
      if (/^City\s+Council\b/iu.test(hdr)) {
        return {
          officeTitle: 'Councilmember',
          bodyName: 'City Council',
          role: null,
          multiMember: true,
          byWard: /by\s+ward/iu.test(hdr),
        };
      }
      if (/^Village\s+Board\b/iu.test(hdr)) {
        return {
          officeTitle: 'Trustee',
          bodyName: 'Village Board',
          role: null,
          multiMember: true,
          byWard: false,
        };
      }
      return null;
    };

    const parseBiStateRow = (text: string, office: ActiveOffice) => {
      if (text === '' || /^(?:Name\s+Term|Ward\s+Name|Name\s+E-Mail|Vacant\b)/iu.test(text)) {
        return;
      }
      let seat: string | null = null;
      let rest = text;
      const wardLead = /^(\d{1,2})\s*\.{2,}\s*(.+)$/u.exec(rest);
      if (wardLead?.[1] && wardLead[2]) {
        seat = `Ward ${wardLead[1]}`;
        rest = wardLead[2];
      }
      const termEnd = parseIlTermEnd(rest, unitKind);
      const nameChunk = rest.split(/\.{2,}/u)[0] ?? rest;
      const holder = parsePersonName(nameChunk);
      if (holder !== null) {
        emitIlRow(ctx, {
          unitName: placeName,
          unitKind,
          county: countyName,
          officeTitle: seat !== null && unitKind === 'city' ? 'Alderperson' : office.officeTitle,
          bodyName: office.bodyName,
          seat,
          role: office.role,
          holder,
          termEnd,
        });
      }
    };

    for (let li = countyIdx + 1; li < rawLines.length; li++) {
      const line = rawLines[li] ?? '';
      if (
        /^(?:City\s+Departments|Village\s+Departments|Boards\s+and\s+Commissions)$/iu.test(line)
      ) {
        break;
      }

      if (line.startsWith('__SPLIT_HDR__')) {
        const [leftHdr = '', rightHdr = ''] = line.slice('__SPLIT_HDR__'.length).split('|||');
        const lc = classifyBiStateOffice(leftHdr);
        const rc = classifyBiStateOffice(rightHdr);
        activeOffice = lc !== null && lc !== 'closed' ? lc : null;
        splitRightOffice = rc !== null && rc !== 'closed' ? rc : null;
        continue;
      }

      if (splitRightOffice !== null) {
        // The row right below a split two-column header carries left and right holders.
        const pdfRow = page[li];
        const leftTxt = pdfRow !== undefined ? bandText(pdfRow, 0, 275) : '';
        const rightTxt = pdfRow !== undefined ? bandText(pdfRow, 275, 620) : '';
        if (activeOffice !== null && leftTxt !== '') parseBiStateRow(leftTxt, activeOffice);
        if (rightTxt !== '') parseBiStateRow(rightTxt, splitRightOffice);
        activeOffice = null;
        splitRightOffice = null;
        continue;
      }

      const classified = classifyBiStateOffice(line);
      if (classified === 'closed') {
        activeOffice = null;
        continue;
      }
      if (classified !== null) {
        activeOffice = classified;
        continue;
      }

      if (activeOffice === null) continue;
      if (/^(?:Ward\s+Name|Name\s+Term|Name\s+E-Mail)/iu.test(line)) continue;

      parseBiStateRow(line, activeOffice);
      if (!activeOffice.multiMember) {
        activeOffice = null;
      }
    }
  }

  return { rows: ctx.rows, unreadLines: withoutContact(ctx.unreadLines) };
}

// --- 23. Marshall County Township Elected Officers PDF & Iroquois County Highway Commissioners PDF ---

const MARSHALL_TOWNSHIPS: ReadonlyMap<string, string> = new Map([
  ['bell plain', 'Bell Plain'],
  ['bennington', 'Bennington'],
  ['evans', 'Evans'],
  ['henry', 'Henry'],
  ['hopewell', 'Hopewell'],
  ['lacon', 'Lacon'],
  ['la prairie', 'La Prairie'],
  ['laprairie', 'La Prairie'],
  ['richland', 'Richland'],
  ['roberts', 'Roberts'],
  ['saratoga', 'Saratoga'],
  ['steuben', 'Steuben'],
  ['whitefield', 'Whitefield'],
]);

const IROQUOIS_TOWNSHIPS: ReadonlyMap<string, string> = new Map([
  ['artesia', 'Artesia'],
  ['ash grove', 'Ash Grove'],
  ['ashkum', 'Ashkum'],
  ['beaver', 'Beaver'],
  ['beaverville', 'Beaverville'],
  ['belmont', 'Belmont'],
  ['chebanse', 'Chebanse'],
  ['concord', 'Concord'],
  ['crescent', 'Crescent'],
  ['danforth', 'Danforth'],
  ['douglas', 'Douglas'],
  ['fountain creek', 'Fountain Creek'],
  ['iroquois', 'Iroquois'],
  ['loda', 'Loda'],
  ['lovejoy', 'Lovejoy'],
  ['martinton', 'Martinton'],
  ['middleport', 'Middleport'],
  ['milford', 'Milford'],
  ['milks grove', 'Milks Grove'],
  ['onarga', 'Onarga'],
  ['papineau', 'Papineau'],
  ['pigeon grove', 'Pigeon Grove'],
  ['prairie green', 'Prairie Green'],
  ['ridgeland', 'Ridgeland'],
  ['sheldon', 'Sheldon'],
  ['stockland', 'Stockland'],
]);

function joinMarshallItems(items: readonly PdfItem[]): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = '';
  let prevEnd: number | null = null;
  for (const item of sorted) {
    const piece = item.str;
    if (piece === '') continue;
    // Estimate previous end x (~4.6pt per char in 9-10pt Helvetica/Times) so split-glyph runs
    // such as "La Prairi" + "e" or "Matt" + "hew" glue back together without an inner space.
    const approxWidth = Math.max(piece.length * 4.5, 4);
    if (out === '') {
      out = piece;
    } else if (prevEnd !== null && item.x - prevEnd < 2.2) {
      out += piece;
    } else if (out.endsWith(' ') || piece.startsWith(' ')) {
      out += piece;
    } else {
      out += ` ${piece}`;
    }
    prevEnd = item.x + approxWidth;
  }
  return words(out);
}

function matchMarshallTownshipPrefix(raw: string): {
  readonly township: string;
  readonly rest: string;
} | null {
  const compact = words(raw);
  const folded = compact.toLowerCase();
  for (const [key, canonical] of MARSHALL_TOWNSHIPS) {
    if (folded === key) return { township: canonical, rest: '' };
    if (folded.startsWith(`${key} `) || folded.startsWith(`${key}-`)) {
      return { township: canonical, rest: words(compact.slice(key.length)) };
    }
  }
  // Handle kerning splits inside township names (e.g. "R OBERTS", "Whitefi eld", "La Prairi e").
  const spaceless = folded.replace(/\s+/gu, '');
  for (const [key, canonical] of MARSHALL_TOWNSHIPS) {
    const keyNoSpace = key.replace(/\s+/gu, '');
    if (spaceless === keyNoSpace) return { township: canonical, rest: '' };
    if (spaceless.startsWith(keyNoSpace)) {
      // Find prefix end in original string by consuming non-space chars matching keyNoSpace.
      let matched = 0;
      let idx = 0;
      while (idx < compact.length && matched < keyNoSpace.length) {
        if (!/\s/u.test(compact[idx] ?? '')) matched += 1;
        idx += 1;
      }
      return { township: canonical, rest: words(compact.slice(idx)) };
    }
  }
  return null;
}

/**
 * Extracts a clean Marshall County officer name AND any printed inline party tag
 * (`(Rep)`, `(Dem)`, `(Ind)` — including PDF-kerned spacing like `(Re p)`) so the person name
 * stays clean while the party label is preserved on the emitted directory row.
 */
export function extractMarshallHolderAndParty(raw: string): {
  readonly holder: HolderName;
  readonly party: string | null;
} | null {
  const partyMatch = /\(\s*(Re\s*p|De\s*m|In\s*d)\s*\)/iu.exec(raw);
  const party =
    partyMatch?.[1] !== undefined ? normalizeParty(partyMatch[1].replace(/\s+/gu, '')) : null;
  // Cut immediately at any party tag or double-space gap (addresses sometimes sit on the same run
  // right after `(Rep)` / `(Dem)` / `(Ind)`).
  const beforeParty = raw
    .replace(/\(\s*(?:Re\s*p|De\s*m|In\s*d)\s*\).*$/iu, '')
    .replace(/\s{3,}.*$/u, '');
  // Strip appointment markers and dates (e.g. "Appt 6/17/2025", "Appt 12/2026", "5/12/2025 Appt",
  // "- Appt", trailing "App").
  const stripped = words(
    beforeParty
      .replace(
        /^\s*(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*)?[-–—]?\s*Appt?\.?\s*(?:\d{1,2}\/(?:\d{1,2}\/)?\d{2,4})?\s*/iu,
        '',
      )
      .replace(/\bAppt?\.?\s*(?:\d{1,2}\/(?:\d{1,2}\/)?\d{2,4})?\s*$/iu, '')
      .replace(/\s+App\.?$/iu, ''),
  );
  const holder = parsePersonName(stripped);
  return holder === null ? null : { holder, party };
}

/**
 * Discovers the newest Illinois county directory edition URL from a landing page HTML document.
 * Ranks matching links by latest year in URL/text, then WordPress `/YYYY/MM/` upload path, then
 * trailing numeric revision suffix (e.g. `-4.pdf` vs `-5.pdf`).
 */
export function discoverIlEditionUrl(
  html: string,
  baseUrl: string,
  entry: CountyLocalDirectoryEntry,
): string | null {
  if (entry.edition_link.pick === 'direct') {
    return entry.edition_link.direct_url;
  }
  const hrefRe =
    entry.edition_link.href_pattern !== null
      ? new RegExp(entry.edition_link.href_pattern, 'iu')
      : null;
  const textRe =
    entry.edition_link.text_pattern !== null
      ? new RegExp(entry.edition_link.text_pattern, 'iu')
      : null;
  const $ = load(html);
  const candidates: {
    readonly url: string;
    readonly uploadYm: string;
    readonly maxYear: number;
    readonly revision: number;
  }[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const rawHref = $(el).attr('href')?.trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/iu.test(rawHref)) return;
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    if (seen.has(resolved)) return;
    const linkText = words($(el).text());
    if (hrefRe !== null && !hrefRe.test(resolved)) return;
    if (textRe !== null && !textRe.test(linkText)) return;
    seen.add(resolved);

    const ymMatch = /\/uploads\/(20\d{2})\/(0[1-9]|1[0-2])\//u.exec(resolved);
    const uploadYm = ymMatch?.[1] && ymMatch[2] ? `${ymMatch[1]}-${ymMatch[2]}` : '';
    const years = [...`${resolved} ${linkText}`.matchAll(/\b(20[2-3]\d)\b/gu)].map((m) =>
      Number(m[1]),
    );
    const maxYear = years.length > 0 ? Math.max(...years) : 0;
    const revMatch = /-(\d{1,3})\.pdf(?:$|\?)/iu.exec(resolved);
    const revision = revMatch?.[1] ? Number(revMatch[1]) : 0;
    candidates.push({ url: resolved, uploadYm, maxYear, revision });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.uploadYm !== b.uploadYm) return b.uploadYm.localeCompare(a.uploadYm);
    if (a.maxYear !== b.maxYear) return b.maxYear - a.maxYear;
    if (a.revision !== b.revision) return b.revision - a.revision;
    return b.url.localeCompare(a.url);
  });
  return candidates[0]?.url ?? null;
}

/**
 * Parses the Marshall County Clerk "Township Elected Officers" PDF covering 12 townships
 * (Supervisors, Clerks, Highway Commissioners, Trustees, and Assessors).
 * Strictly ignores all items at `x >= 280` (where home addresses and phone numbers sit) so no
 * personal contact data ever enters rows or quotes.
 */
export function parseIlMarshallTownshipsPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date ?? '2026-12',
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  type MarshallSection = 'none' | 'supervisor' | 'clerk' | 'highway' | 'trustee' | 'assessor';
  let section: MarshallSection = 'none';
  let currentTrusteeTownship: string | null = null;
  let termEnd = resolveBareYearTermEndIso(2029, 'IL', 'township') ?? '2029-05-21';

  for (const page of pages) {
    for (const line of page) {
      // Check full line text only for section headings and header expiration year (never store contact lines).
      const headerCompact = joinMarshallItems(line).replace(/\s+/gu, ' ');
      const headerNoSpace = headerCompact.replace(/\s+/gu, '').toUpperCase();

      const expMatch = /EXPIRES(20[2-3]\d)/u.exec(headerNoSpace);
      if (expMatch?.[1] !== undefined) {
        const resolved = resolveBareYearTermEndIso(Number(expMatch[1]), 'IL', 'township');
        if (resolved !== null) termEnd = resolved;
        continue;
      }
      if (headerNoSpace.includes('TOWNSHIPSUPERVISORS')) {
        section = 'supervisor';
        currentTrusteeTownship = null;
        continue;
      }
      if (headerNoSpace.includes('TOWNSHIPCLERKS')) {
        section = 'clerk';
        currentTrusteeTownship = null;
        continue;
      }
      if (headerNoSpace.includes('HIGHWAYCOMMISSIONERS')) {
        section = 'highway';
        currentTrusteeTownship = null;
        continue;
      }
      if (headerNoSpace.includes('TOWNSHIPTRUSTEES')) {
        section = 'trustee';
        currentTrusteeTownship = null;
        continue;
      }
      if (headerNoSpace.includes('TOWNSHIPASSESSORS')) {
        section = 'assessor';
        currentTrusteeTownship = null;
        continue;
      }
      if (
        section === 'none' ||
        /^\(Any\s+questions\b/iu.test(headerCompact) ||
        /^\d{1,2}$/u.test(headerCompact)
      ) {
        continue;
      }

      // Strictly discard everything from x >= 280 (home addresses & phone numbers).
      const safeItems = line.filter((it) => it.x < 280);
      if (safeItems.length === 0) continue;

      if (section === 'trustee') {
        const leftText = joinMarshallItems(safeItems.filter((it) => it.x < 140));
        const nameBand = joinMarshallItems(safeItems.filter((it) => it.x >= 135));
        const twpMatch = leftText !== '' ? matchMarshallTownshipPrefix(leftText) : null;
        if (twpMatch !== null && nameBand === '') {
          currentTrusteeTownship = twpMatch.township;
          continue;
        }
        if (currentTrusteeTownship === null) continue;
        // Handle appointment dates in the left margin (e.g. "5/12/2025 Appt Jane Doe (Rep)")
        // as well as normal trustee rows where the name begins around x=144.
        const rawCandidate =
          nameBand !== '' && !/^(?:Appt?\.?|\d{1,2}\/\d{1,2})/iu.test(nameBand)
            ? nameBand
            : joinMarshallItems(safeItems);
        const extracted = extractMarshallHolderAndParty(rawCandidate);
        if (extracted !== null) {
          emitIlRow(ctx, {
            unitName: currentTrusteeTownship,
            unitKind: 'township',
            officeTitle: 'Trustee',
            bodyName: 'Township Board',
            holder: extracted.holder,
            party: extracted.party,
            termEnd,
          });
        }
        continue;
      }

      // Single-seat per township sections: supervisor, clerk, highway, assessor.
      const fullLeft = joinMarshallItems(safeItems);
      const twpMatch = matchMarshallTownshipPrefix(fullLeft);
      if (twpMatch === null) continue;

      const extracted = extractMarshallHolderAndParty(twpMatch.rest);
      if (extracted === null) continue;

      const officeMeta =
        section === 'supervisor'
          ? { officeTitle: 'Supervisor', bodyName: 'Township Board' }
          : section === 'clerk'
            ? { officeTitle: 'Clerk', bodyName: null }
            : section === 'highway'
              ? { officeTitle: 'Highway Commissioner', bodyName: null }
              : { officeTitle: 'Assessor', bodyName: null };

      emitIlRow(ctx, {
        unitName: twpMatch.township,
        unitKind: 'township',
        officeTitle: officeMeta.officeTitle,
        bodyName: officeMeta.bodyName,
        holder: extracted.holder,
        party: extracted.party,
        termEnd,
      });
    }
  }

  const capped = enforceIlTownshipSeatCaps(ctx.rows);
  return { rows: capped.rows, unreadLines: withoutContact(ctx.unreadLines) };
}

/**
 * Parses the Iroquois County Highway Department three-column Township Highway Commissioners PDF
 * (Effective May 2025). Reads each three-column block by pairing each column's township heading
 * directly with the commissioner name on the line underneath it (never line-by-line across
 * columns) and ignores county highway staff entries ("Iroquois County - Co. Cells") plus all
 * addresses and phone numbers.
 */
export function parseIlIroquoisHighwayItems(
  pages: readonly (readonly PdfItem[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date ?? '2025-05',
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };
  const termEnd = resolveBareYearTermEndIso(2029, 'IL', 'township') ?? '2029-05-21';

  const splitColumns = (raw: string): string[] =>
    raw
      .trim()
      .split(/\s{2,}/u)
      .map((part) => words(part))
      .filter((part) => part !== '');

  const parseHeadingRow = (cols: readonly string[]): readonly (string | null)[] | null => {
    if (cols.length < 2 || cols.length > 3) return null;
    const mapped: (string | null)[] = [];
    let matchedTownships = 0;
    for (const col of cols) {
      const canonical = IROQUOIS_TOWNSHIPS.get(col.toLowerCase());
      if (canonical !== undefined) {
        mapped.push(canonical);
        matchedTownships += 1;
      } else if (/iroquois\s+county/iu.test(col)) {
        // Third column on the final row lists county highway cell numbers, not a township.
        mapped.push(null);
      } else {
        return null;
      }
    }
    return matchedTownships >= 2 ? mapped : null;
  };

  for (const rawPage of pages) {
    // Keep exact y order without merging adjacent lines that sit within 2-3pt of each other.
    // Group only items whose y differs by <= 0.6pt (same physical PDF text line).
    const sorted = [...rawPage]
      .filter((it) => it.str.trim() !== '')
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: string[] = [];
    let lastY: number | null = null;
    for (const item of sorted) {
      if (lastY !== null && Math.abs(lastY - item.y) <= 0.6 && lines.length > 0) {
        // Preserve multi-space column separation when concatenating same-y fragments.
        lines[lines.length - 1] = `${lines[lines.length - 1] ?? ''}   ${item.str}`;
      } else {
        lines.push(item.str);
        lastY = item.y;
      }
    }

    let pendingHeadings: readonly (string | null)[] | null = null;
    for (const rawLine of lines) {
      const cols = splitColumns(rawLine);
      const headings = parseHeadingRow(cols);
      if (headings !== null) {
        pendingHeadings = headings;
        continue;
      }
      if (pendingHeadings === null) continue;

      // Immediately pair each township column with the corresponding name column on the next line.
      for (let i = 0; i < pendingHeadings.length; i += 1) {
        const township = pendingHeadings[i];
        const rawName = cols[i];
        if (!township || !rawName) continue;
        const holder = parsePersonName(rawName);
        if (holder !== null) {
          emitIlRow(ctx, {
            unitName: township,
            unitKind: 'township',
            officeTitle: 'Highway Commissioner',
            bodyName: null,
            holder,
            termEnd,
          });
        }
      }
      pendingHeadings = null;
    }
  }

  return enforceIlTownshipSeatCaps(ctx.rows).rows;
}

// --- Dedicated library & park board section reader for 8 Illinois county books ---

/**
 * Illinois county yearbooks whose generic `block`/`inline` parser handles townships, cities, and
 * villages while this dedicated section reader extracts their printed library and park boards
 * (preventing false positives from widening generic `expected_kinds`).
 */
export const IL_SPECIAL_DISTRICT_SECTION_DIRECTORIES: ReadonlySet<string> = new Set([
  'il-logan-local-directory',
  'il-jo-daviess-local-directory',
  'il-effingham-local-directory',
  'il-grundy-local-directory',
  'il-boone-local-directory',
  'il-stark-local-directory',
  'il-washington-local-directory',
  'il-woodford-local-directory',
]);

const IL_SD_STAFF_TITLE_RE =
  /\b(?:executive\s+director|library\s+director|park\s+director|director|librarian|administrator|superintendent|attorney|counsel|engineer|manager|coordinator|treasurer\s*\(non-?member\)|board\s+secretary\s*\(non-?member\)|clerk\s*\(non-?member\))\b/iu;

const IL_SD_WILL_COUNTY_SKIP_RE =
  /\b(?:fossil\s+ridge|three\s+rivers|channahon\s+park|godley\s+park)\b/iu;

const IL_SD_NEIGHBOUR_COUNTY_OVERRIDES: readonly {
  readonly pattern: RegExp;
  readonly county: string;
}[] = [
  // Printed inside the Jo Daviess yearbook, seated in Stephenson County
  { pattern: /\blena\s+community\b/iu, county: 'Stephenson' },
  { pattern: /\bpearl\s+city\b/iu, county: 'Stephenson' },
  // Printed inside the Grundy booklet, seated in Livingston / LaSalle Counties
  { pattern: /\bprairie\s+creek\b/iu, county: 'Livingston' },
  { pattern: /\bseneca\b/iu, county: 'LaSalle' },
];

const IL_SD_BOARD_HEADING_RE =
  /^([A-Za-z0-9][A-Za-z0-9 .,'&/-]{1,60}?\s+(?:Public\s+Library\s+District|Community\s+(?:District\s+)?Library(?:\s+District)?|Library\s+District|District\s+Library|Township\s+Library|Public\s+Library|Park\s+District))(?:\s*(?:Board(?:\s+of\s+(?:Trustees|Commissioners))?|Trustees|Commissioners))?(?:\s*[:–—-].*)?$/iu;

const IL_SD_ADDRESS_OR_NOISE_RE =
  /^(?:P\.?\s*O\.?\s*Box|\d+\s+[A-Za-z]|RR\s*\d|Rt\.?\s*\d|Phone|Fax|Tel|Email|Website|http|www\.|Meetings?\b|Meets\b|Office\b|Hours\b|Page\s+\d)/iu;

function resolveIlSpecialDistrictCounty(unitName: string, defaultCounty: string): string {
  for (const override of IL_SD_NEIGHBOUR_COUNTY_OVERRIDES) {
    if (override.pattern.test(unitName)) return override.county;
  }
  return defaultCounty;
}

function normalizeIlSpecialDistrictHeading(raw: string): {
  readonly unitName: string;
  readonly boardKind: 'library' | 'park';
} | null {
  const cleaned = words(
    raw
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/\s*[-–—:]\s*.*$/u, '')
      .replace(/\s+Board(?:\s+of\s+(?:Trustees|Commissioners))?$/iu, ''),
  );
  const m = IL_SD_BOARD_HEADING_RE.exec(cleaned);
  if (!m?.[1]) return null;
  const name = normalizeCase(words(m[1]));
  if (
    /\b(?:county|state|illinois|association|system)\b/iu.test(name) &&
    !/\b(?:park|library)\s+district\b/iu.test(name)
  ) {
    return null;
  }
  const boardKind: 'library' | 'park' = /\blibrary\b/iu.test(name) ? 'library' : 'park';
  return { unitName: name, boardKind };
}

function extractIlSpecialDistrictRole(raw: string): {
  readonly role: string | null;
  readonly isNonMemberSecretary: boolean;
  readonly isStaff: boolean;
  readonly stripped: string;
} {
  if (IL_SD_STAFF_TITLE_RE.test(raw)) {
    return { role: null, isNonMemberSecretary: false, isStaff: true, stripped: '' };
  }
  // Effingham/Mason trap: a standalone Secretary without commissioner/trustee/president wording is staff
  const nonMemberSec =
    /(?:[-–—,]|\s)\s*(?:Board\s+)?Secretary\s*$/iu.test(raw) &&
    !/\b(?:Commissioner|Trustee|President|Vice\s*President|Member)\b/iu.test(raw);
  let role: string | null = null;
  if (/\bVice\s*[- ]?Pres(?:ident)?\b/iu.test(raw)) role = 'Vice President';
  else if (/\bPres(?:ident)?\b/iu.test(raw)) role = 'President';
  else if (/\bSec(?:retary)?\s*[/&-]\s*Treas(?:urer)?\b/iu.test(raw)) role = 'Secretary-Treasurer';
  else if (/\bTreas(?:urer)?\b/iu.test(raw)) role = 'Treasurer';
  else if (/\bSec(?:retary)?\b/iu.test(raw)) role = 'Secretary';

  const stripped = words(
    raw
      .replace(
        /\s*(?:,|[-–—])\s*(?:Vice\s*[- ]?Pres(?:ident)?|Pres(?:ident)?|Sec(?:retary)?\s*[/&-]\s*Treas(?:urer)?|Sec(?:retary)?|Treas(?:urer)?|Trustee|Commissioner|Board\s+Member|Member)\b.*$/iu,
        '',
      )
      .replace(
        /^(?:Vice\s*[- ]?Pres(?:ident)?|Pres(?:ident)?|Sec(?:retary)?\s*[/&-]\s*Treas(?:urer)?|Sec(?:retary)?|Treas(?:urer)?|Trustee|Commissioner)\s*[:–—-]\s*/iu,
        '',
      ),
  );
  return { role, isNonMemberSecretary: nonMemberSec, isStaff: false, stripped };
}

function parseIlSpecialDistrictTerm(raw: string): string | null {
  // Stark format: "2027-6yr", "2029-4yr"
  const stark = /\b(20\d{2})\s*[-–—]\s*\d+\s*yr\b/iu.exec(raw);
  if (stark?.[1]) return parseIlTermEnd(stark[1], 'special_district');
  return parseIlTermEnd(raw, 'special_district');
}

function stripSpecialDistrictTermTokens(raw: string): string {
  return words(
    raw
      .replace(/\b20\d{2}\s*[-–—]\s*\d+\s*yr\b/giu, ' ')
      .replace(/\b(?:Term\s+Expires?|Expires?|Exp\.?)\s*[:–—-]?\s*.*$/iu, ''),
  );
}

/**
 * Extracts library and park board rows from the 8 Illinois county yearbooks listed in
 * `IL_SPECIAL_DISTRICT_SECTION_DIRECTORIES`, enforcing every county-specific trap:
 * - Logan: 2-column split, drops home addresses, caps library boards at 7 seats and park boards at 5.
 * - Jo Daviess: `"Name, role"` left/right split around dashes, skips `Director` staff and `Vacant`,
 *   places Lena Community and Pearl City library boards in Stephenson County.
 * - Effingham: 4 park boards with role after dash and printed end year, skips non-commissioner Secretary.
 * - Grundy: ALL-CAPS names with end-year column, skips Will County districts (Fossil Ridge, Three
 *   Rivers, Channahon Park, Godley Park), places Prairie Creek in Livingston and Seneca in LaSalle.
 * - Boone: Belvidere park board with end years, skips staff Director.
 * - Stark: 2 park boards with `YYYY-6yr` term format.
 * - Washington: park board over-seat hold guard (withholds any board printing > 5 names until board
 *   size is settled).
 * - Woodford: park board presidents only (strips phones), skips director-only library blocks.
 */
export function parseIlCountyBookSpecialDistrictsPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const ctx: EmitContext = {
    entry,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    rows: [],
    unreadLines: [],
    seen: new Set(),
    heldTurnoverRows: 0,
    expiredTermRows: 0,
  };

  const dir = entry.directory;
  const maxSeatsForBoard = (boardKind: 'library' | 'park'): number | null => {
    if (dir === 'il-logan-local-directory') return boardKind === 'library' ? 7 : 5;
    if (dir === 'il-washington-local-directory') return 5;
    return null;
  };

  type BoardCandidate = {
    readonly unitName: string;
    readonly boardKind: 'library' | 'park';
    readonly county: string;
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly role: string | null;
    readonly holder: HolderName;
    readonly termEnd: string | null;
  };

  const perBoard = new Map<string, BoardCandidate[]>();
  const addCandidate = (cand: BoardCandidate): void => {
    const key = `${cand.county}|${cand.unitName}`;
    const list = perBoard.get(key) ?? [];
    if (!list.some((x) => x.holder.full.toLowerCase() === cand.holder.full.toLowerCase())) {
      list.push(cand);
      perBoard.set(key, list);
    }
  };

  const makeBoardTitle = (
    boardKind: 'library' | 'park',
  ): {
    readonly officeTitle: string;
    readonly bodyName: string;
  } => {
    if (dir === 'il-woodford-local-directory' && boardKind === 'park') {
      return { officeTitle: 'President', bodyName: 'Board of Park Commissioners' };
    }
    return boardKind === 'library'
      ? { officeTitle: 'Trustee', bodyName: 'Board of Library Trustees' }
      : { officeTitle: 'Commissioner', bodyName: 'Board of Park Commissioners' };
  };

  // Build ordered text lines respecting 2-column layouts for Logan and Jo Daviess
  const orderedLines: string[] = [];
  for (const page of pages) {
    if (dir === 'il-logan-local-directory') {
      const leftLines = page.map((l) => bandText(l, 0, 306)).filter((s) => s !== '');
      const rightLines = page.map((l) => bandText(l, 306, 650)).filter((s) => s !== '');
      orderedLines.push(...leftLines, ...rightLines);
    } else if (dir === 'il-jo-daviess-local-directory') {
      for (const pdfLine of page) {
        const full = words(pdfLine.map((it) => it.str).join(' '));
        if (full === '') continue;
        // Headings span across or sit alone; split left/right pairs joined by long dashes
        if (normalizeIlSpecialDistrictHeading(full) !== null) {
          orderedLines.push(full);
          continue;
        }
        const dashSplit = full.split(/\s+-{3,}\s+/u);
        if (dashSplit.length === 2 && dashSplit[0] && dashSplit[1]) {
          orderedLines.push(words(dashSplit[0]), words(dashSplit[1]));
          continue;
        }
        const left = bandText(pdfLine, 0, 300);
        const right = bandText(pdfLine, 300, 650);
        if (left !== '' && right !== '' && !/^(?:20\d{2}|Page\s+\d)/iu.test(right)) {
          orderedLines.push(left, right);
        } else {
          orderedLines.push(full);
        }
      }
    } else {
      for (const pdfLine of page) {
        const full = words(pdfLine.map((it) => it.str).join(' '));
        if (full !== '') orderedLines.push(full);
      }
    }
  }

  let currentBoard: { readonly unitName: string; readonly boardKind: 'library' | 'park' } | null =
    null;

  for (const line of orderedLines) {
    // Stop active board on non-special-district section headings
    if (
      /^(?:TOWNSHIPS?|CITIES|VILLAGES?|MUNICIPALITIES|SCHOOL\s+DISTRICTS?|COUNTY\s+OFFICERS?|COUNTY\s+BOARD|FIRE\s+PROTECTION|DRAINAGE|CEMETERY|PRECINCT|STATE\s+OFFICIALS|FEDERAL\s+OFFICIALS)\b/iu.test(
        line,
      )
    ) {
      currentBoard = null;
      continue;
    }

    // Woodford single-line format: "Metamora Park District - President: Jane Doe (555-0100)"
    if (dir === 'il-woodford-local-directory') {
      const woodfordInline =
        /^([A-Za-z][A-Za-z .'-]+?\s+Park\s+District)\s*[-–—:,]\s*(?:Pres(?:ident)?\s*[:–—-]?\s*)?([A-Za-z][A-Za-z .'-]{2,40})(?:\s+.*)?$/iu.exec(
          line,
        );
      if (woodfordInline?.[1] && woodfordInline[2]) {
        const unitName = normalizeCase(words(woodfordInline[1]));
        if (IL_SD_STAFF_TITLE_RE.test(line)) continue;
        const holder = parsePersonName(woodfordInline[2]);
        if (holder !== null) {
          const { officeTitle, bodyName } = makeBoardTitle('park');
          addCandidate({
            unitName,
            boardKind: 'park',
            county: resolveIlSpecialDistrictCounty(unitName, entry.county),
            officeTitle,
            bodyName,
            role: 'President',
            holder,
            termEnd: null,
          });
        }
        continue;
      }
    }

    const heading = normalizeIlSpecialDistrictHeading(line);
    if (heading !== null) {
      // Woodford libraries print only a Director (staff); skip library headings in Woodford
      if (dir === 'il-woodford-local-directory' && heading.boardKind === 'library') {
        currentBoard = null;
        continue;
      }
      // Grundy: skip Will County districts read by Will clerk feed
      if (dir === 'il-grundy-local-directory' && IL_SD_WILL_COUNTY_SKIP_RE.test(heading.unitName)) {
        currentBoard = null;
        continue;
      }
      // Effingham, Boone, Stark, Washington only cover park boards in this section reader
      if (
        (dir === 'il-effingham-local-directory' ||
          dir === 'il-boone-local-directory' ||
          dir === 'il-stark-local-directory' ||
          dir === 'il-washington-local-directory') &&
        heading.boardKind !== 'park'
      ) {
        currentBoard = null;
        continue;
      }
      // Grundy only covers library boards in this section reader
      if (dir === 'il-grundy-local-directory' && heading.boardKind !== 'library') {
        currentBoard = null;
        continue;
      }
      currentBoard = heading;
      continue;
    }

    if (currentBoard === null) continue;
    if (IL_SD_ADDRESS_OR_NOISE_RE.test(line)) continue;
    if (/@/u.test(line) || (/\b\d{5}(?:-\d{4})?\b/u.test(line) && !/\b20\d{2}\b/u.test(line))) {
      continue;
    }

    const roleInfo = extractIlSpecialDistrictRole(line);
    if (roleInfo.isStaff) continue;
    if (dir === 'il-effingham-local-directory' && roleInfo.isNonMemberSecretary) continue;

    // Woodford multi-line park block: emit President only
    if (dir === 'il-woodford-local-directory') {
      if (roleInfo.role !== 'President' && !/^Pres(?:ident)?\s*[:–—-]/iu.test(line)) continue;
    }

    const termEnd = parseIlSpecialDistrictTerm(line);
    const cleanedName = stripSpecialDistrictTermTokens(roleInfo.stripped);
    if (cleanedName === '' || VACANT_RE.test(cleanedName)) continue;

    const holder = parsePersonName(cleanedName);
    if (holder === null) continue;

    const { officeTitle, bodyName } = makeBoardTitle(currentBoard.boardKind);
    addCandidate({
      unitName: currentBoard.unitName,
      boardKind: currentBoard.boardKind,
      county: resolveIlSpecialDistrictCounty(currentBoard.unitName, entry.county),
      officeTitle,
      bodyName,
      role: roleInfo.role,
      holder,
      termEnd,
    });
  }

  for (const [, list] of perBoard) {
    const first = list[0];
    if (first === undefined) continue;
    const cap = maxSeatsForBoard(first.boardKind);
    // Washington park board trap: 7 names printed for 5 seats -> hold whole board until size is settled
    if (dir === 'il-washington-local-directory' && cap !== null && list.length > cap) {
      ctx.unreadLines.push(
        `held over-seat board ${first.unitName} (${String(list.length)} names for ${String(cap)} seats)`,
      );
      continue;
    }
    const kept = cap !== null && list.length > cap ? list.slice(0, cap) : list;
    for (const item of kept) {
      emitIlRow(ctx, {
        unitName: item.unitName,
        unitKind: 'special_district',
        county: item.county,
        officeTitle: item.officeTitle,
        bodyName: item.bodyName,
        role: item.role,
        holder: item.holder,
        termEnd: item.termEnd,
      });
    }
  }

  return { rows: ctx.rows, unreadLines: withoutContact(ctx.unreadLines) };
}

// --- Networked dispatcher for `shape: il_county_book` ---

const HIGHWAY_PDF_IDS: ReadonlySet<string> = new Set([
  'il-fulton-highway-commissioners',
  'il-lee-highway-commissioners',
]);

const HIGHWAY_HTML_IDS: ReadonlySet<string> = new Set([
  'il-mclean-highway-commissioners',
  'il-fayette-highway-commissioners',
  'il-jackson-highway-commissioners',
  'il-dewitt-highway-commissioners',
  'il-clay-highway-commissioners',
  'il-franklin-highway-commissioners',
  'il-schuyler-highway-commissioners',
  'il-crawford-highway-commissioners',
  'il-piatt-highway-commissioners',
  'il-moultrie-highway-commissioners',
  'il-putnam-highway-commissioners',
]);

/**
 * Streams and parses one Illinois county book, township/village directory, highway commissioner
 * list, or the Rock Island / Mercer Quad Cities regional directory.
 */
export async function readIlCountyBook(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  if (isIlSingleOfficeDirectory(entry.directory)) {
    return readIlSingleOfficeDirectory(ctx, entry);
  }
  if (isIlCountyAssessorDirectory(entry.directory)) {
    return readIlCountyAssessorDirectory(ctx, entry);
  }
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }
  if (
    entry.last_election_date !== null &&
    entry.edition_date !== null &&
    !isDirectoryEditionCurrent(entry.edition_date, entry.last_election_date)
  ) {
    return { kind: 'format', directory: entry.directory, url: entry.edition_link.direct_url };
  }

  // Multi-page Adams County village tables (`trustees/`, `mayors-presidents/`, `clerks/`).
  if (entry.directory === 'il-adams-villages-directory') {
    const base = entry.landing_url.replace(/(?:trustees|mayors-presidents|clerks)\/?$/iu, '');
    const allRows: DirectoryRow[] = [];
    let docs = 0;
    for (const spec of ADAMS_VILLAGE_PAGES) {
      const pageUrl = `${base}${spec.path}`;
      const fetched = await streamTransient(ctx, pageUrl, 'IL', entry.max_bytes ?? undefined);
      if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
      docs += 1;
      allRows.push(
        ...parseIlAdamsVillageHtml(
          fetched.bytes.toString('utf8'),
          spec,
          entry,
          fetched.finalUrl,
          readOn,
        ),
      );
    }
    return finalizeDirectoryRead(entry.directory, entry.landing_url, allRows, docs, []);
  }

  let targetUrl = entry.edition_link.direct_url;
  let documents = 0;

  if (entry.edition_link.pick === 'newest_year') {
    const landing = await streamTransient(ctx, entry.landing_url, 'IL');
    if (landing.kind !== 'ok') return readFailure(entry.directory, landing);
    documents += 1;
    const discovered = discoverIlEditionUrl(
      landing.bytes.toString('utf8'),
      landing.finalUrl,
      entry,
    );
    if (discovered === null) {
      return { kind: 'not_found', directory: entry.directory, url: entry.landing_url };
    }
    targetUrl = discovered;
  }

  const fetched = await streamTransient(ctx, targetUrl, 'IL', entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    if (entry.directory === 'il-cumberland-local-directory') {
      const itemPages = await pdfItems(fetched.bytes);
      const parsed = parseIlCumberlandItems(itemPages, entry, fetched.finalUrl, readOn);
      return finalizeDirectoryRead(
        entry.directory,
        fetched.finalUrl,
        parsed.rows,
        documents,
        parsed.unreadLines,
      );
    }
    if (entry.directory === 'il-iroquois-highway-commissioners') {
      const itemPages = await pdfItems(fetched.bytes);
      const rows = parseIlIroquoisHighwayItems(itemPages, entry, fetched.finalUrl, readOn);
      return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents, []);
    }
    const pages = await pdfPageLines(fetched.bytes);
    if (HIGHWAY_PDF_IDS.has(entry.directory)) {
      const rows = parseIlHighwayCommissionersPdf(pages, entry, fetched.finalUrl, readOn);
      return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents, []);
    }
    let parsed: { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] };
    switch (entry.directory) {
      case 'il-henry-local-directory':
        parsed = parseIlHenryBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-livingston-local-directory':
        parsed = parseIlLivingstonBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-macon-local-directory':
        parsed = parseIlMaconBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-lasalle-local-directory':
        parsed = parseIlLaSalleBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-carroll-local-directory':
        parsed = parseIlCarrollBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-whiteside-municipal-directory':
        parsed = parseIlWhitesideMunicipalPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-cass-local-directory':
        parsed = parseIlCassBookPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-montgomery-local-directory':
        parsed = parseIlMontgomeryPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-marshall-townships-directory':
        parsed = parseIlMarshallTownshipsPages(pages, entry, fetched.finalUrl, readOn);
        break;
      case 'il-quad-cities-regional-directory':
        parsed = parseIlQuadCitiesPages(pages, entry, fetched.finalUrl, readOn);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    return finalizeDirectoryRead(
      entry.directory,
      fetched.finalUrl,
      parsed.rows,
      documents,
      parsed.unreadLines,
    );
  }

  const html = fetched.bytes.toString('utf8');
  let rows: readonly DirectoryRow[];
  if (HIGHWAY_HTML_IDS.has(entry.directory)) {
    rows = parseIlHighwayCommissionersHtml(html, entry, fetched.finalUrl, readOn);
  } else {
    switch (entry.directory) {
      case 'il-bond-local-directory':
        rows = parseIlBondHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'il-marion-local-directory':
        rows = parseIlMarionHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'il-hancock-local-directory':
        rows = parseIlHancockHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'il-scott-local-directory':
        rows = parseIlScottHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'il-mercer-townships-directory':
        rows = parseIlMercerTownshipsHtml(html, entry, fetched.finalUrl, readOn);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
}
