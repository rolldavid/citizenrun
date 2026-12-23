// Texas statewide certified precinct election returns (`tx-tlc-results`) from the Texas
// Legislative Council Capitol Data Portal (`data.capitol.texas.gov`, CC BY):
// `comprehensive-election-datasets-compressed-format`.
//
// Strict robots.txt compliance: `data.capitol.texas.gov/robots.txt` disallows `/api/` and allows
// `/` (including `/dataset/comprehensive-election-datasets-compressed-format` and direct
// `/dataset/<uuid>/resource/<uuid>/download/*.zip` downloads, Crawl-Delay: 10). This reader NEVER
// requests `/api/`; it parses resource archive links directly from the allowed dataset HTML page.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { choiceRole } from './aggregate.ts';
import { cleanCell, countCell, decodeText, fetchPage, sortTallies, withZip } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['tx-tlc-results'] as const;

const SOURCE_ID = 'tx-tlc-results';
const PORTAL_HOST = 'data.capitol.texas.gov';
export const TX_TLC_DATASET_URL = `https://${PORTAL_HOST}/dataset/comprehensive-election-datasets-compressed-format`;

/** The exact 10-column header of every `*_Election_Returns.csv` file in the TLC VTD archive. */
export const TX_TLC_COLUMNS: readonly string[] = [
  'County',
  'FIPS',
  'VTD',
  'cntyvtd',
  'vtdkeyvalue',
  'Office',
  'Name',
  'Party',
  'Incumbent',
  'Votes',
];

export type TxTlcArchive = {
  readonly url: string;
  readonly fileName: string;
  readonly year: number;
  readonly kind: 'general' | 'primary';
};

type TxTlcEntryPlan = {
  readonly fileName: string;
  readonly electionLabel: string;
  readonly contestParty: string | null;
};

/** Exact verified Texas primary and primary runoff dates covered by the 2012–2024 TLC archives. */
const TX_PRIMARY_DATES: Readonly<Record<string, readonly TxTlcEntryPlan[]>> = Object.freeze({
  '2012-05-29': primaryEntries(2012),
  '2012-07-31': runoffEntries(2012),
  '2014-03-04': primaryEntries(2014),
  '2014-05-27': runoffEntries(2014),
  '2016-03-01': primaryEntries(2016),
  '2016-05-24': runoffEntries(2016),
  '2018-03-06': primaryEntries(2018),
  '2018-05-22': runoffEntries(2018),
  '2020-03-03': primaryEntries(2020),
  '2020-07-14': runoffEntries(2020),
  '2022-03-01': primaryEntries(2022),
  '2022-05-24': runoffEntries(2022),
  '2024-03-05': primaryEntries(2024),
  '2024-05-28': runoffEntries(2024),
});

function primaryEntries(year: number): readonly TxTlcEntryPlan[] {
  return [
    {
      fileName: `${String(year)}_Democratic_Primary_Election_Returns.csv`,
      electionLabel: `${String(year)} Democratic Primary`,
      contestParty: 'Democratic',
    },
    {
      fileName: `${String(year)}_Republican_Primary_Election_Returns.csv`,
      electionLabel: `${String(year)} Republican Primary`,
      contestParty: 'Republican',
    },
  ];
}

function runoffEntries(year: number): readonly TxTlcEntryPlan[] {
  return [
    {
      fileName: `${String(year)}_Democratic_Runoff_Election_Returns.csv`,
      electionLabel: `${String(year)} Democratic Primary Runoff`,
      contestParty: 'Democratic',
    },
    {
      fileName: `${String(year)}_Republican_Runoff_Election_Returns.csv`,
      electionLabel: `${String(year)} Republican Primary Runoff`,
      contestParty: 'Republican',
    },
  ];
}

const ARCHIVE_FILE = /^(\d{4})-(general|primary)-vtds?-election-data(?:-\d{4})?\.zip$/iu;

/**
 * Extracts VTD election archive links from the dataset HTML page. Accepts ONLY direct resource
 * download links on `data.capitol.texas.gov/dataset/.../resource/.../download/...zip`.
 */
export function parseTxTlcDatasetLinks(html: string, pageUrl = TX_TLC_DATASET_URL): TxTlcArchive[] {
  const $ = load(html);
  const byKey = new Map<string, TxTlcArchive>();
  $('a[href]').each((_, anchor) => {
    const href = $(anchor).attr('href');
    if (href === undefined) return;
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== PORTAL_HOST) return;
    if (!/^\/dataset\/[^/]+\/resource\/[^/]+\/download\/[^/]+\.zip$/iu.test(resolved.pathname)) {
      return;
    }
    const fileName = decodeURIComponent(resolved.pathname.split('/').at(-1) ?? '');
    const match = ARCHIVE_FILE.exec(fileName);
    if (match === null) return;
    const year = Number(match[1]);
    const kind = (match[2] ?? '').toLowerCase() === 'primary' ? 'primary' : 'general';
    const key = `${String(year)}-${kind}`;
    if (!byKey.has(key)) {
      byKey.set(key, { url: resolved.href, fileName, year, kind });
    }
  });
  return [...byKey.values()].sort(
    (a, b) => b.year - a.year || (a.kind === b.kind ? 0 : a.kind === 'general' ? -1 : 1),
  );
}

/** The CSV entry plan(s) inside a TLC VTD archive corresponding to an election date, or null. */
export function txTlcEntriesForDate(date: string): readonly TxTlcEntryPlan[] | null {
  const primary = TX_PRIMARY_DATES[date];
  if (primary !== undefined) return primary;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return null;
  const year = Number(date.slice(0, 4));
  if (year >= 2012 && year % 2 === 0 && novemberElectionDay(year) === date) {
    return [
      {
        fileName: `${String(year)}_General_Election_Returns.csv`,
        electionLabel: `${String(year)} General Election`,
        contestParty: null,
      },
    ];
  }
  return null;
}

/** All verified Texas election dates covered by the dataset page's published VTD archives. */
export function txTlcDatesForArchives(archives: readonly TxTlcArchive[]): readonly string[] {
  if (archives.length === 0) return [];
  const maxGeneralYear = Math.max(
    0,
    ...archives.filter((a) => a.kind === 'general').map((a) => a.year),
  );
  const maxPrimaryYear = Math.max(
    maxGeneralYear,
    ...archives.filter((a) => a.kind === 'primary').map((a) => a.year),
  );
  const dates = new Set<string>();
  for (let year = 2012; year <= maxGeneralYear; year += 2) {
    dates.add(novemberElectionDay(year));
  }
  for (const date of Object.keys(TX_PRIMARY_DATES)) {
    const year = Number(date.slice(0, 4));
    if (year <= maxPrimaryYear) dates.add(date);
  }
  return [...dates].sort();
}

/** Picks the best TLC VTD archive covering `date` (preferring an exact-year primary archive for primaries, else the newest general archive covering `year`). */
export function txTlcArchiveForDate(
  archives: readonly TxTlcArchive[],
  date: string,
): TxTlcArchive | null {
  const plan = txTlcEntriesForDate(date);
  if (plan === null) return null;
  const year = Number(date.slice(0, 4));
  const isPrimary = plan.length > 1;
  if (isPrimary) {
    const exactPrimary = archives.find((a) => a.kind === 'primary' && a.year === year);
    if (exactPrimary !== undefined) return exactPrimary;
  }
  // Prefer the newest general archive covering `year` (it holds prior elections up to its vintage).
  const generals = archives
    .filter((a) => a.kind === 'general' && a.year >= year)
    .sort((a, b) => b.year - a.year);
  if (generals[0] !== undefined) return generals[0];
  if (isPrimary) {
    const primaries = archives
      .filter((a) => a.kind === 'primary' && a.year >= year)
      .sort((a, b) => b.year - a.year);
    return primaries[0] ?? null;
  }
  return null;
}

const PARTY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  D: 'Democratic',
  R: 'Republican',
  L: 'Libertarian',
  G: 'Green',
  I: 'Independent',
});

/** Extracts a district number from a Texas Legislative Council office label, or null. */
export function txDistrictText(office: string): string | null {
  const trailing =
    /^(?:U\.S\.\s+Rep|State\s+Sen|State\s+Rep|RR\s+Comm|CCA|Supreme\s+Court|SBOE|District\s+(?:Judge|Attorney)|Dist\.?\s+(?:Judge|Atty|Attorney)|DA|(?:.+?\s+)?(?:Co\.?\s+Comm|County\s+Comm(?:issioner)?|Constable|JP|Justice\s+of\s+the\s+Peace))(?:\s+(?:Pct\.?|Precinct|Dist\.?|District))?\s+(\d{1,3}[A-Z]?)$/iu.exec(
      office,
    );
  if (trailing?.[1] !== undefined) return trailing[1];
  const court = /^(\d{1,3})(?:st|nd|rd|th)\s+(?:Judicial\s+)?District\s+(?:Judge|Attorney)$/iu.exec(
    office,
  );
  if (court?.[1] !== undefined) return court[1];
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type CandidateBucket = {
  readonly name: string;
  readonly partyText: string | null;
  readonly writeIn: boolean;
  votes: number;
};

type ContestBucket = {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly partyText: string | null;
  readonly electionLabel: string;
  readonly counties: Set<string>;
  readonly candidates: Map<string, CandidateBucket>;
  writeInTotal: number;
};

/**
 * Parses one Texas Legislative Council `*_Election_Returns.csv` text into sorted `ContestTally[]`.
 * Sums precinct votes across all counties while keying candidates by `(name, party, writeIn)` so
 * same-surname opponents of different parties are never merged.
 */
export function parseTxTlcCsv(
  text: string,
  meta: { readonly electionLabel: string; readonly contestParty: string | null },
): readonly ContestTally[] {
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
    header.length !== TX_TLC_COLUMNS.length ||
    header.some(
      (cell, index) =>
        cleanCell(cell).toLowerCase() !== (TX_TLC_COLUMNS[index] ?? '').toLowerCase(),
    )
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const contests = new Map<string, ContestBucket>();
  for (const row of body) {
    const county = cleanCell(row[0]);
    const office = cleanCell(row[5]);
    const rawName = cleanCell(row[6]);
    const rawParty = cleanCell(row[7]).toUpperCase();
    const rawVotes = cleanCell(row[9]).replaceAll(',', '').replace(/\.0+$/u, '');
    const votes = countCell(SOURCE_ID, rawVotes);
    if (office === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no office');
    }
    if (votes === null || votes < 0) {
      throw new ResultsFormatError(SOURCE_ID, 'a row has an invalid vote count');
    }
    let contest = contests.get(office);
    if (contest === undefined) {
      contest = {
        contestName: office,
        districtText: txDistrictText(office),
        partyText: meta.contestParty,
        electionLabel: meta.electionLabel,
        counties: new Set<string>(),
        candidates: new Map<string, CandidateBucket>(),
        writeInTotal: 0,
      };
      contests.set(office, contest);
    }
    if (county !== '') contest.counties.add(county);
    if (rawName === '') continue;
    const role = choiceRole(rawName);
    if (role === 'non_vote') continue;
    if (role === 'aggregate_writein') {
      contest.writeInTotal += votes;
      continue;
    }
    const writeIn = rawParty === 'W';
    const partyText = writeIn
      ? null
      : (PARTY_LABELS[rawParty] ?? (rawParty === '' ? meta.contestParty : rawParty));
    const candidateKey = `${rawName}|${partyText ?? ''}|${writeIn ? 'W' : 'B'}`;
    const bucket = contest.candidates.get(candidateKey);
    if (bucket === undefined) {
      contest.candidates.set(candidateKey, { name: rawName, partyText, writeIn, votes });
    } else {
      bucket.votes += votes;
    }
  }
  const tallies: ContestTally[] = [];
  for (const contest of contests.values()) {
    const [onlyCounty] = contest.counties;
    tallies.push({
      contestName: contest.contestName,
      jurisdictionText: contest.counties.size === 1 && onlyCounty !== undefined ? onlyCounty : null,
      districtText: contest.districtText,
      partyText: contest.partyText,
      electionLabel: contest.electionLabel,
      magnitude: null,
      candidates: [...contest.candidates.values()].sort(
        (a, b) => byteOrder(a.name, b.name) || byteOrder(a.partyText ?? '', b.partyText ?? ''),
      ),
      writeInTotal: contest.writeInTotal,
    });
  }
  return sortTallies(tallies);
}

/** Parses the election CSV entry (or Dem+Rep pair for primaries) for `date` from a TLC VTD zip. */
export async function parseTxTlcZip(
  raw: Uint8Array,
  date: string,
): Promise<readonly ContestTally[]> {
  const plan = txTlcEntriesForDate(date);
  if (plan === null) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `no Texas Legislative Council return mapping for ${date}`,
    );
  }
  return withZip(SOURCE_ID, raw, async (zip) => {
    const validEntries = zip.names.filter(
      (name) => !name.startsWith('__MACOSX/') && /\.csv$/iu.test(name),
    );
    const byBase = new Map<string, string>();
    for (const name of validEntries) {
      const base = (name.split('/').at(-1) ?? name).toLowerCase();
      if (!byBase.has(base)) byBase.set(base, name);
    }
    const tallies: ContestTally[] = [];
    let matchedEntries = 0;
    for (const entry of plan) {
      const exact = entry.fileName.toLowerCase();
      const alt = exact.replace('_election_returns.csv', '_returns.csv');
      const actual = byBase.get(exact) ?? byBase.get(alt);
      if (actual === undefined) continue;
      matchedEntries += 1;
      const bytes = await zip.read(actual);
      tallies.push(
        ...parseTxTlcCsv(decodeText(bytes), {
          electionLabel: entry.electionLabel,
          contestParty: entry.contestParty,
        }),
      );
    }
    if (matchedEntries === 0) {
      throw new ResultsFormatError(SOURCE_ID, `archive holds no returns file for ${date}`);
    }
    return sortTallies(tallies);
  });
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'TX',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, SOURCE, TX_TLC_DATASET_URL);
    if (page === null) return null;
    const archives = parseTxTlcDatasetLinks(decodeText(page.bytes), page.finalUrl);
    return archives.length === 0 ? null : txTlcDatesForArchives(archives);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (txTlcEntriesForDate(date) === null) return null;
    const page = await fetchPage(ctx, SOURCE, TX_TLC_DATASET_URL);
    if (page === null) return null;
    const archives = parseTxTlcDatasetLinks(decodeText(page.bytes), page.finalUrl);
    const chosen = txTlcArchiveForDate(archives, date);
    if (chosen === null) {
      throw new ResultsFetchError(SOURCE_ID, 'no_archive_for_date');
    }
    return downloadExport(ctx, SOURCE, {
      date,
      url: chosen.url,
      fileName: chosen.fileName,
      previous,
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseTxTlcZip(raw, date);
  },
};
