// Massachusetts ward party committee rosters for Boston (22 wards, Democratic and Republican) and
// Cambridge (11 wards, Democratic) elected at the March 5, 2024 Presidential Primary
// (M.G.L. c. 52, §§ 2, 9; four-year term running through 30 days after the March 7, 2028
// presidential primary).
//
// Each official PDF prints the exact seat limit per ward ("VOTE FOR UP TO N - WARD W" in Boston;
// "WARD W (elect N)" in Cambridge). This reader enforces that printed seat ceiling strictly —
// never taking more names than the ward's printed seat count and omitting cutoff ties — and drops
// GROUP lines, blanks, ALL OTHERS, and Boston "(Write-In)" rows.
import type { RunContext } from '../../lib/runner.ts';
import { cleanPartyHolder, partyPersonId, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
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
] as const;

export const BOSTON_DEMOCRATIC_WARD_PDF_URL =
  'https://www.boston.gov/sites/default/files/file/2024/04/014%20-%202024%20-%2003-05-24%20-%20Democratic%20Ward%20Committee%20-%20All%20wards.pdf';
export const BOSTON_REPUBLICAN_WARD_PDF_URL =
  'https://www.boston.gov/sites/default/files/file/2024/04/114%20-%202024%20-%2003-05-24%20-%20Republican%20Ward%20Committee%20-%20All%20wards.pdf';
export const CAMBRIDGE_DEMOCRATIC_WARD_PDF_URL =
  'https://www.cambridgema.gov/-/media/files/electioncommission/2024presidentialprimary/democraticwardcommittee2024.pdf';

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

const SPECS: Readonly<Record<(typeof SOURCE_IDS)[number], MaWardSpec>> = {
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
  sourceKey: (typeof SOURCE_IDS)[number],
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
  sourceKey: (typeof SOURCE_IDS)[number],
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
