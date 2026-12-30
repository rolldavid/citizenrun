// Indiana Precinct Committeemen roster builder (`in-precinct-committeemen`).
//
// Combines Indiana's official certified primary election results (`2024Primary` for Republican
// committeemen, `2026Primary` for Democratic committeemen) with official Secretary of State
// primary candidate filing lists (2024 abbreviated PDF and 2026 abbreviated XLSX) for unopposed
// lone filers whose precinct committeeman contest did not appear on the primary ballot.
//
// Party posts, not public offices: every emitted row targets a county party jurisdiction
// (`<County> County Democratic Party` / `<County> County Republican Party`) and its per-precinct
// `party-precinct-committee` seat on Indiana's 2026 precinct map (`precinct:IN:<county>:<code >`).
//
// Core guards:
// 1. Certified primary results require `Certified=T` and stream large CSVs line-by-line while
//    deduplicating split-precinct rows per `(county, precinct, party)`.
// 2. A lone filer is seated ONLY when exactly one unique candidate filed for `(county, precinct,
//    party)`, the contest (and candidate) are absent from the certified primary results file, and
//    the candidate is not marked withdrawn or listed in `withdrawnKeys`.
// 3. Strictly zero PII: only ballot name, party, county, precinct label, and filing/election date
//    are read; every row passes through `cleanRows` and `withoutContact`.
import { Readable } from 'node:stream';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import {
  IN_2024_PRIMARY_CSV_URL,
  IN_2024_PRIMARY_SETTINGS_URL,
  IN_2026_PRIMARY_CSV_URL,
  IN_2026_PRIMARY_SETTINGS_URL,
  inCommitteemanCandidateKey,
  inCommitteemanContestKey,
  normalizeInMajorParty,
  parseInCommitteemanOffice,
  parseInPrecinctCommitteemenCsvStream,
  validateInSettings,
} from '../state-results/in.ts';
import type { InPrecinctCommitteemenCsvResult } from '../state-results/in.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['in-precinct-committeemen'] as const;

export const IN_2026_CANDIDATE_LIST_XLSX_URL =
  'https://www.in.gov/dA/916c64d0f5/Primary-Candidate-List-3.25.26.xlsx?language_id=1';
export const IN_2026_CANDIDATE_LIST_DATE = '2026-03-25';
export const IN_2024_CANDIDATE_LIST_PDF_URL =
  'https://www.in.gov/sos/elections/files/rpt_CandidateListPrimary_Short2.13.pdf';
export const IN_2024_CANDIDATE_LIST_DATE = '2024-02-13';

const MAX_SETTINGS_BYTES = 1_000_000;
const MAX_PRIMARY_CSV_BYTES = 100_000_000;
const MAX_CANDIDATE_LIST_BYTES = 15_000_000;

export const IN_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IN',
  name: 'Indiana Election Division — Precinct Committeemen (Certified 2024/2026 Primaries & Lone Filers)',
  publisher: 'Indiana Election Division',
  url: IN_2026_PRIMARY_CSV_URL,
  hosts: ['enr.indianavoters.in.gov', 'www.in.gov'],
  form: 'csv',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.in.gov/core/terms_of_use.html',
    sentence:
      'in.gov terms note automated-collection restrictions; public official Indiana election records are collected with the terms sentence recorded as a note.',
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'seat',
    'holder',
    'party',
    'termEnd',
    'termYears',
    'selection',
    'electionMonth',
    'electionYears',
    'asOf',
  ],
  notes:
    'Party committee posts (not public seats): Republican committeemen elected May 2024 (term to May 2028) and Democratic committeemen elected May 2026 (term to May 2030). Streams certified primary CSVs and abbreviated candidate lists transiently, deduplicating split-precinct CSV rows and seating unopposed lone filers only where the certified results file omits the contest and no withdrawal is recorded.',
};

const WITHDRAWAL_CUE_RE =
  /\b(?:withdr(?:awn|ew|awal)|disqualified|removed|ineligible|deceased)\b/iu;
const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const CREDENTIAL_RE = /,?\s+(?:Ed\.?D\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|CPA)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeDisplayName(raw: string): string {
  let cleaned = words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, '').replace(/\s*\(W\/I\)\s*$/iu, ''));
  cleaned = cleaned.replace(HONORIFIC_RE, '').trim();
  for (let i = 0; i < 3 && CREDENTIAL_RE.test(cleaned); i += 1) {
    cleaned = cleaned.replace(CREDENTIAL_RE, '').trim();
  }
  cleaned = cleaned
    .replace(/\b([A-Z])\s+\.(?=\s|$)/gu, '$1.')
    .replace(/\b([A-Z])\.([a-z])\./gu, (_, a: string, b: string) => `${a}.${b.toUpperCase()}.`)
    .replace(/,\s*(ii|iii|iv|vi)$/iu, (_, rom: string) => `, ${rom.toUpperCase()}`);
  if (/^[A-Z][A-Z .',()-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = cleaned
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI),?$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        if (/^\([A-Z]+\)$/u.test(part)) {
          return `(${part.charAt(1)}${part.slice(2, -1).toLowerCase()})`;
        }
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

const PORTER_PREFIX_MAP: Readonly<Record<string, string>> = Object.freeze({
  cen: 'Center',
  ptg: 'Portage',
  unn: 'Union',
  wst: 'Westchester',
});

const HANCOCK_TOWNSHIP_CODE_MAP: Readonly<Record<string, string>> = Object.freeze({
  brandywine: 'BW',
  'buck creek': 'BC',
  center: 'C',
  fortville: 'F',
  green: 'GN',
  jackson: 'J',
  'sugar creek': 'SC',
});

const HARRISON_LEAD_COMPASS_RE =
  /^(North\s+East|North\s+West|South\s+East|South\s+West|Northeast|Northwest|Southeast|Southwest|North|South|East|West)\s+(.+)$/iu;

/**
 * Applies verified county-specific Indiana 2026 precinct label normalizations confirmed directly
 * against Indiana's official `Voting_District_Boundaries_2026` GIS layer and ENR certified files.
 * Never guesses on genuinely ambiguous or consolidated precincts.
 */
export function normalizeInCountyPrecinctLabel(county: string, rawLabel: string): string {
  const cKey = words(county)
    .replace(/\s+County$/iu, '')
    .toLowerCase();
  const label = words(rawLabel);
  if (label === '') return label;

  if (cKey === 'porter') {
    const m = /^(Cen|Ptg|Unn|Wst)\.?\s+(\d+[A-Za-z]?)$/iu.exec(label);
    if (m?.[1] !== undefined && m[2] !== undefined) {
      const full = PORTER_PREFIX_MAP[m[1].toLowerCase()];
      if (full !== undefined) return `${full} ${m[2]}`;
    }
  } else if (cKey === 'madison') {
    if (/^[1-6]-[1-9]$/u.test(label)) {
      return `Anderson ${label}`;
    }
    return label
      .replace(/^And\.?\s+Twp\.?\s+/iu, 'Anderson Twp ')
      .replace(/\bCk\.?(?=\s|$)/iu, 'Creek')
      .replace(/^Stony\s+Creek\b/iu, 'Stoney Creek');
  } else if (cKey === 'harrison') {
    const m = HARRISON_LEAD_COMPASS_RE.exec(label);
    if (m?.[1] !== undefined && m[2] !== undefined) {
      const dir = m[1].replace(/\s+/gu, '');
      const normDir = dir.charAt(0).toUpperCase() + dir.slice(1).toLowerCase();
      return `${m[2].trim()} ${normDir}`;
    }
  } else if (cKey === 'hancock') {
    if (/^G-0?4\s+C$/iu.test(label)) return 'G-04 Central';
    const m =
      /^(Brandywine|Buck\s+Creek|Center|Fortville|Green|Jackson|Sugar\s+Creek)\s+(\d+)(?:[-\s]+([NESW]))?$/iu.exec(
        label,
      );
    if (m?.[1] !== undefined && m[2] !== undefined) {
      const code = HANCOCK_TOWNSHIP_CODE_MAP[m[1].toLowerCase().replace(/\s+/gu, ' ')];
      if (code !== undefined) {
        const num = m[2].padStart(2, '0');
        return m[3] !== undefined ? `${code}-${num} ${m[3].toUpperCase()}` : `${code}-${num}`;
      }
    }
  } else if (cKey === 'jefferson') {
    const m = /^([1245])-([1-3])([A-Za-z]?)$/u.exec(label);
    if (m?.[1] !== undefined && m[2] !== undefined) {
      const suffix = m[3] ? m[3].toUpperCase() : '';
      return `Madison 0${m[1]}-0${m[2]}${suffix}`;
    }
  } else if (cKey === 'dubois') {
    if (/^MADJAS\s+North$/iu.test(label)) return 'Madison - Jasper N';
    if (/^MADJAS\s+South$/iu.test(label)) return 'Madison - Jasper S';
  } else if (cKey === 'franklin') {
    if (/^Oldenburg\s+Corp$/iu.test(label)) return 'Oldenburg';
  } else if (cKey === 'orange') {
    if (/^French\s+Lick\s+West\s+West\s+Baden$/iu.test(label)) return 'FLW Westbaden';
    if (/^French\s+Lick\s+East\s+West\s+Baden$/iu.test(label)) return 'FLE West Baden';
  } else if (cKey === 'randolph') {
    if (/^Winchester\s+1\s+and\s+2$/iu.test(label)) return 'Winchester 01_02';
  }

  return label;
}

function formatCountyPartyUnitName(county: string, party: 'Democratic' | 'Republican'): string {
  const base = words(county).replace(/\s+County$/iu, '');
  return `${base} County ${party} Party`;
}

function formatCountyLabel(county: string): string {
  const base = words(county).replace(/\s+County$/iu, '');
  return `${base} County`;
}

function termEndForCycle(electionDate: string): string {
  const year = Number(electionDate.slice(0, 4));
  return `${String(year + 4)}-05`;
}

export type InCommitteemanFiler = {
  readonly name: string;
  readonly party: 'Democratic' | 'Republican';
  readonly county: string;
  readonly precinctLabel: string;
  readonly office: string;
  readonly filedDate: string | null;
  readonly withdrawn: boolean;
  readonly sourceUrl: string;
};

export type InCandidateListParseResult = {
  readonly filers: readonly InCommitteemanFiler[];
  readonly skippedPersonal: number;
  readonly skippedWithdrawn: number;
  readonly unparsedRows: readonly string[];
};

/**
 * Parses Indiana's abbreviated primary candidate list workbook (`.xlsx`) for `PRECINCT COMMITTEEMAN`
 * rows. Reads only `OFFICE`, `CANDIDATE NAME`, `POLITICAL PARTY`, `DISTRICT`, and `DATE FILED` —
 * never reads or stores residential addresses, phone numbers, or personal emails.
 */
export function parseIn2026CandidateListXlsx(
  bytes: Buffer | Uint8Array,
  sourceUrl: string = IN_2026_CANDIDATE_LIST_XLSX_URL,
): InCandidateListParseResult {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const rows = readFirstSheetSync(buf);
  const filers: InCommitteemanFiler[] = [];
  const unparsedRows: string[] = [];
  let skippedPersonal = 0;
  let skippedWithdrawn = 0;

  let headerIdx = -1;
  let officeCol = 0;
  let nameCol = 1;
  let partyCol = 2;
  let districtCol = 3;
  let dateCol = 4;
  let statusCol = -1;

  for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
    const row = rows[i];
    if (row === undefined) continue;
    const norm = row.map((c) => words(c ?? '').toUpperCase());
    const oIdx = norm.indexOf('OFFICE');
    const nIdx = norm.findIndex((h) => h === 'CANDIDATE NAME' || h === 'BALLOT NAME');
    const pIdx = norm.findIndex((h) => h === 'POLITICAL PARTY' || h === 'PARTY');
    const dIdx = norm.findIndex((h) => h === 'DISTRICT' || h === 'OFFICE TITLE');
    if (oIdx !== -1 && nIdx !== -1 && pIdx !== -1 && dIdx !== -1) {
      headerIdx = i;
      officeCol = oIdx;
      nameCol = nIdx;
      partyCol = pIdx;
      districtCol = dIdx;
      dateCol = norm.findIndex((h) => h === 'DATE FILED' || h === 'FILED DATE');
      statusCol = norm.findIndex((h) => h === 'STATUS' || h === 'CANDIDATE STATUS');
      break;
    }
  }

  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
  for (let i = startRow; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined) continue;
    const officeCat = words(row[officeCol] ?? '').toUpperCase();
    if (officeCat !== 'PRECINCT COMMITTEEMAN') continue;

    const rawName = words(row[nameCol] ?? '');
    const party = normalizeInMajorParty(row[partyCol] ?? '');
    const district = words(row[districtCol] ?? '');
    const filedDate = dateCol >= 0 ? words(row[dateCol] ?? '') || null : null;
    const statusText = statusCol >= 0 ? words(row[statusCol] ?? '') : '';

    if (rawName === '' || party === null || district === '') continue;

    const withdrawn =
      WITHDRAWAL_CUE_RE.test(statusText) ||
      WITHDRAWAL_CUE_RE.test(rawName) ||
      WITHDRAWAL_CUE_RE.test(district);
    if (withdrawn) {
      skippedWithdrawn += 1;
      continue;
    }

    if (looksPersonal(rawName) || looksPersonal(district)) {
      skippedPersonal += 1;
      continue;
    }

    const parsed = parseInCommitteemanOffice(district);
    if (parsed === null) {
      unparsedRows.push(district);
      continue;
    }

    filers.push({
      name: rawName,
      party,
      county: parsed.county,
      precinctLabel: parsed.precinctLabel,
      office: district,
      filedDate,
      withdrawn: false,
      sourceUrl,
    });
  }

  return {
    filers,
    skippedPersonal,
    skippedWithdrawn,
    unparsedRows: withoutContact(unparsedRows),
  };
}

/**
 * Parses Indiana's 2024 abbreviated primary candidate list PDF positioned text items (`PdfItem[][]`)
 * for the `OFFICE CATEGORY: PRECINCT COMMITTEEMAN` section. Reads only the four abbreviated columns
 * (`BALLOT NAME`, `PARTY`, `OFFICE TITLE`, `FILED DATE`) by `(x, y)` geometry.
 */
export function parseIn2024CandidateListPdfItems(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string = IN_2024_CANDIDATE_LIST_PDF_URL,
): InCandidateListParseResult {
  const filers: InCommitteemanFiler[] = [];
  const unparsedRows: string[] = [];
  let skippedPersonal = 0;
  let skippedWithdrawn = 0;
  let inPrecinctCommitteeman = false;

  for (const page of pages) {
    const items = page.filter((it) => it.str.trim() !== '');
    if (items.length === 0) continue;

    const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
    type PageAnchor =
      | { readonly kind: 'cat'; readonly y: number; readonly category: string }
      | { readonly kind: 'row'; readonly y: number };
    const anchors: PageAnchor[] = [];

    for (const it of sorted) {
      const s = it.str.trim();
      if (it.x >= 8 && it.x <= 40) {
        if (/^OFFICE CATEGORY:?$/iu.test(s)) {
          const val = sorted.find(
            (other) => Math.abs(other.y - it.y) <= 3 && other.x >= 150 && other.x <= 240,
          );
          anchors.push({ kind: 'cat', y: it.y, category: val ? val.str.trim() : '' });
        } else if (
          /^BALLOT NAME$/iu.test(s) ||
          /^\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}/u.test(s) ||
          /^Candidate List/iu.test(s)
        ) {
          continue;
        } else {
          anchors.push({ kind: 'row', y: it.y });
        }
      }
    }

    anchors.sort((a, b) => b.y - a.y);
    const rowAnchors: { readonly y: number }[] = [];
    for (const anchor of anchors) {
      if (anchor.kind === 'cat') {
        inPrecinctCommitteeman = anchor.category.toUpperCase() === 'PRECINCT COMMITTEEMAN';
      } else if (inPrecinctCommitteeman) {
        rowAnchors.push({ y: anchor.y });
      }
    }

    for (let i = 0; i < rowAnchors.length; i += 1) {
      const cur = rowAnchors[i];
      if (cur === undefined) continue;
      const prevY = i > 0 ? (rowAnchors[i - 1]?.y ?? cur.y + 18) : cur.y + 18;
      const nextY = i + 1 < rowAnchors.length ? (rowAnchors[i + 1]?.y ?? cur.y - 18) : cur.y - 18;
      const yMax = Math.min(cur.y + 12, (cur.y + prevY) / 2);
      const yMin = Math.max(cur.y - 12, (cur.y + nextY) / 2);

      const band = items.filter((it) => it.y <= yMax && it.y > yMin);
      const joinCol = (list: readonly PdfItem[]): string =>
        words(
          [...list]
            .sort((a, b) => b.y - a.y || a.x - b.x)
            .map((it) => it.str.trim())
            .join(' '),
        );

      const rawName = joinCol(band.filter((it) => it.x < 170));
      const rawParty = joinCol(
        band.filter(
          (it) =>
            it.x >= 170 && it.x < 270 && !/^(?:PARTY|PRECINCT COMMITTEEMAN)$/iu.test(it.str.trim()),
        ),
      );
      const rawOffice = joinCol(
        band.filter((it) => it.x >= 270 && it.x < 495 && !/^OFFICE TITLE$/iu.test(it.str.trim())),
      );
      const rawDate = joinCol(
        band.filter(
          (it) =>
            it.x >= 495 &&
            !/^FILED DATE$/iu.test(it.str.trim()) &&
            !/^PAGE \d+/iu.test(it.str.trim()),
        ),
      );

      const party = normalizeInMajorParty(rawParty);
      if (rawName === '' || party === null || rawOffice === '') continue;

      if (WITHDRAWAL_CUE_RE.test(rawName) || WITHDRAWAL_CUE_RE.test(rawOffice)) {
        skippedWithdrawn += 1;
        continue;
      }
      if (looksPersonal(rawName) || looksPersonal(rawOffice)) {
        skippedPersonal += 1;
        continue;
      }

      const parsed = parseInCommitteemanOffice(rawOffice);
      if (parsed === null) {
        unparsedRows.push(rawOffice);
        continue;
      }

      filers.push({
        name: rawName,
        party,
        county: parsed.county,
        precinctLabel: parsed.precinctLabel,
        office: rawOffice,
        filedDate: rawDate || null,
        withdrawn: false,
        sourceUrl,
      });
    }
  }

  return {
    filers,
    skippedPersonal,
    skippedWithdrawn,
    unparsedRows: withoutContact(unparsedRows),
  };
}

/** Parses raw 2024 abbreviated candidate list PDF bytes using `pdfItems` (injectable for tests). */
export async function parseIn2024CandidateListPdf(
  bytes: Buffer | Uint8Array,
  options: {
    readonly sourceUrl?: string | undefined;
    readonly readPdf?: PdfItemsReader | undefined;
  } = {},
): Promise<InCandidateListParseResult> {
  const reader = options.readPdf ?? pdfItems;
  const pages = await reader(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return parseIn2024CandidateListPdfItems(pages, options.sourceUrl);
}

export type InPrimaryCsvInput =
  | {
      readonly electionDate: string;
      readonly certified: boolean;
      readonly csv: Readable | string | Uint8Array;
      readonly sourceUrl?: string | undefined;
    }
  | {
      readonly electionDate: string;
      readonly certified: boolean;
      readonly parsedCsv: InPrecinctCommitteemenCsvResult;
      readonly sourceUrl?: string | undefined;
    };

export type InCandidateListInput = {
  /** Primary election date this filing list belongs to (`2024-05-07` or `2026-05-05`). */
  readonly electionDate: string;
  /** Publication date of the candidate list (`asOf`). */
  readonly listDate: string;
  /** Pre-parsed candidate list result (from `parseIn2026CandidateListXlsx` or `parseIn2024CandidateListPdf`). */
  readonly parsed: InCandidateListParseResult;
  /**
   * Optional normalized candidate keys (`inCommitteemanCandidateKey(county, party, name)`) for
   * candidates known to have withdrawn after the list date (especially the 2024-02-13 PDF).
   */
  readonly withdrawnCandidateKeys?: ReadonlySet<string> | undefined;
};

export type InPrecinctCommitteemenBuildInput = {
  readonly readOn: string;
  readonly certifiedPrimaries: readonly InPrimaryCsvInput[];
  readonly candidateLists?: readonly InCandidateListInput[] | undefined;
};

export type InPrecinctCommitteemenBuildResult = {
  readonly rows: readonly DirectoryRow[];
  readonly certifiedWinners: number;
  readonly splitRowsDeduplicated: number;
  readonly loneFilers: number;
  readonly skippedUncertified: number;
  readonly skippedLoneFilerInCertified: number;
  readonly skippedMultiFiler: number;
  readonly skippedWithdrawn: number;
  readonly droppedContact: number;
  readonly unread: readonly string[];
};

/**
 * Builds Indiana's party-post `DirectoryRow` records for both parties' precinct committeemen:
 * 1. Streams certified `2024Primary` (Republican) and `2026Primary` (Democratic) CSV files and
 *    emits deduplicated `Winner === 'Yes'` winners.
 * 2. Evaluates optional primary candidate filing lists and emits lone filers (`unopposed, not on
 *    ballot`) ONLY where the contest and candidate do not appear in the certified primary results
 *    and no withdrawal is recorded.
 */
export async function buildInPrecinctCommitteemenRows(
  input: InPrecinctCommitteemenBuildInput,
): Promise<InPrecinctCommitteemenBuildResult> {
  if (!IsoDateSchema.safeParse(input.readOn).success) {
    throw new Error(`Invalid readOn date: ${input.readOn}`);
  }

  const certifiedContestKeys = new Set<string>();
  const certifiedCandidateKeys = new Set<string>();
  const csvResults: InPrecinctCommitteemenCsvResult[] = [];
  let skippedUncertified = 0;
  let splitRowsDeduplicated = 0;
  const unread: string[] = [];

  for (const cycle of input.certifiedPrimaries) {
    if (!cycle.certified) {
      skippedUncertified += 1;
      continue;
    }
    const parsed =
      'parsedCsv' in cycle
        ? cycle.parsedCsv
        : await parseInPrecinctCommitteemenCsvStream(
            cycle.csv instanceof Readable ? cycle.csv : Readable.from([cycle.csv]),
            {
              electionDate: cycle.electionDate,
              certified: true,
              sourceUrl: cycle.sourceUrl,
            },
          );
    csvResults.push(parsed);
    splitRowsDeduplicated += parsed.splitRowsDeduplicated;
    for (const k of parsed.certifiedContestKeys) certifiedContestKeys.add(k);
    for (const k of parsed.certifiedCandidateKeys) certifiedCandidateKeys.add(k);
    unread.push(...parsed.unparsedOffices);
  }

  const rawRows: DirectoryRow[] = [];
  const emittedKeys = new Set<string>();
  let certifiedWinners = 0;
  let loneFilers = 0;
  let skippedLoneFilerInCertified = 0;
  let skippedMultiFiler = 0;
  let skippedWithdrawn = 0;

  // 1. Emit certified primary winners first.
  for (const parsed of csvResults) {
    const year = Number(parsed.electionDate.slice(0, 4));
    const termEnd = termEndForCycle(parsed.electionDate);
    for (const winner of parsed.winners) {
      const display = normalizeDisplayName(winner.nameOnBallot);
      const holder = holderName(display);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(display, holder)
      ) {
        unread.push(`${winner.county} | ${winner.precinctLabel} | ${winner.nameOnBallot}`);
        continue;
      }

      const seatLabel = normalizeInCountyPrecinctLabel(winner.county, winner.precinctLabel);
      const contestKey = inCommitteemanContestKey(winner.county, winner.party, seatLabel);
      certifiedContestKeys.add(contestKey);
      const dedupKey = `${contestKey}|${holder.full.toLowerCase()}`;
      if (emittedKeys.has(dedupKey)) continue;
      emittedKeys.add(dedupKey);

      rawRows.push(
        directoryRow({
          directory: IN_PRECINCT_COMMITTEEMEN.key,
          unit: {
            state: 'IN',
            name: formatCountyPartyUnitName(winner.county, winner.party),
            kind: null,
            county: formatCountyLabel(winner.county),
          },
          officeTitle: 'Precinct Committeeman',
          seat: seatLabel,
          holder,
          party: winner.party,
          termEnd,
          termYears: 4,
          selection: 'elected',
          electionMonth: 5,
          electionYears: [year],
          sourceUrl: winner.sourceUrl,
          quote: words(
            `${formatCountyLabel(winner.county)} | ${winner.party} Precinct Committeeman | ${seatLabel} | ${winner.electionDate} certified winner | ${holder.full}`,
          ),
          readOn: input.readOn,
          asOf: winner.electionDate,
        }),
      );
      certifiedWinners += 1;
    }
  }

  // 2. Emit lone filers ONLY where the certified results file omits the contest and candidate.
  for (const list of input.candidateLists ?? []) {
    if (!IsoDateSchema.safeParse(list.electionDate).success) {
      throw new Error(`Invalid candidate list electionDate: ${list.electionDate}`);
    }
    if (!IsoDateSchema.safeParse(list.listDate).success) {
      throw new Error(`Invalid candidate list listDate: ${list.listDate}`);
    }
    skippedWithdrawn += list.parsed.skippedWithdrawn;
    unread.push(...list.parsed.unparsedRows);

    const byContest = new Map<string, InCommitteemanFiler[]>();
    for (const filer of list.parsed.filers) {
      const normalizedLabel = normalizeInCountyPrecinctLabel(filer.county, filer.precinctLabel);
      const contestKey = inCommitteemanContestKey(filer.county, filer.party, normalizedLabel);
      let group = byContest.get(contestKey);
      if (group === undefined) {
        group = [];
        byContest.set(contestKey, group);
      }
      group.push({ ...filer, precinctLabel: normalizedLabel });
    }

    const year = Number(list.electionDate.slice(0, 4));
    const termEnd = termEndForCycle(list.electionDate);

    for (const [contestKey, group] of byContest) {
      // Never override a contest that appeared in the certified results file.
      if (certifiedContestKeys.has(contestKey)) {
        skippedLoneFilerInCertified += 1;
        continue;
      }

      // Deduplicate identical names within the same contest before checking lone-filer cardinality.
      const uniqueByName = new Map<string, InCommitteemanFiler>();
      for (const filer of group) {
        const candKey = inCommitteemanCandidateKey(filer.county, filer.party, filer.name);
        if (!uniqueByName.has(candKey)) {
          uniqueByName.set(candKey, filer);
        }
      }
      if (uniqueByName.size !== 1) {
        skippedMultiFiler += 1;
        continue;
      }

      const onlyEntry = [...uniqueByName.entries()][0];
      if (onlyEntry === undefined) continue;
      const [candKey, filer] = onlyEntry;

      // Reject if the candidate already appeared on any certified committeeman ballot in the county
      // (guards against renamed precinct labels between the filing list and certified ballot).
      if (certifiedCandidateKeys.has(candKey)) {
        skippedLoneFilerInCertified += 1;
        continue;
      }

      // Reject known withdrawals posted after the filing list publication date.
      if (filer.withdrawn || list.withdrawnCandidateKeys?.has(candKey) === true) {
        skippedWithdrawn += 1;
        continue;
      }

      const display = normalizeDisplayName(filer.name);
      const holder = holderName(display);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(display, holder)
      ) {
        unread.push(`${filer.county} | ${filer.precinctLabel} | ${filer.name}`);
        continue;
      }

      const dedupKey = `${contestKey}|${holder.full.toLowerCase()}`;
      if (emittedKeys.has(dedupKey)) continue;
      emittedKeys.add(dedupKey);

      rawRows.push(
        directoryRow({
          directory: IN_PRECINCT_COMMITTEEMEN.key,
          unit: {
            state: 'IN',
            name: formatCountyPartyUnitName(filer.county, filer.party),
            kind: null,
            county: formatCountyLabel(filer.county),
          },
          officeTitle: 'Precinct Committeeman',
          seat: filer.precinctLabel,
          holder,
          party: filer.party,
          termEnd,
          termYears: 4,
          selection: 'elected',
          electionMonth: 5,
          electionYears: [year],
          sourceUrl: filer.sourceUrl,
          quote: words(
            `${formatCountyLabel(filer.county)} | ${filer.party} Precinct Committeeman | ${filer.precinctLabel} | unopposed, not on ballot | ${holder.full}`,
          ),
          readOn: input.readOn,
          asOf: list.listDate,
        }),
      );
      loneFilers += 1;
    }
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    certifiedWinners,
    splitRowsDeduplicated,
    loneFilers,
    skippedUncertified,
    skippedLoneFilerInCertified,
    skippedMultiFiler,
    skippedWithdrawn,
    droppedContact: clean.droppedContact,
    unread: withoutContact(unread),
  };
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function streamUrlBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly finalUrl: string }
  | { readonly kind: 'error'; readonly read: DirectoryRead }
> {
  const directory = IN_PRECINCT_COMMITTEEMEN.key;
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'IN',
      maxBytes,
      transientStream: true,
    },
    async (stream, meta) => {
      if (meta.status !== 200) return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    return { kind: 'error', read: readFailure(directory, failureOf(url, res)) };
  }
  if (res.status !== 200 || res.aborted) {
    return { kind: 'error', read: { kind: 'format', directory, url } };
  }
  return { kind: 'ok', bytes: concatUint8Arrays(chunks), finalUrl: res.finalUrl };
}

export type ReadInPrecinctCommitteemenOptions = {
  readonly readPdf?: PdfItemsReader | undefined;
  readonly withdrawn2024CandidateKeys?: ReadonlySet<string> | undefined;
  readonly withdrawn2026CandidateKeys?: ReadonlySet<string> | undefined;
};

/**
 * Reads Indiana's official precinct committeemen roster across both parties by transiently
 * streaming:
 * 1. `2024Primary` (`settings.json` + `AllOfficeResults.csv`) for certified Republican winners,
 * 2. `2026Primary` (`settings.json` + `AllOfficeResults.csv`) for certified Democratic winners,
 * 3. the 2026 Secretary of State abbreviated XLSX filing list for unopposed Democratic lone filers,
 * 4. the 2024 Secretary of State abbreviated PDF filing list for unopposed Republican lone filers.
 *
 * Strictly requires `Root.Certified === 'T'` on both primary settings payloads and never writes
 * raw primary CSVs or candidate lists to storage.
 */
export async function readInPrecinctCommitteemen(
  ctx: RunContext,
  options: ReadInPrecinctCommitteemenOptions = {},
): Promise<DirectoryRead> {
  const directory = IN_PRECINCT_COMMITTEEMEN.key;

  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  const recordNonFatalFailure = (url: string, read: DirectoryRead): DirectoryRead | null => {
    if (read.kind === 'deferred') return read;
    if (read.kind === 'refused') {
      refused.push(url);
      return null;
    }
    failed.push(url);
    return null;
  };

  const streamPrimaryCsv = async (
    url: string,
    electionDate: string,
  ): Promise<
    | { readonly kind: 'ok'; readonly parsed: InPrecinctCommitteemenCsvResult }
    | { readonly kind: 'error'; readonly read: DirectoryRead }
  > => {
    const state: { parsed: InPrecinctCommitteemenCsvResult | null; failed: boolean } = {
      parsed: null,
      failed: false,
    };
    const res = await ctx.fetcher.stream(
      {
        url,
        class: 'adapter',
        state: 'IN',
        maxBytes: MAX_PRIMARY_CSV_BYTES,
        transientStream: true,
      },
      async (stream, meta) => {
        if (meta.status !== 200) return 'abort';
        try {
          state.parsed = await parseInPrecinctCommitteemenCsvStream(stream, {
            electionDate,
            certified: true,
            sourceUrl: url,
          });
          return 'done';
        } catch {
          state.failed = true;
          return 'abort';
        }
      },
    );
    if (res.kind !== 'streamed') {
      return { kind: 'error', read: readFailure(directory, failureOf(url, res)) };
    }
    if (res.status !== 200 || res.aborted || state.failed || state.parsed === null) {
      return { kind: 'error', read: { kind: 'format', directory, url } };
    }
    return { kind: 'ok', parsed: state.parsed };
  };

  const certifiedPrimaries: {
    readonly electionDate: string;
    readonly certified: boolean;
    readonly parsedCsv: InPrecinctCommitteemenCsvResult;
    readonly sourceUrl: string;
  }[] = [];
  const candidateLists: {
    readonly electionDate: string;
    readonly listDate: string;
    readonly parsed: InCandidateListParseResult;
    readonly withdrawnCandidateKeys?: ReadonlySet<string> | undefined;
  }[] = [];

  // 2024 Republican primary track (independent from 2026 Democratic track so a single missing
  // file does not drop the other party's rows).
  let electionDate2024: string | null = null;
  const settings2024Res = await streamUrlBytes(
    ctx,
    IN_2024_PRIMARY_SETTINGS_URL,
    MAX_SETTINGS_BYTES,
  );
  if (settings2024Res.kind === 'ok') {
    documents += 1;
    let settings2024;
    try {
      settings2024 = validateInSettings(settings2024Res.bytes);
    } catch {
      return { kind: 'format', directory, url: IN_2024_PRIMARY_SETTINGS_URL };
    }
    electionDate2024 = settings2024.electionDate;
    const csv2024Res = await streamPrimaryCsv(IN_2024_PRIMARY_CSV_URL, settings2024.electionDate);
    if (csv2024Res.kind === 'ok') {
      documents += 1;
      certifiedPrimaries.push({
        electionDate: settings2024.electionDate,
        certified: settings2024.certified,
        parsedCsv: csv2024Res.parsed,
        sourceUrl: IN_2024_PRIMARY_CSV_URL,
      });
    } else {
      const fatal = recordNonFatalFailure(IN_2024_PRIMARY_CSV_URL, csv2024Res.read);
      if (fatal !== null) return fatal;
    }
  } else {
    const fatal = recordNonFatalFailure(IN_2024_PRIMARY_SETTINGS_URL, settings2024Res.read);
    if (fatal !== null) return fatal;
  }

  // 2026 Democratic primary track.
  let electionDate2026: string | null = null;
  const settings2026Res = await streamUrlBytes(
    ctx,
    IN_2026_PRIMARY_SETTINGS_URL,
    MAX_SETTINGS_BYTES,
  );
  if (settings2026Res.kind === 'ok') {
    documents += 1;
    let settings2026;
    try {
      settings2026 = validateInSettings(settings2026Res.bytes);
    } catch {
      return { kind: 'format', directory, url: IN_2026_PRIMARY_SETTINGS_URL };
    }
    electionDate2026 = settings2026.electionDate;
    const csv2026Res = await streamPrimaryCsv(IN_2026_PRIMARY_CSV_URL, settings2026.electionDate);
    if (csv2026Res.kind === 'ok') {
      documents += 1;
      certifiedPrimaries.push({
        electionDate: settings2026.electionDate,
        certified: settings2026.certified,
        parsedCsv: csv2026Res.parsed,
        sourceUrl: IN_2026_PRIMARY_CSV_URL,
      });
    } else {
      const fatal = recordNonFatalFailure(IN_2026_PRIMARY_CSV_URL, csv2026Res.read);
      if (fatal !== null) return fatal;
    }
  } else {
    const fatal = recordNonFatalFailure(IN_2026_PRIMARY_SETTINGS_URL, settings2026Res.read);
    if (fatal !== null) return fatal;
  }

  // Only read a party's lone-filer candidate list when that year's certified primary CSV loaded,
  // so a missing certified CSV never lets lone filers bypass contested-primary deduplication.
  if (
    electionDate2026 !== null &&
    certifiedPrimaries.some((p) => p.sourceUrl === IN_2026_PRIMARY_CSV_URL)
  ) {
    const xlsx2026Res = await streamUrlBytes(
      ctx,
      IN_2026_CANDIDATE_LIST_XLSX_URL,
      MAX_CANDIDATE_LIST_BYTES,
    );
    if (xlsx2026Res.kind === 'ok') {
      documents += 1;
      try {
        const parsed2026Xlsx = parseIn2026CandidateListXlsx(
          xlsx2026Res.bytes,
          xlsx2026Res.finalUrl,
        );
        candidateLists.push({
          electionDate: electionDate2026,
          listDate: IN_2026_CANDIDATE_LIST_DATE,
          parsed: parsed2026Xlsx,
          withdrawnCandidateKeys: options.withdrawn2026CandidateKeys,
        });
      } catch {
        failed.push(IN_2026_CANDIDATE_LIST_XLSX_URL);
      }
    } else {
      const fatal = recordNonFatalFailure(IN_2026_CANDIDATE_LIST_XLSX_URL, xlsx2026Res.read);
      if (fatal !== null) return fatal;
    }
  }

  if (
    electionDate2024 !== null &&
    certifiedPrimaries.some((p) => p.sourceUrl === IN_2024_PRIMARY_CSV_URL)
  ) {
    const pdf2024Res = await streamUrlBytes(
      ctx,
      IN_2024_CANDIDATE_LIST_PDF_URL,
      MAX_CANDIDATE_LIST_BYTES,
    );
    if (pdf2024Res.kind === 'ok') {
      documents += 1;
      try {
        const parsed2024Pdf = await parseIn2024CandidateListPdf(pdf2024Res.bytes, {
          sourceUrl: pdf2024Res.finalUrl,
          readPdf: options.readPdf,
        });
        candidateLists.push({
          electionDate: electionDate2024,
          listDate: IN_2024_CANDIDATE_LIST_DATE,
          parsed: parsed2024Pdf,
          withdrawnCandidateKeys: options.withdrawn2024CandidateKeys,
        });
      } catch {
        failed.push(IN_2024_CANDIDATE_LIST_PDF_URL);
      }
    } else {
      const fatal = recordNonFatalFailure(IN_2024_CANDIDATE_LIST_PDF_URL, pdf2024Res.read);
      if (fatal !== null) return fatal;
    }
  }

  if (certifiedPrimaries.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? IN_2026_PRIMARY_SETTINGS_URL,
        status: null,
      };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? IN_2026_PRIMARY_SETTINGS_URL };
  }

  const built = await buildInPrecinctCommitteemenRows({
    readOn: ctx.today,
    certifiedPrimaries,
    candidateLists,
  });

  if (built.rows.length === 0) {
    return { kind: 'format', directory, url: IN_2026_PRIMARY_CSV_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: built.rows,
    counts: countsOf(built.rows, documents, built.droppedContact, built.unread.length),
    refused,
    failed,
    unreadLines: [...built.unread],
  };
}
