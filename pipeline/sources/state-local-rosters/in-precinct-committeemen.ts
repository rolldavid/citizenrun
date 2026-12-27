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
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import {
  IN_2026_PRIMARY_CSV_URL,
  inCommitteemanCandidateKey,
  inCommitteemanContestKey,
  normalizeInMajorParty,
  parseInCommitteemanOffice,
  parseInPrecinctCommitteemenCsvStream,
} from '../state-results/in.ts';
import type { InPrecinctCommitteemenCsvResult } from '../state-results/in.ts';
import {
  cleanRows,
  directoryRow,
  hasUnsafeComma,
  holderName,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['in-precinct-committeemen'] as const;

export const IN_2026_CANDIDATE_LIST_XLSX_URL =
  'https://www.in.gov/dA/916c64d0f5/Primary-Candidate-List-3.25.26.xlsx?language_id=1';
export const IN_2024_CANDIDATE_LIST_PDF_URL =
  'https://www.in.gov/sos/elections/files/rpt_CandidateListPrimary_Short2.13.pdf';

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
    decision: 'refuse',
    url: 'https://www.in.gov/core/terms_of_use.html',
    sentence:
      'in.gov terms of use restrict automated collection; parses verified archived certified primary AllOfficeResults.csv exports (Certified=T) and Secretary of State abbreviated candidate lists.',
    readOn: '2026-12-27',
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
    'Party committee posts (not public seats): Republican committeemen elected May 2024 (term to May 2028) and Democratic committeemen elected May 2026 (term to May 2030). Deduplicates split-precinct CSV rows and seats unopposed lone filers only where the certified results file omits the contest and no withdrawal is recorded.',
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
  if (/^[A-Z][A-Z .',-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = cleaned
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI),?$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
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

export type InPrimaryCsvInput = {
  readonly electionDate: string;
  readonly certified: boolean;
  readonly csv: Readable | string | Uint8Array;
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
    const stream = cycle.csv instanceof Readable ? cycle.csv : Readable.from([cycle.csv]);
    const parsed = await parseInPrecinctCommitteemenCsvStream(stream, {
      electionDate: cycle.electionDate,
      certified: true,
      sourceUrl: cycle.sourceUrl,
    });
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

      const contestKey = inCommitteemanContestKey(
        winner.county,
        winner.party,
        winner.precinctLabel,
      );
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
          seat: winner.precinctLabel,
          holder,
          party: winner.party,
          termEnd,
          termYears: 4,
          selection: 'elected',
          electionMonth: 5,
          electionYears: [year],
          sourceUrl: winner.sourceUrl,
          quote: words(
            `${formatCountyLabel(winner.county)} | ${winner.party} Precinct Committeeman | ${winner.precinctLabel} | ${winner.electionDate} certified winner | ${holder.full}`,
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
      const contestKey = inCommitteemanContestKey(filer.county, filer.party, filer.precinctLabel);
      let group = byContest.get(contestKey);
      if (group === undefined) {
        group = [];
        byContest.set(contestKey, group);
      }
      group.push(filer);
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
