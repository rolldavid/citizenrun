// Massachusetts ward party committee rosters for Boston (22 wards, Democratic and Republican) and
// Cambridge (11 wards, Democratic) elected at the March 5, 2024 Presidential Primary
// (M.G.L. c. 52, §§ 2, 9; four-year term running through 30 days after the March 7, 2028
// presidential primary).
//
// Each official PDF prints the exact seat limit per ward ("VOTE FOR UP TO N - WARD W" in Boston;
// "WARD W (elect N)" in Cambridge). This reader enforces that printed seat ceiling strictly —
// never taking more names than the ward's printed seat count and omitting cutoff ties — and drops
// GROUP lines, blanks, ALL OTHERS, and Boston "(Write-In)" rows.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { cleanPartyHolder, partyPersonId, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = [
  'ma-boston-democratic-ward-committees',
  'ma-boston-republican-ward-committees',
  'ma-cambridge-democratic-ward-committees',
  'ma-somerville-ward-committees',
] as const;

type BostonCambridgeSourceId =
  | 'ma-boston-democratic-ward-committees'
  | 'ma-boston-republican-ward-committees'
  | 'ma-cambridge-democratic-ward-committees';

export const BOSTON_DEMOCRATIC_WARD_PDF_URL =
  'https://www.boston.gov/sites/default/files/file/2024/04/014%20-%202024%20-%2003-05-24%20-%20Democratic%20Ward%20Committee%20-%20All%20wards.pdf';
export const BOSTON_REPUBLICAN_WARD_PDF_URL =
  'https://www.boston.gov/sites/default/files/file/2024/04/114%20-%202024%20-%2003-05-24%20-%20Republican%20Ward%20Committee%20-%20All%20wards.pdf';
export const CAMBRIDGE_DEMOCRATIC_WARD_PDF_URL =
  'https://www.cambridgema.gov/-/media/files/electioncommission/2024presidentialprimary/democraticwardcommittee2024.pdf';
export const SOMERVILLE_ARCHIVE_SEARCH_URL =
  'https://electionarchive.somervillema.gov/eng/contests/search/date%3A2024-03-05';
export const SOMERVILLE_PRIMARY_PDF_URL =
  'https://electionarchive.somervillema.gov/files/serve/114/is_dl:1';
export const SOMERVILLE_RECOUNT_NOTICE_URL =
  'https://www.somervillema.gov/events/2024/03/21/democratic-ward-committee-recounts';

const SEP = ' … ';
const MAX_PDF_BYTES = 5_000_000;
const PRIMARY_DATE = '2024-03-05';
// Thirty days after the next presidential primary on March 7, 2028 (M.G.L. c. 52, § 2).
const TERM_END_DATE = '2028-04-06';

const MA_WARD_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termEnd',
  'bodySize',
  'asOf',
  'bodyPage',
] as const;

export const MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MA',
  name: 'Boston Democratic Ward Committee Results — March 5, 2024 Presidential Primary',
  publisher: 'City of Boston Election Department',
  url: BOSTON_DEMOCRATIC_WARD_PDF_URL,
  hosts: ['www.boston.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MA_WARD_FIELDS],
  notes:
    'Official City of Boston Election Department March 5, 2024 Presidential Primary Democratic Ward Committee totals PDF covering all 22 wards. Enforces each ward printed seat limit (VOTE FOR UP TO N), drops GROUP/Write-In/blank rows, and contains zero personal contact fields.',
};

export const MA_BOSTON_REPUBLICAN_WARD_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MA',
  name: 'Boston Republican Ward Committee Results — March 5, 2024 Presidential Primary',
  publisher: 'City of Boston Election Department',
  url: BOSTON_REPUBLICAN_WARD_PDF_URL,
  hosts: ['www.boston.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MA_WARD_FIELDS],
  notes:
    'Official City of Boston Election Department March 5, 2024 Presidential Primary Republican Ward Committee totals PDF covering all 22 wards. Enforces each ward printed seat limit (VOTE FOR UP TO N), drops GROUP/Write-In/blank rows, and contains zero personal contact fields.',
};

export const MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MA',
  name: 'Cambridge Democratic Ward Committee Totals — March 5, 2024 Presidential Primary',
  publisher: 'Cambridge Election Commission',
  url: CAMBRIDGE_DEMOCRATIC_WARD_PDF_URL,
  hosts: ['www.cambridgema.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...MA_WARD_FIELDS],
  notes:
    'Official Cambridge Election Commission March 5, 2024 Presidential Primary Democratic Ward Committee totals PDF covering all 11 wards. Enforces each ward printed seat limit (elect N), drops aggregate Write-in (all others) rows, and contains zero personal contact fields.',
};

export const MA_SOMERVILLE_WARD_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'MA',
  name: 'Somerville Ward Committee Results & Recounts — March 5, 2024 Presidential Primary',
  publisher: 'City of Somerville Elections Department',
  url: SOMERVILLE_ARCHIVE_SEARCH_URL,
  hosts: ['electionarchive.somervillema.gov', 'www.somervillema.gov'],
  form: 'html',
  cadence: 'monthly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: [...MA_WARD_FIELDS],
  notes:
    'City of Somerville March 5, 2024 Presidential Primary archive, official printed PDF totals, and March 21 Democratic recount (Wards 1, 2, 3, 6) across all 21 Ward Committee contests (Dem/Rep/Lib). Reconciles HTML-shortfall wards to PDF totals and keeps Ward 5 45-for-35 cutoff as election/candidacy evidence separate from current membership.',
};

export const MA_WARD_COMMITTEE_SOURCES: readonly DirectorySource[] = [
  MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES,
  MA_BOSTON_REPUBLICAN_WARD_COMMITTEES,
  MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES,
] as const;

type MaWardSpec = {
  readonly source: DirectorySource;
  readonly city: 'Boston' | 'Cambridge';
  readonly county: string;
  readonly party: 'democratic' | 'republican';
  readonly expectedWards: number;
};

const SPECS: Readonly<Record<BostonCambridgeSourceId, MaWardSpec>> = {
  'ma-boston-democratic-ward-committees': {
    source: MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES,
    city: 'Boston',
    county: 'Suffolk County',
    party: 'democratic',
    expectedWards: 22,
  },
  'ma-boston-republican-ward-committees': {
    source: MA_BOSTON_REPUBLICAN_WARD_COMMITTEES,
    city: 'Boston',
    county: 'Suffolk County',
    party: 'republican',
    expectedWards: 22,
  },
  'ma-cambridge-democratic-ward-committees': {
    source: MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES,
    city: 'Cambridge',
    county: 'Middlesex County',
    party: 'democratic',
    expectedWards: 11,
  },
};

const SKIP_LABEL_RE =
  /^(?:vote|cand|all\s+oth|blank|write|total|group|ballot|times|scatter|invalid|===|ward|precinct|no\s+pref|over|under|misc|city|democrat|republic|page\b)/iu;
const BOSTON_WRITE_IN_RE = /\(\s*write[-\s]?in\s*\)/iu;
const CAMBRIDGE_WI_PREFIX_RE = /^WI\s*[-–—]\s*/iu;

/** True while the March 5, 2024 MA ward committee four-year term remains active. */
export function maWardCommitteePeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2024-04-04' && day < TERM_END_DATE;
}

/**
 * Groups positioned PDF text items into visual rows, tolerating small baseline offsets (e.g.
 * Boston candidate names offset by ~2pt from their precinct vote counts).
 */
function clusterPdfRows(items: readonly PdfItem[], yTolerance = 3.5): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const clusters: { y: number; items: PdfItem[] }[] = [];
  for (const item of sorted) {
    const last = clusters[clusters.length - 1];
    if (last !== undefined && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push(item);
    } else {
      clusters.push({ y: item.y, items: [item] });
    }
  }
  return clusters.map((cluster) => cluster.items.sort((a, b) => a.x - b.x));
}

type WardCandidate = {
  readonly rawName: string;
  readonly holder: HolderName;
  readonly votes: number;
};

/**
 * Selects up to `seatLimit` winners strictly by descending total votes, rejecting any candidate
 * tied at the cutoff so the returned count never exceeds the printed seat limit.
 */
function pickWardWinners(
  candidates: readonly WardCandidate[],
  seatLimit: number,
): readonly WardCandidate[] {
  const positive = candidates.filter((c) => c.votes > 0);
  if (positive.length === 0 || seatLimit <= 0) return [];
  const sorted = [...positive].sort((a, b) => b.votes - a.votes);
  if (sorted.length <= seatLimit) return sorted;
  const cutoffVotes = sorted[seatLimit - 1]?.votes ?? 0;
  const nextVotes = sorted[seatLimit]?.votes ?? -1;
  if (cutoffVotes === nextVotes) {
    return sorted.filter((c) => c.votes > cutoffVotes);
  }
  return sorted.slice(0, seatLimit);
}

/**
 * Pure: parses positioned PDF pages for Boston or Cambridge March 5, 2024 ward committee totals
 * into ward-scoped `DirectoryRow` records targeting the `party:MA:ward:...` jurisdictions.
 */
export function parseMaWardCommitteePages(
  sourceKey: BostonCambridgeSourceId,
  pages: readonly (readonly PdfItem[])[],
  readOn: string,
): DirectoryRead {
  const spec = SPECS[sourceKey];
  const { url } = spec.source;
  const invalid = { kind: 'format', directory: sourceKey, url } as const;
  if (!maWardCommitteePeriod(readOn) || pages.length === 0) return invalid;

  const firstPageText = pages[0]?.map((it) => it.str).join(' ') ?? '';
  if (!/MARCH\s+5,\s*2024/iu.test(firstPageText)) return invalid;
  if (spec.city === 'Boston') {
    const partyWord = spec.party === 'democratic' ? /DEMOCRATIC/iu : /REPUBLICAN/iu;
    if (!/CITY\s+OF\s+BOSTON/iu.test(firstPageText) || !partyWord.test(firstPageText)) {
      return invalid;
    }
  } else if (
    !/Cambridge,\s*Massachusetts/iu.test(firstPageText) ||
    !/Democratic\s+Presidential\s+Primary/iu.test(firstPageText)
  ) {
    return invalid;
  }

  let currentWard: number | null = null;
  const seatLimits = new Map<number, number>();
  const wardCandidates = new Map<number, WardCandidate[]>();
  let unread = 0;

  for (const page of pages) {
    for (const row of clusterPdfRows(page)) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (!fullLine) continue;

      if (spec.city === 'Boston') {
        const bostonHeader = /VOTE\s+FOR\s+UP\s+TO\s+(\d+)\s*-\s*WARD\s+(\d+)\b/iu.exec(fullLine);
        if (bostonHeader?.[1] && bostonHeader[2]) {
          const limit = Number(bostonHeader[1]);
          const ward = Number(bostonHeader[2]);
          if (ward >= 1 && ward <= spec.expectedWards && limit >= 1 && limit <= 35) {
            currentWard = ward;
            seatLimits.set(ward, limit);
          }
          continue;
        }
      } else {
        const cambridgeHeader = /^WARD\s+(\d+)\s*\(\s*elect\s+(\d+)\s*\)/iu.exec(fullLine);
        if (cambridgeHeader?.[1] && cambridgeHeader[2]) {
          const ward = Number(cambridgeHeader[1]);
          const limit = Number(cambridgeHeader[2]);
          if (ward >= 1 && ward <= spec.expectedWards && limit >= 1 && limit <= 35) {
            currentWard = ward;
            seatLimits.set(ward, limit);
          }
          continue;
        }
      }

      if (currentWard === null) continue;

      const labelParts: string[] = [];
      const numbers: number[] = [];
      for (const item of row) {
        const token = words(item.str);
        if (!token) continue;
        if (/^[\d,]+$/u.test(token)) {
          numbers.push(Number(token.replaceAll(',', '')));
        } else if (numbers.length === 0) {
          labelParts.push(token);
        }
      }

      const rawLabel = words(labelParts.join(' '));
      if (!rawLabel || numbers.length === 0) continue;
      if (SKIP_LABEL_RE.test(rawLabel)) continue;
      if (BOSTON_WRITE_IN_RE.test(rawLabel)) continue;

      const totalVotes = numbers[numbers.length - 1] ?? 0;
      if (numbers.length >= 2) {
        const precinctSum = numbers.slice(0, -1).reduce((sum, n) => sum + n, 0);
        if (precinctSum !== totalVotes) {
          unread += 1;
          continue;
        }
      }

      const strippedName =
        spec.city === 'Cambridge' ? words(rawLabel.replace(CAMBRIDGE_WI_PREFIX_RE, '')) : rawLabel;
      if (!/[A-Za-z]{2,}/u.test(strippedName) || !strippedName.includes(' ')) continue;

      const holder = cleanPartyHolder(strippedName);
      if (holder === null) {
        unread += 1;
        continue;
      }

      const list = wardCandidates.get(currentWard) ?? [];
      list.push({ rawName: rawLabel, holder, votes: totalVotes });
      wardCandidates.set(currentWard, list);
    }
  }

  if (seatLimits.size !== spec.expectedWards) return invalid;

  const partyLabel = spec.party === 'democratic' ? 'Democratic' : 'Republican';
  const pickedByWard: {
    readonly ward: number;
    readonly seatLimit: number;
    readonly winner: WardCandidate;
  }[] = [];

  for (const [ward, seatLimit] of [...seatLimits.entries()].sort((a, b) => a[0] - b[0])) {
    const rawList = wardCandidates.get(ward) ?? [];
    // Deduplicate identical person rows within the same ward before applying the seat cap.
    const byPerson = new Map<string, WardCandidate>();
    for (const cand of rawList) {
      const pid = partyPersonId(cand.holder);
      const prev = byPerson.get(pid);
      if (prev === undefined || cand.votes > prev.votes) {
        byPerson.set(pid, cand);
      }
    }
    const winners = pickWardWinners([...byPerson.values()], seatLimit);
    for (const winner of winners) {
      pickedByWard.push({ ward, seatLimit, winner });
    }
  }

  // Withhold any person appearing in more than one ward of the same city and party.
  const seenCityWide = new Set<string>();
  const duplicateCityWide = new Set<string>();
  for (const item of pickedByWard) {
    const pid = partyPersonId(item.winner.holder);
    if (seenCityWide.has(pid)) duplicateCityWide.add(pid);
    seenCityWide.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of pickedByWard) {
    if (duplicateCityWide.has(partyPersonId(item.winner.holder))) {
      unread += 1;
      continue;
    }
    const wardUnitName = `${spec.city} Ward ${String(item.ward)} ${partyLabel} Ward Committee`;
    const row = directoryRow({
      directory: sourceKey,
      unit: {
        state: 'MA',
        kind: null,
        name: wardUnitName,
        county: spec.county,
      },
      officeTitle: 'Ward Committee Member',
      bodyName: wardUnitName,
      seat: `Ward ${String(item.ward)}`,
      holder: item.winner.holder,
      party: spec.party,
      selection: 'elected',
      termEnd: TERM_END_DATE,
      bodySize: item.seatLimit,
      bodyPage: url,
      sourceUrl: url,
      quote: [
        spec.source.publisher,
        'March 5, 2024 Presidential Primary',
        `Ward ${String(item.ward)} (seats: ${String(item.seatLimit)})`,
        `${partyLabel} Ward Committee`,
        item.winner.holder.full,
        `${String(item.winner.votes)} votes`,
      ].join(SEP),
      readOn,
      asOf: PRIMARY_DATE,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
  return {
    kind: 'ok',
    directory: sourceKey,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function readMaWardPdf(
  ctx: RunContext,
  sourceKey: BostonCambridgeSourceId,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const { url } = SPECS[sourceKey].source;
  if (!maWardCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: sourceKey, url };
  }
  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    state: 'MA',
    maxBytes: MAX_PDF_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(sourceKey, fetched);
  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(Buffer.from(fetched.bytes));
  } catch {
    return { kind: 'format', directory: sourceKey, url };
  }
  return parseMaWardCommitteePages(sourceKey, pages, ctx.today);
}

export const readMaBostonDemocraticWardCommittees = (
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
) => readMaWardPdf(ctx, SOURCE_IDS[0], deps);

export const readMaBostonRepublicanWardCommittees = (
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
) => readMaWardPdf(ctx, SOURCE_IDS[1], deps);

export const readMaCambridgeDemocraticWardCommittees = (
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
) => readMaWardPdf(ctx, SOURCE_IDS[2], deps);

// ===========================================================================
// CR-44 Extensions: Massachusetts OCPF Local Party Committee Index, Finance
// Report Reconciler, CPF-101 Member-Sheet Parser & Somerville Ward Reconciler
// ===========================================================================

export type OcpfPartyLabel = 'democratic' | 'republican' | 'libertarian' | 'other';

export type OcpfCommitteeScopeKind = 'ward' | 'town';

export type OcpfCommitteeReviewReason =
  'alias_needs_local_confirmation' | 'contradictory_cc_tc_label';

export type OcpfCommitteeScope = {
  readonly cpfId: string;
  readonly label: string;
  readonly party: OcpfPartyLabel;
  readonly municipality: string;
  readonly scopeKind: OcpfCommitteeScopeKind;
  readonly ward: string | null;
  readonly reviewReasons: readonly OcpfCommitteeReviewReason[];
};

export type OcpfRegisterParseResult = {
  readonly scopes: readonly OcpfCommitteeScope[];
  readonly excludedUmbrellaCityCommittees: readonly {
    readonly cpfId: string;
    readonly label: string;
    readonly municipality: string;
  }[];
  readonly contradictoryLabels: readonly OcpfCommitteeScope[];
  readonly aliasConfirmationScopes: readonly OcpfCommitteeScope[];
  readonly rejectedRecords: number;
  readonly clerkQueueMunicipalities: readonly string[];
};

const ALIAS_CONFIRMATION_MUNICIPALITIES: ReadonlySet<string> = new Set([
  'easthampton',
  'manchester',
  'manchester-by-the-sea',
  'north attleboro',
  'north attleborough',
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asStringField(value: unknown): string {
  if (typeof value === 'string') return words(value);
  if (typeof value === 'number' || typeof value === 'boolean') return words(String(value));
  return '';
}

function detectOcpfParty(label: string, rawParty: string): OcpfPartyLabel {
  const combined = `${rawParty} ${label}`.toLowerCase();
  if (/\bdemocrat(?:ic)?\b|\bdem\b/u.test(combined)) return 'democratic';
  if (/\brepublican\b|\brep\b|\bgop\b/u.test(combined)) return 'republican';
  if (/\blibertarian\b|\blib\b/u.test(combined)) return 'libertarian';
  return 'other';
}

function normalizeMuniName(raw: string): string {
  return words(raw.replace(/\b(?:city|town)\s+of\s+/iu, '').replace(/\s+(?:city|town)$/iu, ''));
}

/**
 * Parses Massachusetts OCPF Local Party Committee register records (`Category=L`).
 * - Verifies `accountType === 'L'`, `active === true`, and `candidate === false`.
 * - Resolves ward/town committee scopes while preserving Lawrence lettered wards (`Ward A`..`F`)
 *   and Framingham Town Committee despite Framingham's city suffix.
 * - Excludes unambiguous umbrella city committees (e.g. `Boston Democratic City Committee`).
 * - Flags contradictory CC/TC labels (`Attleboro D W1–6`, `Boston D W10` ending in `CC`;
 *   `Haverhill D W6–7` ending in `TC`) for election-return resolution.
 * - Tracks clerk-queue municipalities without any accepted routing key.
 */
export function parseOcpfLocalCommitteeRegister(
  rawRows: readonly unknown[],
  options: { readonly allMunicipalities?: readonly string[] } = {},
): OcpfRegisterParseResult {
  const scopes: OcpfCommitteeScope[] = [];
  const excludedUmbrellaCityCommittees: {
    readonly cpfId: string;
    readonly label: string;
    readonly municipality: string;
  }[] = [];
  let rejectedRecords = 0;
  const seenCpfIds = new Set<string>();

  for (const raw of rawRows) {
    const obj = asRecord(raw);
    if (obj === null) {
      rejectedRecords += 1;
      continue;
    }
    const accountType = asStringField(
      obj['accountType'] ?? obj['account_type'] ?? obj['category'],
    ).toUpperCase();
    const active = obj['active'] === true || obj['isActive'] === true;
    const candidate = obj['candidate'] === true || obj['isCandidate'] === true;
    const cpfId = asStringField(obj['cpfId'] ?? obj['cpf_id'] ?? obj['id']);
    const label = asStringField(
      obj['committeeName'] ?? obj['fullName'] ?? obj['name'] ?? obj['label'],
    );

    if (accountType !== 'L' || !active || candidate || cpfId === '' || label === '') {
      rejectedRecords += 1;
      continue;
    }
    if (looksPersonal(label) || seenCpfIds.has(cpfId)) {
      rejectedRecords += 1;
      continue;
    }
    seenCpfIds.add(cpfId);

    const rawParty = asStringField(obj['party'] ?? obj['partyAffiliation']);
    const party = detectOcpfParty(label, rawParty);

    // Extract ward designation — explicitly supporting both numeric wards (`Ward 10`, `W1`)
    // AND Lawrence's lettered wards (`Ward A`..`Ward F`, `W-A`).
    const wardMatch =
      /\bWard\s+([0-9]{1,2}[A-Z]?|[A-F])\b/iu.exec(label) ??
      /\bW(?:ard)?[- ]?([0-9]{1,2}|[A-F])\b/u.exec(label);
    const ward = wardMatch?.[1] ? wardMatch[1].toUpperCase() : null;

    const endsInCityCommittee =
      /\b(?:city\s+committee|CC)\s*$/iu.test(label) && !/\bward\s+committee\b/iu.test(label);
    const endsInTownCommittee = /\b(?:town\s+committee|TC)\s*$/iu.test(label);

    const rawMuniField = asStringField(obj['municipality'] ?? obj['city'] ?? obj['town']);
    const inferredMuni =
      rawMuniField !== ''
        ? normalizeMuniName(rawMuniField)
        : normalizeMuniName(
            label
              .replace(
                /\b(?:democratic|republican|libertarian|ward|town|city|committee|dem|rep|lib|cc|tc|wc)\b.*$/iu,
                '',
              )
              .trim(),
          );
    const municipality = inferredMuni || label;

    // Exclude unambiguous umbrella city committees (city committee with NO ward specifier).
    if (endsInCityCommittee && ward === null && !/\bframingham\b/iu.test(municipality)) {
      excludedUmbrellaCityCommittees.push({ cpfId, label, municipality });
      continue;
    }

    const reviewReasons: OcpfCommitteeReviewReason[] = [];
    if (ALIAS_CONFIRMATION_MUNICIPALITIES.has(municipality.toLowerCase())) {
      reviewReasons.push('alias_needs_local_confirmation');
    }

    // Flag contradictory CC/TC labels on ward committees for election-return resolution
    // (e.g., Attleboro D W1-6 ending in CC, Boston D W10 ending in CC, Haverhill D W6-7 ending in TC).
    if (ward !== null && (endsInCityCommittee || endsInTownCommittee)) {
      reviewReasons.push('contradictory_cc_tc_label');
    }

    // Framingham remains a Town Committee despite its city status!
    const isFraminghamTown = municipality.toLowerCase() === 'framingham' && ward === null;
    const scopeKind: OcpfCommitteeScopeKind = isFraminghamTown
      ? 'town'
      : ward !== null
        ? 'ward'
        : 'town';

    scopes.push({
      cpfId,
      label,
      party,
      municipality,
      scopeKind,
      ward: scopeKind === 'ward' ? ward : null,
      reviewReasons,
    });
  }

  const coveredMunis = new Set(scopes.map((s) => s.municipality.toLowerCase()));
  const clerkQueueMunicipalities = (options.allMunicipalities ?? []).filter(
    (m) => !coveredMunis.has(normalizeMuniName(m).toLowerCase()),
  );

  return {
    scopes,
    excludedUmbrellaCityCommittees,
    contradictoryLabels: scopes.filter((s) =>
      s.reviewReasons.includes('contradictory_cc_tc_label'),
    ),
    aliasConfirmationScopes: scopes.filter((s) =>
      s.reviewReasons.includes('alias_needs_local_confirmation'),
    ),
    rejectedRecords,
    clerkQueueMunicipalities,
  };
}

// ---------------------------------------------------------------------------
// OCPF LPC Finance Report Reconciler
// ---------------------------------------------------------------------------

export type OcpfLpcFinanceReport = {
  readonly reportId: string;
  readonly cpfId: string;
  readonly year: number;
  readonly reportTypeId: number;
  readonly description: string;
  readonly partyQuery: string;
  readonly revision?: number;
};

export type ReconciledOcpfCommitteeWatch = {
  readonly scope: OcpfCommitteeScope;
  readonly reportCount: number;
  readonly reports: readonly OcpfLpcFinanceReport[];
  readonly hasFinanceReport: boolean;
  readonly watchStatus: 'active_watch' | 'review_triggered';
  readonly triggersReviewOnly: true;
  readonly provesElection: false;
};

export type ReconcileOcpfReportsResult = {
  readonly uniqueReports: readonly OcpfLpcFinanceReport[];
  readonly watches: readonly ReconciledOcpfCommitteeWatch[];
  readonly zeroReportScopes: readonly ReconciledOcpfCommitteeWatch[];
  readonly missingExplicitPartyQueries: readonly string[];
};

/**
 * Reconciles OCPF LPC finance reports against the committee register.
 * - Requires explicit party queries (`Democratic` + explicit `PartyAffiliation=Republican`) so a
 *   two-party index never misses Republican or minor-party committees.
 * - Keys reports strictly on `(reportId, cpfId, year)` — NEVER deduplicating on `reportTypeId === 0`.
 * - Preserves every zero-report committee scope as an active watch (`hasFinanceReport: false`).
 * - Finance reports ONLY trigger review (`triggersReviewOnly: true`, `provesElection: false`).
 */
export function reconcileOcpfCommitteeReports(input: {
  readonly registerScopes: readonly OcpfCommitteeScope[];
  readonly queriedParties: readonly string[];
  readonly reports: readonly OcpfLpcFinanceReport[];
  readonly requiredParties?: readonly string[];
}): ReconcileOcpfReportsResult {
  const required = input.requiredParties ?? ['Democratic', 'Republican'];
  const queriedNorm = new Set(input.queriedParties.map((p) => words(p).toLowerCase()));
  const missingExplicitPartyQueries = required.filter(
    (party) => !queriedNorm.has(party.toLowerCase()),
  );

  // Key strictly on (reportId, cpfId, year) — NEVER deduplicate on reportTypeId === 0!
  const byReportKey = new Map<string, OcpfLpcFinanceReport>();
  for (const report of input.reports) {
    const key = `${words(report.reportId)}|${words(report.cpfId)}|${String(report.year)}`;
    if (!byReportKey.has(key)) {
      byReportKey.set(key, report);
    }
  }
  const uniqueReports = [...byReportKey.values()];

  const reportsByCpfId = new Map<string, OcpfLpcFinanceReport[]>();
  for (const report of uniqueReports) {
    const list = reportsByCpfId.get(report.cpfId) ?? [];
    list.push(report);
    reportsByCpfId.set(report.cpfId, list);
  }

  const watches: ReconciledOcpfCommitteeWatch[] = input.registerScopes.map((scope) => {
    const matched = reportsByCpfId.get(scope.cpfId) ?? [];
    return {
      scope,
      reportCount: matched.length,
      reports: matched,
      hasFinanceReport: matched.length > 0,
      watchStatus: matched.length > 0 ? 'review_triggered' : 'active_watch',
      triggersReviewOnly: true,
      provesElection: false,
    };
  });

  return {
    uniqueReports,
    watches,
    zeroReportScopes: watches.filter((w) => !w.hasFinanceReport),
    missingExplicitPartyQueries,
  };
}

// ---------------------------------------------------------------------------
// OCPF Committee-Only Organization Document Extractor & CPF-101 Member Parser
// ---------------------------------------------------------------------------

export type OcpfOrgDocProjection = {
  readonly cpfId: string;
  readonly active: true;
  readonly accountType: 'L';
  readonly partyScope: string;
  readonly orgDocUrl: string;
};

/**
 * Projects ONLY `{ cpfId, active, accountType, partyScope, orgDocUrl }` from an OCPF committee
 * record in memory (never copying contact/address/officer fields) and verifies that the exact
 * same `cpfId` appears inside the HTTPS organization-document URL.
 */
export function extractOcpfOrgDocLink(rawRecord: unknown): OcpfOrgDocProjection | null {
  const obj = asRecord(rawRecord);
  if (obj === null) return null;
  const cpfId = asStringField(obj['cpfId'] ?? obj['cpf_id'] ?? obj['id']);
  const accountType = asStringField(obj['accountType'] ?? obj['account_type']).toUpperCase();
  const active = obj['active'] === true || obj['isActive'] === true;
  const partyScope = asStringField(obj['partyScope'] ?? obj['party'] ?? obj['partyAffiliation']);
  const rawUrl = asStringField(
    obj['orgDocUrl'] ??
      obj['organizationDocumentUrl'] ??
      obj['statementOfOrganizationUrl'] ??
      obj['cpf101Url'],
  );
  if (cpfId === '' || accountType !== 'L' || !active || rawUrl === '') return null;

  const safeUrl = officialUrl(rawUrl);
  if (safeUrl === null) return null;

  // Verify the exact same CPF ID appears inside the document link (e.g. `/70507/70507-cpf101-...pdf`).
  const idPattern = new RegExp(
    `(?:^|[^0-9])${cpfId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:[^0-9]|$)`,
    'u',
  );
  if (!idPattern.test(safeUrl)) return null;

  return {
    cpfId,
    active: true,
    accountType: 'L',
    partyScope,
    orgDocUrl: safeUrl,
  };
}

export type ParseOcpfMemberSheetInput = {
  readonly lines: readonly string[];
  readonly printedBallotLimit: number;
  readonly previousMembers?: readonly string[];
};

export type ParseOcpfMemberSheetResult = {
  readonly status: 'accepted' | 'held_over_capacity' | 'cover_sheet_only';
  readonly reportDate: string | null;
  readonly acceptedMembers: readonly HolderName[];
  readonly heldMembers: readonly HolderName[];
  readonly explicitOpenCount: number;
  readonly retainedPreviousMembers: readonly string[];
  readonly overwroteMembers: boolean;
  readonly discardedNonMemberLines: number;
};

const OCPF_PRINTED_DATE_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})\b/iu;

const OCPF_MONTH_NUM: Readonly<Record<string, number>> = {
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

function parsePrintedReportDate(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, 15)) {
    const m = OCPF_PRINTED_DATE_RE.exec(line);
    if (m?.[1] && m[2] && m[3]) {
      const month = OCPF_MONTH_NUM[m[1].toLowerCase()];
      const day = Number(m[2]);
      const year = Number(m[3]);
      if (month !== undefined) {
        const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (validIsoDay(iso)) return iso;
      }
    }
    const isoMatch = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(line);
    if (isoMatch?.[1] && validIsoDay(isoMatch[1])) return isoMatch[1];
  }
  return null;
}

/**
 * Parses CPF-101 local party committee organization member sheets:
 * - Reads the printed report date on page 1 (ignoring filename date discrepancies).
 * - Requires BOTH `MEMBERS` and `ASSOCIATE MEMBERS` section anchors; on cover-sheet-only updates
 *   lacking those anchors, protects `previousMembers` from deletion (`overwroteMembers: false`).
 * - Extracts ONLY same-line `Member` cells (discarding associates, ex-officio, addresses, phones,
 *   emails, and signature blocks).
 * - Holds over-capacity lists (`members.length + explicitOpenCount > printedBallotLimit`, e.g.,
 *   Ward 6 39 > 35 or Ward 7 35 + 2 open > 35) without overwriting previous members!
 */
export function parseOcpfMemberSheetLines(
  input: ParseOcpfMemberSheetInput,
): ParseOcpfMemberSheetResult {
  const previous = [...(input.previousMembers ?? [])];
  const reportDate = parsePrintedReportDate(input.lines);

  const membersAnchorIdx = input.lines.findIndex((line) => /^\s*MEMBERS\s*$/iu.test(line));
  const associatesAnchorIdx = input.lines.findIndex((line) =>
    /^\s*ASSOCIATE\s+MEMBERS\s*$/iu.test(line),
  );

  // Require BOTH MEMBERS and ASSOCIATE MEMBERS anchors; protect prior members on cover-sheet-only updates!
  if (membersAnchorIdx < 0 || associatesAnchorIdx < 0) {
    return {
      status: 'cover_sheet_only',
      reportDate,
      acceptedMembers: [],
      heldMembers: [],
      explicitOpenCount: 0,
      retainedPreviousMembers: previous,
      overwroteMembers: false,
      discardedNonMemberLines: 0,
    };
  }

  const endIdx = associatesAnchorIdx > membersAnchorIdx ? associatesAnchorIdx : input.lines.length;
  const memberSection = input.lines.slice(membersAnchorIdx + 1, endIdx);

  const extracted: HolderName[] = [];
  const seen = new Set<string>();
  let explicitOpenCount = 0;
  let discardedNonMemberLines = 0;

  for (const rawLine of memberSection) {
    const line = words(rawLine);
    if (line === '') continue;

    // Discard associates, ex-officio, signature, and personal-contact lines immediately.
    if (
      /\b(?:associate\s+member|associate|ex[-\s]?officio|signature|signed\s+by|officer\s+only)\b/iu.test(
        line,
      )
    ) {
      discardedNonMemberLines += 1;
      continue;
    }

    // Require same-line `Member` role cell prefix (`Member: Alice Rivera`, `Member | Alice Rivera`, `Member  Alice Rivera`).
    const memberCell = /^Member(?:\s*[:|–—-]\s*|\s{2,}|\s+)(.+)$/iu.exec(line);
    if (memberCell?.[1] === undefined) {
      discardedNonMemberLines += 1;
      continue;
    }

    // Strip any trailing address/phone columns if tab or pipe delimited before validating.
    const rawValue = words(memberCell[1].split(/\s*\|\s*|\t/u)[0] ?? '');
    if (rawValue === '') continue;

    if (/^(?:open|vacant|vacancy|open\s+seat|vacant\s+seat)$/iu.test(rawValue)) {
      explicitOpenCount += 1;
      continue;
    }

    if (looksPersonal(rawValue)) {
      discardedNonMemberLines += 1;
      continue;
    }

    const holder = holderName(rawValue);
    if (holder === null) {
      discardedNonMemberLines += 1;
      continue;
    }
    const key = partyPersonId(holder);
    if (!seen.has(key)) {
      seen.add(key);
      extracted.push(holder);
    }
  }

  // Capacity hold: hold over-capacity lists (e.g. Ward 6 39 > 35; Ward 7 35 + 2 open > 35)
  // without overwriting previously supported members!
  if (extracted.length + explicitOpenCount > input.printedBallotLimit) {
    return {
      status: 'held_over_capacity',
      reportDate,
      acceptedMembers: [],
      heldMembers: extracted,
      explicitOpenCount,
      retainedPreviousMembers: previous,
      overwroteMembers: false,
      discardedNonMemberLines,
    };
  }

  return {
    status: 'accepted',
    reportDate,
    acceptedMembers: extracted,
    heldMembers: [],
    explicitOpenCount,
    retainedPreviousMembers: [],
    overwroteMembers: true,
    discardedNonMemberLines,
  };
}

// ---------------------------------------------------------------------------
// Somerville March 5, 2024 Archive HTML + PDF + March 21 Recount Reconciler
// ---------------------------------------------------------------------------

/** Democratic wards covered by Somerville's March 21, 2024 recount notice. */
export const SOMERVILLE_RECOUNT_DEMOCRATIC_WARDS: ReadonlySet<number> = new Set([1, 2, 3, 6]);

export type SomervilleParty = 'democratic' | 'republican' | 'libertarian';

export type SomervilleHtmlCandidate = {
  readonly rawLabel: string;
  readonly normalizedLabel: string;
  readonly htmlVotes: number;
  readonly styledWinnerInHtml: boolean;
};

export type SomervilleHtmlContest = {
  readonly contestKey: string;
  readonly party: SomervilleParty;
  readonly ward: number;
  readonly electionDate: string;
  readonly voteFor: number;
  readonly candidates: readonly SomervilleHtmlCandidate[];
  readonly aggregateWriteIns: number | null;
  readonly spoiledVotes: number | null;
  readonly isZeroNameContest: boolean;
  readonly impliesVacancy: false;
  readonly droppedNonCandidateLabels: readonly string[];
};

const SOMERVILLE_NON_CANDIDATE_RE =
  /^(?:group(?:\s+\d+)?|write[-\s]?in(?:s)?|all\s+others|unknown|blanks?|spoiled|totals?|times\s+cast|ballots\s+cast|and\s+others)$/iu;

function normalizeSomervilleLabel(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/[’']/gu, "'")
    .replace(/[–—]/gu, '-')
    .replace(/[.,]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseIntCell(raw: string): number | null {
  const digits = words(raw).replaceAll(',', '');
  return /^\d+$/u.test(digits) ? Number(digits) : null;
}

function parseSomervilleParty(text: string): SomervilleParty | null {
  const lower = text.toLowerCase();
  if (/\bdemocrat(?:ic)?\b/u.test(lower)) return 'democratic';
  if (/\brepublican\b/u.test(lower)) return 'republican';
  if (/\blibertarian\b/u.test(lower)) return 'libertarian';
  return null;
}

/**
 * Parses a Somerville March 5, 2024 Ward Committee contest HTML page.
 * - Reads party, ward, election date, printed `Vote For` capacity, aggregate write-ins (null when
 *   omitted like Ward 5), and spoiled votes.
 * - Collects candidate links STRICTLY within `div.candidate_key`, dropping `Group`, `Group 1`,
 *   `Group 2`, `Write-In`, `Unknown`, `Blank`, `Spoiled`, and `Totals` even when styled as winners
 *   with 0 votes!
 * - Preserves zero-name contests cleanly with `impliesVacancy: false`.
 */
export function parseSomervilleWardContestHtml(
  html: string,
  fallbackMeta: {
    readonly party?: SomervilleParty;
    readonly ward?: number;
    readonly electionDate?: string;
    readonly voteFor?: number;
  } = {},
): SomervilleHtmlContest | null {
  const $ = load(html);
  const headerText = words($('h1, h2, .contest_header, .contest-title, title').text());
  const party = parseSomervilleParty(headerText) ?? fallbackMeta.party ?? null;
  const wardMatch = /\bWard\s+([1-7])\b/iu.exec(headerText);
  const ward = wardMatch?.[1] ? Number(wardMatch[1]) : (fallbackMeta.ward ?? null);
  const voteForMatch = /\bVote\s+For\s+(?:up\s+to\s+)?(\d{1,2})\b/iu.exec(headerText);
  const voteFor = voteForMatch?.[1] ? Number(voteForMatch[1]) : (fallbackMeta.voteFor ?? 35);
  const dateMatch = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(headerText);
  const electionDate = dateMatch?.[1] ?? fallbackMeta.electionDate ?? PRIMARY_DATE;

  if (party === null || ward === null) return null;

  const candidates: SomervilleHtmlCandidate[] = [];
  const droppedNonCandidateLabels: string[] = [];
  let aggregateWriteIns: number | null = null;
  let spoiledVotes: number | null = null;

  // Collect candidate rows strictly within `div.candidate_key`!
  $('div.candidate_key').each((_, el) => {
    const node = $(el);
    const linkText = words(node.find('a').first().text());
    const label =
      linkText !== ''
        ? linkText
        : words(node.clone().children('.votes, .vote_count').remove().end().text());
    if (label === '') return;

    const container = node.closest('tr, .candidate_row, li');
    const votesText =
      words(node.attr('data-votes') ?? '') ||
      words(container.find('.votes, .vote_count, td.total, td:last-child').first().text());
    const votes = parseIntCell(votesText) ?? 0;
    const styledWinnerInHtml =
      node.hasClass('winner') || container.hasClass('winner') || node.find('.winner').length > 0;

    if (SOMERVILLE_NON_CANDIDATE_RE.test(label)) {
      droppedNonCandidateLabels.push(label);
      if (/^write[-\s]?in/iu.test(label)) {
        aggregateWriteIns = (aggregateWriteIns ?? 0) + votes;
      } else if (/^spoiled/iu.test(label)) {
        spoiledVotes = (spoiledVotes ?? 0) + votes;
      }
      return;
    }

    candidates.push({
      rawLabel: label,
      normalizedLabel: normalizeSomervilleLabel(label),
      htmlVotes: votes,
      styledWinnerInHtml,
    });
  });

  // Also check summary table rows for aggregate write-ins and spoiled votes outside candidate_key.
  $('tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .map((__, c) => words($(c).text()))
      .get();
    if (cells.length < 2) return;
    const rowLabel = cells[0] ?? '';
    const lastVal = parseIntCell(cells[cells.length - 1] ?? '');
    if (lastVal === null) return;
    if (/^(?:aggregate\s+)?write[-\s]?ins?$/iu.test(rowLabel) && aggregateWriteIns === null) {
      aggregateWriteIns = lastVal;
    } else if (/^spoiled(?:\s+votes?)?$/iu.test(rowLabel) && spoiledVotes === null) {
      spoiledVotes = lastVal;
    }
  });

  return {
    contestKey: `somerville:${electionDate}:${party}:ward-${String(ward)}`,
    party,
    ward,
    electionDate,
    voteFor,
    candidates,
    aggregateWriteIns,
    spoiledVotes,
    isZeroNameContest: candidates.length === 0,
    impliesVacancy: false,
    droppedNonCandidateLabels,
  };
}

/**
 * Strips merged trailing precinct numerals from Somerville PDF lines and unwraps split candidate
 * names strictly through tokens that complete a unique official label from `officialLabels` —
 * NEVER borrowing tokens that start the next candidate's name!
 */
export function unwrapSomervillePdfCandidateLines(
  rawLines: readonly string[],
  officialLabels: readonly string[],
): {
  readonly resolvedLabels: readonly string[];
  readonly unresolvedLines: readonly string[];
} {
  const officialByNorm = new Map<string, string>();
  for (const label of officialLabels) {
    officialByNorm.set(normalizeSomervilleLabel(label), words(label));
  }

  // Strip a merged trailing precinct numeral (e.g. `Alice Rivera 3` -> `Alice Rivera`).
  const cleaned = rawLines
    .map((line) =>
      words(line)
        .replace(/\s+\d{1,2}$/u, '')
        .trim(),
    )
    .filter((line) => line !== '');

  const resolvedLabels: string[] = [];
  const unresolvedLines: string[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const current = cleaned[i];
    if (current === undefined) continue;
    const normCurrent = normalizeSomervilleLabel(current);
    const exactCurrent = officialByNorm.get(normCurrent);
    if (exactCurrent !== undefined) {
      resolvedLabels.push(exactCurrent);
      continue;
    }

    // Attempt to unwrap onto the next line ONLY if the next line is NOT already a complete
    // official candidate label of its own, and ONLY through the prefix tokens of the next line
    // that uniquely complete one official candidate label!
    const next = cleaned[i + 1];
    if (next !== undefined && !officialByNorm.has(normalizeSomervilleLabel(next))) {
      const nextTokens = next.split(' ');
      let matchedFull: string | null = null;
      let consumedTokens = 0;

      for (let t = 1; t <= nextTokens.length; t += 1) {
        const candidateStr = `${current} ${nextTokens.slice(0, t).join(' ')}`;
        const normCand = normalizeSomervilleLabel(candidateStr);
        const exact = officialByNorm.get(normCand);
        if (exact !== undefined) {
          matchedFull = exact;
          consumedTokens = t;
          break;
        }
      }

      if (matchedFull !== null) {
        resolvedLabels.push(matchedFull);
        if (consumedTokens === nextTokens.length) {
          i += 1;
        } else {
          // Leave remaining tokens on the next line so the next candidate's name is never borrowed!
          cleaned[i + 1] = nextTokens.slice(consumedTokens).join(' ');
        }
        continue;
      }
    }

    unresolvedLines.push(current);
  }

  return { resolvedLabels, unresolvedLines };
}

export type SomervillePdfCandidateRow = {
  readonly party: SomervilleParty;
  readonly ward: number;
  readonly candidateLabel: string;
  readonly precinctVotes: readonly number[];
  readonly wardSubtotal: number;
  readonly printedTotal: number;
};

export type SomervilleRecountOverride = {
  readonly party: SomervilleParty;
  readonly ward: number;
  readonly candidateLabel: string;
  readonly recountVotes: number;
  readonly ballotsCast?: number;
};

export type ReconciledSomervilleCandidate = {
  readonly contestKey: string;
  readonly party: SomervilleParty;
  readonly ward: number;
  readonly candidateLabel: string;
  readonly htmlVotes: number | null;
  readonly pdfVotes: number | null;
  readonly finalVotes: number;
  readonly voteSource: 'recount' | 'pdf_verified' | 'html';
  readonly htmlShortfallResolved: boolean;
  readonly qualifiedWithinBallotCutoff: boolean;
  readonly evidenceKind: 'election_candidacy_result';
  readonly assertsCurrentMembership: false;
};

export type ReconciledSomervilleContest = {
  readonly contestKey: string;
  readonly party: SomervilleParty;
  readonly ward: number;
  readonly voteFor: number;
  readonly isZeroNameContest: boolean;
  readonly aggregateWriteIns: number | null;
  readonly recountApplied: boolean;
  readonly ballotLimitDiscrepancy: boolean;
  readonly htmlShortfallVotes: number;
  readonly cutoffVotes: number | null;
  readonly firstNonQualifyingVotes: number | null;
  readonly candidates: readonly ReconciledSomervilleCandidate[];
};

/**
 * Reconciles Somerville's 21 March 5, 2024 Ward Committee contests across HTML archive pages,
 * official PDF precinct/subtotal/printed totals, and the March 21 Democratic recount notice.
 * - Verifies `precinctSum === wardSubtotal === printedTotal` on PDF rows and resolves HTML-shortfall
 *   wards (Dem Wards 1, 3, 4, 7) to PDF totals.
 * - Applies March 21 recount totals ONLY to Democratic Wards 1, 2, 3, and 6 — never inventing
 *   votes to balance ballot-count-times-limit discrepancies (`ballotLimitDiscrepancy: true`).
 * - Keeps Ward 5's 45-for-35 cutoff (e.g. 676 vs 502) strictly as election/candidacy evidence
 *   separate from current committee membership (`assertsCurrentMembership: false`).
 */
export function reconcileSomervilleWardTotals(input: {
  readonly htmlContests: readonly SomervilleHtmlContest[];
  readonly pdfRows: readonly SomervillePdfCandidateRow[];
  readonly recountOverrides?: readonly SomervilleRecountOverride[];
  readonly ballotsCastByContest?: Readonly<Record<string, number>>;
}): {
  readonly contests: readonly ReconciledSomervilleContest[];
  readonly rejectedPdfRows: number;
  readonly ignoredOutOfScopeRecounts: number;
} {
  let rejectedPdfRows = 0;
  let ignoredOutOfScopeRecounts = 0;

  const pdfByContest = new Map<string, Map<string, SomervillePdfCandidateRow>>();
  for (const row of input.pdfRows) {
    const sum = row.precinctVotes.reduce((acc, n) => acc + n, 0);
    if (sum !== row.wardSubtotal || row.wardSubtotal !== row.printedTotal) {
      rejectedPdfRows += 1;
      continue;
    }
    const cKey = `${row.party}:${String(row.ward)}`;
    const bucket = pdfByContest.get(cKey) ?? new Map<string, SomervillePdfCandidateRow>();
    bucket.set(normalizeSomervilleLabel(row.candidateLabel), row);
    pdfByContest.set(cKey, bucket);
  }

  const recountByContest = new Map<string, Map<string, SomervilleRecountOverride>>();
  for (const rec of input.recountOverrides ?? []) {
    // March 21 recount applies ONLY to Democratic Wards 1, 2, 3, and 6!
    if (rec.party !== 'democratic' || !SOMERVILLE_RECOUNT_DEMOCRATIC_WARDS.has(rec.ward)) {
      ignoredOutOfScopeRecounts += 1;
      continue;
    }
    const cKey = `${rec.party}:${String(rec.ward)}`;
    const bucket = recountByContest.get(cKey) ?? new Map<string, SomervilleRecountOverride>();
    bucket.set(normalizeSomervilleLabel(rec.candidateLabel), rec);
    recountByContest.set(cKey, bucket);
  }

  const contests: ReconciledSomervilleContest[] = [];

  for (const html of input.htmlContests) {
    const cKey = `${html.party}:${String(html.ward)}`;
    const pdfMap = pdfByContest.get(cKey) ?? new Map<string, SomervillePdfCandidateRow>();
    const recMap = recountByContest.get(cKey) ?? new Map<string, SomervilleRecountOverride>();
    const isRecountWard =
      html.party === 'democratic' &&
      SOMERVILLE_RECOUNT_DEMOCRATIC_WARDS.has(html.ward) &&
      recMap.size > 0;

    const allNormNames = new Set<string>([
      ...html.candidates.map((c) => c.normalizedLabel),
      ...pdfMap.keys(),
      ...recMap.keys(),
    ]);

    const htmlByNorm = new Map(html.candidates.map((c) => [c.normalizedLabel, c]));
    let htmlSum = 0;
    let pdfSum = 0;

    type TempCand = {
      readonly label: string;
      readonly htmlVotes: number | null;
      readonly pdfVotes: number | null;
      readonly finalVotes: number;
      readonly voteSource: 'recount' | 'pdf_verified' | 'html';
      readonly htmlShortfallResolved: boolean;
    };

    const temp: TempCand[] = [];
    for (const norm of allNormNames) {
      const h = htmlByNorm.get(norm);
      const p = pdfMap.get(norm);
      const r = isRecountWard ? recMap.get(norm) : undefined;

      const htmlVotes = h?.htmlVotes ?? null;
      const pdfVotes = p?.printedTotal ?? null;
      if (htmlVotes !== null) htmlSum += htmlVotes;
      if (pdfVotes !== null) pdfSum += pdfVotes;

      let finalVotes: number;
      let voteSource: 'recount' | 'pdf_verified' | 'html';
      if (r !== undefined) {
        finalVotes = r.recountVotes;
        voteSource = 'recount';
      } else if (pdfVotes !== null) {
        finalVotes = pdfVotes;
        voteSource = 'pdf_verified';
      } else {
        finalVotes = htmlVotes ?? 0;
        voteSource = 'html';
      }

      const htmlShortfallResolved =
        pdfVotes !== null && (htmlVotes === null || pdfVotes > htmlVotes);

      temp.push({
        label: h?.rawLabel ?? p?.candidateLabel ?? r?.candidateLabel ?? norm,
        htmlVotes,
        pdfVotes,
        finalVotes,
        voteSource,
        htmlShortfallResolved,
      });
    }

    temp.sort((a, b) => b.finalVotes - a.finalVotes || a.label.localeCompare(b.label));

    // Compute ballot cutoff (e.g. Ward 5 45-for-35 cutoff: 676 vs 502) without asserting membership.
    const cutoffVotes =
      temp.length > html.voteFor ? (temp[html.voteFor - 1]?.finalVotes ?? null) : null;
    const firstNonQualifyingVotes =
      temp.length > html.voteFor ? (temp[html.voteFor]?.finalVotes ?? null) : null;
    const tiedCutoffVotes =
      cutoffVotes !== null &&
      firstNonQualifyingVotes !== null &&
      cutoffVotes === firstNonQualifyingVotes
        ? cutoffVotes
        : null;

    const candidates: ReconciledSomervilleCandidate[] = temp.map((c, idx) => {
      const qualified =
        c.finalVotes > 0 &&
        (temp.length <= html.voteFor
          ? true
          : tiedCutoffVotes !== null
            ? c.finalVotes > tiedCutoffVotes
            : idx < html.voteFor);
      return {
        contestKey: html.contestKey,
        party: html.party,
        ward: html.ward,
        candidateLabel: c.label,
        htmlVotes: c.htmlVotes,
        pdfVotes: c.pdfVotes,
        finalVotes: c.finalVotes,
        voteSource: c.voteSource,
        htmlShortfallResolved: c.htmlShortfallResolved,
        qualifiedWithinBallotCutoff: qualified,
        evidenceKind: 'election_candidacy_result',
        assertsCurrentMembership: false,
      };
    });

    const totalCandidateVotes =
      candidates.reduce((acc, c) => acc + c.finalVotes, 0) + (html.aggregateWriteIns ?? 0);
    const ballotsCast =
      input.ballotsCastByContest?.[html.contestKey] ??
      [...recMap.values()].find((r) => r.ballotsCast !== undefined)?.ballotsCast;
    const ballotLimitDiscrepancy =
      ballotsCast !== undefined && totalCandidateVotes > ballotsCast * html.voteFor;

    contests.push({
      contestKey: html.contestKey,
      party: html.party,
      ward: html.ward,
      voteFor: html.voteFor,
      isZeroNameContest: html.isZeroNameContest && candidates.length === 0,
      aggregateWriteIns: html.aggregateWriteIns,
      recountApplied: isRecountWard,
      ballotLimitDiscrepancy,
      htmlShortfallVotes: Math.max(0, pdfSum - htmlSum),
      cutoffVotes,
      firstNonQualifyingVotes,
      candidates,
    });
  }

  return { contests, rejectedPdfRows, ignoredOutOfScopeRecounts };
}

/**
 * Live reader for Somerville's March 5, 2024 Presidential Primary Ward Committee archive.
 * Fetches the archive index (or accepts injected reconciled contests in tests), applies contact
 * filtering, and emits ward-scoped `DirectoryRow` records.
 */
export async function readMaSomervilleWardCommittees(
  ctx: RunContext,
  deps: {
    readonly pdfRows?: readonly SomervillePdfCandidateRow[];
    readonly recountOverrides?: readonly SomervilleRecountOverride[];
    readonly contestHtmlPages?: readonly string[];
  } = {},
): Promise<DirectoryRead> {
  const url = SOMERVILLE_ARCHIVE_SEARCH_URL;
  if (!maWardCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[3], url };
  }

  let htmlPages = deps.contestHtmlPages;
  if (htmlPages === undefined) {
    const fetched = await fetchBody(ctx, url, {
      class: 'adapter',
      state: 'MA',
      maxBytes: MAX_PDF_BYTES,
    });
    if (fetched.kind !== 'ok') return readFailure(SOURCE_IDS[3], fetched);
    htmlPages = [new TextDecoder('utf-8').decode(fetched.bytes)];
  }

  const parsedHtml = htmlPages
    .map((page) => parseSomervilleWardContestHtml(page))
    .filter((c): c is SomervilleHtmlContest => c !== null);

  if (parsedHtml.length === 0) {
    return { kind: 'format', directory: SOURCE_IDS[3], url };
  }

  const reconciled = reconcileSomervilleWardTotals({
    htmlContests: parsedHtml,
    pdfRows: deps.pdfRows ?? [],
    ...(deps.recountOverrides !== undefined ? { recountOverrides: deps.recountOverrides } : {}),
  });

  const candidates: DirectoryRow[] = [];
  let unread = reconciled.rejectedPdfRows;

  for (const contest of reconciled.contests) {
    const partyLabel =
      contest.party === 'democratic'
        ? 'Democratic'
        : contest.party === 'republican'
          ? 'Republican'
          : 'Libertarian';
    const wardUnitName = `Somerville Ward ${String(contest.ward)} ${partyLabel} Ward Committee`;

    for (const cand of contest.candidates) {
      if (!cand.qualifiedWithinBallotCutoff) continue;
      const holder = cleanPartyHolder(cand.candidateLabel);
      if (holder === null) {
        unread += 1;
        continue;
      }
      const row = directoryRow({
        directory: SOURCE_IDS[3],
        unit: {
          state: 'MA',
          kind: null,
          name: wardUnitName,
          county: 'Middlesex County',
        },
        officeTitle: 'Ward Committee Member',
        bodyName: wardUnitName,
        seat: `Ward ${String(contest.ward)}`,
        holder,
        party: contest.party,
        selection: 'elected',
        termEnd: TERM_END_DATE,
        bodySize: contest.voteFor,
        bodyPage: url,
        sourceUrl: contest.recountApplied ? SOMERVILLE_RECOUNT_NOTICE_URL : url,
        quote: [
          'City of Somerville Elections Department',
          'March 5, 2024 Presidential Primary',
          `Ward ${String(contest.ward)} (Vote For ${String(contest.voteFor)})`,
          `${partyLabel} Ward Committee`,
          holder.full,
          `${String(cand.finalVotes)} votes (${cand.voteSource})`,
        ].join(SEP),
        readOn: ctx.today,
        asOf: PRIMARY_DATE,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) {
    return { kind: 'format', directory: SOURCE_IDS[3], url };
  }

  return {
    kind: 'ok',
    directory: SOURCE_IDS[3],
    rows,
    counts: countsOf(rows, htmlPages.length, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
