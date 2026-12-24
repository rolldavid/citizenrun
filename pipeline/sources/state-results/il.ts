// Illinois State Board of Elections official certified vote totals (`il-sbe-results`):
// reads the Downloadable Vote Totals year selector on `www.elections.il.gov` and parses the
// official tab-delimited county-level (`Cty.txt`) and statewide-totals (`Tot.txt` / `Totals.txt`)
// canvass exports into `ContestTally` rows.
import { TUESDAY, novemberElectionDay, nthWeekdayOfMonth } from '@citizenrun/rules';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
  stripBom,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['il-sbe-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export const IL_DOWNLOAD_TOTALS_URL =
  'https://www.elections.il.gov/ElectionOperations/DownloadVoteTotals.aspx';
export const IL_VOTE_TOTALS_URL =
  'https://www.elections.il.gov/ElectionOperations/ElectionVoteTotals.aspx';
export const IL_CERTIFIED_LABEL = 'Official Vote';
export const IL_HISTORY_FROM = 2018;

const IL_ALLOWED_HOSTS: ReadonlySet<string> = new Set(['elections.il.gov', 'www.elections.il.gov']);

/** Statutory Illinois primary date overrides (2022 moved to June 28 by P.A. 102-0015). */
const IL_PRIMARY_OVERRIDES: Readonly<Record<number, string>> = Object.freeze({
  2022: '2022-06-28',
});

/** County-level official vote-totals TSV header (`GE2024Cty.txt`, `2022GECty.txt`, etc.). */
export const IL_COUNTY_HEADER = [
  'Election',
  'OfficeName',
  'VoteFor',
  'BallotGroup',
  'OfficeSequence',
  'CandidateID',
  'CanFirstName',
  'CanLastName',
  'CanAffilCommit',
  'County',
  'Votes',
  'PartyName',
  'PartyAbbrev',
] as const;

/** Contest-totals official vote-totals TSV header (`GE2024Tot.txt`, `2022GETotals.txt`, etc.). */
export const IL_TOTALS_HEADER = [
  'Election',
  'OfficeName',
  'VoteFor',
  'BallotGroup',
  'OfficeSequence',
  'CandidateID',
  'CanFirstName',
  'CanLastName',
  'CanAffilCommit',
  'Votes',
  'PartyName',
  'PartyAbbrev',
] as const;

const YES_NO_CHOICES: ReadonlySet<string> = new Set(['YES', 'NO']);
const RETENTION_BALLOT_GROUP = /^R[A-Z]$/iu;
const QUESTION_BALLOT_GROUP = /^2[A-Z]?$/iu;
const RETENTION_CHOICE_SUFFIX = /\s*-\s*(?:YES|NO)$/iu;
const WRITE_IN_LABEL = /\bwrite[\s-]*in\b/iu;

/** Third Tuesday in March for Illinois even-year general primaries, unless overridden by statute. */
export function ilPrimaryDay(year: number): string {
  const override = IL_PRIMARY_OVERRIDES[year];
  if (override !== undefined) return override;
  return nthWeekdayOfMonth(year, 3, TUESDAY, 3);
}

/** First Tuesday in April for Illinois odd-year consolidated elections. */
export function ilConsolidatedDay(year: number): string {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

/** Maps an Illinois election kind (`GE`, `GP`, `CE`) and 4-digit year to its ISO election date. */
export function ilElectionDate(kind: 'GE' | 'GP' | 'CE', year: number): string | null {
  if (!Number.isInteger(year) || year < 1998 || year > 2100) return null;
  if (kind === 'GE') return year % 2 === 0 ? novemberElectionDay(year) : null;
  if (kind === 'GP') return year % 2 === 0 ? ilPrimaryDay(year) : null;
  return year % 2 === 1 ? ilConsolidatedDay(year) : null;
}

/** Extracts offered 4-digit election years (`>= IL_HISTORY_FROM`) from `DownloadVoteTotals.aspx`. */
export function parseIlYears(html: string): readonly number[] {
  const $ = load(html);
  const years = new Set<number>();
  $('#ContentPlaceHolder1_ddlCurrent option').each((_, el) => {
    const val = ($(el).attr('value') ?? $(el).text()).trim();
    if (!/^\d{4}$/u.test(val)) return;
    const year = Number(val);
    if (year >= IL_HISTORY_FROM && year <= 2100) years.add(year);
  });
  return [...years].sort((a, b) => a - b);
}

/** Builds an ASP.NET WebForms postback body selecting `year` in `ddlCurrent`. */
export function buildIlYearPostBody(html: string, year: number): Uint8Array {
  const $ = load(html);
  const params = new URLSearchParams();
  $('input[type="hidden"]').each((_, el) => {
    const name = $(el).attr('name');
    if (name !== undefined && name !== '') {
      params.set(name, $(el).attr('value') ?? '');
    }
  });
  params.set('__EVENTTARGET', 'ctl00$ContentPlaceHolder1$ddlCurrent');
  params.set('__EVENTARGUMENT', '');
  params.set('__LASTFOCUS', '');
  params.set('ctl00$ContentPlaceHolder1$ddlCurrent', String(year));
  return new TextEncoder().encode(params.toString());
}

export type IlDownloadFile = {
  readonly date: string;
  readonly kind: 'GE' | 'GP' | 'CE';
  readonly level: 'county' | 'totals';
  readonly fileName: string;
  readonly url: string;
};

const IL_TXT_NAME =
  /^(?:(?<kind1>GE|GP|CE)(?<year1>\d{4})|(?<year2>\d{4})(?<kind2>GE|GP|CE))(?<scope>Cty|Tot(?:als)?)(?:txt)?\.txt$/iu;

/**
 * Parses official `.txt` vote-totals download links from a year-selected `DownloadVoteTotals.aspx`
 * HTML page, preferring county-level (`Cty`) exports over contest-totals (`Tot`/`Totals`) when
 * both exist for the same election date.
 */
export function parseIlDownloadLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, IlDownloadFile> {
  const $ = load(html);
  const best = new Map<string, IlDownloadFile>();

  $('#ContentPlaceHolder1_CanTotCty a[href], #ContentPlaceHolder1_CanTot a[href]').each(
    (_, anchor) => {
      const rawHref = ($(anchor).attr('href') ?? '').trim();
      const fileName = $(anchor).text().replace(/\s+/gu, ' ').trim();
      if (rawHref === '' || fileName === '') return;

      let resolved: URL;
      try {
        resolved = new URL(rawHref, pageUrl);
      } catch {
        return;
      }
      if (
        resolved.protocol !== 'https:' ||
        !IL_ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())
      ) {
        return;
      }

      const match = IL_TXT_NAME.exec(fileName);
      if (match?.groups === undefined) return;
      const kind = (match.groups['kind1'] ?? match.groups['kind2'] ?? '').toUpperCase() as
        'GE' | 'GP' | 'CE';
      const year = Number(match.groups['year1'] ?? match.groups['year2']);
      const scope = (match.groups['scope'] ?? '').toLowerCase();
      const level: 'county' | 'totals' = scope.startsWith('cty') ? 'county' : 'totals';
      const date = ilElectionDate(kind, year);
      if (date === null) return;

      const candidate: IlDownloadFile = {
        date,
        kind,
        level,
        fileName,
        url: resolved.toString(),
      };
      const existing = best.get(date);
      if (existing === undefined || (candidate.level === 'county' && existing.level === 'totals')) {
        best.set(date, candidate);
      }
    },
  );

  return best;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanOfficeName(raw: string): string {
  return cleanCell(raw)
    .replace(/^"+|"+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function combineCandidateName(first: string, last: string): string {
  return [cleanCell(first), cleanCell(last)]
    .filter((part) => part !== '')
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isOfficialIlElectionCode(code: string): boolean {
  return /^(?:GE|GP|CE)\s+\d{4}$/iu.test(code);
}

/**
 * Parses an Illinois State Board of Elections official tab-delimited vote-totals file (either
 * county-level `Cty.txt` or statewide-totals `Tot.txt`/`Totals.txt`) into `ContestTally` rows.
 * Skips ballot measures (`2A` / YES-NO) and judicial retention YES/NO questions (`RA`/`RB`/`RC`).
 */
export function parseIlText(text: string): readonly ContestTally[] {
  const stripped = stripBom(text);
  if (stripped.trim() === '') {
    throw new ResultsFormatError(SOURCE_ID, 'the Illinois vote-totals file is empty');
  }

  let rows: string[][];
  try {
    rows = parseCsv(stripped, {
      delimiter: '\t',
      relax_quotes: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the Illinois vote-totals file is not readable TSV');
  }

  const [headerRow, ...body] = rows;
  if (headerRow === undefined) {
    throw new ResultsFormatError(SOURCE_ID, 'the Illinois vote-totals file has no header');
  }
  const header = headerRow.map((cell) => cleanCell(cell));
  const matchesHeader = (expected: readonly string[]): boolean =>
    header.length === expected.length && header.every((cell, idx) => cell === expected[idx]);

  const hasCounty = matchesHeader(IL_COUNTY_HEADER);
  if (!hasCounty && !matchesHeader(IL_TOTALS_HEADER)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the Illinois vote-totals file has an unexpected header',
    );
  }

  const columns: readonly string[] = hasCounty ? IL_COUNTY_HEADER : IL_TOTALS_HEADER;
  const col = (name: string): number => columns.indexOf(name);
  const idxElection = col('Election');
  const idxOffice = col('OfficeName');
  const idxVoteFor = col('VoteFor');
  const idxBallotGroup = col('BallotGroup');
  const idxSeq = col('OfficeSequence');
  const idxFirst = col('CanFirstName');
  const idxLast = col('CanLastName');
  const idxCounty = hasCounty ? col('County') : -1;
  const idxVotes = col('Votes');
  const idxParty = col('PartyName');

  const contests = new Map<
    string,
    {
      readonly contest: ContestAccumulator;
      readonly choices: Set<string>;
      readonly ballotGroup: string;
    }
  >();

  for (const row of body) {
    if (row.length !== columns.length) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'an Illinois vote-totals row does not match the header column count',
      );
    }

    const election = cleanCell(row[idxElection]);
    if (!isOfficialIlElectionCode(election)) {
      throw new ResultsFormatError(
        SOURCE_ID,
        `unexpected Illinois election code: ${election || 'empty'}`,
      );
    }

    const officeName = cleanOfficeName(row[idxOffice] ?? '');
    if (officeName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'an Illinois vote-totals row names no office');
    }

    const ballotGroup = cleanCell(row[idxBallotGroup]);
    if (QUESTION_BALLOT_GROUP.test(ballotGroup) || RETENTION_BALLOT_GROUP.test(ballotGroup)) {
      continue;
    }

    const isPrimary = /^GP\b/iu.test(election);
    const partyName = cleanCell(row[idxParty]) || null;
    const contestParty = isPrimary ? partyName : null;
    const seq = cleanCell(row[idxSeq]);
    const voteFor = countCell(SOURCE_ID, row[idxVoteFor]);
    const votes = countCell(SOURCE_ID, row[idxVotes]) ?? 0;
    const county = idxCounty >= 0 ? cleanCell(row[idxCounty]) || null : null;
    const candidateName = combineCandidateName(row[idxFirst] ?? '', row[idxLast] ?? '');

    const key = `${seq}\u0000${officeName}\u0000${contestParty ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(officeName, {
          districtText: null,
          partyText: contestParty,
          electionLabel: election,
        }),
        choices: new Set<string>(),
        ballotGroup,
      };
      contests.set(key, entry);
    }

    if (candidateName !== '') {
      entry.choices.add(candidateName.toUpperCase());
    }
    const isNamedWriteIn =
      candidateName !== '' &&
      partyName !== null &&
      WRITE_IN_LABEL.test(partyName) &&
      !WRITE_IN_LABEL.test(candidateName);

    entry.contest.add({
      choice: candidateName,
      namedWriteIn: isNamedWriteIn ? candidateName : null,
      partyText: isNamedWriteIn ? null : partyName,
      votes,
      place: county,
      magnitude: voteFor,
    });
  }

  const tallies: ContestTally[] = [];
  for (const { contest, choices } of contests.values()) {
    if (
      choices.size > 0 &&
      ([...choices].every((choice) => YES_NO_CHOICES.has(choice)) ||
        [...choices].every((choice) => RETENTION_CHOICE_SUFFIX.test(choice)))
    ) {
      continue;
    }
    const built = contest.tally(SOURCE_ID);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
  }

  tallies.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return sortTallies(tallies);
}

/** True when `raw` is a non-empty official Illinois SBE vote-totals TSV from `elections.il.gov`. */
export function isOfficialIlVoteTotalsExport(stored: StoredExport, raw: Uint8Array): boolean {
  try {
    const parsedUrl = new URL(stored.url);
    if (
      parsedUrl.protocol !== 'https:' ||
      !IL_ALLOWED_HOSTS.has(parsedUrl.hostname.toLowerCase())
    ) {
      return false;
    }
    return parseIlText(decodeText(raw)).length > 0;
  } catch {
    return false;
  }
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: IL_CERTIFIED_LABEL,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, SOURCE, IL_DOWNLOAD_TOTALS_URL);
    if (page === null) return null;
    const years = parseIlYears(decodeText(page.bytes));
    if (years.length === 0) return null;
    const dates = new Set<string>();
    for (const year of years) {
      if (year % 2 === 0) {
        const primary = ilElectionDate('GP', year);
        const general = ilElectionDate('GE', year);
        if (primary !== null) dates.add(primary);
        if (general !== null) dates.add(general);
      } else {
        const consolidated = ilElectionDate('CE', year);
        if (consolidated !== null) dates.add(consolidated);
      }
    }
    return [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const year = Number(date.slice(0, 4));
    if (!Number.isInteger(year) || year < IL_HISTORY_FROM || year > 2100) return null;

    const landing = await fetchPage(ctx, SOURCE, IL_DOWNLOAD_TOTALS_URL);
    if (landing === null) return null;
    const landingHtml = decodeText(landing.bytes);
    if (!parseIlYears(landingHtml).includes(year)) return null;

    const posted = await ctx.fetcher.fetch({
      url: IL_DOWNLOAD_TOTALS_URL,
      class: 'adapter',
      method: 'POST',
      body: buildIlYearPostBody(landingHtml, year),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      state: 'IL',
    });
    if (posted.kind !== 'ok') {
      throw new ResultsFetchError(
        SOURCE_ID,
        posted.kind === 'error' || posted.kind === 'disallowed' ? posted.reason : posted.kind,
      );
    }
    const postBytes = await ctx.bucket.getBytes(posted.cacheKey);
    if (postBytes === null) {
      throw new ResultsFetchError(SOURCE_ID, 'not_cached');
    }

    const links = parseIlDownloadLinks(decodeText(postBytes), posted.finalUrl);
    const target = links.get(date);
    if (target === undefined) return null;

    return downloadExport(ctx, SOURCE, {
      date,
      url: target.url,
      fileName: target.fileName,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseIlText(decodeText(raw)));
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve(isOfficialIlVoteTotalsExport(stored, raw));
  },
};
