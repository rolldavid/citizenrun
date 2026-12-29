// New Mexico's results (`nm-sos-results`): the Secretary of State's elections database. Its search
// page lists every election it holds (an "event" per date and type: primaries, generals, regular
// local elections and specials); the database's CSV download of a search limited to a date's events
// holds each contest of the date by county and precinct, local contests included
// (PIPE-results-state). One page request per run and one download per date. Counts the database
// suppresses for voter privacy are written `*`; a contest whose summed rows hold one has no known
// total and is left out (rule 2: never invent).
import { parse as parseCsv } from 'csv-parse/sync';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'nm-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const NM_SEARCH_URL = 'https://electionstats.sos.nm.gov/search';
const NM_DOWNLOAD_URL = 'https://nm.elstats.civera.com/api/download_search.csv';
export const NM_OFFICIAL_CSV_BASE = 'https://electionresults.sos.nm.gov/resultsCSV.aspx';

/**
 * Verified official canvass election IDs on the Secretary of State's results site
 * (`electionresults.sos.nm.gov`). When present for a date, the official CSV export is fetched
 * ahead of the ElectionStats database so official canvass counts supersede earlier totals.
 */
export const NM_OFFICIAL_EIDS: Readonly<Record<string, number>> = Object.freeze({
  '2023-11-07': 2858,
  '2024-04-09': 2877,
  '2025-11-04': 2897,
  '2026-03-03': 2901,
  '2026-11-03': 2917,
});

/** The official Secretary of State CSV export URL for a verified election ID. */
export function nmOfficialCsvUrl(eid: number): string {
  return `${NM_OFFICIAL_CSV_BASE}?text=All&type=STATE&map=CTY&eid=${String(eid)}`;
}

/** Required column names of the Secretary of State's official canvass CSV export. */
const NM_OFFICIAL_REQUIRED_COLUMNS = [
  'RaceID',
  'RaceName',
  'AreaNum',
  'CandidateName',
  'VoteFor',
  'CandidateVotes',
] as const;

const OFFICIAL_QUESTION_CHOICE = /^(?:yes|no|for|against|approve|reject|retain|do not retain)$/iu;
const OFFICIAL_SPLIT_COLUMN = /precinct$|^precinct|county|^ward|vote ?type|counting group|tally/iu;
const OFFICIAL_NONPARTISAN_PARTY = /^(?:non|np|n\/a|nonpartisan)$/iu;
const OFFICIAL_WRITE_IN_TAG = /\s*\(write[- ]?in\)\s*$/iu;
const OFFICIAL_BARE_WRITE_IN = /^write[- ]?in$/iu;
const OFFICIAL_STATEWIDE_AREA_TYPE = /^(?:state|sw|statewide)$/iu;
const OFFICIAL_STATEWIDE_AREA_NUM = /^(?:state|statewide|nm|new mexico|0+)$/iu;
const OFFICIAL_COUNTY_AREA_TYPE = /^(?:county|cty|cn)$/iu;

/** New Mexico's 33 counties indexed by folded name (diacritics stripped, lowercase). */
const NM_COUNTIES: ReadonlyMap<string, string> = new Map(
  [
    'Bernalillo',
    'Catron',
    'Chaves',
    'Cibola',
    'Colfax',
    'Curry',
    'De Baca',
    'Doña Ana',
    'Eddy',
    'Grant',
    'Guadalupe',
    'Harding',
    'Hidalgo',
    'Lea',
    'Lincoln',
    'Los Alamos',
    'Luna',
    'McKinley',
    'Mora',
    'Otero',
    'Quay',
    'Rio Arriba',
    'Roosevelt',
    'Sandoval',
    'San Juan',
    'San Miguel',
    'Santa Fe',
    'Sierra',
    'Socorro',
    'Taos',
    'Torrance',
    'Union',
    'Valencia',
  ].map((name) => [foldCountyName(name), name]),
);

/**
 * The two New Mexico counties whose magistrate courts are modelled as separate per-division
 * offices (`by_district` in `data/templates/nm/courts.yaml`). All other 30 magistrate counties
 * share one countywide office (`at_large`), so multi-division contests there must be joined before
 * placement to avoid `repeatedResults` dropping every division.
 */
const NM_BY_DISTRICT_MAGISTRATE_COUNTIES: ReadonlySet<string> = new Set(['lea', 'san juan']);

function foldCountyName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function matchNmCountyFromPrefix(raw: string | null): string | null {
  if (raw === null || raw.trim() === '') return null;
  const folded = foldCountyName(raw);
  const direct = NM_COUNTIES.get(folded);
  if (direct !== undefined) return direct;
  const beforeDash = raw.split(/\s*[-,:]\s*/u)[0] ?? '';
  const dashCounty = NM_COUNTIES.get(foldCountyName(beforeDash));
  if (dashCounty !== undefined) return dashCounty;
  for (const [key, canonical] of NM_COUNTIES) {
    if (folded.startsWith(`${key} county`) || folded.startsWith(`${key} `)) {
      return canonical;
    }
  }
  return null;
}

function officialElectionLabel(date: string): string | null {
  const year = Number(date.slice(0, 4));
  const month = date.slice(5, 7);
  if (!Number.isInteger(year)) return null;
  if (month === '11') {
    return year % 2 === 0 ? 'General' : 'Regular Local Election';
  }
  if (month === '06' && year % 2 === 0) {
    return 'Primary';
  }
  if (month === '03') {
    return 'Municipal Officer Election';
  }
  if (month === '04') {
    return 'Municipal Runoff Election';
  }
  return null;
}

/**
 * Strips the trailing county marker that official Secretary of State CSV exports append to local
 * and county titles (`Magistrate Judge - Catron - Catron`, `County Sheriff - Bernalillo`,
 * `City Councilor - Curry - Curry`, `City Councilor - Rio Arriba/Santa Fe`), returning the cleaned
 * title and the single canonical New Mexico county when one county is named.
 */
export function stripOfficialTrailingCounty(raceName: string): {
  readonly raceName: string;
  readonly county: string | null;
} {
  const trimmed = raceName.trim();
  const doubled = /^(?<base>.+?)\s+-\s+(?<c1>[A-Za-zÀ-ÿ ]+?)\s+-\s+(?<c2>[A-Za-zÀ-ÿ ]+)$/u.exec(
    trimmed,
  );
  if (
    doubled?.groups?.['base'] !== undefined &&
    doubled.groups['c1'] !== undefined &&
    doubled.groups['c2'] !== undefined
  ) {
    const k1 = foldCountyName(doubled.groups['c1']);
    const k2 = foldCountyName(doubled.groups['c2']);
    const canonical = NM_COUNTIES.get(k1);
    if (canonical !== undefined && k1 === k2) {
      return { raceName: doubled.groups['base'].trim(), county: canonical };
    }
  }
  const multi = /^(?<base>.+?)\s+-\s+(?<c1>[A-Za-zÀ-ÿ ]+?)\/(?<c2>[A-Za-zÀ-ÿ ]+)$/u.exec(trimmed);
  if (
    multi?.groups?.['base'] !== undefined &&
    multi.groups['c1'] !== undefined &&
    multi.groups['c2'] !== undefined &&
    NM_COUNTIES.has(foldCountyName(multi.groups['c1'])) &&
    NM_COUNTIES.has(foldCountyName(multi.groups['c2']))
  ) {
    return { raceName: multi.groups['base'].trim(), county: null };
  }
  const single = /^(?<base>.+?)\s+-\s+(?<c1>[A-Za-zÀ-ÿ ]+)$/u.exec(trimmed);
  if (single?.groups?.['base'] !== undefined && single.groups['c1'] !== undefined) {
    const canonical = NM_COUNTIES.get(foldCountyName(single.groups['c1']));
    if (canonical !== undefined) {
      return { raceName: single.groups['base'].trim(), county: canonical };
    }
  }
  return { raceName: trimmed, county: null };
}

const OFFICIAL_LEGISLATIVE_TITLE =
  /^state\s+(?<chamber>representative|senator|senate)(?:(?:\s*[-,:]\s*|\s+)(?:(?:house|senate)\s+)?dist(?:rict)?\.?\s*0*(?<dist>[1-9]\d?))?(?:\s*(?:[-,(]\s*)?(?:[246][- ]year\s+term|unexpired\s+term|to\s+fill\s+vacancy)\)?\s*)*$/iu;
const OFFICIAL_DISTRICT_NUM =
  /^(?:(?:state\s+)?(?:house|senate|representative|senator|legislative|hd|sd|ld)\s+)?(?:dist(?:rict)?\.?\s*)?0*([1-9]\d?)$/iu;

function normalizeOfficialLegislative(
  raceName: string,
  areaNum: string | null,
): {
  readonly contestName: 'State Representative' | 'State Senator';
  readonly districtText: string;
} | null {
  const match = OFFICIAL_LEGISLATIVE_TITLE.exec(raceName.trim());
  if (match?.groups?.['chamber'] === undefined) return null;
  const upper = match.groups['chamber'].toLowerCase() !== 'representative';
  const maxDistrict = upper ? 42 : 70;
  let numStr = match.groups['dist'] ?? null;
  if (numStr === null && areaNum !== null) {
    const areaMatch = OFFICIAL_DISTRICT_NUM.exec(areaNum.trim());
    numStr = areaMatch?.[1] ?? null;
  }
  if (numStr === null) return null;
  const num = Number(numStr);
  if (!Number.isInteger(num) || num < 1 || num > maxDistrict) return null;
  return {
    contestName: upper ? 'State Senator' : 'State Representative',
    districtText: String(num),
  };
}

const MAGISTRATE_TITLE_RE =
  /^(?:(?<county>.+?)(?:\s+county)?\s+)?magistrate(?:\s+court)?\s+judge(?:\s*[-,:]?\s*(?:division|div\.?)\s*0*(?<div>[1-9]\d?))?(?:\s+[246][- ]year\s+term)?$/iu;
const MAGISTRATE_DIVISION_RE = /(?:division|div\.?)\s*0*([1-9]\d?)\b/iu;

function parseMagistrateMeta(
  contestName: string,
  districtText: string | null,
  jurisdictionText: string | null,
): {
  readonly countyKey: string;
  readonly canonicalCounty: string;
  readonly division: string | null;
} | null {
  const match = MAGISTRATE_TITLE_RE.exec(contestName.trim());
  if (match === null) return null;
  const canonicalCounty =
    matchNmCountyFromPrefix(jurisdictionText) ??
    matchNmCountyFromPrefix(districtText) ??
    matchNmCountyFromPrefix(match.groups?.['county'] ?? null);
  if (canonicalCounty === null) return null;
  const countyKey = foldCountyName(canonicalCounty);
  if (countyKey === 'bernalillo') return null;
  let division = match.groups?.['div'] ?? null;
  if (division === null && districtText !== null) {
    const divMatch = MAGISTRATE_DIVISION_RE.exec(districtText);
    if (divMatch?.[1] !== undefined) {
      division = divMatch[1];
    } else {
      const countyNum = /^(?<county>.+?)\s*-\s*0*([1-9]\d?)$/u.exec(districtText.trim());
      if (
        countyNum?.groups?.['county'] !== undefined &&
        countyNum[2] !== undefined &&
        foldCountyName(countyNum.groups['county']) === countyKey
      ) {
        division = countyNum[2];
      }
    }
  }
  return {
    countyKey,
    canonicalCounty,
    division: division === null ? null : String(Number(division)),
  };
}

function isOfficialCountyRace(raceName: string): boolean {
  return /\b(?:magistrate(?:\s+court)?\s+judge|county\s+(?:commissioner|councilor|sheriff|assessor|clerk|treasurer)|probate\s+judge|^sheriff)\b/iu.test(
    raceName.trim(),
  );
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Resolves the unambiguous winning candidate(s) of a single magistrate division contest.
 * Returns empty when the division is tied at the seat cutoff, won by an aggregate write-in line,
 * or has no positive-vote candidate.
 */
function divisionWinners(tally: ContestTally): readonly ContestTally['candidates'][number][] {
  const seats = tally.magnitude !== null && tally.magnitude > 0 ? tally.magnitude : 1;
  type Ranked =
    | { readonly kind: 'candidate'; readonly candidate: ContestTally['candidates'][number] }
    | { readonly kind: 'aggregate_writein'; readonly votes: number };
  const ranked: Ranked[] = tally.candidates.map((candidate) => ({ kind: 'candidate', candidate }));
  if (tally.writeInTotal > 0) {
    ranked.push({ kind: 'aggregate_writein', votes: tally.writeInTotal });
  }
  ranked.sort((a, b) => {
    const av = a.kind === 'candidate' ? a.candidate.votes : a.votes;
    const bv = b.kind === 'candidate' ? b.candidate.votes : b.votes;
    if (bv !== av) return bv - av;
    if (a.kind === 'aggregate_writein' && b.kind !== 'aggregate_writein') return -1;
    if (b.kind === 'aggregate_writein' && a.kind !== 'aggregate_writein') return 1;
    if (a.kind === 'candidate' && b.kind === 'candidate') {
      return byteOrder(a.candidate.name, b.candidate.name);
    }
    return 0;
  });
  const last = ranked[seats - 1];
  const next = ranked[seats];
  if (last === undefined) return [];
  const lastVotes = last.kind === 'candidate' ? last.candidate.votes : last.votes;
  const nextVotes =
    next === undefined ? -1 : next.kind === 'candidate' ? next.candidate.votes : next.votes;
  if (next !== undefined && lastVotes === nextVotes) {
    return [];
  }
  const winners: ContestTally['candidates'][number][] = [];
  for (const entry of ranked.slice(0, seats)) {
    if (entry.kind === 'candidate' && entry.candidate.votes > 0) {
      winners.push(entry.candidate);
    }
  }
  return winners;
}

/**
 * Joins multi-division magistrate contests in New Mexico counties that share a single countywide
 * at-large magistrate office (30 of 32 magistrate counties; Lea and San Juan have separate
 * `by_district` division offices and stay separate). Each division is resolved independently so a
 * runner-up in a high-turnout division can never displace a winner from another division.
 */
export function mergeSharedMagistrateDivisions(
  tallies: readonly ContestTally[],
): readonly ContestTally[] {
  const out: ContestTally[] = [];
  const groups = new Map<
    string,
    { readonly canonicalCounty: string; readonly items: ContestTally[] }
  >();
  for (const tally of tallies) {
    const meta = parseMagistrateMeta(tally.contestName, tally.districtText, tally.jurisdictionText);
    if (meta === null || NM_BY_DISTRICT_MAGISTRATE_COUNTIES.has(meta.countyKey)) {
      out.push(tally);
      continue;
    }
    const key = `${meta.countyKey}\u0000${tally.electionLabel ?? ''}\u0000${tally.partyText ?? ''}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { canonicalCounty: meta.canonicalCounty, items: [] };
      groups.set(key, group);
    }
    group.items.push(tally);
  }
  for (const { canonicalCounty, items } of groups.values()) {
    const first = items[0];
    if (first === undefined) continue;
    if (items.length === 1) {
      out.push(
        first.jurisdictionText === null ? { ...first, jurisdictionText: canonicalCounty } : first,
      );
      continue;
    }
    const winnersByName = new Map<string, ContestTally['candidates'][number]>();
    for (const item of items) {
      for (const winner of divisionWinners(item)) {
        const existing = winnersByName.get(winner.name);
        if (existing === undefined || winner.votes > existing.votes) {
          winnersByName.set(winner.name, winner);
        }
      }
    }
    const candidates = [...winnersByName.values()].sort((a, b) => byteOrder(a.name, b.name));
    if (candidates.length === 0) continue;
    out.push({
      contestName: 'Magistrate Judge',
      jurisdictionText: canonicalCounty,
      districtText: null,
      partyText: first.partyText,
      electionLabel: first.electionLabel,
      magnitude: candidates.length,
      candidates,
      writeInTotal: 0,
    });
  }
  return sortTallies(out);
}

type HeldContestRule = {
  readonly place: string;
  readonly family: 'mayor' | 'council' | 'school';
};

/**
 * November 4, 2025 local contests where the earlier ElectionStats database count named a different
 * winner than the Secretary of State's official canvass export (eid 2897). Held whenever parsed
 * from the database export so stale winners are never emitted.
 */
const NM_2025_DATABASE_HELD_CONTESTS: readonly HeldContestRule[] = [
  { place: 'jal', family: 'mayor' },
  { place: 'maxwell', family: 'mayor' },
  { place: 'milan', family: 'council' },
  { place: 'bosque farms', family: 'council' },
  { place: 'wagon mound', family: 'council' },
  { place: 'dexter', family: 'school' },
  { place: 'mora', family: 'school' },
  { place: 'texico', family: 'school' },
];

/**
 * November 4, 2025 local contests held even in official export 2897 pending manual verification:
 * Dexter school board ended in a near tie, and Mora school board prints a conflicting seat count.
 */
const NM_2025_OFFICIAL_HELD_CONTESTS: readonly HeldContestRule[] = [
  { place: 'dexter', family: 'school' },
  { place: 'mora', family: 'school' },
];

function classifyLocalContestFamily(officeText: string): HeldContestRule['family'] | null {
  const normalized = officeText.toLowerCase();
  if (/\bmayor\b/u.test(normalized)) return 'mayor';
  if (/\b(?:school\s+board|board\s+of\s+education|school\s+district)\b/u.test(normalized)) {
    return 'school';
  }
  if (
    /\b(?:councilor|council\s*member|city\s+council|town\s+council|village\s+council|trustee|municipal\s+commissioner|city\s+commissioner)\b/u.test(
      normalized,
    )
  ) {
    return 'council';
  }
  return null;
}

function normalizeNmPlace(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s*-\s*(?:district\s+|position\s+|ward\s+|seat\s+)?\d+(?:-\d+)?$/u, '')
    .replace(
      /\b(?:city|town|village|municipality|municipal|independent|consolidated|public|school|schools|district|board|of|the)\b/gu,
      ' ',
    )
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function matchesHeldContest(
  officeText: string,
  placeText: string | null,
  rules: readonly HeldContestRule[],
): boolean {
  const family = classifyLocalContestFamily(officeText);
  if (family === null) return false;
  const combinedPlace = placeText !== null && placeText.trim() !== '' ? placeText : officeText;
  const normalizedPlace = normalizeNmPlace(combinedPlace);
  const normalizedOffice = normalizeNmPlace(officeText);
  return rules.some(
    (rule) =>
      rule.family === family &&
      (normalizedPlace === rule.place ||
        normalizedPlace.startsWith(`${rule.place} `) ||
        normalizedOffice.includes(rule.place)),
  );
}

function isNmOfficialCsvHeader(header: readonly string[]): boolean {
  const cleaned = header.map((col, idx) => (idx === 0 ? col.replace(/^\uFEFF/u, '') : col).trim());
  return NM_OFFICIAL_REQUIRED_COLUMNS.every((required) => cleaned.includes(required));
}

function firstCsvHeader(text: string): readonly string[] | null {
  const lineEnd = text.search(/\r?\n/u);
  const firstLine = lineEnd === -1 ? text : text.slice(0, lineEnd);
  if (firstLine.trim() === '') return null;
  try {
    const parsed: string[][] = parseCsv(firstLine, {
      delimiter: ',',
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return parsed[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Parses the Secretary of State's official canvass CSV export (`resultsCSV.aspx?eid=...`).
 * Groups rows by `(RaceID, AreaNum)`, skips ballot questions, resolves repeated recount rows
 * without double-counting (holding partial counts, ties at the seat cutoff, or winner flips),
 * and holds November 2025 contests flagged for manual verification.
 */
export function parseNmOfficialCsv(text: string, date: string): readonly ContestTally[] {
  let rows: string[][];
  try {
    rows = parseCsv(text.replace(/^\uFEFF/u, ''), {
      delimiter: ',',
      relax_quotes: true,
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the official export is not a well-formed CSV file');
  }
  const [rawHeader, ...body] = rows;
  if (rawHeader === undefined || !isNmOfficialCsvHeader(rawHeader)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the official export has a header the reader does not know',
    );
  }
  const header = rawHeader.map((col) => col.trim());
  const byContest = new Map<string, Row[]>();
  for (const rawValues of body) {
    const values =
      rawValues.length === header.length + 1 && rawValues.at(-1) === ''
        ? rawValues.slice(0, -1)
        : rawValues;
    if (values.length !== header.length) {
      throw new ResultsFormatError(SOURCE_ID, 'the official export is not a well-formed CSV file');
    }
    const row: Row = Object.fromEntries(header.map((name, i) => [name, values[i] ?? '']));
    const raceId = cell(row, 'RaceID');
    const raceName = cell(row, 'RaceName');
    const areaNum = cell(row, 'AreaNum');
    if (raceId === '' || raceName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'an official export row names no contest');
    }
    const key = `${raceId}\u0000${areaNum}`;
    const list = byContest.get(key) ?? [];
    list.push(row);
    byContest.set(key, list);
  }

  const tallies: ContestTally[] = [];
  for (const contestRows of byContest.values()) {
    const first = contestRows[0];
    if (first === undefined) continue;
    const rawRaceName = cell(first, 'RaceName');
    const strippedCounty = stripOfficialTrailingCounty(rawRaceName);
    const raceName = strippedCounty.raceName;
    const areaNum = cell(first, 'AreaNum') || null;
    const areaType = cell(first, 'AreaType');

    const candidateNames = contestRows
      .map((row) => cell(row, 'CandidateName'))
      .filter((name) => name !== '');
    if (
      candidateNames.length === 0 ||
      candidateNames.every((name) => OFFICIAL_QUESTION_CHOICE.test(name))
    ) {
      continue;
    }

    if (
      date === '2025-11-04' &&
      matchesHeldContest(raceName, areaNum, NM_2025_OFFICIAL_HELD_CONTESTS)
    ) {
      continue;
    }

    const groups = new Map<string, Row[]>();
    for (const row of contestRows) {
      const name = cell(row, 'CandidateName');
      if (name === '') continue;
      const list = groups.get(name) ?? [];
      list.push(row);
      groups.set(name, list);
    }

    const repeated = [...groups.entries()].filter(([, group]) => group.length > 1);
    const hasSplittingColumn =
      repeated.length > 0 &&
      header.some(
        (col) =>
          OFFICIAL_SPLIT_COLUMN.test(col) &&
          !/report/iu.test(col) &&
          repeated.some(([, group]) => new Set(group.map((r) => cell(r, col))).size > 1),
      );

    const voteFor = countCell(SOURCE_ID, first['VoteFor']);
    const seats = voteFor !== null && voteFor > 0 ? voteFor : 1;
    const resolvedVotes = new Map<string, number>();

    if (repeated.length === 0) {
      for (const [name, group] of groups) {
        const firstRow = group[0];
        resolvedVotes.set(name, countCell(SOURCE_ID, firstRow?.['CandidateVotes']) ?? 0);
      }
    } else if (hasSplittingColumn) {
      for (const [name, group] of groups) {
        let total = 0;
        for (const row of group) {
          total += countCell(SOURCE_ID, row['CandidateVotes']) ?? 0;
        }
        resolvedVotes.set(name, total);
      }
    } else {
      // Repeated rows with no splitting column represent a recount of the same ballots.
      const firstCounts = new Map<string, number>();
      const secondCounts = new Map<string, number>();
      for (const [name, group] of groups) {
        const firstVal = countCell(SOURCE_ID, group[0]?.['CandidateVotes']) ?? 0;
        const secondVal =
          group.length > 1 ? (countCell(SOURCE_ID, group[1]?.['CandidateVotes']) ?? 0) : firstVal;
        firstCounts.set(name, firstVal);
        secondCounts.set(name, secondVal);
      }
      let firstRepeatedSum = 0;
      let secondRepeatedSum = 0;
      for (const [name] of repeated) {
        firstRepeatedSum += firstCounts.get(name) ?? 0;
        secondRepeatedSum += secondCounts.get(name) ?? 0;
      }
      // Hold when the second count is a partial count of ballots.
      if (Math.abs(firstRepeatedSum - secondRepeatedSum) > 0.03 * Math.max(firstRepeatedSum, 1)) {
        continue;
      }
      const sortedSecond = [...secondCounts.values()].sort((a, b) => b - a);
      // Hold when the recount ends in a tie at the last seat.
      if (sortedSecond.length > seats && sortedSecond[seats - 1] === sortedSecond[seats]) {
        continue;
      }
      const topNames = (counts: ReadonlyMap<string, number>): ReadonlySet<string> =>
        new Set(
          [...counts.entries()]
            .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
            .slice(0, seats)
            .map(([name]) => name),
        );
      const firstTop = topNames(firstCounts);
      const secondTop = topNames(secondCounts);
      // Hold when a recount changes the winning set pending manual review.
      if (firstTop.size !== secondTop.size || [...secondTop].some((name) => !firstTop.has(name))) {
        continue;
      }
      for (const [name, votes] of secondCounts) {
        resolvedVotes.set(name, votes);
      }
    }

    const counties = new Set(
      contestRows.map((row) => cell(row, 'County')).filter((name) => name !== ''),
    );
    const [onlyCounty] = counties;
    const isStatewideArea =
      OFFICIAL_STATEWIDE_AREA_TYPE.test(areaType) &&
      (areaNum === null || OFFICIAL_STATEWIDE_AREA_NUM.test(areaNum));
    const rawDistrict = isStatewideArea ? null : areaNum;
    const legislative = normalizeOfficialLegislative(raceName, rawDistrict);
    const magistrate =
      legislative === null
        ? parseMagistrateMeta(raceName, rawDistrict, onlyCounty ?? strippedCounty.county)
        : null;
    const countyFromArea = OFFICIAL_COUNTY_AREA_TYPE.test(areaType)
      ? (matchNmCountyFromPrefix(areaNum) ?? areaNum)
      : isOfficialCountyRace(raceName)
        ? (strippedCounty.county ??
          matchNmCountyFromPrefix(areaNum) ??
          matchNmCountyFromPrefix(raceName))
        : strippedCounty.county;
    const jurisdiction =
      counties.size === 1 && onlyCounty !== undefined
        ? onlyCounty
        : (magistrate?.canonicalCounty ?? countyFromArea);
    const contestName =
      legislative !== null
        ? legislative.contestName
        : magistrate !== null
          ? 'Magistrate Judge'
          : raceName;
    const district =
      legislative !== null
        ? legislative.districtText
        : magistrate !== null
          ? magistrate.division !== null
            ? `Division ${magistrate.division}`
            : null
          : rawDistrict;
    const contest = new ContestAccumulator(contestName, {
      districtText: district,
      partyText: null,
      electionLabel: officialElectionLabel(date),
    });

    for (const [rawName, votes] of resolvedVotes) {
      const sampleRow = groups.get(rawName)?.[0];
      const rawParty = sampleRow ? cell(sampleRow, 'PartyCode') : '';
      const partyText =
        rawParty === '' || OFFICIAL_NONPARTISAN_PARTY.test(rawParty) ? null : rawParty;
      const isTaggedWriteIn = OFFICIAL_WRITE_IN_TAG.test(rawName);
      const cleanedName = rawName.replace(OFFICIAL_WRITE_IN_TAG, '').trim();
      const isBareWriteIn = OFFICIAL_BARE_WRITE_IN.test(cleanedName);
      contest.add({
        choice: isBareWriteIn ? 'Write-in' : cleanedName,
        namedWriteIn: isTaggedWriteIn && !isBareWriteIn ? cleanedName : null,
        partyText,
        votes,
        place: null,
        magnitude: voteFor,
      });
    }
    const tally = contest.tally(SOURCE_ID, jurisdiction);
    // Rio Rancho's March 3, 2026 mayoral race went to an April 14 runoff because no candidate
    // won a majority; hold the winner so the first-round leader (45%) is never seated from it.
    if (
      date === '2026-03-03' &&
      /^mayor$/iu.test(contestName) &&
      areaNum !== null &&
      /\brio\s+rancho\b/iu.test(areaNum)
    ) {
      const totalVotes = tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
      const leadVotes = Math.max(0, ...tally.candidates.map((c) => c.votes));
      if (totalVotes === 0 || leadVotes * 2 <= totalVotes) {
        tallies.push({ ...tally, holdWinner: true });
        continue;
      }
    }
    tallies.push(tally);
  }
  return mergeSharedMagistrateDivisions(tallies);
}
/** The oldest election the source lists for the history read (D-1016). */
export const NM_HISTORY_FROM = '2018-01-01';

/** The header of the database's search download, from the saved files. */
export const NM_RESULTS_COLUMNS: readonly string[] = [
  'contest_id',
  'election_id',
  'election_date',
  'election_type',
  'primary_party',
  'question_text',
  'question_type',
  'office_id',
  'office_name',
  'office_modifier',
  'district_id',
  'district_type',
  'district_name',
  'candidate_id',
  'candidate_name',
  'retention_candidate_id',
  'retention_candidate_name',
  'division_id',
  'division_type',
  'division_name',
  'vote_channel',
  'is_winner',
  'number_seats',
  'candidate_party_id',
  'candidate_party_name',
  'votes',
  'hierarchy_division_type_1',
  'hierarchy_division_name_1',
  'hierarchy_division_type_2',
  'hierarchy_division_name_2',
];

/** The value the database writes for a count it suppresses. */
const SUPPRESSED = '*';

const MONTHS: Readonly<Record<string, string>> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
};

export type NmEvent = { readonly id: number; readonly date: string; readonly label: string };

const NextDataSchema = z.object({
  props: z.object({
    pageProps: z.object({
      suggestions: z.object({
        events: z.array(z.object({ id: z.int().min(1), name: z.string() })),
      }),
    }),
  }),
});

/** The database's elections from its search page: `2023 Nov 07 - Regular Local Election` is event 29 of 2023-11-07. */
export function nmEvents(html: string): readonly NmEvent[] {
  const $ = load(html);
  const json = $('script#__NEXT_DATA__').text();
  let data;
  try {
    data = NextDataSchema.parse(JSON.parse(json));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the search page carries no list of elections');
  }
  const events: NmEvent[] = [];
  for (const event of data.props.pageProps.suggestions.events) {
    const match = /^(?<y>\d{4}) (?<m>[A-Z][a-z]{2}) (?<d>\d{2}) - (?<label>.+)$/u.exec(event.name);
    const month = MONTHS[match?.groups?.['m'] ?? ''];
    if (match === null || month === undefined) continue;
    events.push({
      id: event.id,
      date: `${match.groups?.['y'] ?? ''}-${month}-${match.groups?.['d'] ?? ''}`,
      label: (match.groups?.['label'] ?? '').trim(),
    });
  }
  return events;
}

/** The search download of the given events, with the page's own empty filters beside them. */
export function nmDownloadUrl(eventIds: readonly number[]): string {
  const search = {
    global: { events: [...eventIds].sort((a, b) => a - b) },
    ballotQuestions: { text: '', types: [], number: '', divisions: [] },
    contests: { candidates: [], divisions: [], offices: [] },
    specialElectionsOnly: false,
    voterStats: false,
    stages: [],
  };
  return `${NM_DOWNLOAD_URL}?search=${encodeURIComponent(JSON.stringify(search))}`;
}

const eventsByRun = new WeakMap<RunContext, Promise<readonly NmEvent[] | null>>();

/** The search page's elections, read once per run. */
function runEvents(ctx: RunContext): Promise<readonly NmEvent[] | null> {
  let events = eventsByRun.get(ctx);
  if (events === undefined) {
    events = fetchPage(ctx, nmResults, NM_SEARCH_URL).then((page) =>
      page === null ? null : nmEvents(decodeText(page.bytes)),
    );
    eventsByRun.set(ctx, events);
  }
  return events;
}

type Row = Readonly<Record<string, string>>;

function cell(row: Row, name: string): string {
  return (row[name] ?? '').trim();
}

/** The division level a contest is summed at: its counties, else its precincts, else its one level. */
function rowsToSum(rows: readonly Row[]): readonly Row[] {
  for (const level of ['County', 'Precinct']) {
    const atLevel = rows.filter((row) => row['division_type'] === level);
    if (atLevel.length > 0) return atLevel;
  }
  const levels = new Set(rows.map((row) => row['division_type']));
  if (levels.size !== 1) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'a contest is reported at several levels the reader does not know',
    );
  }
  return rows;
}

/**
 * The tallies of one date's download: each contest's candidate rows summed at one division level,
 * the one county the rows name as its jurisdiction. Ballot questions, rows of another date and
 * contests with a suppressed count among their summed rows are left out.
 */
export function parseNmText(text: string, date: string): readonly ContestTally[] {
  const initialHeader = firstCsvHeader(text);
  if (initialHeader !== null && isNmOfficialCsvHeader(initialHeader)) {
    return parseNmOfficialCsv(text, date);
  }
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== NM_RESULTS_COLUMNS.length ||
    header.some((name, i) => name !== NM_RESULTS_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const byContest = new Map<string, Row[]>();
  for (const values of body) {
    const row: Row = Object.fromEntries(
      NM_RESULTS_COLUMNS.map((name, i) => [name, values[i] ?? '']),
    );
    if (cell(row, 'question_text') !== '' || !cell(row, 'election_date').startsWith(date)) continue;
    const id = cell(row, 'contest_id');
    if (id === '' || cell(row, 'office_name') === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a candidate row names no contest or office');
    }
    const list = byContest.get(id) ?? [];
    list.push(row);
    byContest.set(id, list);
  }
  const tallies: ContestTally[] = [];
  for (const contestRows of byContest.values()) {
    const first = contestRows[0];
    if (first === undefined) continue;
    const summed = rowsToSum(contestRows);
    if (summed.some((row) => cell(row, 'votes') === SUPPRESSED)) continue;
    const counties = new Set(
      contestRows
        .filter((row) => row['division_type'] === 'County')
        .map((row) => cell(row, 'division_name')),
    );
    const [county] = counties;
    const jurisdiction =
      counties.size === 1 && county !== undefined && county !== '' ? county : null;
    // A statewide contest's district is the State itself.
    const district =
      cell(first, 'district_type') === 'State' ? null : cell(first, 'district_name') || null;
    const modifier = cell(first, 'office_modifier');
    const officeTitle =
      modifier === '' ? cell(first, 'office_name') : `${cell(first, 'office_name')} ${modifier}`;
    if (
      date === '2025-11-04' &&
      matchesHeldContest(officeTitle, district, NM_2025_DATABASE_HELD_CONTESTS)
    ) {
      continue;
    }
    const contest = new ContestAccumulator(officeTitle, {
      districtText: district,
      partyText: cell(first, 'primary_party') || null,
      electionLabel: cell(first, 'election_type') || null,
    });
    for (const row of summed) {
      contest.add({
        choice: cell(row, 'candidate_name'),
        // The database marks no named write-in candidate; its count lines are `Total Votes Cast`
        // and `Total Ballots Cast`.
        namedWriteIn: null,
        partyText: cell(row, 'candidate_party_name') || null,
        votes: countCell(SOURCE_ID, row['votes']) ?? 0,
        place: null,
        magnitude: countCell(SOURCE_ID, row['number_seats']),
      });
    }
    tallies.push(contest.tally(SOURCE_ID, jurisdiction));
  }
  return mergeSharedMagistrateDivisions(tallies);
}

export const nmResults: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'NM',
  status: 'export',
  resolver: 'inventory',
  // No certified label of the database is recorded.
  certifiedLabel: null,
  parserVersion: 3,

  expectedExportUrls(date: string): readonly string[] {
    const eid = NM_OFFICIAL_EIDS[date];
    return eid === undefined ? [] : [nmOfficialCsvUrl(eid)];
  },

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const events = await runEvents(ctx);
    if (events === null) return null;
    return [...new Set([...events.map((event) => event.date), ...Object.keys(NM_OFFICIAL_EIDS)])]
      .filter((date) => date >= NM_HISTORY_FROM)
      .sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const officialEid = NM_OFFICIAL_EIDS[date];
    if (officialEid !== undefined) {
      const officialUrl = nmOfficialCsvUrl(officialEid);
      const officialStored = await downloadExport(ctx, nmResults, {
        date,
        url: officialUrl,
        fileName: `official-results-${String(officialEid)}.csv`,
        previous,
      });
      if (officialStored !== null) {
        const raw = await ctx.bucket.getBytes(officialStored.objectKey);
        const text = raw === null ? null : decodeText(raw);
        const header = text === null ? null : firstCsvHeader(text);
        if (text !== null && header !== null && isNmOfficialCsvHeader(header)) {
          const officialCount = parseNmOfficialCsv(text, date).length;
          if (officialCount > 0) {
            return officialStored;
          }
        }
      }
      // If we already hold an earlier stored copy for this date and the official download was
      // unavailable or empty, keep the stored copy rather than asking the rate-limited database.
      if (previous !== null) {
        return null;
      }
    }
    const events = await runEvents(ctx);
    if (events === null) {
      throw new ResultsFetchError(SOURCE_ID, 'search_page_not_found');
    }
    const ids = events.filter((event) => event.date === date).map((event) => event.id);
    if (ids.length === 0) {
      return null;
    }
    return downloadExport(ctx, nmResults, {
      date,
      url: nmDownloadUrl(ids),
      fileName: 'download_search.csv',
      previous,
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseNmText(decodeText(raw), date));
  },
};

export const SOURCE: StateResultsSource = nmResults;
