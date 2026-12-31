// Declared-elected & uncontested cancellation notice readers (`CR-32`):
//   1. `mt-cascade-cancellations` — Cascade County, Montana Primary Election Cancellation Notices
//      (Republican and Democratic precinct committeeman/committeewoman declarations under MCA
//      13-38-201). Dynamically adapts to shifting second role-column X offsets (`x=216` vs
//      `x=180`), preserves numeric precinct labels (`Precinct 78`), requires an explicit party
//      field (rejecting Yellowstone-style party-less filing sheets), and gates on MCA 13-38-201
//      party selection method (`election` vs `appointment`).
//   2. `co-election-cancellations` — Colorado Special District Notices of Cancellation & Certified
//      Statements of Results. Binds declared-elected names and explicit vacancy lines strictly to
//      `(districtIdentity, termTrack, cancellationDate)`, separates multi-entity hosts (Foxhill
//      Metro Districts No. 1 vs No. 2; Canterberry Crossing Metro District vs II), normalizes
//      cross-county districts (Fort Collins-Loveland Water District -> Larimer County even when
//      discovered under Weld County), holds contradictory terms (e.g. Boulder Mountain 4-year term
//      ending 2027 in a 2025 election) and inconsistent vacancy dates (Canterberry II), enforces
//      the CR-33/DN-87 landowner-only electorate hold, and reconciles cancellation snapshots
//      against any later direct roster, appointment, oath, or resignation so a cancellation never
//      renews service forever.
import type { RunContext } from '../../lib/runner.ts';
import type { PositionedPdfItem } from '../../lib/pdf-columns.ts';
import { cleanPartyHolder, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['mt-cascade-cancellations', 'co-election-cancellations'] as const;

export const MT_CASCADE_REPUBLICAN_URL =
  'https://www.cascadecountymt.gov/DocumentCenter/View/7774/2026-Primary-Election-Cancelation-Notice---Republican';
export const MT_CASCADE_DEMOCRATIC_URL =
  'https://www.cascadecountymt.gov/DocumentCenter/View/7773/2026-Primary-Election-Cancelation-Notice---Democrat';
export const CO_DOUGLAS_PUBLIC_NOTICES_URL = 'https://publicnotices.douglasco.gov/';

const SEP = ' … ';
const MAX_PDF_BYTES = 10_000_000;
const MAX_HTML_BYTES = 2_000_000;

const CANCELLATION_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termEnd',
  'termYears',
  'asOf',
  'vacant',
] as const;

export const MT_CASCADE_CANCELLATIONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'Cascade County Primary Election Cancellation Notices (Party Precinct Representatives)',
  publisher: 'Cascade County Elections Office',
  url: MT_CASCADE_REPUBLICAN_URL,
  hosts: ['www.cascadecountymt.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: [...CANCELLATION_FIELDS],
  notes:
    'Official Cascade County March 16 primary election cancellation notices declaring unopposed party precinct committeemen and committeewomen elected under MCA 13-38-201. Election evidence only; requires party confirmation and MCA 13-38-201 election-route gate.',
};

export const CO_ELECTION_CANCELLATIONS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'CO',
  name: 'Colorado Special District Notices of Cancellation & Declared-Elected Statements',
  publisher: 'Colorado County Public Notice Portals and Special Districts',
  url: CO_DOUGLAS_PUBLIC_NOTICES_URL,
  hosts: ['publicnotices.douglasco.gov', 'www.foxhillmd.org', 'www.bmfpd.org'],
  form: 'pdf',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: [...CANCELLATION_FIELDS],
  notes:
    'Colorado special-district cancellation notices recording declared-elected directors and explicit vacancy lines bound to district identity, term track, and cancellation date. Enforces landowner-only hold, cross-county normalization, and contradictory-term guards.',
};

export const DECLARED_ELECTED_CANCELLATION_SOURCES: readonly DirectorySource[] = [
  MT_CASCADE_CANCELLATIONS,
  CO_ELECTION_CANCELLATIONS,
] as const;

// ---------------------------------------------------------------------------
// 1. Cascade County, Montana Primary Cancellation Notices (MCA 13-38-201)
// ---------------------------------------------------------------------------

export type MtPartySelectionMethod = 'election' | 'appointment';

export type CascadeMtDeclaration = {
  readonly party: 'democratic' | 'republican';
  readonly precinctLabel: string;
  readonly roleTitle:
    'Precinct Committeeman' | 'Precinct Committeewoman' | 'Precinct Committee Member';
  readonly holder: HolderName;
  readonly declaredOn: string | null;
  readonly electionEvidenceOnly: true;
  readonly sourceUrl: string;
};

export type ParseCascadeMtOptions = {
  readonly partySelectionMethod: MtPartySelectionMethod;
  readonly readOn: string;
  readonly sourceUrl: string;
  readonly declaredOn?: string | null;
  readonly expectedParty?: 'democratic' | 'republican' | null;
};

export type ParseCascadeMtResult =
  | {
      readonly kind: 'ok';
      readonly party: 'democratic' | 'republican';
      readonly detectedSecondColumnX: number | null;
      readonly declarations: readonly CascadeMtDeclaration[];
      readonly rows: readonly DirectoryRow[];
      readonly droppedContact: number;
      readonly unread: number;
    }
  | {
      readonly kind: 'held';
      readonly reason: 'party_uses_appointment_method';
      readonly declarations: readonly [];
      readonly rows: readonly [];
    }
  | {
      readonly kind: 'format';
      readonly reason: 'missing_required_party' | 'no_declarations_parsed';
      readonly declarations: readonly [];
      readonly rows: readonly [];
    };

function clusterPdfRows(
  items: readonly PositionedPdfItem[],
  yTolerance = 3.5,
): PositionedPdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const clusters: { y: number; items: PositionedPdfItem[] }[] = [];
  for (const item of sorted) {
    const str = words(item.str);
    if (str === '') continue;
    const last = clusters[clusters.length - 1];
    if (last !== undefined && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push({ ...item, str });
    } else {
      clusters.push({ y: item.y, items: [{ ...item, str }] });
    }
  }
  return clusters.map((c) => c.items.sort((a, b) => a.x - b.x));
}

function detectCascadeParty(
  pages: readonly (readonly PositionedPdfItem[])[],
): 'democratic' | 'republican' | null {
  const full = words(pages.flatMap((p) => p.map((it) => it.str)).join(' '));
  const hasRep = /\brepublican\b/iu.test(full);
  const hasDem = /\bdemocrat(?:ic)?\b/iu.test(full);
  if (hasRep && !hasDem) return 'republican';
  if (hasDem && !hasRep) return 'democratic';
  return null;
}

function normalizeCascadeRole(
  raw: string,
): 'Precinct Committeeman' | 'Precinct Committeewoman' | 'Precinct Committee Member' | null {
  const lower = words(raw).toLowerCase();
  if (/\bcommittee\s*woman\b/iu.test(lower) || /\bcommitteewoman\b/iu.test(lower)) {
    return 'Precinct Committeewoman';
  }
  if (/\bcommittee\s*man\b/iu.test(lower) || /\bcommitteeman\b/iu.test(lower)) {
    return 'Precinct Committeeman';
  }
  if (/\bprecinct\s+(?:committee\s+)?(?:representative|member)\b/iu.test(lower)) {
    return 'Precinct Committee Member';
  }
  return null;
}

function normalizePrecinctLabel(raw: string): string | null {
  const cleaned = words(raw);
  const match = /^(?:precinct|pct\.?)\s+([0-9A-Za-z-]+(?:\s+[A-Za-z0-9-]+)?)$/iu.exec(cleaned);
  if (match?.[1]) {
    return `Precinct ${match[1]}`;
  }
  if (/^\d{1,3}[A-Z]?$/u.test(cleaned)) {
    return `Precinct ${cleaned}`;
  }
  return null;
}

/**
 * Dynamically detects the two role-column X positions (e.g. Republican second column at `x=216`,
 * Democratic second column at `x=180`) from positioned PDF headers.
 */
function detectCascadeRoleColumns(pages: readonly (readonly PositionedPdfItem[])[]): {
  readonly col1X: number;
  readonly col1Role:
    'Precinct Committeeman' | 'Precinct Committeewoman' | 'Precinct Committee Member';
  readonly col2X: number | null;
  readonly col2Role:
    'Precinct Committeeman' | 'Precinct Committeewoman' | 'Precinct Committee Member' | null;
} {
  for (const page of pages) {
    for (const row of clusterPdfRows(page)) {
      const roleItems = row
        .map((it) => ({ x: it.x, role: normalizeCascadeRole(it.str) }))
        .filter(
          (
            entry,
          ): entry is {
            x: number;
            role: 'Precinct Committeeman' | 'Precinct Committeewoman' | 'Precinct Committee Member';
          } => entry.role !== null,
        )
        .sort((a, b) => a.x - b.x);
      const first = roleItems[0];
      const second = roleItems[1];
      if (first !== undefined && second !== undefined) {
        return {
          col1X: first.x,
          col1Role: first.role,
          col2X: second.x,
          col2Role: second.role,
        };
      }
    }
  }
  return {
    col1X: 90,
    col1Role: 'Precinct Committeeman',
    col2X: 216,
    col2Role: 'Precinct Committeewoman',
  };
}

/**
 * Coordinate-aware two-column PDF parser for Cascade County, Montana primary cancellation notices.
 * - Gates on MCA 13-38-201 party selection method (`election` vs `appointment`).
 * - Requires an explicit party field on the document (rejects Yellowstone-style party-less sheets).
 * - Adapts dynamically to shifting second role-column X offset (`x=216` vs `x=180`).
 * - Preserves numeric precinct labels verbatim (including `Precinct 78`).
 */
export function parseCascadeMtCancellationPages(
  pages: readonly (readonly PositionedPdfItem[])[],
  options: ParseCascadeMtOptions,
): ParseCascadeMtResult {
  if (options.partySelectionMethod !== 'election') {
    return {
      kind: 'held',
      reason: 'party_uses_appointment_method',
      declarations: [],
      rows: [],
    };
  }

  const detectedParty = detectCascadeParty(pages);
  if (detectedParty === null) {
    // Reject sheets lacking the required party field (e.g., Yellowstone early filing sheet).
    return {
      kind: 'format',
      reason: 'missing_required_party',
      declarations: [],
      rows: [],
    };
  }
  if (options.expectedParty != null && detectedParty !== options.expectedParty) {
    return {
      kind: 'format',
      reason: 'missing_required_party',
      declarations: [],
      rows: [],
    };
  }

  const cols = detectCascadeRoleColumns(pages);
  const splitX =
    cols.col2X !== null ? Math.floor((cols.col1X + cols.col2X) / 2) : Number.POSITIVE_INFINITY;
  const precinctMaxX = Math.max(40, cols.col1X - 10);

  const declarations: CascadeMtDeclaration[] = [];
  let unread = 0;

  for (const page of pages) {
    for (const row of clusterPdfRows(page)) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (
        /^(?:cascade\s+county|notice\s+of\s+cancel|primary\s+election|precinct\s+committee|page\s+\d+|declared\s+elected|pursuant\s+to)/iu.test(
          fullLine,
        )
      ) {
        continue;
      }
      // Skip the column header row itself.
      if (row.some((it) => normalizeCascadeRole(it.str) !== null)) {
        continue;
      }

      const precinctTokens = row.filter((it) => it.x < precinctMaxX).map((it) => it.str);
      const precinctLabel = normalizePrecinctLabel(precinctTokens.join(' '));
      if (precinctLabel === null) continue;

      const col1Text = words(
        row
          .filter((it) => it.x >= precinctMaxX && it.x < splitX)
          .map((it) => it.str)
          .join(' '),
      );
      const col2Text =
        cols.col2Role !== null
          ? words(
              row
                .filter((it) => it.x >= splitX)
                .map((it) => it.str)
                .join(' '),
            )
          : '';

      const pairs: readonly (readonly [
        string,
        'Precinct Committeeman' | 'Precinct Committeewoman' | 'Precinct Committee Member',
      ])[] = [
        [col1Text, cols.col1Role],
        ...(cols.col2Role !== null ? ([[col2Text, cols.col2Role]] as const) : []),
      ];

      for (const [rawName, roleTitle] of pairs) {
        if (rawName === '' || /^(?:none|vacant|no\s+filings?|unfilled|-+|—+)$/iu.test(rawName)) {
          continue;
        }
        const holder = cleanPartyHolder(rawName);
        if (holder === null) {
          unread += 1;
          continue;
        }
        declarations.push({
          party: detectedParty,
          precinctLabel,
          roleTitle,
          holder,
          declaredOn: options.declaredOn ?? null,
          electionEvidenceOnly: true,
          sourceUrl: options.sourceUrl,
        });
      }
    }
  }

  if (declarations.length === 0) {
    return {
      kind: 'format',
      reason: 'no_declarations_parsed',
      declarations: [],
      rows: [],
    };
  }

  const partyLabel = detectedParty === 'republican' ? 'Republican' : 'Democratic';
  const rawRows: DirectoryRow[] = declarations.map((decl) =>
    directoryRow({
      directory: SOURCE_IDS[0],
      unit: {
        state: 'MT',
        kind: 'county',
        name: 'Cascade',
        county: 'Cascade County',
      },
      officeTitle: decl.roleTitle,
      bodyName: `Cascade County ${partyLabel} Central Committee`,
      seat: decl.precinctLabel,
      holder: decl.holder,
      party: detectedParty,
      selection: 'elected',
      sourceUrl: decl.sourceUrl,
      quote: [
        'Cascade County Primary Election Cancellation Notice (MCA 13-38-201 election evidence)',
        partyLabel,
        decl.precinctLabel,
        decl.roleTitle,
        decl.holder.full,
      ].join(SEP),
      readOn: options.readOn,
      asOf: decl.declaredOn,
    }),
  );

  const { rows, droppedContact } = cleanRows(rawRows);
  return {
    kind: 'ok',
    party: detectedParty,
    detectedSecondColumnX: cols.col2X,
    declarations,
    rows,
    droppedContact,
    unread,
  };
}

// ---------------------------------------------------------------------------
// 2. Colorado Special District Notices of Cancellation
// ---------------------------------------------------------------------------

/** Cross-county district normalization table (authoritative inventory county overrides publishing county). */
export const CO_CROSS_COUNTY_OVERRIDES: Readonly<Record<string, string>> = {
  'fort collins-loveland water district': 'Larimer County',
  'fort collins loveland water district': 'Larimer County',
};

export type CoCancellationHoldReason =
  'term_length_end_conflict' | 'inconsistent_vacancy_date' | 'landowner_only_electorate_hold';

export type CoCancellationEntry = {
  readonly districtIdentity: string;
  readonly county: string;
  readonly electionYear: number;
  readonly cancellationDate: string;
  readonly termTrack: string;
  readonly termYears: number | null;
  readonly termEnd: string | null;
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly holdReason: CoCancellationHoldReason | null;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type ParseCoCancellationOptions = {
  readonly sourceCounty: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly defaultCancellationDate?: string;
  readonly defaultElectionYear?: number;
};

export type ParseCoCancellationResult = {
  readonly entries: readonly CoCancellationEntry[];
  readonly rows: readonly DirectoryRow[];
  readonly vacancies: readonly DirectoryRow[];
  readonly held: readonly CoCancellationEntry[];
  readonly districts: readonly string[];
  readonly droppedContact: number;
  readonly skippedLandownerOnly: number;
};

const ENGLISH_MONTH_MAP: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const LANDOWNER_ONLY_RE =
  /\b(?:elected\s+only\s+by\s+landowners?|landowner[- ]only\s+electorate|only\s+landowners?\s+may\s+vote|restricted\s+to\s+landowners?)\b/iu;

const DISTRICT_HEADING_RE =
  /\b([A-Z][A-Za-z0-9&'.–— -]{2,80}?(?:Metropolitan|Metro|Water|Fire\s+Protection|Sanitation|Park\s+and\s+Recreation|Library|Hospital|Cemetery|Conservation)\s+District(?:\s+(?:No\.?\s*\d+|II|III|IV|V|[1-9]))?)\b/u;

function normalizeDistrictIdentity(raw: string): string {
  return words(raw.replace(/[–—]/gu, '-'))
    .replace(/\bMetro\s+District\b/gu, 'Metropolitan District')
    .replace(/\bNo\.\s*(\d+)/giu, 'No. $1')
    .trim();
}

/** Resolves a Colorado district's authoritative inventory county (handling cross-county districts like Fort Collins-Loveland Water District). */
export function resolveCoDistrictCounty(districtIdentity: string, sourceCounty: string): string {
  const key = normalizeDistrictIdentity(districtIdentity).toLowerCase().replace(/\s+/gu, ' ');
  const override = CO_CROSS_COUNTY_OVERRIDES[key];
  if (override !== undefined) return override;
  const trimmed = words(sourceCounty);
  return trimmed.toLowerCase().endsWith('county') ? trimmed : `${trimmed} County`;
}

function parseMonthDayYear(raw: string): {
  readonly iso: string | null;
  readonly valid: boolean;
  readonly rawMatched: boolean;
} {
  const text = words(raw);
  const mdy =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const month = ENGLISH_MONTH_MAP[mdy[1].toLowerCase()] ?? 0;
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { iso, valid: true, rawMatched: true };
    }
    return { iso: null, valid: false, rawMatched: true };
  }
  const isoMatch = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(text);
  if (isoMatch?.[1]) {
    const valid = validIsoDay(isoMatch[1]);
    return { iso: valid ? isoMatch[1] : null, valid, rawMatched: true };
  }
  return { iso: null, valid: true, rawMatched: false };
}

function parseMonthYear(raw: string): string | null {
  const m =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (m?.[1] && m[2]) {
    const month = ENGLISH_MONTH_MAP[m[1].toLowerCase()];
    if (month !== undefined) {
      return `${m[2]}-${String(month).padStart(2, '0')}`;
    }
  }
  return null;
}

function parseTermSpec(
  line: string,
  electionYear: number,
): {
  readonly termYears: number | null;
  readonly termEnd: string | null;
  readonly termTrack: string;
  readonly conflict: boolean;
  readonly inconsistentDate: boolean;
} {
  const yearsMatch = /\b([24])[- ]year\s+term\b/iu.exec(line);
  const termYears = yearsMatch?.[1] ? Number(yearsMatch[1]) : null;

  const fullDate = parseMonthDayYear(line);
  let termEnd: string | null = null;
  let inconsistentDate = false;
  if (fullDate.rawMatched && !fullDate.valid) {
    inconsistentDate = true;
  } else if (fullDate.iso !== null) {
    termEnd = fullDate.iso;
  } else {
    const my = parseMonthYear(line);
    if (my !== null) {
      termEnd = my;
    } else {
      const endYearMatch = /\b(?:ending|expiring|until|to)\s+(?:May\s+)?(20\d{2})\b/iu.exec(line);
      if (endYearMatch?.[1]) {
        termEnd = endYearMatch[1];
      }
    }
  }

  let conflict = false;
  if (termYears !== null && termEnd !== null) {
    const endYear = Number(termEnd.slice(0, 4));
    if (Number.isInteger(endYear) && endYear - electionYear !== termYears) {
      conflict = true;
    }
  }

  const termTrack =
    termYears !== null
      ? `${String(termYears)}-year term (${termEnd ?? 'unverified'})`
      : termEnd !== null
        ? `term ending ${termEnd}`
        : `${String(electionYear)} election term`;

  return {
    termYears,
    termEnd: conflict || inconsistentDate ? null : termEnd,
    termTrack,
    conflict,
    inconsistentDate,
  };
}

/**
 * Pure: parses one or more Colorado Special District Notices of Cancellation from plain text or
 * positioned PDF pages.
 * - Splits multi-entity host notices (e.g. Foxhill Metropolitan District No. 1 vs No. 2;
 *   Canterberry Crossing Metropolitan District vs Canterberry Crossing Metropolitan District II).
 * - Normalizes cross-county districts (Fort Collins-Loveland Water District -> Larimer County).
 * - Binds every declared-elected name and explicit vacancy line to
 *   `(districtIdentity, termTrack, cancellationDate)`.
 * - Holds contradictory term lengths/end years (Boulder Mountain `4-year term ending 2027` in
 *   2025 election -> `termEnd: null`, `holdReason: 'term_length_end_conflict'`) and inconsistent
 *   vacancy dates (Canterberry II).
 * - Enforces CR-33/DN-87 landowner-only electorate hold (never emits landowner-only seats).
 */
export function parseCoCancellationNotice(
  input: string | readonly (readonly PositionedPdfItem[])[],
  options: ParseCoCancellationOptions,
): ParseCoCancellationResult {
  const lines: string[] =
    typeof input === 'string'
      ? input
          .split(/\r?\n/u)
          .map((l) => words(l))
          .filter((l) => l !== '')
      : input.flatMap((page) =>
          clusterPdfRows(page).map((row) => words(row.map((it) => it.str).join(' '))),
        );

  const entries: CoCancellationEntry[] = [];
  let currentDistrict: string | null = null;
  let currentCancellationDate = options.defaultCancellationDate ?? options.readOn;
  let currentElectionYear =
    options.defaultElectionYear ?? Number(currentCancellationDate.slice(0, 4));
  let currentSectionLandownerOnly = false;
  let skippedLandownerOnly = 0;

  // Track the expected day-of-month per (district, termYears, endMonth) to catch inconsistent
  // vacancy dates (e.g., Canterberry II's last vacant line printing an inconsistent day).
  const peerTermDayByDistrict = new Map<string, Set<string>>();

  for (const line of lines) {
    if (LANDOWNER_ONLY_RE.test(line)) {
      currentSectionLandownerOnly = true;
      continue;
    }

    // Notice date / cancellation date header
    if (
      /\b(?:notice\s+of\s+cancellation|cancelled\s+on|dated|cancellation\s+date)\b/iu.test(line)
    ) {
      const explicitCancelClause =
        /\b(?:dated|cancelled\s+on|cancellation\s+date)\s*:?\s*(.+)$/iu.exec(line);
      const parsedDate = parseMonthDayYear(explicitCancelClause?.[1] ?? line);
      if (parsedDate.iso !== null) {
        currentCancellationDate = parsedDate.iso;
      }
      const elecYearMatch = /\bMay\s+\d{1,2},?\s+(20\d{2})\b/iu.exec(line);
      if (elecYearMatch?.[1]) {
        currentElectionYear = Number(elecYearMatch[1]);
      }
    }

    // Detect explicit district section heading (separating multi-entity hosts cleanly)
    const isHeadingLine =
      /^(?:district\s*:|notice\s+of\s+cancellation|in\s+the\s+matter\s+of)/iu.test(line) ||
      (!/\b(?:declared\s+elected|vacant|vacancy|unfilled)\b/iu.test(line) &&
        DISTRICT_HEADING_RE.test(line) &&
        line.length <= 120);

    if (isHeadingLine) {
      const distMatch = DISTRICT_HEADING_RE.exec(line);
      if (distMatch?.[1]) {
        const nextDistrict = normalizeDistrictIdentity(distMatch[1]);
        if (nextDistrict !== currentDistrict) {
          currentDistrict = nextDistrict;
          currentSectionLandownerOnly = LANDOWNER_ONLY_RE.test(line);
        }
        continue;
      }
    }

    if (currentDistrict === null) continue;

    // Explicit vacancy line (`Vacant - 4-year term ending May 2029` / `Vacancy: 2-year term ...`)
    const isVacancyLine = /\b(?:vacant|vacancy|unfilled\s+seat|open\s+seat)\b/iu.test(line);
    const declaredMatch =
      /^(?:declared\s+elected\s*[:–—-]\s*|director\s*[:–—-]\s*|•\s*|-\s*)?([A-Z][A-Za-z.'’ -]{2,60}?)\s*(?:[–—-]|,|\s+\()\s*(?:declared\s+elected\s*,?\s*)?((?:[24][- ]year\s+term|term\s+ending|ending|expiring|until).*)$/iu.exec(
        line,
      );

    if (!isVacancyLine && declaredMatch === null) continue;

    if (currentSectionLandownerOnly) {
      skippedLandownerOnly += 1;
      continue;
    }

    const county = resolveCoDistrictCounty(currentDistrict, options.sourceCounty);
    const term = parseTermSpec(line, currentElectionYear);

    if (isVacancyLine) {
      let holdReason: CoCancellationHoldReason | null = null;
      if (term.conflict) holdReason = 'term_length_end_conflict';
      else if (term.inconsistentDate) holdReason = 'inconsistent_vacancy_date';

      // Also check peer full-date consistency for same district + termYears + YYYY-MM.
      if (
        holdReason === null &&
        term.termEnd !== null &&
        /^\d{4}-\d{2}-\d{2}$/u.test(term.termEnd)
      ) {
        const peerKey = `${currentDistrict}|${String(term.termYears ?? '')}|${term.termEnd.slice(0, 7)}`;
        const peers = peerTermDayByDistrict.get(peerKey);
        if (peers !== undefined && peers.size > 0 && !peers.has(term.termEnd)) {
          holdReason = 'inconsistent_vacancy_date';
        }
      }

      entries.push({
        districtIdentity: currentDistrict,
        county,
        electionYear: currentElectionYear,
        cancellationDate: currentCancellationDate,
        termTrack: term.termTrack,
        termYears: term.termYears,
        termEnd: holdReason === null ? term.termEnd : null,
        holder: null,
        vacant: true,
        holdReason,
        sourceUrl: options.sourceUrl,
        quote: [currentDistrict, `Cancelled ${currentCancellationDate}`, line].join(SEP),
      });
      continue;
    }

    if (declaredMatch?.[1]) {
      const candidateRaw = words(declaredMatch[1]);
      const holder = holderName(candidateRaw);
      if (holder === null) continue;

      if (
        !term.conflict &&
        !term.inconsistentDate &&
        term.termEnd !== null &&
        /^\d{4}-\d{2}-\d{2}$/u.test(term.termEnd)
      ) {
        const peerKey = `${currentDistrict}|${String(term.termYears ?? '')}|${term.termEnd.slice(0, 7)}`;
        const peers = peerTermDayByDistrict.get(peerKey) ?? new Set<string>();
        peers.add(term.termEnd);
        peerTermDayByDistrict.set(peerKey, peers);
      }

      const holdReason: CoCancellationHoldReason | null = term.conflict
        ? 'term_length_end_conflict'
        : term.inconsistentDate
          ? 'inconsistent_vacancy_date'
          : null;

      entries.push({
        districtIdentity: currentDistrict,
        county,
        electionYear: currentElectionYear,
        cancellationDate: currentCancellationDate,
        termTrack: term.termTrack,
        termYears: term.termYears,
        termEnd: holdReason === null ? term.termEnd : null,
        holder,
        vacant: false,
        holdReason,
        sourceUrl: options.sourceUrl,
        quote: [currentDistrict, `Cancelled ${currentCancellationDate}`, line].join(SEP),
      });
    }
  }

  const held = entries.filter((e) => e.holdReason !== null);
  const publishable = entries.filter((e) => e.holdReason === null);

  const rawRows: DirectoryRow[] = publishable.map((entry) =>
    directoryRow({
      directory: SOURCE_IDS[1],
      unit: {
        state: 'CO',
        kind: 'special_district',
        name: entry.districtIdentity,
        county: entry.county,
      },
      officeTitle: 'Director',
      bodyName: `${entry.districtIdentity} Board of Directors`,
      seat: entry.termTrack,
      holder: entry.holder,
      selection: 'elected',
      termYears: entry.termYears,
      termEnd: entry.termEnd,
      sourceUrl: entry.sourceUrl,
      quote: entry.quote,
      readOn: options.readOn,
      asOf: entry.cancellationDate,
      ...(entry.vacant ? { vacant: true } : {}),
    }),
  );

  const { rows, droppedContact } = cleanRows(rawRows);
  const districts = [...new Set(entries.map((e) => e.districtIdentity))];

  return {
    entries,
    rows,
    vacancies: rows.filter((r) => r.vacant === true),
    held,
    districts,
    droppedContact,
    skippedLandownerOnly,
  };
}

// ---------------------------------------------------------------------------
// 3. Post-Cancellation Reconciliation (Cancellation Never Renews Forever)
// ---------------------------------------------------------------------------

export type PostCancellationEvidenceKind =
  'roster' | 'appointment' | 'oath' | 'resignation' | 'vacancy';

export type PostCancellationEvidence = {
  readonly kind: PostCancellationEvidenceKind;
  readonly effectiveDate: string;
  readonly districtIdentity: string;
  readonly seatKey: string;
  readonly holder: HolderName | null;
  readonly sourceUrl: string;
};

export type ReconciledCancellationSeat = {
  readonly districtIdentity: string;
  readonly seatKey: string;
  readonly effectiveSource: 'cancellation' | PostCancellationEvidenceKind;
  readonly effectiveDate: string;
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly supersededCancellationDate: string | null;
};

/**
 * Reconciles cancellation-snapshot rows against later direct roster, appointment, oath, or
 * resignation evidence. A cancellation notice is a point-in-time snapshot and NEVER renews
 * service forever: any later direct evidence (`effectiveDate > cancellationDate`) for the same
 * `(districtIdentity, seatKey)` supersedes the cancellation record.
 */
export function reconcileCancellationWithRoster(
  cancellationRows: readonly DirectoryRow[],
  laterEvidence: readonly PostCancellationEvidence[],
): {
  readonly activeFromCancellation: readonly ReconciledCancellationSeat[];
  readonly supersededByLaterEvidence: readonly ReconciledCancellationSeat[];
  readonly effectiveSeats: readonly ReconciledCancellationSeat[];
} {
  const keyOf = (district: string, seat: string | null): string =>
    `${normalizeDistrictIdentity(district).toLowerCase()}|${words(seat ?? '').toLowerCase()}`;

  const latestBySeat = new Map<string, PostCancellationEvidence>();
  for (const ev of laterEvidence) {
    const k = keyOf(ev.districtIdentity, ev.seatKey);
    const prev = latestBySeat.get(k);
    if (prev === undefined || ev.effectiveDate > prev.effectiveDate) {
      latestBySeat.set(k, ev);
    }
  }

  const activeFromCancellation: ReconciledCancellationSeat[] = [];
  const supersededByLaterEvidence: ReconciledCancellationSeat[] = [];
  const seenKeys = new Set<string>();

  for (const row of cancellationRows) {
    const cancellationDate = row.asOf ?? row.readOn;
    const seatKey = row.seat ?? row.officeTitle ?? '';
    const k = keyOf(row.unit.name, seatKey);
    seenKeys.add(k);

    const later = latestBySeat.get(k);
    if (later !== undefined && later.effectiveDate > cancellationDate) {
      const vacant =
        later.kind === 'resignation' || later.kind === 'vacancy' || later.holder === null;
      supersededByLaterEvidence.push({
        districtIdentity: row.unit.name,
        seatKey,
        effectiveSource: later.kind,
        effectiveDate: later.effectiveDate,
        holder: vacant ? null : later.holder,
        vacant,
        supersededCancellationDate: cancellationDate,
      });
    } else {
      activeFromCancellation.push({
        districtIdentity: row.unit.name,
        seatKey,
        effectiveSource: 'cancellation',
        effectiveDate: cancellationDate,
        holder: row.holder,
        vacant: row.vacant === true || row.holder === null,
        supersededCancellationDate: null,
      });
    }
  }

  // Include later evidence for seats not present in the cancellation notice (e.g., post-cancellation appointment).
  for (const [k, ev] of latestBySeat.entries()) {
    if (seenKeys.has(k)) continue;
    const vacant = ev.kind === 'resignation' || ev.kind === 'vacancy' || ev.holder === null;
    supersededByLaterEvidence.push({
      districtIdentity: ev.districtIdentity,
      seatKey: ev.seatKey,
      effectiveSource: ev.kind,
      effectiveDate: ev.effectiveDate,
      holder: vacant ? null : ev.holder,
      vacant,
      supersededCancellationDate: null,
    });
  }

  return {
    activeFromCancellation,
    supersededByLaterEvidence,
    effectiveSeats: [...activeFromCancellation, ...supersededByLaterEvidence],
  };
}

// ---------------------------------------------------------------------------
// 4. Live Readers (`readMtCascadeCancellations`, `readCoElectionCancellations`)
// ---------------------------------------------------------------------------

export async function readMtCascadeCancellations(
  ctx: RunContext,
  deps: {
    readonly pdfItems?: PdfItemsReader;
    readonly partySelectionMethods?: Readonly<{
      readonly republican?: MtPartySelectionMethod;
      readonly democratic?: MtPartySelectionMethod;
    }>;
  } = {},
): Promise<DirectoryRead> {
  const sources: readonly {
    readonly party: 'republican' | 'democratic';
    readonly url: string;
    readonly method: MtPartySelectionMethod;
  }[] = [
    {
      party: 'republican',
      url: MT_CASCADE_REPUBLICAN_URL,
      method: deps.partySelectionMethods?.republican ?? 'election',
    },
    {
      party: 'democratic',
      url: MT_CASCADE_DEMOCRATIC_URL,
      method: deps.partySelectionMethods?.democratic ?? 'election',
    },
  ];

  const allRows: DirectoryRow[] = [];
  let docs = 0;
  let droppedContact = 0;
  let unread = 0;
  const refused: string[] = [];
  const failed: string[] = [];

  for (const entry of sources) {
    if (entry.method !== 'election') continue;
    const fetched = await fetchBody(ctx, entry.url, {
      class: 'adapter',
      state: 'MT',
      maxBytes: MAX_PDF_BYTES,
    });
    if (fetched.kind !== 'ok') {
      if (fetched.kind === 'refused') refused.push(entry.url);
      else failed.push(entry.url);
      continue;
    }
    docs += 1;
    let pages: readonly (readonly PdfItem[])[];
    try {
      pages = await (deps.pdfItems ?? pdfItems)(Buffer.from(fetched.bytes));
    } catch {
      failed.push(entry.url);
      continue;
    }
    const parsed = parseCascadeMtCancellationPages(pages, {
      partySelectionMethod: entry.method,
      readOn: ctx.today,
      sourceUrl: entry.url,
      expectedParty: entry.party,
    });
    if (parsed.kind === 'ok') {
      allRows.push(...parsed.rows);
      droppedContact += parsed.droppedContact;
      unread += parsed.unread;
    } else if (parsed.kind === 'format') {
      failed.push(entry.url);
    }
  }

  if (allRows.length === 0) {
    const firstRefused = refused[0];
    if (firstRefused !== undefined && failed.length === 0) {
      return { kind: 'refused', directory: SOURCE_IDS[0], url: firstRefused, status: 403 };
    }
    return { kind: 'format', directory: SOURCE_IDS[0], url: MT_CASCADE_REPUBLICAN_URL };
  }

  const kept = allRows.filter((row) => !rowCarriesContact(row));
  return {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows: kept,
    counts: countsOf(kept, docs, droppedContact + (allRows.length - kept.length), unread),
    refused,
    failed,
    unreadLines: [],
  };
}

export async function readCoElectionCancellations(
  ctx: RunContext,
  deps: {
    readonly noticeUrl?: string;
    readonly sourceCounty?: string;
    readonly pdfItems?: PdfItemsReader;
  } = {},
): Promise<DirectoryRead> {
  const url = deps.noticeUrl ?? CO_DOUGLAS_PUBLIC_NOTICES_URL;
  const sourceCounty = deps.sourceCounty ?? 'Douglas County';
  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    state: 'CO',
    maxBytes: url.toLowerCase().endsWith('.pdf') ? MAX_PDF_BYTES : MAX_HTML_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(SOURCE_IDS[1], fetched);

  let parsed: ParseCoCancellationResult;
  if (
    url.toLowerCase().endsWith('.pdf') ||
    (fetched.contentType ?? '').toLowerCase().includes('pdf')
  ) {
    let pages: readonly (readonly PdfItem[])[];
    try {
      pages = await (deps.pdfItems ?? pdfItems)(Buffer.from(fetched.bytes));
    } catch {
      return { kind: 'format', directory: SOURCE_IDS[1], url };
    }
    parsed = parseCoCancellationNotice(pages, {
      sourceCounty,
      sourceUrl: url,
      readOn: ctx.today,
    });
  } else {
    const text = new TextDecoder('utf-8').decode(fetched.bytes);
    parsed = parseCoCancellationNotice(text, {
      sourceCounty,
      sourceUrl: url,
      readOn: ctx.today,
    });
  }

  if (parsed.rows.length === 0) {
    return { kind: 'format', directory: SOURCE_IDS[1], url };
  }

  return {
    kind: 'ok',
    directory: SOURCE_IDS[1],
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.held.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
