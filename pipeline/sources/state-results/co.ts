// Colorado's statewide results (`co-sos-results`) and special-district management-firm combined
// Judges' Abstracts of Votes (`co-wbapc-abstracts`):
// - `co-sos-results`: the Secretary of State's Clarity election sites listed in `elections.json`,
//   data/clarity-elections.yaml, and 2018/2020 general elections, together with participating
//   county-child `summary.json` exports beneath each state site, resolved through the contest
//   inventory (PIPE-results-state).
// - `co-wbapc-abstracts`: combined Judges' Abstracts of Votes published by special-district
//   management firms.
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { personOf } from '../state-local-rosters/co-notices.ts';
import {
  ClarityElectionsSchema,
  clarityElectionsJsonUrl,
  claritySource,
  loadClarityElections,
  parseClarityElectionsJson,
} from './clarity.ts';
import type { ClarityElection } from './clarity.ts';
import { coMultiCountyContestKey } from './contest-maps/co.ts';
import { ContestAccumulator, cleanCell, fetchPage, sortTallies } from './read.ts';
import type { ContestTally, StateResultsSource } from './types.ts';

export const SOURCE_IDS = ['co-sos-results', 'co-wbapc-abstracts'] as const;

const ELECTIONS_LIST = clarityElectionsJsonUrl('CO');

/** WordPress media-feed query for the firm's combined 2025 Judges' Abstracts of Votes PDFs. */
export const CO_FIRM_ABSTRACT_MEDIA_URL =
  'https://www.wbapc.com/wp-json/wp/v2/media?per_page=100&page=2&search=Abstract';

/** Election updates & results pages watched for new combined abstract PDFs. */
export const CO_FIRM_RESULTS_PAGES: readonly string[] = Object.freeze([
  'https://www.wbapc.com/election-updates/',
  'https://www.wbapc.com/election-results/',
]);

/** The statewide general election sites of 2018 and 2020 (PIPE-results-state rule 7: history). */
export const CO_HISTORY_ELECTIONS: readonly ClarityElection[] = ClarityElectionsSchema.parse([
  {
    state: 'CO',
    county_fips: null,
    election_date: '2018-11-06',
    site_url: 'https://results.enr.clarityelections.com/CO/91808/',
    found_on: ELECTIONS_LIST,
    found_on_read: '2026-12-14',
  },
  {
    state: 'CO',
    county_fips: null,
    election_date: '2020-11-03',
    site_url: 'https://results.enr.clarityelections.com/CO/105975/',
    found_on: ELECTIONS_LIST,
    found_on_read: '2026-12-14',
  },
]);

const liveElectionsByRun = new WeakMap<RunContext, Promise<readonly ClarityElection[]>>();

function readLiveCoElections(ctx: RunContext | undefined): Promise<readonly ClarityElection[]> {
  const maybe = ctx as Partial<RunContext> | undefined;
  if (ctx === undefined || maybe?.fetcher === undefined) {
    return Promise.resolve([]);
  }
  let pending = liveElectionsByRun.get(ctx);
  if (pending === undefined) {
    pending = fetchPage(ctx, { id: SOURCE_IDS[0], state: 'CO' }, ELECTIONS_LIST)
      .then((page) =>
        page === null
          ? []
          : parseClarityElectionsJson(page.bytes, 'CO', ELECTIONS_LIST, ctx.today, 2018),
      )
      .catch(() => []);
    liveElectionsByRun.set(ctx, pending);
  }
  return pending;
}

/**
 * data/clarity-elections.yaml's sites, live `elections.json` statewide sites (when reachable),
 * and the history sites, each site once (YAML entries win on overlap).
 */
export async function coElections(
  listed: () => Promise<readonly ClarityElection[]> = loadClarityElections,
  ctx?: RunContext,
): Promise<readonly ClarityElection[]> {
  const yaml = await listed();
  const seen = new Set(yaml.map((entry) => entry.site_url));
  const out: ClarityElection[] = [...yaml];
  for (const entry of [...(await readLiveCoElections(ctx)), ...CO_HISTORY_ELECTIONS]) {
    if (seen.has(entry.site_url)) continue;
    seen.add(entry.site_url);
    out.push(entry);
  }
  return out;
}

export const SOURCE: StateResultsSource = claritySource(
  'CO',
  'statewide',
  (ctx) => coElections(loadClarityElections, ctx),
  null,
  {
    includeCountyChildren: true,
    mergeMultiCountyChildren: true,
    multiCountyContestKey: coMultiCountyContestKey,
  },
);

// --- Combined Management-Firm Judges' Abstracts of Votes Parser ---------------------------------

export type CoFirmAbstractGroup = {
  readonly districtName: string;
  readonly seatsUp: number;
  readonly termEnd: string | null;
  readonly candidates: readonly string[];
  readonly uncontested: boolean;
};

export type CoFirmAbstractParseResult = {
  readonly electionDate: string;
  readonly groups: readonly CoFirmAbstractGroup[];
  readonly tallies: readonly ContestTally[];
  readonly skippedIneligible: readonly string[];
  readonly contestedHeld: readonly CoFirmAbstractGroup[];
};

const ABSTRACT_DISTRICT_HEADING_RE =
  /^(?:ABSTRACT\s+OF\s+VOTES\s*[-–—:]\s*)?([A-Z][A-Za-z0-9 .&'’/-]{2,110}?(?:METROPOLITAN|METRO\.?|WATER\s+AND\s+SANITATION|WATER|SANITATION|FIRE\s+PROTECTION|PARK\s+AND\s+RECREATION|HOSPITAL|HEALTH\s+SERVICE|SPECIAL)\s+DISTRICT(?:\s+(?:NO\.?\s*|NUMBER\s*|#\s*)?(?:\d+|[SlIO])[A-Za-z]?)?)$/iu;

const ABSTRACT_INELIGIBLE_RE =
  /\b(?:candidate\s+no\s+longer\s+eligible|votes\s+cast\s+(?:were|will)\s+not\s+(?:be\s+)?counted|withdrawn\s+candidate|disqualified|ineligible)\b/iu;

const ABSTRACT_BLANK_PLACEHOLDER_RE =
  /^(?:name(?:\s*[,/–—-]\s*position)?|position|vacant|vacancy|none|no\s+candidate(?:\s+filed)?|write-?in|total\s+votes?|overvotes?|undervotes?|blank|_+|-+)$/iu;

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
});

const ABSTRACT_GROUP_HEADER_RE =
  /\b(?:(?<word>one|two|three|four|five|six|seven)\s*\(\s*(?<parenNum>\d)\s*\)|vote\s+for(?:\s+(?:not|no)\s+more\s+than|\s+up\s+to)?\s+(?<vfNum>\d|one|two|three|four|five)\b|(?<plainNum>\d)\s+directors?\b)/iu;

const ABSTRACT_TERM_RE =
  /\b(?:(?:4|four)[- ]?year\s+term|(?:2|two)[- ]?year\s+term|(?:until|to\s+serve\s+until|expiring)\s+may\s+(202[5-9]|203[0-5]))\b/iu;

/**
 * Normalizes OCR noise frequently seen in scanned Colorado special district judges' abstracts
 * (such as `No. S` -> `No. 5` and `No. l` / `No. I` -> `No. 1`).
 */
export function normalizeCoDistrictHeading(raw: string): string {
  return cleanCell(raw)
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\bNo\.?\s+S\b/gu, 'No. 5')
    .replace(/\bNo\.?\s+[lI]\b/gu, 'No. 1')
    .replace(/\bNo\.?\s+O\b/gu, 'No. 0');
}

function parseGroupSeats(line: string): number | null {
  const m = ABSTRACT_GROUP_HEADER_RE.exec(line);
  if (m === null) return null;
  const raw =
    m.groups?.['parenNum'] ?? m.groups?.['vfNum'] ?? m.groups?.['plainNum'] ?? m.groups?.['word'];
  if (raw === undefined) return null;
  const lower = raw.toLowerCase();
  if (/^\d+$/u.test(lower)) {
    const n = Number(lower);
    return n >= 1 && n <= 7 ? n : null;
  }
  return NUMBER_WORDS[lower] ?? null;
}

function parseGroupTermEnd(line: string, electionDate: string): string | null {
  const m = ABSTRACT_TERM_RE.exec(line);
  if (m === null) return null;
  const explicitYear = m[1];
  if (explicitYear === '2027') return '2027-05-04';
  if (explicitYear === '2029') return '2029-05-08';
  if (explicitYear !== undefined) return `${explicitYear}-05-01`;
  const lower = m[0].toLowerCase();
  const electionYear = Number(electionDate.slice(0, 4));
  if (/\b(?:2|two)[- ]?year\b/u.test(lower)) {
    return electionYear === 2025 ? '2027-05-04' : `${String(electionYear + 2)}-05-01`;
  }
  if (/\b(?:4|four)[- ]?year\b/u.test(lower)) {
    return electionYear === 2025 ? '2029-05-08' : `${String(electionYear + 4)}-05-01`;
  }
  return null;
}

function extractAbstractCandidateName(line: string): string | null {
  const stripped = cleanCell(line)
    .replace(/^\d+\s*[.)]\s*/u, '')
    .replace(/\s+\d{1,5}(?:\s+\d{1,3}(?:\.\d+)?%)?$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (stripped === '' || ABSTRACT_BLANK_PLACEHOLDER_RE.test(stripped)) return null;
  const person = personOf(stripped);
  return person?.full ?? null;
}

/**
 * Parses extracted lines from a combined Colorado management-firm Election Judges' Abstract of
 * Votes PDF across multiple districts.
 * - Splits sections at each district heading (correcting OCR noise `No. S` / `No. l`).
 * - Drops any candidate line flagged `"Candidate no longer eligible"` (and records it in
 *   `skippedIneligible`).
 * - Admits a contest group ONLY when eligible candidates do not exceed `seatsUp` (uncontested
 *   groups), withholding contested handwritten-tally groups in `contestedHeld`.
 */
export function parseCoFirmAbstractLines(
  rawLines: readonly string[],
  options: { readonly electionDate: string; readonly sourceId?: string | undefined },
): CoFirmAbstractParseResult {
  const sourceId = options.sourceId ?? 'co-wbapc-abstracts';
  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');

  const groups: CoFirmAbstractGroup[] = [];
  const tallies: ContestTally[] = [];
  const skippedIneligible: string[] = [];
  const contestedHeld: CoFirmAbstractGroup[] = [];

  let currentDistrict: string | null = null;
  let currentSeatsUp: number | null = null;
  let currentTermEnd: string | null = null;
  let currentCandidates: string[] = [];

  const flushGroup = (): void => {
    if (currentDistrict === null || currentSeatsUp === null || currentCandidates.length === 0) {
      currentSeatsUp = null;
      currentTermEnd = null;
      currentCandidates = [];
      return;
    }
    const uniqueCandidates = [...new Set(currentCandidates)];
    const uncontested = uniqueCandidates.length <= currentSeatsUp;
    const group: CoFirmAbstractGroup = {
      districtName: currentDistrict,
      seatsUp: currentSeatsUp,
      termEnd: currentTermEnd,
      candidates: uniqueCandidates,
      uncontested,
    };
    groups.push(group);
    if (!uncontested) {
      contestedHeld.push(group);
    } else {
      const contestName =
        currentTermEnd !== null
          ? `${currentDistrict} Board of Directors (Term ending ${currentTermEnd})`
          : `${currentDistrict} Board of Directors`;
      const acc = new ContestAccumulator(contestName, {
        districtText: currentDistrict,
        partyText: null,
        electionLabel: `${options.electionDate.slice(0, 4)} Regular Special District Election`,
      });
      for (const candidate of uniqueCandidates) {
        acc.add({
          choice: candidate,
          namedWriteIn: null,
          partyText: 'NP',
          votes: 1,
          place: currentDistrict,
          magnitude: currentSeatsUp,
        });
      }
      tallies.push(acc.tally(sourceId, currentDistrict));
    }
    currentSeatsUp = null;
    currentTermEnd = null;
    currentCandidates = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    if (
      /^(?:ELECTION\s+JUDGES['’]?\s+ABSTRACT|STATE\s+OF\s+COLORADO|COUNTY\s+OF\s+|CERTIFICATION|WE,\s+THE\s+UNDERSIGNED|PAGE\s+\d+|JUDGES\s+OF\s+ELECTION|POLLING\s+PLACE|ABSENTEE|TOTAL\s+BALLOTS)/iu.test(
        line,
      )
    ) {
      continue;
    }

    const districtMatch = ABSTRACT_DISTRICT_HEADING_RE.exec(line);
    if (
      districtMatch?.[1] !== undefined &&
      !/\b(?:directors?|vote\s+for|year\s+term)\b/iu.test(line)
    ) {
      flushGroup();
      currentDistrict = normalizeCoDistrictHeading(districtMatch[1]);
      continue;
    }

    if (currentDistrict === null) continue;

    // Check for ineligible-candidate annotation on the current line OR the immediately following line.
    if (ABSTRACT_INELIGIBLE_RE.test(line)) {
      const inlineName = extractAbstractCandidateName(
        line.replace(/[-–—(,:]*\s*candidate\s+no\s+longer\s+eligible.*$/iu, '').trim(),
      );
      if (inlineName !== null) {
        skippedIneligible.push(inlineName);
      } else if (currentCandidates.length > 0) {
        const dropped = currentCandidates.pop();
        if (dropped !== undefined) skippedIneligible.push(dropped);
      }
      continue;
    }

    const seats = parseGroupSeats(line);
    const term = parseGroupTermEnd(line, options.electionDate);
    if (seats !== null && (/\b(?:directors?|vote\s+for|term)\b/iu.test(line) || term !== null)) {
      flushGroup();
      currentSeatsUp = seats;
      currentTermEnd = term;
      continue;
    }
    if (currentSeatsUp !== null && currentTermEnd === null && term !== null) {
      currentTermEnd = term;
      continue;
    }

    if (currentSeatsUp !== null) {
      const nextLine = lines[i + 1] ?? '';
      const candidateName = extractAbstractCandidateName(line);
      if (candidateName !== null) {
        const nextLineInlineName = ABSTRACT_INELIGIBLE_RE.test(nextLine)
          ? extractAbstractCandidateName(
              nextLine.replace(/[-–—(,:]*\s*candidate\s+no\s+longer\s+eligible.*$/iu, '').trim(),
            )
          : null;
        if (ABSTRACT_INELIGIBLE_RE.test(nextLine) && nextLineInlineName === null) {
          skippedIneligible.push(candidateName);
          i += 1;
          continue;
        }
        currentCandidates.push(candidateName);
      }
    }
  }

  flushGroup();

  return {
    electionDate: options.electionDate,
    groups,
    tallies: sortTallies(tallies),
    skippedIneligible,
    contestedHeld,
  };
}

/** Extracts text lines from a combined Colorado firm Judges' Abstract PDF and parses all districts. */
export async function parseCoFirmAbstractPdf(
  raw: Uint8Array,
  options: { readonly electionDate: string; readonly sourceId?: string | undefined },
): Promise<CoFirmAbstractParseResult> {
  const doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; str: string }[] }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const str = cleanCell(item.str);
      if (str === '') continue;
      const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (row === undefined) rows.push({ y, items: [{ x, str }] });
      else row.items.push({ x, str });
    }
    for (const row of rows.sort((a, b) => b.y - a.y)) {
      const line = row.items
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (line !== '') lines.push(line);
    }
  }
  return parseCoFirmAbstractLines(lines, options);
}
