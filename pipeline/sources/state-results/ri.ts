// Rhode Island's results (`ri-boe-results`, PIPE-results-state): the Board of Elections' results
// pages on the state portal. Its index lists each election by year and kind (general, statewide
// primary, presidential preference primary, special); each election's `statewide.json` names its
// date, and its data page links the "long" results file, a zip holding one fixed-width text file
// with a line per candidate and precinct, every contest of the election in it: federal, state,
// General Assembly and the town and city offices on the ballot (council, school committee, ward and
// district seats). The layout is the Board's data description: contest number 1-4, candidate
// number 5-7, precinct code 8-11, the precinct's total votes 12-17, party 102-104, district type
// 105-107, district code 108-111, contest title 112-167, candidate name 168-205, precinct name
// 206-235, district name 236-260, votes allowed 261-262 and the referendum flag 263.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, cleanCell, fetchPage, sortTallies, withZip } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'ri-boe-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const RI_INDEX_URL = 'https://www.ri.gov/election/results/';
/** The Board of Elections portal heading once an election's results are certified. */
export const RI_CERTIFIED_LABEL = 'Official results';
const JSON_BASE = 'https://rigov.s3.amazonaws.com/election/results/';

/** The election page that carries the official/unofficial label for a stored RI data zip URL. */
export function riElectionPageUrl(storedUrl: string): string | null {
  const match = /^(https:\/\/www\.ri\.gov\/election\/results\/\d{4}\/[a-z_]+\/)data\//u.exec(
    storedUrl,
  );
  return match?.[1] ?? null;
}
/** The oldest election date read (D-1016). */
const HISTORY_FROM = '2018-01-01';

/** One election of the index: `2024/general_election`. */
export type RiElection = { readonly path: string; readonly date: string };

const LINE_LENGTH = 263;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The index's elections as `<year>/<kind>` paths. */
export function riElectionPaths(html: string): readonly string[] {
  const $ = load(html);
  const paths = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const match = /^(?:\/election\/results\/)?(?<path>\d{4}\/[a-z_]+)\/$/u.exec(href);
    if (match?.groups?.['path'] !== undefined) paths.add(match.groups['path']);
  });
  return [...paths].sort();
}

const StatewideSchema = z.object({ election_date: z.string() });

/** The date of an election's `statewide.json`: `November 05, 2024` or `2024-11-05` is 2024-11-05. */
export function riElectionDate(json: string): string {
  let parsed;
  try {
    parsed = StatewideSchema.parse(JSON.parse(json));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the election summary names no date');
  }
  const trimmed = parsed.election_date.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  const match = /^(?<m>[A-Z][a-z]+) (?<d>\d{1,2}), (?<y>\d{4})$/u.exec(trimmed);
  const month = MONTHS.indexOf(match?.groups?.['m'] ?? '');
  if (match === null || month < 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the election summary has a date the reader does not know',
    );
  }
  const day = (match.groups?.['d'] ?? '').padStart(2, '0');
  return `${match.groups?.['y'] ?? ''}-${String(month + 1).padStart(2, '0')}-${day}`;
}

/** The long results file a data page links: `rigen2024l.zip`, `ripri2018l.zip`, `ppp2024l.zip`, `rispec2023l.zip`. */
export function riLongZip(html: string): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (found === null && /(?:^|\/)[a-z][a-z0-9_-]*\d{4}[a-z0-9_-]*l\.zip$/iu.test(href)) {
      found = href;
    }
  });
  return found;
}

type Line = {
  readonly contest: string;
  readonly party: string;
  readonly districtType: string;
  readonly title: string;
  readonly name: string;
  readonly precinct: string;
  readonly districtName: string;
  readonly votes: number;
  readonly allowed: number;
};

function readLine(line: string): Line | null {
  if (
    (line.length !== LINE_LENGTH && line.length !== LINE_LENGTH - 1) ||
    !/^\d{17}$/u.test(line.slice(0, 17))
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'a line of the results file has an unknown layout');
  }
  // A referendum's lines are no candidate contest.
  const flag = line[262];
  if (flag === 'Y') return null;
  if (flag !== undefined && flag !== ' ' && flag !== 'N') {
    throw new ResultsFormatError(SOURCE_ID, 'a line of the results file has an unknown flag');
  }
  const allowed = line.slice(260, 262).trim();
  if (!/^\d*$/u.test(allowed)) {
    throw new ResultsFormatError(SOURCE_ID, 'a line of the results file has an unknown seat count');
  }
  return {
    contest: line.slice(0, 4),
    votes: Number(line.slice(11, 17)),
    party: line.slice(101, 104).trim(),
    districtType: line.slice(104, 107).trim(),
    title: cleanCell(line.slice(111, 167)),
    name: cleanCell(line.slice(167, 205)),
    precinct: cleanCell(line.slice(205, 235)),
    districtName: cleanCell(line.slice(235, 260)),
    allowed: allowed === '' ? 0 : Number(allowed),
  };
}

/** A precinct's town: `Barrington 0101`, `Barrington Limited` and `Barrington Presidential` are Barrington's. */
function townOf(precinct: string): string | null {
  return (
    /^(?<town>.+?) (?:\d+[A-Z]?|Limited|Presidential|Mail|Provisional|Early)$/iu.exec(precinct)
      ?.groups?.['town'] ?? null
  );
}

/** A candidate's name without the party code some files put before it, and without the incumbent's `*`. */
function candidateName(line: Line): string {
  let name = line.name;
  if (line.party !== '' && name.startsWith(`${line.party} `))
    name = name.slice(line.party.length + 1);
  return name.replace(/\s*\*$/u, '').trim();
}

/** The file's kind from its name: `rigen`, `ripri`, `ppp`, `rippp`, `rispecial`, `rispec`, `spec`. */
function fileKind(entry: string): { label: string; primary: boolean } {
  const base = (entry.split('/').at(-1) ?? entry).toLowerCase();
  if (base.startsWith('rigen') || /^gen\d{4}/u.test(base)) {
    return { label: 'General Election', primary: false };
  }
  if (base.startsWith('ripri') || /^pri\d{4}/u.test(base)) {
    return { label: 'Statewide Primary', primary: true };
  }
  if (base.startsWith('ppp') || base.startsWith('rippp')) {
    return { label: 'Presidential Preference Primary', primary: true };
  }
  if (base.startsWith('rispec') || base.startsWith('spec') || /special/u.test(base)) {
    const isPrimary = /pri/u.test(base);
    return {
      label: isPrimary ? 'Special Primary Election' : 'Special Election',
      primary: isPrimary,
    };
  }
  throw new ResultsFormatError(SOURCE_ID, 'the results file has a name the reader does not know');
}

const PARTY_PREFIX = /^(?<party>[A-Z]{3}) (?<rest>.+)$/u;

/**
 * The tallies of one long results file: each contest's lines summed over its precincts, the one
 * town they lie in as its jurisdiction. A primary's party is the party its candidates' lines carry,
 * or the party code a special primary puts before the contest's title.
 */
export function parseRiText(text: string, entry: string): readonly ContestTally[] {
  const kind = fileKind(entry);
  const byContest = new Map<string, Line[]>();
  for (const raw of text.split(/\r?\n/u)) {
    if (raw.trim() === '') continue;
    const line = readLine(raw);
    if (line === null) continue;
    const list = byContest.get(line.contest) ?? [];
    list.push(line);
    byContest.set(line.contest, list);
  }
  const tallies: ContestTally[] = [];
  for (const lines of byContest.values()) {
    const first = lines[0];
    if (first === undefined) continue;
    const parties = new Set(
      lines.filter((l) => l.party !== '' && l.party !== 'NON').map((l) => l.party),
    );
    let title = first.title;
    let party: string | null = null;
    const prefixed = PARTY_PREFIX.exec(title);
    const prefix = prefixed?.groups?.['party'];
    if (prefix !== undefined && parties.size === 1 && parties.has(prefix)) {
      title = prefixed?.groups?.['rest'] ?? title;
      party = prefix;
    } else if (kind.primary) {
      const [only] = parties;
      party = parties.size === 1 && only !== undefined ? only : null;
    }
    // A statewide contest names no district type, or the whole state as `Countywide`.
    const statewide = first.districtType === '' || first.districtType === 'CTW';
    const contest = new ContestAccumulator(title, {
      districtText: statewide ? null : first.districtName || null,
      partyText: party,
      electionLabel: kind.label,
    });
    const towns = new Set<string>();
    for (const line of lines) {
      const town = townOf(line.precinct);
      if (town !== null) towns.add(town);
      contest.add({
        choice: candidateName(line),
        namedWriteIn: null,
        partyText: line.party === 'NON' ? null : line.party || null,
        votes: line.votes,
        place: null,
        magnitude: line.allowed,
      });
    }
    const [town] = towns;
    tallies.push(contest.tally(SOURCE_ID, towns.size === 1 && town !== undefined ? town : null));
  }
  return sortTallies(tallies);
}

/** The archive's long results file: the one text file at the zip's top level. */
async function readZip(raw: Uint8Array): Promise<readonly ContestTally[]> {
  return withZip(SOURCE_ID, raw, async (zip) => {
    const entries = zip.names.filter(
      (name) =>
        !name.includes('/') && /^[a-z][a-z0-9_-]*\d{4}[a-z0-9_-]*l\.(?:txt|asc)$/iu.test(name),
    );
    const [entry] = entries;
    if (entry === undefined || entries.length > 1) {
      throw new ResultsFormatError(SOURCE_ID, 'the zip holds no one long results file');
    }
    const bytes = await zip.read(entry);
    return parseRiText(new TextDecoder('latin1').decode(bytes), entry);
  });
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly RiElection[] | null>>();

/** The index's elections from 2018 on with their dates, read once per run. */
function runElections(ctx: RunContext): Promise<readonly RiElection[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = (async () => {
      const index = await fetchPage(ctx, SOURCE, RI_INDEX_URL);
      if (index === null) return null;
      const out: RiElection[] = [];
      for (const path of riElectionPaths(new TextDecoder().decode(index.bytes))) {
        if (path.slice(0, 4) < HISTORY_FROM.slice(0, 4)) continue;
        const summary = await fetchPage(ctx, SOURCE, `${JSON_BASE}${path}/statewide.json`);
        // An election with no summary is not listed.
        if (summary === null) continue;
        out.push({ path, date: riElectionDate(new TextDecoder().decode(summary.bytes)) });
      }
      return out;
    })();
    electionsByRun.set(ctx, elections);
  }
  return elections;
}

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'RI',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: RI_CERTIFIED_LABEL,
  parserVersion: 3,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((e) => e.date))].filter((d) => d >= HISTORY_FROM).sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) throw new ResultsFetchError(SOURCE_ID, 'index_not_found');
    const onDate = elections.filter((e) => e.date === date);
    const [election] = onDate;
    if (election === undefined) return null;
    if (onDate.length > 1) throw new ResultsFetchError(SOURCE_ID, 'two_elections_one_date');
    const dataUrl = `${RI_INDEX_URL}${election.path}/data/`;
    const page = await fetchPage(ctx, SOURCE, dataUrl);
    if (page === null) return null;
    const zip = riLongZip(new TextDecoder().decode(page.bytes));
    if (zip === null) return null;
    return downloadExport(ctx, SOURCE, { date, url: `${dataUrl}${zip}`, fileName: zip, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return readZip(raw);
  },

  certifiedLabelUrl(stored: StoredExport): string | null {
    return riElectionPageUrl(stored.url);
  },
};

export const riResults: StateResultsSource = SOURCE;
