// Rutherford County, Tennessee Election Commission summary HTML reader (`tn-rutherford`).
//
// Reads Rutherford County's Election Summary HTML reports at:
//   https://secured.rutherfordcountytn.gov/election/<MMDDYY>-html/Rutherford_ElecSumm_all.htm
// (for example `080124` for August 1, 2024 and `080626` for August 6, 2026).
//
// Parses Murfreesboro Mayor, Murfreesboro City Council (at-large, `voteFor: 3` -> top 3 winners),
// Murfreesboro City School Board (at-large, 7-seat board with staggered 3/4 contested seats per
// cycle), and other Rutherford County contests.
//
// Certification note: Rutherford County's published HTML summary page contains NO literal word
// "official". Post-certification dates (after Tennessee's statutory county certification window)
// are accepted cleanly without requiring the word "official" in the HTML, while pages explicitly
// marked unofficial/preliminary/draft or showing incomplete precinct reporting are still rejected.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'tn-rutherford' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const RUTHERFORD_HOST = 'secured.rutherfordcountytn.gov';

/** Known even-year August election dates for Rutherford County / City of Murfreesboro. */
export const RUTHERFORD_KNOWN_DATES = ['2022-08-04', '2024-08-01', '2026-08-06'] as const;

/** Minimum days after Election Day before an unmarked Rutherford HTML summary counts as certified (T.C.A. § 2-8-101). */
export const RUTHERFORD_CERTIFICATION_LAG_DAYS = 21;

const UNOFFICIAL_RE =
  /\b(?:unofficial|semi[- ]?official|preliminary|election\s+night|draft|test\s+deck)\b/iu;
const EXPLICIT_OFFICIAL_RE =
  /\b(?:official\s+(?:results?|canvass|summary)|certified\s+(?:results?|canvass|official))\b/iu;

const PRECINCT_RATIO_RE =
  /\bprecincts?\s+(?:reporting|counted)\s*[:\-–—]?\s*(\d+)\s*(?:of|\/)\s*(\d+)(?!\d)/iu;

const BALLOT_QUESTION_RE =
  /\b(?:amendment|referendum|proposition|proposal|ballot\s+(?:question|measure)|charter\s+amendment|liquor\s+by\s+the\s+drink)\b/iu;

const SKIP_HEADING_RE =
  /^(?:rutherford\s+county\b|election\s+commission|election\s+summary(?:\s+report)?|summary\s+results(?:\s+report)?|cumulative\s+results(?:\s+report)?|state\s+(?:and\s+federal\s+)?primary|county\s+general(?:\s+election)?|august\s+\d{1,2},?\s+\d{4}|november\s+\d{1,2},?\s+\d{4}|registered\s+voters|ballots\s+cast|voter\s+turnout|precincts?\s+reporting|run\s+date|run\s+time|printed\s+on|page\s+\d+|return\s+to\s+top|back\s+to\s+top)/iu;

const NON_CANDIDATE_ROW_RE =
  /^(?:total(?:\s+(?:votes|ballots|cast))?|contest\s+totals?|overvotes?|undervotes?|blank(?:s|\s+votes)?|registered(?:\s+voters)?|ballots(?:\s+cast)?|voter\s+turnout|precincts?\s+reporting|times\s+counted|cast\s+votes|candidate|choice|yes|no|for|against)$/iu;

const INT_CELL_RE = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PCT_CELL_RE = /^\d{1,3}(?:\.\d+)?%$/u;

const PARTY_TOKEN_RE = /^(?:NP|NONPARTISAN|DEM|D|REP|R|IND|I|LIB|GRN)$/iu;

const VOTE_LINE_RE =
  /^(?<label>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+|\d{1,3}(?:\.\d+)?%))*$/u;

/**
 * Returns the ISO date (`YYYY-MM-DD`) of the first Thursday in August for a given year
 * (Tennessee county general and Murfreesboro municipal election day in even-numbered years).
 */
export function firstThursdayOfAugust(year: number): string {
  const aug1Dow = new Date(Date.UTC(year, 7, 1)).getUTCDay();
  const day = 1 + ((4 - aug1Dow + 7) % 7);
  return `${String(year)}-08-${String(day).padStart(2, '0')}`;
}

/**
 * Builds the Rutherford County Election Summary HTML URL for an ISO election date (`YYYY-MM-DD`),
 * e.g. `2024-08-01` -> `https://secured.rutherfordcountytn.gov/election/080124-html/Rutherford_ElecSumm_all.htm`.
 */
export function rutherfordSummaryUrl(isoDate: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate.trim());
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const mmddyy = `${m[2]}${m[3]}${m[1].slice(2)}`;
  return `https://${RUTHERFORD_HOST}/election/${mmddyy}-html/Rutherford_ElecSumm_all.htm`;
}

/**
 * True when `asOfDate` (`YYYY-MM-DD`) is at least `RUTHERFORD_CERTIFICATION_LAG_DAYS` (21 days)
 * after `electionDate` (`YYYY-MM-DD`), accepting Rutherford County's unmarked summary page once
 * Tennessee's statutory certification window has passed.
 */
export function isRutherfordPostCertification(electionDate: string, asOfDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(electionDate) || !/^\d{4}-\d{2}-\d{2}$/u.test(asOfDate)) {
    return false;
  }
  const start = Date.parse(`${electionDate}T00:00:00Z`);
  const end = Date.parse(`${asOfDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  const diffDays = (end - start) / 86_400_000;
  return diffDays >= RUTHERFORD_CERTIFICATION_LAG_DAYS;
}

export type RutherfordParseOptions = {
  readonly electionDate?: string | null | undefined;
  readonly asOfDate?: string | null | undefined;
  readonly electionLabel?: string | undefined;
};

export type RutherfordParseResult = {
  readonly official: boolean;
  readonly explicitlyMarkedOfficial: boolean;
  readonly tallies: readonly ContestTally[];
};

function parseVoteInt(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

function normalizeParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const upper = cleanCell(raw).replace(/[().]/gu, '').trim().toUpperCase();
  if (upper === '') return null;
  if (upper === 'D' || upper === 'DEM' || upper === 'DEMOCRAT' || upper === 'DEMOCRATIC') {
    return 'DEM';
  }
  if (upper === 'R' || upper === 'REP' || upper === 'REPUBLICAN') return 'REP';
  if (upper === 'I' || upper === 'IND' || upper === 'INDEPENDENT') return 'IND';
  if (upper === 'NP' || upper === 'NONPARTISAN') return 'NP';
  return upper;
}

function stripCandidateParty(raw: string): {
  readonly name: string;
  readonly party: string | null;
  readonly writeIn: boolean;
} {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
  if (/^(?:write[- ]?ins?(?:\s+totals?)?|scattering)$/iu.test(cleaned)) {
    return { name: 'Write-In', party: null, writeIn: true };
  }
  const wiNamed = /^(?:write[- ]?in\s*[:–—-]\s*(?<a1>.+)|(?<a2>.+?)\s*\(write[- ]?in\))$/iu.exec(
    cleaned,
  );
  if (wiNamed !== null) {
    const inner = cleanCell(wiNamed.groups?.['a1'] ?? wiNamed.groups?.['a2'] ?? '');
    return { name: inner === '' ? 'Write-In' : inner, party: null, writeIn: true };
  }
  const paren = /^(?<name>.+?)\s*\((?<party>NP|Nonpartisan|DEM|REP|IND|D|R|I)\)\s*$/iu.exec(
    cleaned,
  );
  if (paren?.groups?.['name'] !== undefined) {
    return {
      name: cleanCell(paren.groups['name']),
      party: normalizeParty(paren.groups['party']),
      writeIn: false,
    };
  }
  return { name: cleaned, party: null, writeIn: false };
}

function classifyRutherfordContest(
  rawTitle: string,
  explicitMag: number | null,
): {
  readonly contestName: string;
  readonly jurisdictionText: string;
  readonly districtText: string | null;
  readonly magnitude: number | null;
  readonly nonpartisan: boolean;
} | null {
  const cleaned = cleanCell(rawTitle)
    .replace(/\(\s*(?:vote\s+for|elect)\b[^)]*\)/giu, '')
    .replace(/\s*[-–—]\s*(?:vote\s+for|elect)\b.*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || BALLOT_QUESTION_RE.test(cleaned)) return null;

  const isMurfreesboro = /\bmurfreesboro\b/iu.test(cleaned);
  if (isMurfreesboro) {
    if (/\bschool\s+board\b|\bboard\s+of\s+education\b/iu.test(cleaned)) {
      return {
        contestName: 'Murfreesboro City School Board',
        jurisdictionText: 'Murfreesboro',
        districtText: 'At-Large',
        magnitude: explicitMag ?? parseSeatCountFromTitle(rawTitle),
        nonpartisan: true,
      };
    }
    if (/\bcity\s+council\b|\bcouncil\s*(?:member|man|woman)?\b/iu.test(cleaned)) {
      return {
        contestName: 'Murfreesboro City Council',
        jurisdictionText: 'Murfreesboro',
        districtText: 'At-Large',
        magnitude: explicitMag ?? parseSeatCountFromTitle(rawTitle) ?? 3,
        nonpartisan: true,
      };
    }
    if (/\bmayor\b/iu.test(cleaned)) {
      return {
        contestName: 'Murfreesboro Mayor',
        jurisdictionText: 'Murfreesboro',
        districtText: null,
        magnitude: explicitMag ?? parseSeatCountFromTitle(rawTitle) ?? 1,
        nonpartisan: true,
      };
    }
    return {
      contestName: cleaned,
      jurisdictionText: 'Murfreesboro',
      districtText: null,
      magnitude: explicitMag ?? parseSeatCountFromTitle(rawTitle),
      nonpartisan: true,
    };
  }

  let jurisdictionText = 'Rutherford County';
  if (/\bsmyrna\b/iu.test(cleaned)) jurisdictionText = 'Smyrna';
  else if (/\bla\s*vergne\b/iu.test(cleaned)) jurisdictionText = 'La Vergne';
  else if (/\beagleville\b/iu.test(cleaned)) jurisdictionText = 'Eagleville';

  const distMatch = /\b(?:district|zone|ward)\s*#?\s*(\d+[A-Za-z]?)\b/iu.exec(cleaned);
  const districtText = distMatch?.[0] ? distMatch[0].replace(/\s+/gu, ' ').trim() : null;

  return {
    contestName: cleaned,
    jurisdictionText,
    districtText,
    magnitude: explicitMag ?? parseSeatCountFromTitle(rawTitle),
    nonpartisan: false,
  };
}

function checkIncompletePrecincts(text: string): boolean {
  const m = PRECINCT_RATIO_RE.exec(text);
  if (m?.[1] === undefined || m[2] === undefined) return false;
  const reported = Number(m[1]);
  const total = Number(m[2]);
  return Number.isFinite(reported) && Number.isFinite(total) && total > 0 && reported < total;
}

type OpenRace = {
  readonly contestName: string;
  readonly jurisdictionText: string;
  readonly districtText: string | null;
  magnitude: number | null;
  readonly nonpartisan: boolean;
  readonly candidates: Map<
    string,
    {
      readonly name: string;
      readonly party: string | null;
      votes: number;
      readonly writeIn: boolean;
    }
  >;
  writeInTotal: number;
};

function addCandidateVote(
  race: OpenRace,
  rawName: string,
  cellParty: string | null,
  votes: number,
): void {
  const parsed = stripCandidateParty(rawName);
  if (parsed.writeIn) {
    if (/^write[- ]?in$/iu.test(parsed.name)) {
      race.writeInTotal += votes;
    } else {
      const k = `wi:${parsed.name.toLowerCase()}`;
      const prev = race.candidates.get(k);
      if (prev === undefined) {
        race.candidates.set(k, { name: parsed.name, party: null, votes, writeIn: true });
      } else {
        prev.votes += votes;
      }
    }
    return;
  }
  if (parsed.name === '' || NON_CANDIDATE_ROW_RE.test(parsed.name)) return;
  const party = parsed.party ?? normalizeParty(cellParty) ?? (race.nonpartisan ? 'NP' : null);
  const k = parsed.name.toLowerCase();
  const prev = race.candidates.get(k);
  if (prev === undefined) {
    race.candidates.set(k, { name: parsed.name, party, votes, writeIn: false });
  } else {
    prev.votes += votes;
  }
}

/**
 * Parses Rutherford County's `Rutherford_ElecSumm_all.htm` summary HTML into `ContestTally` rows.
 * Accepts post-certification summaries cleanly WITHOUT requiring the literal word `"official"` in
 * the HTML, while still rejecting explicitly unofficial/preliminary/draft pages or incomplete
 * precinct reports.
 */
export function parseRutherfordSummaryHtml(
  html: string,
  options?: RutherfordParseOptions,
): RutherfordParseResult {
  const $ = load(html);
  const spacedText = load(html.replace(/>\s*</gu, '> <')).text().replace(/\s+/gu, ' ').trim();
  const headSample = spacedText.slice(0, 6000);

  if (UNOFFICIAL_RE.test(headSample)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Rutherford County summary rejected: page is marked unofficial/preliminary',
    );
  }
  if (checkIncompletePrecincts(headSample)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Rutherford County summary rejected: precincts reporting is incomplete',
    );
  }

  const explicitlyMarkedOfficial = EXPLICIT_OFFICIAL_RE.test(headSample);
  const electionDate = options?.electionDate ?? null;
  const asOfDate = options?.asOfDate ?? null;
  const postCert =
    electionDate !== null && asOfDate !== null
      ? isRutherfordPostCertification(electionDate, asOfDate)
      : true;
  const official = explicitlyMarkedOfficial || postCert;

  const yearLabel =
    electionDate !== null
      ? electionDate.slice(0, 4)
      : (/\b(20\d{2})\b/u.exec(headSample)?.[1] ?? '');
  const electionLabel =
    options?.electionLabel ??
    (yearLabel !== '' ? `${yearLabel} August General Election` : 'August General Election');

  const races = new Map<string, OpenRace>();
  let current: OpenRace | null = null;
  let pendingHeading: string | null = null;

  const openRace = (heading: string, explicitMag: number | null): OpenRace | null => {
    const meta = classifyRutherfordContest(heading, explicitMag);
    if (meta === null) return null;
    const key = `${meta.jurisdictionText}|${meta.contestName}|${meta.districtText ?? ''}`;
    let existing = races.get(key);
    if (existing === undefined) {
      existing = {
        contestName: meta.contestName,
        jurisdictionText: meta.jurisdictionText,
        districtText: meta.districtText,
        magnitude: meta.magnitude,
        nonpartisan: meta.nonpartisan,
        candidates: new Map(),
        writeInTotal: 0,
      };
      races.set(key, existing);
    } else if (meta.magnitude !== null && existing.magnitude === null) {
      existing.magnitude = meta.magnitude;
    }
    return existing;
  };

  const handleHeadingOrInstructionLine = (line: string): boolean => {
    const cleaned = cleanCell(line).replace(/\s+/gu, ' ').trim();
    if (cleaned === '' || SKIP_HEADING_RE.test(cleaned)) {
      pendingHeading = null;
      return true;
    }
    if (/^(?:\(?\s*)?(?:vote\s+for|elect)\b/iu.test(cleaned)) {
      const mag = parseVoteForInstruction(cleaned) ?? parseSeatCountFromTitle(cleaned);
      if (pendingHeading !== null) {
        current = openRace(pendingHeading, mag);
        pendingHeading = null;
      } else if (current !== null && mag !== null) {
        current.magnitude = mag;
      }
      return true;
    }
    if (BALLOT_QUESTION_RE.test(cleaned)) {
      current = null;
      pendingHeading = null;
      return true;
    }
    const inlineMag = parseSeatCountFromTitle(cleaned);
    if (inlineMag !== null && /\b(?:vote\s+for|elect)\b/iu.test(cleaned)) {
      current = openRace(cleaned, inlineMag);
      pendingHeading = null;
      return true;
    }
    return false;
  };

  const hasTables = $('table').length > 0;
  const hasPre = $('pre').length > 0;

  if (hasTables) {
    // Walk top-level headings and table rows in document order so `<h3>Contest</h3><table>...</table>`
    // and single-table multi-contest layouts both work cleanly.
    let totalColIdx = -1;
    let partyColIdx = -1;

    $('h1, h2, h3, h4, caption, tr').each((_, el) => {
      const tag = el.tagName.toLowerCase();
      if (tag !== 'tr') {
        const text = $(el).text().replace(/\s+/gu, ' ').trim();
        if (text === '') return;
        totalColIdx = -1;
        partyColIdx = -1;
        if (handleHeadingOrInstructionLine(text)) return;
        if (text.length <= 160 && !/^\d/u.test(text)) {
          current = openRace(text, null);
          pendingHeading = current === null ? text : null;
        }
        return;
      }

      const rawCells = $(el)
        .children('th, td')
        .toArray()
        .map((c) => $(c).text().replace(/\s+/gu, ' ').trim());
      const nonEmpty = rawCells.filter((t) => t !== '');
      if (nonEmpty.length === 0) return;

      if (nonEmpty.length === 1) {
        const only = nonEmpty[0] ?? '';
        if (handleHeadingOrInstructionLine(only)) return;
        if (NON_CANDIDATE_ROW_RE.test(only)) return;
        // Single-cell row inside a table: treat as contest heading and reset column header map.
        totalColIdx = -1;
        partyColIdx = -1;
        if (only.length <= 160 && !/^\d/u.test(only)) {
          const opened = openRace(only, null);
          if (opened !== null) {
            current = opened;
            pendingHeading = null;
          } else {
            pendingHeading = only;
          }
        }
        return;
      }

      // Column header row detection (e.g. `Candidate | Party | Early | Election Day | Total | %`).
      const headerLower = rawCells.map((c) => c.toLowerCase());
      if (
        headerLower.some((c) => /^(?:candidate|choice|name)$/u.test(c)) &&
        headerLower.some((c) => /\b(?:total|votes?)\b/u.test(c))
      ) {
        totalColIdx = headerLower.findIndex((c) => /^total(?:\s+votes)?$|^votes$/u.test(c));
        if (totalColIdx === -1) {
          totalColIdx = headerLower.findIndex((c) => /\btotal\b/u.test(c));
        }
        partyColIdx = headerLower.findIndex((c) => /^party$/u.test(c));
        return;
      }

      const first = nonEmpty[0] ?? '';
      if (NON_CANDIDATE_ROW_RE.test(first) || SKIP_HEADING_RE.test(first)) return;

      // Two-cell heading + Vote-For row (e.g. `<td>Murfreesboro City Council</td><td>Vote For 3</td>`).
      const second = nonEmpty[1] ?? '';
      if (nonEmpty.length === 2 && /^(?:\(?\s*)?(?:vote\s+for|elect)\b/iu.test(second)) {
        const mag = parseVoteForInstruction(second) ?? parseSeatCountFromTitle(second);
        current = openRace(first, mag);
        pendingHeading = null;
        totalColIdx = -1;
        partyColIdx = -1;
        return;
      }

      // Candidate vote row: identify vote total column while preserving empty-cell alignment.
      let votes: number | null = null;
      if (totalColIdx > 0 && totalColIdx < rawCells.length) {
        const rawTotal = rawCells[totalColIdx] ?? '';
        if (INT_CELL_RE.test(rawTotal)) {
          votes = parseVoteInt(rawTotal);
        }
      }
      if (votes === null) {
        const numericCells: number[] = [];
        for (let i = 1; i < nonEmpty.length; i += 1) {
          const cell = nonEmpty[i] ?? '';
          if (PCT_CELL_RE.test(cell)) continue;
          if (INT_CELL_RE.test(cell)) {
            numericCells.push(parseVoteInt(cell));
          }
        }
        if (numericCells.length > 0) {
          votes = numericCells[numericCells.length - 1] ?? null;
        }
      }

      if (votes === null) return;

      if (current === null && pendingHeading !== null) {
        current = openRace(pendingHeading, null);
        pendingHeading = null;
      }
      if (current === null) return;

      let cellParty: string | null = null;
      if (partyColIdx > 0 && partyColIdx < rawCells.length) {
        cellParty = rawCells[partyColIdx] || null;
      } else if (nonEmpty.length >= 3 && PARTY_TOKEN_RE.test(nonEmpty[1] ?? '')) {
        cellParty = nonEmpty[1] ?? null;
      }

      addCandidateVote(current, first, cellParty, votes);
    });
  } else if (hasPre) {
    const preLines = $('pre')
      .toArray()
      .flatMap((el) => $(el).text().split(/\r?\n/u));
    parsePlainLines(
      preLines,
      handleHeadingOrInstructionLine,
      (heading) => {
        const opened = openRace(heading, null);
        if (opened !== null) {
          current = opened;
          pendingHeading = null;
        } else {
          pendingHeading = heading;
        }
      },
      (label, votes) => {
        if (current === null && pendingHeading !== null) {
          current = openRace(pendingHeading, null);
          pendingHeading = null;
        }
        if (current !== null) addCandidateVote(current, label, null, votes);
      },
    );
  }

  const tallies: ContestTally[] = [];
  for (const race of races.values()) {
    const acc = new ContestAccumulator(race.contestName, {
      districtText: race.districtText,
      partyText: null,
      electionLabel,
    });
    for (const cand of race.candidates.values()) {
      acc.add({
        choice: cand.name,
        namedWriteIn: cand.writeIn ? cand.name : null,
        partyText: cand.party,
        votes: cand.votes,
        place: race.jurisdictionText,
        magnitude: race.magnitude,
      });
    }
    acc.writeInTotal += race.writeInTotal;
    const built = acc.tally(SOURCE_ID, race.jurisdictionText);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'no contests were parsed from Rutherford County summary HTML',
    );
  }

  return {
    official,
    explicitlyMarkedOfficial,
    tallies: sortTallies(tallies),
  };
}

function parsePlainLines(
  rawLines: readonly string[],
  handleHeader: (line: string) => boolean,
  onHeading: (line: string) => void,
  onVote: (label: string, votes: number) => void,
): void {
  for (const raw of rawLines) {
    const line = cleanCell(raw).replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (handleHeader(line)) continue;
    const m = VOTE_LINE_RE.exec(line);
    if (m?.groups?.['label'] !== undefined && m.groups['votes'] !== undefined) {
      const label = cleanCell(m.groups['label']);
      if (NON_CANDIDATE_ROW_RE.test(label)) continue;
      onVote(label, parseVoteInt(m.groups['votes']));
      continue;
    }
    if (line.length <= 160 && !/^\d/u.test(line)) {
      onHeading(line);
    }
  }
}

export const tnRutherfordResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'TN',
  status: 'export',
  resolver: 'inventory',
  // Rutherford County's summary page omits the literal word "official"; post-certification dates govern.
  certifiedLabel: null,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>(RUTHERFORD_KNOWN_DATES);
    const currentYear = Number(ctx.today.slice(0, 4));
    if (Number.isInteger(currentYear)) {
      for (let year = 2022; year <= currentYear; year += 2) {
        const d = firstThursdayOfAugust(year);
        if (d <= ctx.today) dates.add(d);
      }
    }
    return Promise.resolve([...dates].sort());
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const url = rutherfordSummaryUrl(date);
    if (url === null) {
      throw new ResultsFetchError(SOURCE_ID, 'invalid_election_date');
    }
    const mmddyy = `${date.slice(5, 7)}${date.slice(8, 10)}${date.slice(2, 4)}`;
    return downloadExport(ctx, tnRutherfordResults, {
      date,
      url,
      fileName: `rutherford-${mmddyy}-elecsumm.htm`,
      previous,
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(
      () => parseRutherfordSummaryHtml(decodeText(raw), { electionDate: date }).tallies,
    );
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      try {
        const parsed = parseRutherfordSummaryHtml(decodeText(raw), {
          electionDate: stored.date,
          asOfDate: stored.fetchedAt.slice(0, 10),
        });
        return parsed.official;
      } catch {
        return false;
      }
    });
  },
};
