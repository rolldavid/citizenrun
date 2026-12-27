// Maryland's results (`md-sbe-results` and its primary parts): the State Board of Elections' data
// files. Each year's data page (`/elections/archive/<year>/election_data/index.html`) links one CSV
// with every contest of the general election by precinct, county offices, boards of education,
// judges and municipal contests the State conducts included, and one per party primary ballot:
// Democratic, Republican and the non-partisan ballot of the boards of education
// (PIPE-results-state). A source reads one file per date, so the general and each primary ballot
// are parts of their own. The precinct files of 2018 hold election-night votes only, and 2020's
// primaries have no statewide precinct file, so the parts read from 2020's general on.
import { novemberElectionDay, rulesFor } from '@citizenrun/rules';
import { MD_FEDERAL, MD_PARTISAN } from '@citizenrun/rules/states/md/statewide';
import { parse as parseCsv } from 'csv-parse/sync';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export type MdPart = 'general' | 'democratic' | 'republican' | 'nonpartisan';

const PART_IDS: Readonly<Record<MdPart, string>> = {
  general: 'md-sbe-results',
  democratic: 'md-sbe-results-dem',
  republican: 'md-sbe-results-rep',
  nonpartisan: 'md-sbe-results-np',
};

export const SOURCE_IDS = [
  PART_IDS.general,
  PART_IDS.democratic,
  PART_IDS.republican,
  PART_IDS.nonpartisan,
] as const;

const HOST_URL = 'https://elections.maryland.gov';
/** The label carried by Maryland's official results pages once an election is certified. */
export const MD_CERTIFIED_LABEL = 'Official';
/** The first year whose precinct files carry every vote (2018's hold election-night votes only). */
export const MD_PRECINCT_TOTALS_FROM = 2020;

/**
 * The matching results summary page on `elections.maryland.gov` for a stored precinct CSV URL,
 * whose heading carries `Official` once certified; null when the URL is not a recognized data file.
 */
export function mdResultsPageUrl(storedUrl: string, part: MdPart): string | null {
  const match =
    /^(https:\/\/elections\.maryland\.gov\/elections\/(?:archive\/)?\d{4})\/election_data\/[^/?#]+\.csv(?:[?#].*)?$/iu.exec(
      storedUrl,
    );
  if (match?.[1] === undefined) return null;
  const folder = part === 'general' ? 'general_results' : 'primary_results';
  return `${match[1]}/${folder}/index.html`;
}

/** The link of each part on a year's data page: `GG22_AllPrecincts.csv`, `PP24_AllPrecinctsNon-partisian.csv`. */
const PART_LINKS: Readonly<Record<MdPart, RegExp>> = {
  general: /^(?:[GP]G\d{2}_AllPrecincts|All_By_Precinct_\d{4}_General)\.csv$/u,
  democratic: /^[GP]P\d{2}_AllPrecinctsDemocratic\.csv$/u,
  republican: /^[GP]P\d{2}_AllPrecinctsRepublican\.csv$/u,
  nonpartisan: /^[GP]P\d{2}_AllPrecinctsNon-?[Pp]artis(?:i)?an\.csv$/u,
};

/** The party label of a part's contests, as the data page names the ballot. */
const PART_PARTY: Readonly<Record<MdPart, string | null>> = {
  general: null,
  democratic: 'Democratic',
  republican: 'Republican',
  nonpartisan: null,
};

/** The county codes of the files, with the names the files of 2022 on write beside them. */
export const MD_COUNTY_NAMES: Readonly<Record<string, string>> = {
  '01': 'Allegany County',
  '02': 'Anne Arundel County',
  '03': 'Baltimore City',
  '04': 'Baltimore County',
  '05': 'Calvert County',
  '06': 'Caroline County',
  '07': 'Carroll County',
  '08': 'Cecil County',
  '09': 'Charles County',
  '10': 'Dorchester County',
  '11': 'Frederick County',
  '12': 'Garrett County',
  '13': 'Harford County',
  '14': 'Howard County',
  '15': 'Kent County',
  '16': 'Montgomery County',
  '17': "Prince George's County",
  '18': "Queen Anne's County",
  '19': "Saint Mary's County",
  '20': 'Somerset County',
  '21': 'Talbot County',
  '22': 'Washington County',
  '23': 'Wicomico County',
  '24': 'Worcester County',
};

/** One field layout of a precinct file: its header as written and the columns read from it. */
export type MdLayout = {
  readonly header: readonly string[];
  /** The columns summed into a candidate's votes. */
  readonly votes: readonly string[];
};

const CHANNELS = [
  'Early Votes',
  'Election Night Votes',
  'Mail-In Ballot 1 Votes',
  'Provisional Votes',
  'Mail-In Ballot 2 Votes',
] as const;

/** The layouts of the saved files: the general of 2022 and 2024, their primaries, the general of 2020. */
export const MD_LAYOUTS: readonly MdLayout[] = [
  {
    header: [
      'County',
      'County Name',
      'Election District - Precinct',
      'Congressional',
      'Legislative',
      'Office Name',
      'Office District',
      'Candidate Name',
      'Party',
      'Winner',
      'Write-In?',
      'Early Votes',
      'Early Votes Against',
      'Election Night Votes',
      'Election Night Votes Against',
      'Mail-In Ballot 1 Votes',
      'Mail-In Ballot 1 Votes Against',
      'Provisional Votes',
      'Provisional Votes Against',
      'Mail-In Ballot 2 Votes',
      'Mail-In Ballot 2 Votes Against',
    ],
    votes: CHANNELS,
  },
  {
    header: [
      'County',
      'County Name',
      'Election District - Precinct',
      'Congressional',
      'Legislative',
      'Office Name',
      'Office District',
      'Candidate Name',
      'Party',
      'Winner',
      ...CHANNELS,
    ],
    votes: CHANNELS,
  },
  {
    header: [
      'County',
      'Election District',
      'Election Precinct',
      'Cong',
      'Legs',
      'Candidate Name',
      'Party',
      'Office Name',
      'Office District',
      'Winner',
      'Write-In?',
      'Early Voting Votes',
      'Early Voting Votes Against',
      'Election Day Votes',
      'Election Day Votes Against',
      'By Mail Votes',
      'By Mail Votes Against',
      'Prov. Votes',
      'Prov. Votes Against',
      'By Mail 2 Votes',
      'By Mail 2 Votes Against',
      'Total Votes',
      'Total Votes Against',
    ],
    votes: ['Total Votes'],
  },
];

/** The aggregated write-in line of every layout. */
const OTHER_WRITE_INS = 'Other Write-Ins';

function records(text: string): string[][] {
  try {
    const rows: string[][] = parseCsv(text, {
      delimiter: ',',
      // Lines end with a space after the last quoted field.
      rtrim: true,
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return rows;
  } catch {
    throw new ResultsFormatError(PART_IDS.general, 'the export is not a well-formed CSV file');
  }
}

function layoutOf(header: readonly string[] | undefined): MdLayout {
  const layout = MD_LAYOUTS.find(
    (known) =>
      header !== undefined &&
      header.length === known.header.length &&
      header.every((name, i) => name === known.header[i]),
  );
  if (layout === undefined) {
    throw new ResultsFormatError(
      PART_IDS.general,
      'the export has a header the reader does not know',
    );
  }
  return layout;
}

type Part = { readonly contest: ContestAccumulator; retention: boolean };

/**
 * The tallies of one precinct file: each contest summed by county, then the parts of one office and
 * district in several counties joined when they name the same candidates (a statewide or
 * multi-county contest). A contest whose rows carry "Against" votes is a retention vote, not a
 * choice between candidates, and is left out.
 */
export function parseMdText(text: string, part: MdPart): readonly ContestTally[] {
  const [header, ...body] = records(text);
  const layout = layoutOf(header);
  const columns = layout.header;
  const at = (name: string): number => columns.indexOf(name);
  const against = columns.flatMap((name, i) => (name.endsWith(' Against') ? [i] : []));
  const votes = layout.votes.map(at);
  const cols = {
    county: at('County'),
    office: at('Office Name'),
    district: at('Office District'),
    candidate: at('Candidate Name'),
    party: at('Party'),
    winner: at('Winner'),
    writeIn: at('Write-In?'),
  };
  const parts = new Map<string, Part>();
  for (const row of body) {
    const value = (index: number): string => (index === -1 ? '' : cleanCell(row[index]));
    const office = value(cols.office);
    const county = value(cols.county);
    if (office === '' || county === '') {
      throw new ResultsFormatError(PART_IDS[part], 'a row names no office or county');
    }
    const district = value(cols.district);
    const key = `${office}\u0000${district}\u0000${county}`;
    let entry = parts.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(office, {
          districtText: district === '' ? null : district,
          partyText: PART_PARTY[part],
          electionLabel: null,
        }),
        retention: false,
      };
      parts.set(key, entry);
    }
    if (against.some((index) => value(index) !== '')) entry.retention = true;
    let count = 0;
    for (const index of votes) count += countCell(PART_IDS[part], row[index]) ?? 0;
    const choice = value(cols.candidate);
    const writeIn = value(cols.writeIn) === 'Y';
    const place = MD_COUNTY_NAMES[county] ?? county;
    if (writeIn && choice === OTHER_WRITE_INS) {
      entry.contest.places.add(place);
      entry.contest.writeInTotal += count;
      continue;
    }
    const isWinner = value(cols.winner).toUpperCase() === 'Y';
    entry.contest.add({
      choice,
      namedWriteIn: writeIn ? choice : null,
      partyText: value(cols.party) || null,
      votes: count,
      place,
      magnitude: null,
      isWinner,
    });
  }
  const byContest = new Map<string, ContestAccumulator[]>();
  for (const [key, entry] of parts) {
    if (entry.retention) continue;
    const contestKey = key.slice(0, key.lastIndexOf('\u0000'));
    const joined = byContest.get(contestKey) ?? [];
    const sig = entry.contest.signature();
    const same = sig === '' ? undefined : joined.find((other) => other.signature() === sig);
    if (same === undefined) joined.push(entry.contest);
    else same.absorb(entry.contest);
    byContest.set(contestKey, joined);
  }
  return sortTallies(
    [...byContest.values()].flat().map((contest) => {
      const tally = contest.tally(PART_IDS[part]);
      const winnerCount = tally.candidates.filter((c) => c.isWinner === true).length;
      return winnerCount > 0 ? { ...tally, magnitude: winnerCount } : tally;
    }),
  );
}

/** A U.S. House seat, whose contests the rules module gives for every even year. */
const HOUSE_SEAT = {
  state: 'MD',
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  schedule: MD_FEDERAL,
  trackSet: MD_PARTISAN,
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
} as const;

/** The statewide primary of an even year, from the state's rules module; null when it gives none. */
export function mdPrimaryDate(year: number): string | null {
  const contests = rulesFor('MD')?.contests({ office: HOUSE_SEAT, year }) ?? [];
  const dates = new Set(contests.filter((c) => c.kind === 'primary').map((c) => c.date));
  const [only] = dates;
  return dates.size === 1 && only !== undefined ? only : null;
}

/** The date a part reads in a year: the general on November's election day, a primary on the primary's. */
export function mdPartDate(part: MdPart, year: number): string | null {
  if (year % 2 !== 0 || year < MD_PRECINCT_TOTALS_FROM) return null;
  return part === 'general' ? novemberElectionDay(year) : mdPrimaryDate(year);
}

export function mdDataPageUrls(year: number): readonly string[] {
  return [
    `${HOST_URL}/elections/archive/${String(year)}/election_data/index.html`,
    `${HOST_URL}/elections/${String(year)}/election_data/index.html`,
  ];
}

/** A part's file on a year's data page, resolved against the page's URL; null when the page links none. */
export function mdPartLink(html: string, pageUrl: string, part: MdPart): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('a[href]').each((_, anchor) => {
    const href = ($(anchor).attr('href') ?? '').trim();
    const name =
      href
        .replace(/[?#].*$/u, '')
        .split('/')
        .at(-1) ?? '';
    if (found === null && PART_LINKS[part].test(name)) {
      found = new URL(href, pageUrl).toString();
    }
  });
  return found;
}

const pagesByRun = new WeakMap<
  RunContext,
  Map<number, Promise<{ readonly html: string; readonly url: string } | null>>
>();

/** A year's data page, read once per run: the archive's, else the current one. */
function dataPage(
  ctx: RunContext,
  source: StateResultsSource,
  year: number,
): Promise<{ readonly html: string; readonly url: string } | null> {
  let pages = pagesByRun.get(ctx);
  if (pages === undefined) {
    pages = new Map();
    pagesByRun.set(ctx, pages);
  }
  let page = pages.get(year);
  if (page === undefined) {
    page = (async () => {
      for (const url of mdDataPageUrls(year)) {
        const found = await fetchPage(ctx, source, url);
        if (found !== null) return { html: decodeText(found.bytes), url: found.finalUrl };
      }
      return null;
    })();
    pages.set(year, page);
  }
  return page;
}

function mdSource(part: MdPart): StateResultsSource {
  const source: StateResultsSource = {
    // The id joins ResultsSourceId when the reader is registered.
    id: PART_IDS[part] as ResultsSourceId,
    state: 'MD',
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: MD_CERTIFIED_LABEL,
    parserVersion: 2,

    certifiedLabelUrl(stored: StoredExport): string | null {
      return mdResultsPageUrl(stored.url, part);
    },

    listDates(ctx: RunContext): Promise<readonly string[] | null> {
      const dates: string[] = [];
      const last = Number(ctx.today.slice(0, 4));
      for (let year = MD_PRECINCT_TOTALS_FROM; year <= last; year += 1) {
        const date = mdPartDate(part, year);
        if (date !== null) dates.push(date);
      }
      return Promise.resolve(dates);
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const year = Number(date.slice(0, 4));
      if (mdPartDate(part, year) !== date) return null;
      const page = await dataPage(ctx, source, year);
      if (page === null) return null;
      const url = mdPartLink(page.html, page.url, part);
      if (url === null) {
        if (part === 'general' && ctx.today > date) {
          throw new ResultsFetchError(PART_IDS[part], 'no_precinct_file_link');
        }
        return null;
      }
      const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'export.csv');
      return downloadExport(ctx, source, { date, url, fileName, previous });
    },

    parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => parseMdText(decodeText(raw), part));
    },
  };
  return source;
}

/** The general first, then each primary ballot. */
export const MD_SOURCES: readonly StateResultsSource[] = [
  mdSource('general'),
  mdSource('democratic'),
  mdSource('republican'),
  mdSource('nonpartisan'),
];

export const SOURCE: StateResultsSource = MD_SOURCES[0] ?? mdSource('general');
