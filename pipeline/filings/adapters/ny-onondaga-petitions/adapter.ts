// Onondaga County, New York Board of Elections petition & objection filings adapter
// (`ny-onondaga-petitions`): discovers current designating, ultimate/final, valid-petition, and
// objection PDF reports dynamically from the Onondaga filings hub (`onondaga.gov/elections/filings/`),
// parses positioned PDF coordinates across page breaks (carrying active petition IDs, pending
// candidates, cross-page offices, and pre-break dates whose labels appear after the break),
// separates civic filings from judicial convention delegates and party committee seats, reads
// party codes strictly in their dedicated column, preserves independent event states (`Decl`,
// `Sub`, `Acc`, `petitionDisposition`, `candidateStatus`, `objectionDisposition`), nulls out
// SQL 1753 placeholder authorization dates, strips trailing signature-requirement counts from
// office titles, and joins multi-edition valid-petition + objection reports without ever
// transferring petition/objection disposition onto candidate status.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import type { PositionedPdfItem } from '../../../lib/pdf-columns.ts';
import { pdfItems } from '../../../sources/state-local-rosters/va.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const NY_ONONDAGA_SOURCE_ID = 'ny-onondaga-petitions';
export const NY_ONONDAGA_STATE = 'NY';
export const NY_ONONDAGA_HUB_URL = 'https://onondaga.gov/elections/filings/';

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 20_000_000;

export type OnondagaReportKind = 'designating' | 'ultimate' | 'valid_petition' | 'objection';

export type OnondagaDiscoveredLink = {
  readonly kind: OnondagaReportKind;
  readonly url: string;
  readonly label: string;
};

export type OnondagaHubLinks = {
  readonly designatingReport: string | null;
  readonly ultimateReport: string | null;
  readonly validPetitionReport: string | null;
  readonly objectionReport: string | null;
  readonly allLinks: readonly OnondagaDiscoveredLink[];
};

export type OnondagaRecordCategory =
  'civic' | 'judicial_delegate' | 'state_committee' | 'party_committee';

export type OnondagaPetitionDisposition = 'valid' | 'invalid' | 'unknown';
export type OnondagaCandidateStatus = 'valid' | 'invalid' | 'blank' | 'unknown';
export type OnondagaObjectionDisposition = 'not_sustained' | 'sustained' | 'pending' | null;

export type OnondagaColumnBands = {
  readonly petitionPartyMinX: number;
  readonly petitionPartyMaxX: number;
  readonly candidatePartyMinX: number;
  readonly candidatePartyMaxX: number;
  readonly statusMinX: number;
};

export const DEFAULT_ONONDAGA_COLUMN_BANDS: OnondagaColumnBands = {
  petitionPartyMinX: 115,
  petitionPartyMaxX: 175,
  candidatePartyMinX: 315,
  candidatePartyMaxX: 375,
  statusMinX: 380,
};

/** Enrolled NY party codes recognized in the dedicated party column (including `BLK` = Blank). */
export const NY_ENROLLED_PARTY_CODES: ReadonlySet<string> = new Set([
  'DEM',
  'REP',
  'CON',
  'WOR',
  'BLK',
]);

/** One parsed petition-line observation from an Onondaga Board of Elections PDF report. */
export type OnondagaPetitionRow = {
  readonly county: string;
  readonly cycle: number;
  readonly edition: string;
  readonly petitionId: string;
  readonly line: number;
  readonly category: OnondagaRecordCategory;
  readonly officeText: string;
  readonly signaturesRequired: number | null;
  readonly candidateName: string | null;
  readonly petitionPartyCode: string | null;
  readonly candidatePartyCode: string | null;
  readonly isIndependentBallotLine: boolean;
  readonly filedAt: string | null;
  readonly declined: boolean;
  readonly substituted: boolean;
  readonly accepted: boolean;
  readonly acceptanceDates: readonly string[];
  readonly authorizationDate: string | null;
  readonly petitionDisposition: OnondagaPetitionDisposition;
  readonly candidateStatus: OnondagaCandidateStatus;
  readonly objectionDisposition: OnondagaObjectionDisposition;
  readonly reviewReasons: readonly string[];
  readonly sourceUrl: string;
};

/** One valid-petition report row (petition-level fact without a safe candidate-name column). */
export type OnondagaValidPetitionFact = {
  readonly county: string;
  readonly cycle: number;
  readonly petitionId: string;
  readonly line: number;
  readonly officeText: string;
  readonly signaturesRequired: number | null;
  readonly petitionPartyCode: string | null;
  readonly petitionDisposition: OnondagaPetitionDisposition;
  readonly sourceUrl: string;
};

/** One objection-report candidate line row. */
export type OnondagaObjectionRow = {
  readonly county: string;
  readonly cycle: number;
  readonly petitionId: string;
  readonly line: number;
  readonly category: OnondagaRecordCategory;
  readonly officeText: string;
  readonly candidateName: string | null;
  readonly petitionPartyCode: string | null;
  readonly candidatePartyCode: string | null;
  readonly candidateStatus: OnondagaCandidateStatus;
  readonly objectionDisposition: OnondagaObjectionDisposition;
  readonly declined?: boolean;
  readonly substituted?: boolean;
  readonly accepted?: boolean;
  readonly sourceUrl: string;
};

export type ReducedOnondagaRow = {
  readonly joinKey: string;
  readonly county: string;
  readonly cycle: number;
  readonly petitionId: string;
  readonly line: number;
  readonly category: OnondagaRecordCategory;
  readonly officeText: string;
  readonly signaturesRequired: number | null;
  readonly candidateName: string | null;
  readonly petitionPartyCode: string | null;
  readonly candidatePartyCode: string | null;
  readonly isIndependentBallotLine: boolean;
  readonly petitionDisposition: OnondagaPetitionDisposition;
  readonly candidateStatus: OnondagaCandidateStatus;
  readonly objectionDisposition: OnondagaObjectionDisposition;
  readonly declined: boolean;
  readonly substituted: boolean;
  readonly accepted: boolean;
  readonly matchedValidPetition: boolean;
  readonly sourceUrl: string;
};

export type ReduceOnondagaResult = {
  readonly joined: readonly ReducedOnondagaRow[];
  readonly unmatchedObjections: readonly ReducedOnondagaRow[];
  readonly unmatchedValidPetitions: readonly OnondagaValidPetitionFact[];
  readonly retainedEarlierEditions: readonly OnondagaPetitionRow[];
};

type SanitizedOnondagaSnapshot = {
  readonly version: 1;
  readonly cycle: number;
  readonly electionDate: string;
  readonly rows: readonly OnondagaPetitionRow[];
};

const PETITION_ID_RE = /\b(\d{2}-\d{5,7})\b/u;
const NON_CANDIDATE_ROLE_RE =
  /^(?:contact|objector|general\s+objector|specific\s+objector|signer|filing\s+rep(?:resentative)?|representative|witness|attorney|committee\s+to\s+fill\s+vacancies)\b[:\s-]*/iu;
const ISO_OR_US_DATE_RE = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/gu;
const PARTY_CODE_TOKEN_RE = /^[A-Z]{2,5}$/u;
const TRAILING_SIG_REQ_RE = /^(.+?)\s+(\d{2,5})$/u;
const DISTRICT_OR_WARD_SUFFIX_RE =
  /\b(?:district|dist\.?|ward|ed|e\.d\.?|seat|dept\.?|part|division|council|legislator|legislative)\s+\d+$/iu;

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function isOnondagaHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'onondaga.gov' || lower.endsWith('.onondaga.gov');
}

/**
 * Discovers designating, ultimate/final, valid-petition, and objection report PDFs from the
 * Onondaga County Board of Elections filings hub HTML without hard-coding cycle URLs.
 */
export function discoverOnondagaPetitionLinks(
  html: string,
  baseUrl: string = NY_ONONDAGA_HUB_URL,
): OnondagaHubLinks {
  const $ = load(html);
  const allLinks: OnondagaDiscoveredLink[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, element) => {
    const href = clean($(element).attr('href'));
    if (href === '') return;
    let parsed: URL;
    try {
      parsed = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' || !isOnondagaHost(parsed.hostname)) return;
    if (!/\.pdf$/iu.test(parsed.pathname)) return;

    const url = parsed.toString();
    if (seen.has(url)) return;
    seen.add(url);

    const label = clean($(element).text());
    const combined = `${decodeURIComponent(parsed.pathname)} ${label}`.toLowerCase();

    let kind: OnondagaReportKind | null = null;
    if (combined.includes('objection')) {
      kind = 'objection';
    } else if (combined.includes('ultimate') || combined.includes('final petition')) {
      kind = 'ultimate';
    } else if (combined.includes('designating')) {
      kind = 'designating';
    } else if (
      combined.includes('valid petition') ||
      combined.includes('valid-petition') ||
      combined.includes('filing')
    ) {
      kind = 'valid_petition';
    }

    if (kind !== null) {
      allLinks.push({ kind, url, label });
    }
  });

  const pick = (kind: OnondagaReportKind): string | null =>
    allLinks.find((link) => link.kind === kind)?.url ?? null;

  return {
    designatingReport: pick('designating'),
    ultimateReport: pick('ultimate'),
    validPetitionReport: pick('valid_petition'),
    objectionReport: pick('objection'),
    allLinks,
  };
}

/**
 * Parses a date string into ISO `YYYY-MM-DD`, flagging SQL 1753 placeholder dates
 * (`1753-01-01`, `01/01/1753`) as invalid placeholder dates.
 */
export function parseOnondagaDate(raw: string): {
  readonly iso: string | null;
  readonly isPlaceholder1753: boolean;
} {
  const text = clean(raw);
  if (text === '') return { iso: null, isPlaceholder1753: false };

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/u.exec(text);
  if (isoMatch !== null) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const usMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(text);
    if (usMatch === null) return { iso: null, isPlaceholder1753: false };
    month = Number(usMatch[1]);
    day = Number(usMatch[2]);
    year = Number(usMatch[3]);
  }

  if (year === 1753) {
    return { iso: null, isPlaceholder1753: true };
  }

  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return { iso: null, isPlaceholder1753: false };
  }
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { iso: IsoDateSchema.safeParse(iso).success ? iso : null, isPlaceholder1753: false };
}

/**
 * Strips a trailing signature-requirement numeral from an office description (e.g.,
 * `"Town Justice 103"` -> `{ officeText: "Town Justice", signaturesRequired: 103 }`), while
 * preserving legitimate numbered district/ward titles (`"County Legislator District 12"`).
 */
export function stripTrailingSignatureCount(rawOffice: string): {
  readonly officeText: string;
  readonly signaturesRequired: number | null;
} {
  const cleaned = clean(rawOffice);
  if (cleaned === '') return { officeText: '', signaturesRequired: null };
  if (DISTRICT_OR_WARD_SUFFIX_RE.test(cleaned)) {
    return { officeText: cleaned, signaturesRequired: null };
  }
  const match = TRAILING_SIG_REQ_RE.exec(cleaned);
  if (match?.[1] && match[2]) {
    const count = Number(match[2]);
    if (Number.isInteger(count) && count >= 10) {
      return { officeText: clean(match[1]), signaturesRequired: count };
    }
  }
  return { officeText: cleaned, signaturesRequired: null };
}

/** Classifies an Onondaga office title into civic, judicial delegate, state committee, or local party committee. */
export function classifyOnondagaCategory(officeText: string): OnondagaRecordCategory {
  const lower = clean(officeText).toLowerCase();
  if (
    /\bjudicial\b/u.test(lower) &&
    (/\bdelegate\b/u.test(lower) || /\bconvention\b/u.test(lower))
  ) {
    return 'judicial_delegate';
  }
  if (/\bstate\s+committee\b/u.test(lower)) {
    return 'state_committee';
  }
  if (
    /\b(?:county|town|ward|republican|democratic|conservative|working\s+families)\s+committee\b/u.test(
      lower,
    ) ||
    /\bcommittee\s+(?:member|ed|district)\b/u.test(lower)
  ) {
    return 'party_committee';
  }
  return 'civic';
}

function isIndependentBallotLineCode(code: string | null): boolean {
  if (code === null || code === '') return false;
  return !NY_ENROLLED_PARTY_CODES.has(code.toUpperCase());
}

type VisualRow = {
  readonly y: number;
  readonly items: readonly PositionedPdfItem[];
  readonly text: string;
};

function groupPageRows(items: readonly PositionedPdfItem[], yTolerance = 3): VisualRow[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const buckets: { y: number; items: PositionedPdfItem[] }[] = [];
  for (const item of sorted) {
    const str = clean(item.str);
    if (str === '') continue;
    const match = buckets.find((b) => Math.abs(b.y - item.y) <= yTolerance);
    if (match === undefined) {
      buckets.push({ y: item.y, items: [{ ...item, str }] });
    } else {
      match.items.push({ ...item, str });
    }
  }
  return buckets.map((bucket) => {
    const ordered = [...bucket.items].sort((a, b) => a.x - b.x);
    return {
      y: bucket.y,
      items: ordered,
      text: clean(ordered.map((it) => it.str).join(' ')),
    };
  });
}

function readPartyInBand(
  items: readonly PositionedPdfItem[],
  minX: number,
  maxX: number,
): string | null {
  const tokens = items
    .filter((it) => it.x >= minX && it.x <= maxX)
    .map((it) => clean(it.str).toUpperCase())
    .filter((tok) => PARTY_CODE_TOKEN_RE.test(tok));
  return tokens[0] ?? null;
}

function extractDates(text: string): {
  readonly dates: string[];
  readonly hasPlaceholder1753: boolean;
} {
  const dates: string[] = [];
  let hasPlaceholder1753 = false;
  for (const match of text.matchAll(ISO_OR_US_DATE_RE)) {
    const raw = match[1];
    if (!raw) continue;
    const parsed = parseOnondagaDate(raw);
    if (parsed.isPlaceholder1753) {
      hasPlaceholder1753 = true;
    } else if (parsed.iso !== null) {
      dates.push(parsed.iso);
    }
  }
  return { dates, hasPlaceholder1753 };
}

function isPageFurniture(text: string): boolean {
  return /^(?:page\s+\d+(?:\s+of\s+\d+)?|onondaga\s+county\s+board\s+of\s+elections|designating\s+petitions?\s+report|ultimate\s+petition\s+report|objection\s+report|petition\s+standard\s+report|user\s+id\s*:|selection\s+criteria\s*:|order\s+by\s*:|only\s+non-committee\s+offices|disposition\s*:|petition\s+party,\s*disposition|petition\s+#\s+party\s+office|petition\s+id\s+petition\s+(?:name|party))/iu.test(
    text,
  );
}

type TabularObjectionColumns = {
  readonly candMinX: number;
  readonly objMinX: number;
  readonly statusMinX: number;
  readonly officeTypeMinX: number;
  readonly officeDescMinX: number;
  readonly sigMinX: number;
};

function detectTabularObjectionHeader(row: VisualRow): TabularObjectionColumns | null {
  if (
    !/\bpetition\s+id\b/iu.test(row.text) ||
    !/\bcandidate\s+name\b/iu.test(row.text) ||
    !/\bobjector\s+name\b/iu.test(row.text)
  ) {
    return null;
  }
  const findX = (re: RegExp, fallback: number): number => {
    const hit = row.items.find((it) => re.test(it.str));
    return hit !== undefined ? hit.x - 5 : fallback;
  };
  const candMinX = findX(/\bcandidate\s+name\b/iu, 137);
  const objMinX = findX(/\bobjector\s+name\b/iu, 189);
  const statusMinX = findX(/\bcandidate\s+status\b/iu, 241);
  const officeTypeMinX = findX(/\boffice\s+type\b/iu, 292);
  const sigMinX = findX(/\bsignatures?\s+req/iu, 395);
  const officeDescItem = row.items.find((it) => /\boffice\s+description\b/iu.test(it.str));
  const officeDescMinX =
    officeDescItem !== undefined && officeDescItem.x > officeTypeMinX + 10
      ? officeDescItem.x - 5
      : Math.round((officeTypeMinX + sigMinX) / 2);
  return { candMinX, objMinX, statusMinX, officeTypeMinX, officeDescMinX, sigMinX };
}

function isStandardPetitionSummaryHeader(row: VisualRow): boolean {
  return (
    /\bpetition\s+id\b/iu.test(row.text) &&
    /\bpetition\s+name\b/iu.test(row.text) &&
    /\bdisposition\b/iu.test(row.text) &&
    !/\bcandidate\s+name\b/iu.test(row.text)
  );
}

export type ParseOnondagaPdfOptions = {
  readonly county?: string;
  readonly cycle?: number;
  readonly edition?: string;
  readonly sourceUrl?: string;
  readonly columns?: Partial<OnondagaColumnBands>;
};

export type ParseOnondagaPdfResult = {
  readonly rows: readonly OnondagaPetitionRow[];
  readonly civic: readonly OnondagaPetitionRow[];
  readonly judicialDelegates: readonly OnondagaPetitionRow[];
  readonly stateCommittee: readonly OnondagaPetitionRow[];
  readonly partyCommittee: readonly OnondagaPetitionRow[];
  readonly excludedNonCandidateLines: number;
};

/**
 * Coordinate-aware parser for Onondaga County Board of Elections petition PDF pages.
 * Carries active `petitionId`, `officeText`, pending candidate, and pre-break acceptance/filing
 * dates across page breaks; reads party codes strictly in their dedicated X column bands;
 * separates civic, judicial delegate, and party/state committee rows; nulls out 1753 placeholder
 * authorization dates; and excludes contacts, objectors, signers, and filing representatives.
 */
export function parseOnondagaPetitionPdfPages(
  pages: readonly (readonly PositionedPdfItem[])[],
  options: ParseOnondagaPdfOptions = {},
): ParseOnondagaPdfResult {
  const county = options.county ?? 'Onondaga';
  const cycle = options.cycle ?? 2026;
  const edition = options.edition ?? 'current';
  const sourceUrl = options.sourceUrl ?? NY_ONONDAGA_HUB_URL;
  const bands: OnondagaColumnBands = {
    ...DEFAULT_ONONDAGA_COLUMN_BANDS,
    ...options.columns,
  };

  type MutableRow = {
    county: string;
    cycle: number;
    edition: string;
    petitionId: string;
    line: number;
    officeText: string;
    signaturesRequired: number | null;
    candidateName: string | null;
    petitionPartyCode: string | null;
    candidatePartyCode: string | null;
    filedAt: string | null;
    declined: boolean;
    substituted: boolean;
    accepted: boolean;
    acceptanceDates: string[];
    authorizationDate: string | null;
    petitionDisposition: OnondagaPetitionDisposition;
    candidateStatus: OnondagaCandidateStatus;
    objectionDisposition: OnondagaObjectionDisposition;
    reviewReasons: Set<string>;
    sourceUrl: string;
  };

  const finalized: MutableRow[] = [];
  let activePetitionId: string | null = null;
  let activePetitionParty: string | null = null;
  let activePetitionDisposition: OnondagaPetitionDisposition = 'unknown';
  let activePetitionFiledAt: string | null = null;
  let activeOfficeText = '';
  let activeSignaturesRequired: number | null = null;
  let lineCounter = 0;
  let pendingCandidate: MutableRow | null = null;
  let preBreakDates: string[] = [];
  let preBreakTimestamp: string | null = null;
  let excludedNonCandidateLines = 0;

  // Detect live Onondaga single-row tabular reports before running the multi-line petition parser:
  // 1. "Petition Standard Report" (valid-petition summary with coded Petition Name slugs and no
  //    candidate full-name column) -> return empty candidate rows without emitting page furniture.
  // 2. Tabular "Objection Report" (Petition ID | Candidate Name | Objector Name | Candidate Status
  //    | Office Type | Office Description | Signatures Req. | Dates/Rulings on each single row).
  const groupedPages = pages.map((page) => groupPageRows(page));
  let tabularObjectionCols: TabularObjectionColumns | null = null;
  let isStandardSummaryReport = false;
  for (const pageRows of groupedPages) {
    for (const row of pageRows) {
      const detected = detectTabularObjectionHeader(row);
      if (detected !== null) {
        tabularObjectionCols = detected;
        break;
      }
      if (isStandardPetitionSummaryHeader(row)) {
        isStandardSummaryReport = true;
      }
    }
    if (tabularObjectionCols !== null) break;
  }

  if (isStandardSummaryReport && tabularObjectionCols === null) {
    return {
      rows: [],
      civic: [],
      judicialDelegates: [],
      stateCommittee: [],
      partyCommittee: [],
      excludedNonCandidateLines: 0,
    };
  }

  if (tabularObjectionCols !== null) {
    const cols = tabularObjectionCols;
    const knownObjectors = new Set<string>();
    for (const pageRows of groupedPages) {
      for (const row of pageRows) {
        if (isPageFurniture(row.text)) continue;
        const objText = clean(
          row.items
            .filter((it) => it.x >= cols.objMinX && it.x < cols.statusMinX)
            .map((it) => it.str)
            .join(' '),
        ).replace(/\s+(?:VALID|INVALID|BLANK)$/iu, '');
        if (objText !== '' && objText.split(/\s+/u).length >= 2) {
          knownObjectors.add(objText.toUpperCase());
        }
      }
    }
    const sortedObjectors = [...knownObjectors].sort((a, b) => b.length - a.length);
    const petitionLineCounts = new Map<string, number>();
    const tabularRows: OnondagaPetitionRow[] = [];

    for (const pageRows of groupedPages) {
      for (const row of pageRows) {
        if (isPageFurniture(row.text)) continue;
        const leftText = clean(
          row.items
            .filter((it) => it.x < cols.candMinX)
            .map((it) => it.str)
            .join(' '),
        );
        const petMatch = PETITION_ID_RE.exec(leftText);
        if (petMatch?.[1] === undefined) continue;
        const petitionId = petMatch[1];
        const partyAfterPet = clean(leftText.slice(petMatch.index + petMatch[0].length))
          .split(/\s+/u)[0]
          ?.toUpperCase();
        const petitionPartyCode =
          partyAfterPet !== undefined && /^[A-Z0-9]{2,5}$/u.test(partyAfterPet)
            ? partyAfterPet
            : null;

        let candidateName = clean(
          row.items
            .filter((it) => it.x >= cols.candMinX && it.x < cols.objMinX)
            .map((it) => it.str)
            .join(' '),
        );
        const objectorCell = clean(
          row.items
            .filter((it) => it.x >= cols.objMinX && it.x < cols.statusMinX)
            .map((it) => it.str)
            .join(' '),
        );
        // When PDF layout merges Candidate + Objector into one span, strip the known objector tail.
        if (objectorCell === '' && candidateName !== '') {
          const upperCand = candidateName.toUpperCase();
          for (const objName of sortedObjectors) {
            if (upperCand.endsWith(` ${objName}`) && upperCand.length > objName.length + 3) {
              candidateName = clean(candidateName.slice(0, candidateName.length - objName.length));
              break;
            }
          }
        }
        if (candidateName === '' || looksPersonal(candidateName)) continue;

        const statusCell = clean(
          row.items
            .filter((it) => it.x >= cols.statusMinX && it.x < cols.officeTypeMinX)
            .map((it) => it.str)
            .join(' '),
        );
        const statusCombined = `${statusCell} ${objectorCell}`.toUpperCase();
        const candidateStatus: OnondagaCandidateStatus = /\bINVALID\b/u.test(statusCombined)
          ? 'invalid'
          : /\bVALID\b/u.test(statusCombined)
            ? 'valid'
            : /\bBLANK\b/u.test(statusCombined)
              ? 'blank'
              : 'unknown';

        const officeTypeText = clean(
          row.items
            .filter((it) => it.x >= cols.officeTypeMinX && it.x < cols.officeDescMinX)
            .map((it) => it.str)
            .join(' '),
        );
        const officeDescText = clean(
          row.items
            .filter((it) => it.x >= cols.officeDescMinX && it.x < cols.sigMinX)
            .map((it) => it.str)
            .join(' '),
        );
        const rawOffice = officeDescText !== '' ? officeDescText : officeTypeText;
        const stripped = stripTrailingSignatureCount(rawOffice);
        const sigCell = clean(
          row.items
            .filter((it) => it.x >= cols.sigMinX && it.x < cols.sigMinX + 55)
            .map((it) => it.str)
            .join(' '),
        );
        const sigMatch = /^(\d{1,5})\b/u.exec(sigCell);
        const signaturesRequired =
          stripped.signaturesRequired ?? (sigMatch?.[1] !== undefined ? Number(sigMatch[1]) : null);

        const rightText = clean(
          row.items
            .filter((it) => it.x >= cols.sigMinX)
            .map((it) => it.str)
            .join(' '),
        );
        const { dates } = extractDates(rightText);
        const objectionDisposition: OnondagaObjectionDisposition = /\bNOT\s+SUSTAINED\b/iu.test(
          rightText,
        )
          ? 'not_sustained'
          : /\bSUSTAINED\b/iu.test(rightText)
            ? 'sustained'
            : null;

        const nextLine = (petitionLineCounts.get(petitionId) ?? 0) + 1;
        petitionLineCounts.set(petitionId, nextLine);
        const category = classifyOnondagaCategory(`${officeTypeText} ${stripped.officeText}`);

        tabularRows.push({
          county,
          cycle,
          edition,
          petitionId,
          line: nextLine,
          category,
          officeText: stripped.officeText,
          signaturesRequired,
          candidateName,
          petitionPartyCode,
          candidatePartyCode: null,
          isIndependentBallotLine: isIndependentBallotLineCode(petitionPartyCode),
          filedAt: dates[0] ?? null,
          declined: false,
          substituted: false,
          accepted: false,
          acceptanceDates: [],
          authorizationDate: null,
          petitionDisposition: 'unknown',
          candidateStatus,
          objectionDisposition,
          reviewReasons: [],
          sourceUrl,
        });
      }
    }

    return {
      rows: tabularRows,
      civic: tabularRows.filter((r) => r.category === 'civic'),
      judicialDelegates: tabularRows.filter((r) => r.category === 'judicial_delegate'),
      stateCommittee: tabularRows.filter((r) => r.category === 'state_committee'),
      partyCommittee: tabularRows.filter((r) => r.category === 'party_committee'),
      excludedNonCandidateLines: knownObjectors.size,
    };
  }

  const flushPending = (): void => {
    if (pendingCandidate !== null) {
      finalized.push(pendingCandidate);
      pendingCandidate = null;
    }
  };

  const applyEventTokens = (target: MutableRow, row: VisualRow): void => {
    const statusText = clean(
      row.items
        .filter(
          (it) =>
            it.x >= bands.statusMinX ||
            /\b(?:decl|sub|acc|auth|filed|valid|invalid|not\s+sustained|sustained|pending)\b/iu.test(
              it.str,
            ),
        )
        .map((it) => it.str)
        .join(' '),
    );
    const fullText = row.text;

    if (/\bDecl(?:ined)?\b/iu.test(statusText)) target.declined = true;
    if (/\bSub(?:stituted)?\b/iu.test(statusText)) target.substituted = true;
    if (/\bAcc(?:epted|eptance)?\b/iu.test(statusText)) {
      target.accepted = true;
      const { dates } = extractDates(fullText);
      for (const d of dates) {
        if (!target.acceptanceDates.includes(d)) target.acceptanceDates.push(d);
      }
      if (preBreakDates.length > 0) {
        for (const d of preBreakDates) {
          if (!target.acceptanceDates.includes(d)) target.acceptanceDates.push(d);
        }
        preBreakDates = [];
      }
    }
    if (/\bAuth(?:oriz(?:ed|ation))?\b/iu.test(fullText)) {
      const { dates, hasPlaceholder1753 } = extractDates(fullText);
      if (hasPlaceholder1753) {
        target.authorizationDate = null;
        target.reviewReasons.add('invalid_placeholder_date');
      } else if (dates[0] !== undefined) {
        target.authorizationDate = dates[0];
      }
    } else if (/\b1753\b/u.test(fullText)) {
      target.authorizationDate = null;
      target.reviewReasons.add('invalid_placeholder_date');
    }

    if (/\bFiled\b/iu.test(fullText)) {
      const { dates } = extractDates(fullText);
      if (dates[0] !== undefined) {
        target.filedAt = dates[0];
        activePetitionFiledAt = dates[0];
      } else if (preBreakTimestamp !== null) {
        target.filedAt = preBreakTimestamp;
        activePetitionFiledAt = preBreakTimestamp;
        preBreakTimestamp = null;
      }
    }

    if (/\bNOT\s+SUSTAINED\b/iu.test(fullText)) {
      target.objectionDisposition = 'not_sustained';
    } else if (/\bSUSTAINED\b/iu.test(fullText)) {
      target.objectionDisposition = 'sustained';
    } else if (/\bOBJECTION\s+PENDING\b/iu.test(fullText)) {
      target.objectionDisposition = 'pending';
    }

    const candStatusMatch = /\bCandidate(?:\s+Status)?\s*:\s*(valid|invalid|blank)\b/iu.exec(
      fullText,
    );
    if (candStatusMatch?.[1]) {
      target.candidateStatus = candStatusMatch[1].toLowerCase() as OnondagaCandidateStatus;
    } else if (/\bINVALID\s+CAND(?:IDATE)?\b/iu.test(fullText)) {
      target.candidateStatus = 'invalid';
    } else if (/\bBLANK\s+CAND(?:IDATE)?\b/iu.test(fullText)) {
      target.candidateStatus = 'blank';
    } else if (
      /\bINVALID\b/iu.test(statusText) &&
      !/\bPETITION\s+INVALID\b/iu.test(fullText) &&
      target.candidateName !== null
    ) {
      target.candidateStatus = 'invalid';
    } else if (
      /\bVALID\b/iu.test(statusText) &&
      !/\bPETITION\s+VALID\b/iu.test(fullText) &&
      target.candidateStatus === 'unknown' &&
      target.candidateName !== null
    ) {
      target.candidateStatus = 'valid';
    }
  };

  for (const page of pages) {
    const rows = groupPageRows(page);
    for (const row of rows) {
      if (isPageFurniture(row.text)) continue;

      // Drop non-candidate contacts, objectors, signers, and filing representatives immediately.
      if (NON_CANDIDATE_ROLE_RE.test(row.text)) {
        excludedNonCandidateLines += 1;
        continue;
      }

      // 1. Check for a new Petition heading row (`25-000361`, `26-000104`, etc.).
      const petMatch = PETITION_ID_RE.exec(row.text);
      if (
        petMatch?.[1] &&
        row.items.some((it) => it.x < bands.petitionPartyMinX && PETITION_ID_RE.test(it.str))
      ) {
        flushPending();
        activePetitionId = petMatch[1];
        lineCounter = 0;
        activePetitionParty = readPartyInBand(
          row.items,
          bands.petitionPartyMinX,
          bands.petitionPartyMaxX,
        );
        activePetitionDisposition = /\bPETITION\s+INVALID\b/iu.test(row.text)
          ? 'invalid'
          : /\bPETITION\s+VALID\b/iu.test(row.text)
            ? 'valid'
            : 'unknown';
        const { dates } = extractDates(row.text);
        activePetitionFiledAt = dates[0] ?? null;
        preBreakDates = [];
        preBreakTimestamp = null;

        // If the petition heading row also includes an office description to the right of party band:
        const officeParts = row.items
          .filter(
            (it) =>
              it.x > bands.petitionPartyMaxX &&
              it.x < bands.statusMinX &&
              !/^(?:valid|invalid|filed)$/iu.test(it.str),
          )
          .map((it) => it.str);
        if (officeParts.length > 0) {
          const stripped = stripTrailingSignatureCount(officeParts.join(' '));
          activeOfficeText = stripped.officeText;
          activeSignaturesRequired = stripped.signaturesRequired;
        }
        continue;
      }

      if (activePetitionId === null) continue;

      // 2. Standalone pre-break date / timestamp line (e.g. petition 25-000361 printing two
      // acceptance dates and filing timestamp before the page break with labels after).
      const hasOnlyDatesOrTimestamps =
        /^(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?|[\s,;-])+$/iu.test(
          row.text,
        );
      if (hasOnlyDatesOrTimestamps) {
        const { dates, hasPlaceholder1753 } = extractDates(row.text);
        if (hasPlaceholder1753 && pendingCandidate !== null) {
          pendingCandidate.authorizationDate = null;
          pendingCandidate.reviewReasons.add('invalid_placeholder_date');
        }
        const timeMatch = /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\b/iu.exec(row.text);
        if (timeMatch !== null && dates.length > 0) {
          const lastDate = dates[dates.length - 1] ?? null;
          preBreakTimestamp = lastDate;
          for (const d of dates.slice(0, -1)) {
            if (!preBreakDates.includes(d)) preBreakDates.push(d);
          }
        } else {
          for (const d of dates) {
            if (!preBreakDates.includes(d)) preBreakDates.push(d);
          }
        }
        continue;
      }

      // 3. Explicit Office heading row (`Office: ...` or left-aligned office heading carrying across page break).
      const officePrefixMatch = /^Office\s*:\s*(.+)$/iu.exec(row.text);
      if (officePrefixMatch?.[1]) {
        const stripped = stripTrailingSignatureCount(officePrefixMatch[1]);
        activeOfficeText = stripped.officeText;
        activeSignaturesRequired = stripped.signaturesRequired;
        continue;
      }

      // 4. Post-break event/label continuation row attached to pendingCandidate (no new candidate name).
      const isEventOnlyRow =
        pendingCandidate !== null &&
        /^(?:Acc(?:epted|eptance)?|Decl(?:ined)?|Sub(?:stituted)?|Auth(?:oriz(?:ed|ation))?|Filed|Objection|Candidate(?:\s+Status)?\s*:|NOT\s+SUSTAINED|SUSTAINED)\b/iu.test(
          row.text,
        );
      if (isEventOnlyRow && pendingCandidate !== null) {
        applyEventTokens(pendingCandidate, row);
        continue;
      }

      // 5. Candidate row: left/mid items before candidatePartyMinX contain candidate name (and optional office/line #).
      const leftText = clean(
        row.items
          .filter((it) => it.x < bands.candidatePartyMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const candParty = readPartyInBand(
        row.items,
        bands.candidatePartyMinX,
        bands.candidatePartyMaxX,
      );

      // Detect inline line number prefix (`1. Alice Rivera` or `Line 2: Devon Carter`).
      const lineMatch = /^(?:Line\s+)?(\d{1,3})[.):]\s+(.+)$/iu.exec(leftText);
      const parsedLineNum = lineMatch?.[1] ? Number(lineMatch[1]) : null;
      const bodyText = lineMatch?.[2] ? clean(lineMatch[2]) : leftText;

      // Check if this is an Office-only heading (no candidate party code, no status marker, matches office keywords).
      const hasStatusToken = row.items.some((it) => it.x >= bands.statusMinX);
      const looksLikeOfficeHeading =
        candParty === null &&
        !hasStatusToken &&
        parsedLineNum === null &&
        /\b(?:mayor|supervisor|justice|legislator|councilor|council\s+member|clerk|sheriff|comptroller|district\s+attorney|highway|tax\s+collector|trustee|delegate|committee|judge|surrogate|coroner|assessor)\b/iu.test(
          bodyText,
        );

      if (looksLikeOfficeHeading) {
        const stripped = stripTrailingSignatureCount(bodyText);
        activeOfficeText = stripped.officeText;
        activeSignaturesRequired = stripped.signaturesRequired;
        continue;
      }

      // Support combined "Office | Candidate Name" on same line if separated by ` - ` or positioned columns.
      const candidateName: string | null = bodyText;
      if (candidateName === '' || looksPersonal(candidateName)) {
        if (pendingCandidate !== null) {
          applyEventTokens(pendingCandidate, row);
        }
        continue;
      }

      // Avoid treating bare disposition text as a candidate name.
      if (/^(?:valid|invalid|blank|petition\s+valid|petition\s+invalid)$/iu.test(candidateName)) {
        if (pendingCandidate !== null) applyEventTokens(pendingCandidate, row);
        continue;
      }

      flushPending();
      lineCounter = parsedLineNum ?? lineCounter + 1;
      const nextRow: MutableRow = {
        county,
        cycle,
        edition,
        petitionId: activePetitionId,
        line: lineCounter,
        officeText: activeOfficeText,
        signaturesRequired: activeSignaturesRequired,
        candidateName,
        petitionPartyCode: activePetitionParty,
        candidatePartyCode: candParty,
        filedAt: activePetitionFiledAt,
        declined: false,
        substituted: false,
        accepted: false,
        acceptanceDates: [],
        authorizationDate: null,
        petitionDisposition: activePetitionDisposition,
        candidateStatus: 'unknown',
        objectionDisposition: null,
        reviewReasons: new Set<string>(),
        sourceUrl,
      };
      applyEventTokens(nextRow, row);
      pendingCandidate = nextRow;
    }
  }

  flushPending();

  const allRows: OnondagaPetitionRow[] = finalized.map((r) => ({
    county: r.county,
    cycle: r.cycle,
    edition: r.edition,
    petitionId: r.petitionId,
    line: r.line,
    category: classifyOnondagaCategory(r.officeText),
    officeText: r.officeText,
    signaturesRequired: r.signaturesRequired,
    candidateName: r.candidateName,
    petitionPartyCode: r.petitionPartyCode,
    candidatePartyCode: r.candidatePartyCode,
    isIndependentBallotLine: isIndependentBallotLineCode(r.petitionPartyCode),
    filedAt: r.filedAt,
    declined: r.declined,
    substituted: r.substituted,
    accepted: r.accepted,
    acceptanceDates: [...r.acceptanceDates],
    authorizationDate: r.authorizationDate,
    petitionDisposition: r.petitionDisposition,
    candidateStatus: r.candidateStatus,
    objectionDisposition: r.objectionDisposition,
    reviewReasons: [...r.reviewReasons].sort(byteOrder),
    sourceUrl: r.sourceUrl,
  }));

  return {
    rows: allRows,
    civic: allRows.filter((r) => r.category === 'civic'),
    judicialDelegates: allRows.filter((r) => r.category === 'judicial_delegate'),
    stateCommittee: allRows.filter((r) => r.category === 'state_committee'),
    partyCommittee: allRows.filter((r) => r.category === 'party_committee'),
    excludedNonCandidateLines,
  };
}

function petitionLineKey(county: string, cycle: number, petitionId: string, line: number): string {
  return `${county.trim().toLowerCase()}|${String(cycle)}|${petitionId.trim().toUpperCase()}|${String(line)}`;
}

/**
 * Multi-edition reducer for Onondaga County petition filings:
 * - Joins the valid-petition report and objection report strictly by `(county, cycle, petitionId, line)`.
 * - Retains ALL unmatched committee objection lines (e.g., Pompey Republican committee across 5 EDs)
 *   AND all earlier editions intact.
 * - NEVER transfers `petitionDisposition` or `objectionDisposition` onto `candidateStatus` (so
 *   invalid or blank candidate rows inside valid petitions preserve their exact candidate status!).
 */
export function reduceOnondagaPetitionEditions(input: {
  readonly validPetitionRows: readonly OnondagaValidPetitionFact[];
  readonly objectionRows: readonly OnondagaObjectionRow[];
  readonly earlierEditions?: readonly OnondagaPetitionRow[];
}): ReduceOnondagaResult {
  const validByKey = new Map<string, OnondagaValidPetitionFact>();
  for (const vp of input.validPetitionRows) {
    const key = petitionLineKey(vp.county, vp.cycle, vp.petitionId, vp.line);
    validByKey.set(key, vp);
  }

  const matchedValidKeys = new Set<string>();
  const joined: ReducedOnondagaRow[] = [];
  const unmatchedObjections: ReducedOnondagaRow[] = [];

  for (const obj of input.objectionRows) {
    const key = petitionLineKey(obj.county, obj.cycle, obj.petitionId, obj.line);
    const vp = validByKey.get(key);
    const officeClean = stripTrailingSignatureCount(vp?.officeText ?? obj.officeText);

    // CRITICAL: petitionDisposition comes ONLY from the petition record; candidateStatus comes
    // ONLY from the candidate row; objectionDisposition comes ONLY from the objection ruling.
    // Neither petitionDisposition='valid' nor objectionDisposition='not_sustained' ever overwrites
    // candidateStatus ('invalid' or 'blank').
    const reduced: ReducedOnondagaRow = {
      joinKey: key,
      county: obj.county,
      cycle: obj.cycle,
      petitionId: obj.petitionId,
      line: obj.line,
      category: obj.category,
      officeText: officeClean.officeText,
      signaturesRequired: vp?.signaturesRequired ?? officeClean.signaturesRequired,
      candidateName: obj.candidateName,
      petitionPartyCode: vp?.petitionPartyCode ?? obj.petitionPartyCode,
      candidatePartyCode: obj.candidatePartyCode,
      isIndependentBallotLine: isIndependentBallotLineCode(
        vp?.petitionPartyCode ?? obj.petitionPartyCode,
      ),
      petitionDisposition: vp?.petitionDisposition ?? 'unknown',
      candidateStatus: obj.candidateStatus,
      objectionDisposition: obj.objectionDisposition,
      declined: obj.declined ?? false,
      substituted: obj.substituted ?? false,
      accepted: obj.accepted ?? false,
      matchedValidPetition: vp !== undefined,
      sourceUrl: obj.sourceUrl,
    };

    if (vp !== undefined) {
      matchedValidKeys.add(key);
      joined.push(reduced);
    } else {
      unmatchedObjections.push(reduced);
    }
  }

  const unmatchedValidPetitions = input.validPetitionRows.filter(
    (vp) => !matchedValidKeys.has(petitionLineKey(vp.county, vp.cycle, vp.petitionId, vp.line)),
  );

  return {
    joined,
    unmatchedObjections,
    unmatchedValidPetitions,
    retainedEarlierEditions: [...(input.earlierEditions ?? [])],
  };
}

function mapOnondagaParty(code: string | null): string | null {
  if (code === null) return null;
  switch (code.trim().toUpperCase()) {
    case 'DEM':
      return 'democratic';
    case 'REP':
      return 'republican';
    case 'CON':
      return 'other';
    case 'WOR':
      return 'other';
    case 'BLK':
      return 'independent';
    default:
      // Independent petition abbreviations stay ballot lines only; never infer party affiliation.
      return null;
  }
}

function mapOnondagaFilingStatus(row: OnondagaPetitionRow): CandidacyStatusFromFiling {
  if (row.declined) return 'withdrawn';
  if (row.candidateStatus === 'invalid' || row.objectionDisposition === 'sustained') {
    return 'disqualified';
  }
  if (row.petitionDisposition === 'invalid' && row.candidateStatus !== 'valid') {
    return 'disqualified';
  }
  return 'filed';
}

function resolveOnondagaOfficeHint(row: OnondagaPetitionRow, parse: ParseContext): string | null {
  const target = normaliseOfficeText(row.officeText);
  if (target === '') return null;
  const active = parse.offices.filter((o) => !o.placeholder);
  const exact = active.filter((o) => normaliseOfficeText(o.title) === target);
  return exact.length === 1 ? (exact[0]?.slug ?? null) : null;
}

/**
 * Pure: parses the sanitized v1 JSON snapshot written by `fetchNyOnondagaPetitions` into
 * allow-listed `ParsedFiling` rows. Preserves declined (`withdrawn`) and invalid (`disqualified`)
 * civic filings, never converts petition rows into officeholders, and withholds non-civic party
 * delegate/committee rows cleanly in `withheld`.
 */
export function parseNyOnondagaPetitions(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('Onondaga petition snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { rows?: unknown }).rows) ||
    typeof (parsed as { electionDate?: unknown }).electionDate !== 'string'
  ) {
    throw new FilingFormatError('Onondaga petition snapshot does not match version 1 schema');
  }

  const snapshot = parsed as SanitizedOnondagaSnapshot;
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;
  let withheld = 0;

  for (const rec of snapshot.rows) {
    if (rec.petitionPartyCode !== null) partyLabels.add(rec.petitionPartyCode);
    if (rec.candidatePartyCode !== null) partyLabels.add(rec.candidatePartyCode);

    if (rec.category !== 'civic' || rec.candidateName === null || clean(rec.candidateName) === '') {
      withheld += 1;
      continue;
    }

    const status = mapOnondagaFilingStatus(rec);
    statusLabels.add(status);
    const name = clean(rec.candidateName);
    const nameFormat: 'last_first' | 'first_last' = name.includes(',')
      ? 'last_first'
      : 'first_last';
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, nameFormat),
      office_text: rec.officeText,
      district_text: null,
      jurisdiction_text: `${rec.county} County`,
      party: mapOnondagaParty(rec.petitionPartyCode),
      filed_on: rec.filedAt,
      status,
      election_date: snapshot.electionDate,
      source_url: rec.sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: NY_ONONDAGA_STATE,
      source: NY_ONONDAGA_SOURCE_ID,
      electionDate: row.election_date,
      officeText: `${rec.petitionId}:${String(rec.line)}:${row.office_text}`,
      rawName: row.name,
    });
    if (!filings.has(key)) {
      const electionKind: ElectionKind = rec.isIndependentBallotLine ? 'general' : 'primary';
      filings.set(key, {
        row,
        electionKind,
        officeHint: resolveOnondagaOfficeHint(rec, parse),
        facts: [],
      });
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    withheld,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

async function streamBytes(fetcher: Fetcher, url: string, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: NY_ONONDAGA_STATE,
      purpose: `stream:${NY_ONONDAGA_SOURCE_ID}`,
      maxBytes,
      transientStream: true,
    },
    async (body, meta) => {
      responseMeta = meta;
      if (meta.status !== 200) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') throw streamError(result);
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export type OnondagaPdfReader = (
  bytes: Uint8Array,
) => Promise<readonly (readonly PositionedPdfItem[])[]>;

/**
 * Fetches the Onondaga filings hub page, discovers current petition/objection PDFs, extracts
 * coordinate-aware records in memory, and writes a sanitized v1 JSON snapshot (`ext: 'txt'`).
 */
export async function fetchNyOnondagaPetitions(
  ctx: AdapterContext,
  deps: { readonly fetcher?: Fetcher; readonly readPdf?: OnondagaPdfReader } = {},
): Promise<RawSnapshot | null> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const readPdf = deps.readPdf ?? pdfItems;

  const hubBytes = await streamBytes(fetcher, NY_ONONDAGA_HUB_URL, MAX_HTML_BYTES);
  const hubHtml = new TextDecoder('utf-8').decode(hubBytes);
  const links = discoverOnondagaPetitionLinks(hubHtml, NY_ONONDAGA_HUB_URL);
  if (links.allLinks.length === 0) {
    throw new FilingFetchError('fetch_failed', 'Onondaga filings hub lists no petition PDFs');
  }

  const cycle = Number(ctx.parse.today.slice(0, 4));
  const electionDate = `${String(cycle)}-06-23`;
  const allRows: OnondagaPetitionRow[] = [];
  const fetchedUrls: string[] = [NY_ONONDAGA_HUB_URL];

  for (const link of links.allLinks) {
    const pdfBytes = await streamBytes(fetcher, link.url, MAX_PDF_BYTES);
    const pages = await readPdf(pdfBytes);
    const parsed = parseOnondagaPetitionPdfPages(pages, {
      county: 'Onondaga',
      cycle,
      edition: link.kind,
      sourceUrl: link.url,
    });
    allRows.push(...parsed.rows);
    fetchedUrls.push(link.url);
  }

  const payload: SanitizedOnondagaSnapshot = {
    version: 1,
    cycle,
    electionDate,
    rows: allRows,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: NY_ONONDAGA_STATE,
    source: NY_ONONDAGA_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: NY_ONONDAGA_HUB_URL,
    status: 200,
    parts: fetchedUrls,
  });
}

export function createNyOnondagaPetitions(
  deps: {
    readonly fetcher?: Fetcher | null;
    readonly readPdf?: OnondagaPdfReader;
  } = {},
): FilingAdapter {
  return {
    id: NY_ONONDAGA_SOURCE_ID,
    state: NY_ONONDAGA_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) =>
      fetchNyOnondagaPetitions(ctx, {
        ...(deps.fetcher ? { fetcher: deps.fetcher } : {}),
        ...(deps.readPdf ? { readPdf: deps.readPdf } : {}),
      }),
    parse: parseNyOnondagaPetitions,
  };
}

export const nyOnondagaPetitions: FilingAdapter = createNyOnondagaPetitions();
