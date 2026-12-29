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
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { ExportSidecarSchema, downloadExport, exportKey } from './store.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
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
 * The matching results summary page on `elections.maryland.gov` for a stored precinct CSV URL or
 * official results index URL, whose heading carries `Official` once certified; null when the URL
 * is not a recognized Maryland results page or data file.
 */
export function mdResultsPageUrl(storedUrl: string, part: MdPart): string | null {
  const folder = part === 'general' ? 'general_results' : 'primary_results';
  const indexMatch =
    /^(https:\/\/elections\.maryland\.gov\/elections\/(?:archive\/)?\d{4}\/(?:general|primary)_results\/index\.html)(?:[?#].*)?$/iu.exec(
      storedUrl,
    );
  if (indexMatch?.[1] !== undefined) {
    return indexMatch[1];
  }
  const match =
    /^(https:\/\/elections\.maryland\.gov\/elections\/(?:archive\/)?\d{4})\/election_data\/[^/?#]+\.csv(?:[?#].*)?$/iu.exec(
      storedUrl,
    );
  if (match?.[1] === undefined) return null;
  return `${match[1]}/${folder}/index.html`;
}

/** Candidate official results index URLs for a year and part (current year path first, then archive). */
export function mdResultsIndexUrls(year: number, part: MdPart): readonly string[] {
  const folder = part === 'general' ? 'general_results' : 'primary_results';
  return [
    `${HOST_URL}/elections/${String(year)}/${folder}/index.html`,
    `${HOST_URL}/elections/archive/${String(year)}/${folder}/index.html`,
  ];
}

/**
 * True only when a Maryland State Board of Elections HTML results page explicitly states `Official`
 * in its title or primary heading and does not state `Unofficial`.
 */
export function isMdOfficialPage(html: string): boolean {
  const $ = load(html);
  const banners = [
    cleanCell($('title').first().text()),
    ...$('h1')
      .toArray()
      .map((el) => cleanCell($(el).text())),
  ].filter((t) => t !== '');
  if (banners.length === 0) return false;
  if (banners.some((t) => /\bUnofficial\b/iu.test(t))) return false;
  return banners.some((t) => /\bOfficial\b/u.test(t));
}

export type MdCountyResultLink = {
  readonly countyCode: string;
  readonly countyName: string;
  readonly url: string;
};

/** Extracts official per-county general results page links from a year's results index HTML. */
export function mdCountyResultLinks(
  html: string,
  pageUrl: string,
  year: number,
): readonly MdCountyResultLink[] {
  const $ = load(html);
  const pattern = new RegExp(`^gen_results_${String(year)}_by_county_(\\d{1,2})\\.html$`, 'iu');
  const byCode = new Map<string, MdCountyResultLink>();
  $('a[href]').each((_, anchor) => {
    const href = ($(anchor).attr('href') ?? '').trim();
    const file =
      href
        .replace(/[?#].*$/u, '')
        .split('/')
        .at(-1) ?? '';
    const match = pattern.exec(file);
    const rawCode = match?.[1];
    if (rawCode === undefined) return;
    const countyCode = rawCode.padStart(2, '0');
    const countyName = MD_COUNTY_NAMES[countyCode];
    if (countyName === undefined || byCode.has(countyCode)) return;
    byCode.set(countyCode, {
      countyCode,
      countyName,
      url: new URL(href, pageUrl).toString(),
    });
  });
  return [...byCode.values()].sort((a, b) => a.countyCode.localeCompare(b.countyCode));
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

const MD_COUNTY_SNAPSHOT_FORMAT = 'md-county-results-v1';

const MdCountySnapshotCandidateSchema = z.object({
  name: z.string(),
  partyText: z.string().nullable(),
  votes: z.number().int().min(0),
  writeIn: z.boolean(),
  isWinner: z.boolean().optional(),
});

const MdCountySnapshotTallySchema = z.object({
  contestName: z.string().min(1),
  jurisdictionText: z.string().nullable(),
  districtText: z.string().nullable(),
  partyText: z.string().nullable(),
  electionLabel: z.string().nullable(),
  magnitude: z.number().int().min(1).nullable(),
  writeInTotal: z.number().int().min(0),
  candidates: z.array(MdCountySnapshotCandidateSchema),
});

const MdCountySnapshotSchema = z.object({
  format: z.literal(MD_COUNTY_SNAPSHOT_FORMAT),
  official: z.literal(true),
  year: z.number().int().min(MD_PRECINCT_TOTALS_FROM),
  indexUrl: z.string(),
  tallies: z.array(MdCountySnapshotTallySchema),
});

function parseMdVoteNumber(raw: string | undefined, sourceId: string): number {
  const stripped = cleanCell(raw).replaceAll(',', '');
  return countCell(sourceId, stripped) ?? 0;
}

/**
 * Parses one official Maryland county-level HTML results page (`gen_results_<year>_by_county_<n>.html`)
 * into `ContestTally` entries. Returns an empty array unless the page is explicitly marked
 * `Official` (and not `Unofficial`). Retention questions and ballot questions are skipped.
 */
export function parseMdCountyResultsHtml(
  html: string,
  countyName: string,
  part: MdPart = 'general',
): readonly ContestTally[] {
  if (!isMdOfficialPage(html)) return [];
  const $ = load(html);
  const sourceId = PART_IDS[part];
  const tallies: ContestTally[] = [];

  let currentOffice = '';
  let currentDistrict: string | null = null;
  let currentMagnitude: number | null = null;
  let isRetention = false;
  let isQuestion = false;

  const elements = $('h2, h3, h4, table.table-banded').toArray();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'h2') {
      currentOffice = cleanCell($(el).text());
      currentDistrict = null;
      currentMagnitude = null;
      isRetention = false;
      isQuestion = /^Question\b/iu.test(currentOffice);
      continue;
    }
    if (tag === 'h3') {
      const text = cleanCell($(el).text());
      if (/Vote\s+Yes\s+or\s+No|For\s+continuance\s+in\s+office/iu.test(text)) {
        isRetention = true;
      } else if (/^Vote\s+for\b/iu.test(text)) {
        currentMagnitude = parseSeatCountFromTitle(text);
      } else if (text !== '') {
        currentDistrict = text;
        currentMagnitude = null;
        isRetention = false;
      }
      continue;
    }
    if (tag === 'h4') {
      const text = cleanCell($(el).text());
      if (/^Vote\s+for\b/iu.test(text)) {
        currentMagnitude = parseSeatCountFromTitle(text);
      }
      continue;
    }
    if (tag === 'table') {
      if (currentOffice === '' || isRetention || isQuestion) continue;
      const headers = $(el)
        .find('thead th')
        .toArray()
        .map((th) => cleanCell($(th).text()).toLowerCase());
      if (headers[0] !== 'name') continue;
      const partyIdx = headers.indexOf('party');
      const totalIdx = headers.indexOf('total');
      if (totalIdx === -1) continue;

      const contest = new ContestAccumulator(currentOffice, {
        districtText: currentDistrict,
        partyText: PART_PARTY[part],
        electionLabel: null,
      });

      for (const tr of $(el).find('tbody tr').toArray()) {
        const tds = $(tr).find('td').toArray();
        const firstTd = tds[0];
        if (firstTd === undefined || tds.length <= totalIdx) continue;
        const rawName = cleanCell($(firstTd).text());
        if (rawName === '' || /^Totals?$/iu.test(rawName)) continue;

        const votes = parseMdVoteNumber($(tds[totalIdx]).text(), sourceId);
        if (rawName === OTHER_WRITE_INS) {
          contest.places.add(countyName);
          contest.writeInTotal += votes;
          continue;
        }
        const isWinner = $(firstTd).find('img[alt*="Winner" i]').length > 0;
        const rawParty = partyIdx === -1 ? '' : cleanCell($(tds[partyIdx]).text());
        const partyText = rawParty === '' || /^nonpartisan$/iu.test(rawParty) ? null : rawParty;
        const writeInMatch = /\s*\(Write[- ]?In\)\s*$/iu.exec(rawName);
        const name =
          writeInMatch === null ? rawName : cleanCell(rawName.slice(0, writeInMatch.index));
        contest.add({
          choice: name,
          namedWriteIn: writeInMatch === null ? null : name,
          partyText,
          votes,
          place: countyName,
          magnitude: currentMagnitude,
          isWinner,
        });
      }

      const tally = contest.tally(sourceId);
      if (tally.candidates.length === 0 && tally.writeInTotal === 0) continue;
      const winnerCount = tally.candidates.filter((c) => c.isWinner === true).length;
      const magnitude = currentMagnitude ?? (winnerCount > 0 ? winnerCount : null);
      tallies.push(magnitude === null ? tally : { ...tally, magnitude });
    }
  }

  return sortTallies(tallies);
}

/**
 * Merges tallies parsed from individual official Maryland county result pages, joining statewide
 * and multi-county contests whose candidate signatures match while preserving county-only contests
 * under their county name.
 */
export function mergeMdCountyTallies(
  perCounty: readonly (readonly ContestTally[])[],
  part: MdPart = 'general',
): readonly ContestTally[] {
  const sourceId = PART_IDS[part];
  const byContest = new Map<string, ContestAccumulator[]>();
  for (const list of perCounty) {
    for (const tally of list) {
      const acc = new ContestAccumulator(tally.contestName, {
        districtText: tally.districtText,
        partyText: tally.partyText,
        electionLabel: tally.electionLabel,
      });
      if (tally.jurisdictionText !== null) acc.places.add(tally.jurisdictionText);
      acc.writeInTotal += tally.writeInTotal;
      for (const c of tally.candidates) {
        acc.add({
          choice: c.name,
          namedWriteIn: c.writeIn ? c.name : null,
          partyText: c.partyText,
          votes: c.votes,
          place: tally.jurisdictionText,
          magnitude: tally.magnitude,
          ...(c.isWinner === undefined ? {} : { isWinner: c.isWinner }),
        });
      }
      const contestKey = `${tally.contestName}\u0000${tally.districtText ?? ''}`;
      const joined = byContest.get(contestKey) ?? [];
      const sig = acc.signature();
      const same = sig === '' ? undefined : joined.find((other) => other.signature() === sig);
      if (same === undefined) joined.push(acc);
      else same.absorb(acc);
      byContest.set(contestKey, joined);
    }
  }
  return sortTallies(
    [...byContest.values()].flat().map((contest) => {
      const tally = contest.tally(sourceId);
      const winnerCount = tally.candidates.filter((c) => c.isWinner === true).length;
      return tally.magnitude === null && winnerCount > 0
        ? { ...tally, magnitude: winnerCount }
        : tally;
    }),
  );
}

function parseMdCountySnapshot(rawText: string, part: MdPart): readonly ContestTally[] {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawText);
  } catch {
    throw new ResultsFormatError(PART_IDS[part], 'the county results snapshot is not valid JSON');
  }
  const parsed = MdCountySnapshotSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new ResultsFormatError(
      PART_IDS[part],
      'the county results snapshot has an unknown shape',
    );
  }
  return sortTallies(
    parsed.data.tallies.map((t) => ({
      ...t,
      candidates: t.candidates.map((c) => ({
        name: c.name,
        partyText: c.partyText,
        votes: c.votes,
        writeIn: c.writeIn,
        ...(c.isWinner === undefined ? {} : { isWinner: c.isWinner }),
      })),
    })),
  );
}

async function fetchOfficialCountyResultsFallback(
  ctx: RunContext,
  source: StateResultsSource,
  year: number,
  date: string,
  part: MdPart,
): Promise<StoredExport | null> {
  let indexPage: { readonly html: string; readonly url: string } | null = null;
  for (const indexUrl of mdResultsIndexUrls(year, part)) {
    const found = await fetchPage(ctx, source, indexUrl);
    if (found !== null) {
      indexPage = { html: decodeText(found.bytes), url: found.finalUrl };
      break;
    }
  }
  if (indexPage === null || !isMdOfficialPage(indexPage.html)) return null;

  const countyLinks = mdCountyResultLinks(indexPage.html, indexPage.url, year);
  if (countyLinks.length === 0) return null;

  const perCounty: (readonly ContestTally[])[] = [];
  for (const link of countyLinks) {
    const found = await fetchPage(ctx, source, link.url);
    if (found === null) continue;
    const html = decodeText(found.bytes);
    if (!isMdOfficialPage(html)) continue;
    const countyTallies = parseMdCountyResultsHtml(html, link.countyName, part);
    if (countyTallies.length > 0) perCounty.push(countyTallies);
  }
  if (perCounty.length === 0) return null;

  const tallies = mergeMdCountyTallies(perCounty, part);
  const payload = JSON.stringify({
    format: MD_COUNTY_SNAPSHOT_FORMAT,
    official: true,
    year,
    indexUrl: indexPage.url,
    tallies,
  });
  const bytes = new TextEncoder().encode(payload);
  const fileName = `md-${String(year)}-county-results.json`;
  const key = exportKey(source, date, ctx.today, fileName);
  const written = await ctx.bucket.putBytes(key, bytes, 'application/json');
  const fetchedAt = ctx.now.toISOString();
  await ctx.bucket.putJson(
    `${key}.json`,
    {
      url: indexPage.url,
      fetched_at: fetchedAt,
      sha256: written.sha256,
      etag: null,
      last_modified: null,
      bytes: bytes.byteLength,
    },
    ExportSidecarSchema,
  );
  return {
    date,
    objectKey: key,
    url: indexPage.url,
    sha256: written.sha256,
    etag: null,
    lastModified: null,
    fetchedAt,
  };
}

function mdSource(part: MdPart): StateResultsSource {
  const source: StateResultsSource = {
    // The id joins ResultsSourceId when the reader is registered.
    id: PART_IDS[part] as ResultsSourceId,
    state: 'MD',
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: MD_CERTIFIED_LABEL,
    parserVersion: 3,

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
      const url = page === null ? null : mdPartLink(page.html, page.url, part);
      if (url === null) {
        if (part === 'general' && ctx.today > date) {
          const fallback = await fetchOfficialCountyResultsFallback(ctx, source, year, date, part);
          if (fallback !== null) return fallback;
          if (page !== null) {
            throw new ResultsFetchError(PART_IDS[part], 'no_precinct_file_link');
          }
        }
        return null;
      }
      const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'export.csv');
      return downloadExport(ctx, source, { date, url, fileName, previous });
    },

    parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => {
        const text = decodeText(raw);
        if (text.trimStart().startsWith('{')) {
          return parseMdCountySnapshot(text, part);
        }
        return parseMdText(text, part);
      });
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
