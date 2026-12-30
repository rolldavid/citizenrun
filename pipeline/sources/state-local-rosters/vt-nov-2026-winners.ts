// Vermont Secretary of State November 3, 2026 general election winners (`vt-sos-nov-2026-winners`):
// - Town and city Justices of the Peace with explicit winner marks in the open results feed,
//   plus unopposed towns from Sheet 1 (`Candidate Listing`) of the 2026 general election candidate
//   workbook (never naming anyone in contested towns without a result).
// - All 14 counties' elected officers (Sheriff, State's Attorney, High Bailiff, Assistant Judge,
//   Probate Judge) determined by summed town votes after dropping `County Wide` and `District Wide`
//   summary rows so votes are never double-counted.
//
// All terms start strictly on February 1, 2027 (4 V.S.A. § 491; Vt. Const. ch. II, §§ 43, 50–51).
// High Bailiffs and Justices of the Peace serve two-year terms (ending 2029-01-31); Sheriffs,
// State's Attorneys, Assistant Judges, and Probate Judges serve four-year terms (ending 2031-01-31).
// This reader never seats winners before February 1, 2027.
//
// Privacy guard: the candidate workbook prints home addresses, phones, and emails; this reader
// reads only Contest, District Name, Name On Ballot, and Party from Sheet 1 and discards every
// other column in memory before constructing any row.
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { readSheetsSync } from '../../lib/xlsx-sync.ts';
import {
  VT_OPEN_RESULTS_2026_GENERAL_URL,
  VT_OPEN_RESULTS_ORIGIN,
  canonicalVtCountyOffice,
  canonicalVtMunicipality,
  canonicalVtParty,
  isVtSummaryRow,
  vtTitleCase,
} from '../state-results/vt-open-results.ts';
import type { VtOpenContestRow } from '../state-results/vt-open-results.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const VT_NOV_2026_WINNERS_ID = 'vt-sos-nov-2026-winners';
export const SOURCE_IDS = [VT_NOV_2026_WINNERS_ID] as const;

export const VT_NOV_2026_ELECTION_DATE = '2026-11-03';
/** Statutory term start for Vermont Justices of the Peace and county officers elected Nov 3, 2026. */
export const VT_NOV_2026_TERM_START = '2027-02-01';
export const VT_NOV_2026_TWO_YEAR_TERM_END = '2029-01-31';
export const VT_NOV_2026_FOUR_YEAR_TERM_END = '2031-01-31';

export const VT_CANDIDATE_WORKBOOK_2026_URL =
  'https://outside.vermont.gov/dept/sos/Elections_Division/election_info_resources/candidates/2026_general_election_qualified_candidates.xlsx';

export const VT_NOV_2026_WINNERS: DirectorySource = {
  key: VT_NOV_2026_WINNERS_ID,
  state: 'VT',
  name: 'Vermont Secretary of State — 2026 General Election Winners (County Officers & Justices)',
  publisher: 'Vermont Secretary of State, Elections Division',
  url: VT_OPEN_RESULTS_2026_GENERAL_URL,
  hosts: ['static.electionresults.vermont.gov', 'outside.vermont.gov'],
  form: 'json',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://www.vermont.gov/policies',
    sentence:
      'Public election results and candidate records published by the Vermont Secretary of State; state portal policies do not restrict automated collection or reuse of office facts.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'holder', 'party', 'termStart', 'termEnd', 'termYears', 'selection'],
  notes:
    'Seats November 3, 2026 Vermont county officers and Justices of the Peace starting strictly on February 1, 2027. Drops County Wide and District Wide summary rows before summing county votes, reads only Contest, District Name, Name On Ballot, and Party from Sheet 1 of the candidate workbook for unopposed JP towns, and emits zero names in contested towns without a result.',
};

/** True only on or after February 1, 2027 so November 2026 winners are never seated early. */
export function vtNov2026WinnersActive(day: string): boolean {
  return day >= VT_NOV_2026_TERM_START;
}

const IsoDateSchema = z.iso.date();
const MAX_JSON_BYTES = 10_000_000;
const MAX_XLSX_BYTES = 5_000_000;

const AGGREGATE_WRITE_IN_RE =
  /^(?:other\s+write-?ins?|write-?ins?|scattering|total\s+write-?ins?)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|acting|interim|appoin\w*|unfilled|open|position|pending|unknown|former|deceased|resigned|none|tbd|write-?in|scattering)\b/iu;

const COUNTY_OFFICE_TERM_YEARS: Readonly<Record<string, 2 | 4>> = {
  Sheriff: 4,
  "State's Attorney": 4,
  'High Bailiff': 2,
  'Assistant Judge': 4,
  'Probate Judge': 4,
};

export type VtWorkbookCandidate = {
  readonly contest: string;
  readonly townKey: string;
  readonly name: string;
  readonly party: string | null;
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizedShardUrl(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null;
  const cleaned = rawPath.replaceAll('\\', '/').replace(/^\/+/u, '').trim();
  if (cleaned === '' || !/^elections\/[A-Za-z0-9._/-]+\.json$/u.test(cleaned)) return null;
  return `${VT_OPEN_RESULTS_ORIGIN}/${cleaned}`;
}

function cleanPersonName(raw: string): ReturnType<typeof holderName> {
  const display = vtTitleCase(raw);
  if (display === '' || BLOCKED_NAME_RE.test(display)) return null;
  const parsed = holderName(display);
  if (parsed !== null && !hasUnsafeComma(display, parsed)) return parsed;
  // Multi-word quoted nicknames (e.g. `First "Nick Name" Last`) split across space tokens in
  // `holderName`; retry with the quoted nickname stripped while keeping first/middle/last/suffix.
  const withoutNickname = words(display.replace(/\s+["“][^"”]+["”]\s+/gu, ' '));
  if (withoutNickname === '' || withoutNickname === display) return null;
  const fallback = holderName(withoutNickname);
  if (fallback === null || hasUnsafeComma(withoutNickname, fallback)) return null;
  return fallback;
}

/**
 * Reads ONLY Sheet 1 (`Candidate Listing`) of the Vermont 2026 general election candidate workbook
 * and extracts ONLY `Contest`, `District Name`, `Name On Ballot`, and `Party` for Justice of the
 * Peace rows. All address, residence, phone, email, website, and financial disclosure columns are
 * ignored and never read into memory.
 */
export function parseVtCandidateSheet1Justices(
  xlsxBytes: Uint8Array,
): ReadonlyMap<string, readonly VtWorkbookCandidate[]> {
  const sheets = readSheetsSync(xlsxBytes);
  const sheet1 = sheets[0];
  if (sheet1 === undefined || sheet1.rows.length < 2) {
    return new Map();
  }
  const headerRow = sheet1.rows[0] ?? [];
  const colIndex = new Map<string, number>();
  headerRow.forEach((cell, idx) => {
    const label = cell?.replace(/\s+/gu, ' ').trim();
    if (label && !colIndex.has(label)) {
      colIndex.set(label, idx);
    }
  });

  const contestCol = colIndex.get('Contest');
  const districtCol = colIndex.get('District Name');
  const nameCol = colIndex.get('Name On Ballot');
  const partyCol = colIndex.get('Party');
  if (
    contestCol === undefined ||
    districtCol === undefined ||
    nameCol === undefined ||
    partyCol === undefined
  ) {
    return new Map();
  }

  const byTown = new Map<string, VtWorkbookCandidate[]>();
  const seenKeys = new Set<string>();

  for (const row of sheet1.rows.slice(1)) {
    const contest = words(row[contestCol] ?? '');
    if (!/^JUSTICE OF THE PEACE\b/iu.test(contest)) continue;
    const townRaw = words(row[districtCol] ?? '');
    const nameRaw = words(row[nameCol] ?? '');
    const partyRaw = words(row[partyCol] ?? '');
    if (townRaw === '' || nameRaw === '') continue;

    const townKey = townRaw.toUpperCase();
    const dedupeKey = `${townKey}|${nameRaw.toUpperCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const list = byTown.get(townKey) ?? [];
    list.push({
      contest: 'Justice of the Peace',
      townKey,
      name: nameRaw,
      party: canonicalVtParty(partyRaw),
    });
    byTown.set(townKey, list);
  }
  return byTown;
}

export type VtNov2026ParseInput = {
  readonly countyPayload: unknown;
  readonly townPayload: unknown;
  readonly workbookJusticesByTown: ReadonlyMap<string, readonly VtWorkbookCandidate[]>;
  readonly today: string;
  readonly countySourceUrl?: string;
  readonly townSourceUrl?: string;
  readonly workbookSourceUrl?: string;
};

export type VtNov2026ParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
  readonly stats: {
    readonly countyWinners: number;
    readonly markedJusticeWinners: number;
    readonly markedJusticeTowns: number;
    readonly unopposedJusticeWinners: number;
    readonly unopposedJusticeTowns: number;
    readonly contestedTownsWithheld: number;
    readonly emptyTowns: number;
  };
};

function extractCountyContests(payload: unknown): readonly VtOpenContestRow[] {
  if (!isRecord(payload) || !Array.isArray(payload['d'])) return [];
  const out: VtOpenContestRow[] = [];
  for (const entry of payload['d']) {
    if (!isRecord(entry) || !Array.isArray(entry['co'])) continue;
    for (const contest of entry['co']) {
      if (isRecord(contest)) out.push(contest);
    }
  }
  return out;
}

function extractTownContests(payload: unknown): readonly VtOpenContestRow[] {
  if (!isRecord(payload) || !Array.isArray(payload['d'])) return [];
  const out: VtOpenContestRow[] = [];
  for (const entry of payload['d']) {
    if (!isRecord(entry) || !Array.isArray(entry['o'])) continue;
    for (const contest of entry['o']) {
      if (isRecord(contest)) out.push(contest);
    }
  }
  return out;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Pure parser for Vermont's November 3, 2026 general election county officer and Justice of the
 * Peace winners.
 * - Returns zero rows before `2027-02-01` (never seats early).
 * - Drops `County Wide` and `District Wide` summary rows before summing county votes.
 * - Assigns 2-year terms (`2027-02-01` to `2029-01-31`) to High Bailiffs and Justices of the
 *   Peace, and 4-year terms (`2027-02-01` to `2031-01-31`) to Sheriffs, State's Attorneys,
 *   Assistant Judges, and Probate Judges.
 * - For towns without results in the feed, emits Sheet 1 workbook candidates ONLY when
 *   `1 <= candidates.length <= vf` (unopposed); emits zero names for contested towns without a
 *   result (`candidates.length > vf`).
 */
export function parseVtNov2026Winners(input: VtNov2026ParseInput): VtNov2026ParseResult {
  const emptyStats = {
    countyWinners: 0,
    markedJusticeWinners: 0,
    markedJusticeTowns: 0,
    unopposedJusticeWinners: 0,
    unopposedJusticeTowns: 0,
    contestedTownsWithheld: 0,
    emptyTowns: 0,
  };
  if (!IsoDateSchema.safeParse(input.today).success || !vtNov2026WinnersActive(input.today)) {
    return { rows: [], droppedContact: 0, unread: [], stats: emptyStats };
  }

  const countyUrl = input.countySourceUrl ?? VT_OPEN_RESULTS_2026_GENERAL_URL;
  const townUrl = input.townSourceUrl ?? VT_OPEN_RESULTS_2026_GENERAL_URL;
  const workbookUrl = input.workbookSourceUrl ?? VT_CANDIDATE_WORKBOOK_2026_URL;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  let countyWinners = 0;
  let markedJusticeWinners = 0;
  let markedJusticeTowns = 0;
  let unopposedJusticeWinners = 0;
  let unopposedJusticeTowns = 0;
  let contestedTownsWithheld = 0;
  let emptyTowns = 0;

  // 1. County officers: drop County Wide / District Wide summary rows and sum town votes.
  for (const contest of extractCountyContests(input.countyPayload)) {
    const officeTitle = canonicalVtCountyOffice(words(contest.on ?? ''));
    const countyRaw = words(contest.ctyn ?? '');
    const vf =
      typeof contest.vf === 'number' && Number.isInteger(contest.vf) && contest.vf > 0
        ? contest.vf
        : 1;
    if (officeTitle === null || countyRaw === '') continue;

    const termYears = COUNTY_OFFICE_TERM_YEARS[officeTitle];
    if (termYears === undefined) continue;
    const termEnd =
      termYears === 2 ? VT_NOV_2026_TWO_YEAR_TERM_END : VT_NOV_2026_FOUR_YEAR_TERM_END;
    const countyName = `${vtTitleCase(countyRaw)} County`;

    const tallies = new Map<
      string,
      { readonly rawName: string; party: string | null; votes: number }
    >();
    for (const slice of contest.cs ?? []) {
      if (isVtSummaryRow(slice.tn)) continue;
      for (const rc of [...(slice.rc ?? []), ...(slice.wc ?? [])]) {
        const cn = words(rc.cn ?? '');
        if (cn === '' || AGGREGATE_WRITE_IN_RE.test(cn)) continue;
        const votes =
          typeof rc.vc === 'number' && Number.isInteger(rc.vc) && rc.vc >= 0 ? rc.vc : 0;
        const key = `${String(rc.cid ?? '')}|${cn.toUpperCase()}`;
        const existing = tallies.get(key);
        const party = canonicalVtParty(rc.pn);
        if (existing === undefined) {
          tallies.set(key, { rawName: cn, party, votes });
        } else {
          existing.votes += votes;
          if (existing.party === null && party !== null) existing.party = party;
        }
      }
    }

    const ranked = [...tallies.values()]
      .filter((entry) => entry.votes > 0)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.rawName, b.rawName));
    if (ranked.length === 0) continue;

    // Never guess across an exact vote tie at the seat cutoff.
    let winners = ranked.slice(0, vf);
    const cutoffVotes = winners.at(-1)?.votes;
    const nextVotes = ranked[vf]?.votes;
    if (cutoffVotes !== undefined && nextVotes !== undefined && cutoffVotes === nextVotes) {
      winners = winners.filter((entry) => entry.votes > cutoffVotes);
    }

    const seenCountyNames = new Set<string>();
    for (const winner of winners) {
      const holder = cleanPersonName(winner.rawName);
      if (holder === null) {
        unread.push(`${countyName} ${officeTitle} | ${winner.rawName}`);
        continue;
      }
      const key = nameKey(holder.first, holder.last);
      if (key === null || seenCountyNames.has(key)) continue;
      seenCountyNames.add(key);

      const row = directoryRow({
        directory: VT_NOV_2026_WINNERS_ID,
        unit: { state: 'VT', name: countyName, kind: 'county', county: null },
        officeTitle,
        holder,
        party: winner.party,
        termStart: VT_NOV_2026_TERM_START,
        termEnd,
        termYears,
        selection: 'elected',
        sourceUrl: countyUrl,
        asOf: VT_NOV_2026_ELECTION_DATE,
        readOn: input.today,
        quote: [
          '2026 General Election Official Results',
          countyName,
          officeTitle,
          holder.full,
          `${String(winner.votes)} votes`,
        ].join(' | '),
      });
      if (!rowCarriesContact(row)) {
        rawRows.push(row);
        countyWinners += 1;
      }
    }
  }

  // 2. Town & city Justices of the Peace: explicit winner marks from feed, or unopposed towns
  //    from Sheet 1 of the candidate workbook; zero names in contested towns without a result.
  for (const contest of extractTownContests(input.townPayload)) {
    const officeRaw = words(contest.on ?? '');
    if (contest.bq != null || !/^JUSTICE OF THE PEACE\b/iu.test(officeRaw)) continue;
    const townRaw = words(contest.tn ?? '');
    const vf =
      typeof contest.vf === 'number' && Number.isInteger(contest.vf) && contest.vf > 0
        ? contest.vf
        : 0;
    if (townRaw === '' || vf === 0) continue;

    const municipality = canonicalVtMunicipality(townRaw);
    const marked: {
      readonly rawName: string;
      readonly party: string | null;
      readonly votes: number;
    }[] = [];
    const seenMarked = new Set<string>();

    for (const slice of contest.cs ?? []) {
      if (isVtSummaryRow(slice.tn)) continue;
      for (const rc of [...(slice.rc ?? []), ...(slice.wc ?? [])]) {
        if (rc.isWinner !== true) continue;
        const cn = words(rc.cn ?? '');
        if (cn === '' || AGGREGATE_WRITE_IN_RE.test(cn)) continue;
        const key = `${String(rc.cid ?? '')}|${cn.toUpperCase()}`;
        if (seenMarked.has(key)) continue;
        seenMarked.add(key);
        marked.push({
          rawName: cn,
          party: canonicalVtParty(rc.pn),
          votes: typeof rc.vc === 'number' && Number.isInteger(rc.vc) && rc.vc >= 0 ? rc.vc : 0,
        });
      }
    }

    if (marked.length > 0) {
      let addedForTown = 0;
      const seenNames = new Set<string>();
      for (const winner of marked) {
        const holder = cleanPersonName(winner.rawName);
        if (holder === null) {
          unread.push(`${municipality.name} Justice of the Peace | ${winner.rawName}`);
          continue;
        }
        const baseKey = nameKey(holder.first, holder.last);
        const key =
          baseKey === null ? null : `${baseKey}|${holder.middle ?? ''}|${holder.suffix ?? ''}`;
        if (key === null || seenNames.has(key)) continue;
        seenNames.add(key);
        const row = directoryRow({
          directory: VT_NOV_2026_WINNERS_ID,
          unit: { state: 'VT', name: municipality.name, kind: municipality.kind, county: null },
          officeTitle: 'Justice of the Peace',
          holder,
          party: winner.party,
          termStart: VT_NOV_2026_TERM_START,
          termEnd: VT_NOV_2026_TWO_YEAR_TERM_END,
          termYears: 2,
          selection: 'elected',
          sourceUrl: townUrl,
          asOf: VT_NOV_2026_ELECTION_DATE,
          readOn: input.today,
          quote: [
            '2026 General Election Official Results',
            municipality.name,
            'Justice of the Peace',
            holder.full,
            'marked winner',
          ].join(' | '),
        });
        if (!rowCarriesContact(row)) {
          rawRows.push(row);
          markedJusticeWinners += 1;
          addedForTown += 1;
        }
      }
      if (addedForTown > 0) markedJusticeTowns += 1;
      continue;
    }

    // No explicit winner rows in the feed for this town: check Sheet 1 of the candidate workbook.
    const candidates = input.workbookJusticesByTown.get(townRaw.toUpperCase()) ?? [];
    if (candidates.length === 0) {
      emptyTowns += 1;
      continue;
    }
    if (candidates.length > vf) {
      // Contested town with no official result in the feed: never guess or emit names.
      contestedTownsWithheld += 1;
      continue;
    }

    // Unopposed town (1 <= candidates.length <= vf): take only contest, town, name, and party.
    let addedUnopposed = 0;
    const seenNames = new Set<string>();
    for (const candidate of candidates) {
      const holder = cleanPersonName(candidate.name);
      if (holder === null) {
        unread.push(`${municipality.name} Justice of the Peace | ${candidate.name}`);
        continue;
      }
      const baseKey = nameKey(holder.first, holder.last);
      const key =
        baseKey === null ? null : `${baseKey}|${holder.middle ?? ''}|${holder.suffix ?? ''}`;
      if (key === null || seenNames.has(key)) continue;
      seenNames.add(key);
      const row = directoryRow({
        directory: VT_NOV_2026_WINNERS_ID,
        unit: { state: 'VT', name: municipality.name, kind: municipality.kind, county: null },
        officeTitle: 'Justice of the Peace',
        holder,
        party: candidate.party,
        termStart: VT_NOV_2026_TERM_START,
        termEnd: VT_NOV_2026_TWO_YEAR_TERM_END,
        termYears: 2,
        selection: 'elected',
        sourceUrl: workbookUrl,
        asOf: VT_NOV_2026_ELECTION_DATE,
        readOn: input.today,
        quote: [
          '2026 General Election Qualified Candidates (unopposed; awaiting town return)',
          municipality.name,
          'Justice of the Peace',
          holder.full,
        ].join(' | '),
      });
      if (!rowCarriesContact(row)) {
        rawRows.push(row);
        unopposedJusticeWinners += 1;
        addedUnopposed += 1;
      }
    }
    if (addedUnopposed > 0) unopposedJusticeTowns += 1;
  }

  const cleaned = cleanRows(rawRows);
  cleaned.rows.sort((a, b) =>
    byteOrder(
      `${a.unit.kind ?? ''}|${a.unit.name}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.kind ?? ''}|${b.unit.name}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );

  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
    stats: {
      countyWinners,
      markedJusticeWinners,
      markedJusticeTowns,
      unopposedJusticeWinners,
      unopposedJusticeTowns,
      contestedTownsWithheld,
      emptyTowns,
    },
  };
}

/**
 * Fetches the Vermont 2026 general election open results index, county and town JSON shards, and
 * Sheet 1 of the 2026 candidate workbook, returning November 2026 winners only on or after
 * February 1, 2027.
 */
export async function readVtNov2026Winners(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VT_NOV_2026_WINNERS_ID;
  if (!vtNov2026WinnersActive(ctx.today)) {
    return { kind: 'not_found', directory, url: VT_OPEN_RESULTS_2026_GENERAL_URL };
  }

  const indexRes = await fetchBody(ctx, VT_OPEN_RESULTS_2026_GENERAL_URL, {
    class: 'adapter',
    maxBytes: MAX_JSON_BYTES,
    state: 'VT',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  let indexJson: unknown;
  try {
    indexJson = JSON.parse(new TextDecoder('utf-8').decode(indexRes.bytes));
  } catch {
    return { kind: 'format', directory, url: VT_OPEN_RESULTS_2026_GENERAL_URL };
  }
  if (!isRecord(indexJson) || !isRecord(indexJson['electionDetails'])) {
    return { kind: 'format', directory, url: VT_OPEN_RESULTS_2026_GENERAL_URL };
  }
  if (indexJson['electionDetails']['isOfficial'] !== true) {
    return { kind: 'format', directory, url: VT_OPEN_RESULTS_2026_GENERAL_URL };
  }

  const countySection = indexJson['county'];
  const townSection = indexJson['town'];
  const countyUrl = isRecord(countySection) ? normalizedShardUrl(countySection['path']) : null;
  const townUrl = isRecord(townSection) ? normalizedShardUrl(townSection['path']) : null;
  if (countyUrl === null || townUrl === null) {
    return { kind: 'format', directory, url: VT_OPEN_RESULTS_2026_GENERAL_URL };
  }

  const [countyRes, townRes, workbookRes] = await Promise.all([
    fetchBody(ctx, countyUrl, { class: 'adapter', maxBytes: MAX_JSON_BYTES, state: 'VT' }),
    fetchBody(ctx, townUrl, { class: 'adapter', maxBytes: MAX_JSON_BYTES, state: 'VT' }),
    fetchBody(ctx, VT_CANDIDATE_WORKBOOK_2026_URL, {
      class: 'adapter',
      maxBytes: MAX_XLSX_BYTES,
      state: 'VT',
    }),
  ]);
  if (countyRes.kind !== 'ok') return readFailure(directory, countyRes);
  if (townRes.kind !== 'ok') return readFailure(directory, townRes);
  if (workbookRes.kind !== 'ok') return readFailure(directory, workbookRes);

  let countyPayload: unknown;
  let townPayload: unknown;
  let workbookJusticesByTown: ReadonlyMap<string, readonly VtWorkbookCandidate[]>;
  try {
    countyPayload = JSON.parse(new TextDecoder('utf-8').decode(countyRes.bytes));
    townPayload = JSON.parse(new TextDecoder('utf-8').decode(townRes.bytes));
    workbookJusticesByTown = parseVtCandidateSheet1Justices(workbookRes.bytes);
  } catch {
    return { kind: 'format', directory, url: VT_OPEN_RESULTS_2026_GENERAL_URL };
  }

  const parsed = parseVtNov2026Winners({
    countyPayload,
    townPayload,
    workbookJusticesByTown,
    today: ctx.today,
    countySourceUrl: countyRes.finalUrl,
    townSourceUrl: townRes.finalUrl,
    workbookSourceUrl: workbookRes.finalUrl,
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: VT_OPEN_RESULTS_2026_GENERAL_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 4, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
