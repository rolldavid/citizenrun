// Kansas's certified results (`ks-sos-results`, PIPE-results-state): the Secretary of State's
// "Official Vote Totals", one PDF per primary and general election, linked from the election
// results page with the year and the election ("2024 Official General Election Results"). Each
// lists every race the state canvasses (federal, statewide, legislative, State Board of Education,
// district attorney, district and magistrate judges, judicial retention) with each candidate's
// statewide total, the party a letter before the name ("R-", "D-"). The canvass is the official
// one, so every row is certified. County and city contests are canvassed by the counties and are
// not in it. The page gives no election date: the November file is the general election of the
// year, and the August primary is the first Tuesday of August; the PDF's own title must name the
// same year and election, or the file is refused. Contests resolve through the contest inventory
// (PIPE-contest-inventory), and the races it does not place, every race of these files, through
// the Kansas results contest map (contest-maps/ks.ts).
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ks-sos-results'] as const;

const SOURCE_ID = 'ks-sos-results';

/** The page that links each election's Official Vote Totals. */
export const KS_RESULTS_URL = 'https://sos.ks.gov/elections/election-results.html';

type KsKind = 'General' | 'Primary';

/** The first Tuesday of August of a year, Kansas's primary day. */
export function ksPrimaryDay(year: number): string {
  const first = new Date(Date.UTC(year, 7, 1));
  const offset = (2 - first.getUTCDay() + 7) % 7;
  return `${String(year)}-08-${String(1 + offset).padStart(2, '0')}`;
}

/** The election of a date: the year's general on November's election day, its primary on the first Tuesday of August. */
function kindOfDate(date: string): KsKind | null {
  const year = Number(date.slice(0, 4));
  if (date === novemberElectionDay(year)) return 'General';
  if (date === ksPrimaryDay(year)) return 'Primary';
  return null;
}

/**
 * The results page's Official Vote Totals files by election date: a PDF link whose text is
 * `<year> Official General Election Results` or `<year> Official Primary Election Results`. The
 * presidential preference primary's files name no date the page states, so they are left out.
 */
export function ksTotalsFiles(html: string, pageUrl: string): ReadonlyMap<string, string> {
  const $ = load(html);
  const files = new Map<string, string>();
  $('a[href]').each((_, anchor) => {
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const match = /^(\d{4}) ?Official ?(General|Primary) ?Election Results$/iu.exec(text);
    if (match === null) return;
    let url: URL;
    try {
      url = new URL($(anchor).attr('href') ?? '', pageUrl);
    } catch {
      return;
    }
    if (!/\.pdf$/iu.test(url.pathname)) return;
    const year = Number(match[1]);
    const date =
      (match[2] ?? '').toLowerCase() === 'general' ? novemberElectionDay(year) : ksPrimaryDay(year);
    if (!files.has(date)) files.set(date, url.toString());
  });
  return files;
}

type Item = { readonly x: number; readonly y: number; readonly text: string };

/** A text item as the reader gives it: its unnormalised text and its advance width. */
type RawItem = { readonly x: number; readonly y: number; readonly width: number; raw: string };

/** How far apart, in points, the end of one item and the start of the next may be and still be one run. */
const RUN_GAP = 0.5;

/**
 * A line's items with each run the reader split joined back: a glyph drawn from another font
 * starts a new item (`47.6`, `1`, `%` in the 2026 general), so an item that starts where the one
 * before it ends is part of it. Cells are set apart by space, so they never touch.
 */
function joinRuns(line: readonly RawItem[]): Item[] {
  const runs: RawItem[] = [];
  for (const item of line) {
    const last = runs.at(-1);
    if (last !== undefined && Math.abs(item.x - (last.x + last.width)) <= RUN_GAP) {
      runs[runs.length - 1] = {
        ...last,
        width: item.x + item.width - last.x,
        raw: last.raw + item.raw,
      };
    } else {
      runs.push({ ...item });
    }
  }
  return runs.map((run) => ({ x: run.x, y: run.y, text: run.raw.replace(/\s+/gu, ' ').trim() }));
}

/** Each page's text items grouped into lines (items within 2 points of height), top to bottom, left to right. */
async function pdfLines(raw: Uint8Array): Promise<readonly (readonly Item[])[][]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // The reader may take over the buffer it is given, so it gets a copy.
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable PDF');
  }
  const pages: (readonly Item[])[][] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    const items: RawItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      // The item's matrix is untyped in the reader: its fifth and sixth entries are x and y.
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (item.str.trim() === '' || typeof x !== 'number' || typeof y !== 'number') continue;
      items.push({ x, y, width: item.width, raw: item.str });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: RawItem[][] = [];
    for (const item of items) {
      const line = lines.at(-1);
      const top = line?.[0];
      if (line !== undefined && top !== undefined && Math.abs(top.y - item.y) <= 2) {
        line.push(item);
      } else {
        lines.push([item]);
      }
    }
    pages.push(lines.map((line) => joinRuns([...line].sort((a, b) => a.x - b.x))));
  }
  return pages;
}

const VOTES = /^\d{1,3}(?:,\d{3})*$/u;
const PERCENT = /^\d{1,3}(?:\.\d+)?%$/u;
/** `R-Tracey Mann`: a party letter or abbreviation, a hyphen, the name. */
const PARTY_PREFIX = /^([A-Za-z]{1,3})-(\S.*)$/u;
/** `Norbert C. Marek - "YES"`: a retention line (straight or typographic quotes). */
const RETENTION = /^(.+?)\s+-\s+["\u201c](YES|NO)["\u201d]$/iu;

/**
 * True when two retention lines name one judge: the same first and last name, so a middle name
 * written on one line only (`Carl William Ossmann`, `Carl Ossmann` in the 2018 general) is the
 * same judge.
 */
export function sameJudge(a: string, b: string): boolean {
  const words = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9 ]/gu, ' ')
      .split(' ')
      .filter((word) => word !== '');
  const left = words(a);
  const right = words(b);
  return left[0] === right[0] && left.at(-1) === right.at(-1);
}

type Line =
  | { readonly kind: 'race'; readonly name: string }
  | {
      readonly kind: 'choice';
      readonly choice: string;
      readonly party: string | null;
      readonly votes: number;
      readonly retained: string | null;
    };

/** One line below a page's column header: a race's name, or a choice with its votes and percent. */
function lineOf(line: readonly Item[]): Line {
  const texts = line.map((item) => item.text);
  const last = texts.at(-1) ?? '';
  const votes = texts.at(-2) ?? '';
  if (texts.length >= 3 && PERCENT.test(last) && VOTES.test(votes)) {
    const label = texts.slice(0, -2).join(' ');
    const count = countCell(SOURCE_ID, votes.replaceAll(',', '')) ?? 0;
    const retention = RETENTION.exec(label);
    if (retention !== null) {
      return {
        kind: 'choice',
        choice: (retention[2] ?? '').toUpperCase(),
        party: null,
        votes: count,
        retained: retention[1]?.trim() ?? null,
      };
    }
    const prefixed = PARTY_PREFIX.exec(label);
    return prefixed === null
      ? { kind: 'choice', choice: label, party: null, votes: count, retained: null }
      : {
          kind: 'choice',
          choice: prefixed[2] ?? '',
          party: prefixed[1] ?? null,
          votes: count,
          retained: null,
        };
  }
  if (texts.length === 1 && !VOTES.test(last) && !PERCENT.test(last)) {
    return { kind: 'race', name: last };
  }
  throw new ResultsFormatError(SOURCE_ID, 'a line is neither a race nor a choice');
}

/**
 * The tallies of one Official Vote Totals PDF of `date`. A primary's race holds every party's
 * candidates: each party's are its own contest, with the party letter as written. A retention
 * race's choices are `YES` and `NO`.
 */
export async function parseKsPdf(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
  const kind = kindOfDate(date);
  if (kind === null) {
    throw new ResultsFormatError(SOURCE_ID, 'the date is not a Kansas primary or general election');
  }
  const pages = await pdfLines(raw);
  const title = `${date.slice(0, 4)} ${kind} Election`;
  let titled = false;
  let race: string | null = null;
  const contests = new Map<string, ContestAccumulator>();
  const retained = new Map<string, string>();
  for (const lines of pages) {
    const header = lines.findIndex((line) => {
      const texts = line.map((item) => item.text);
      return texts[0] === 'Race' && texts.includes('Candidate') && texts.includes('Votes');
    });
    if (header === -1) {
      throw new ResultsFormatError(SOURCE_ID, 'a page has no column header');
    }
    if (lines.slice(0, header).some((line) => line.map((item) => item.text).join(' ') === title)) {
      titled = true;
    }
    for (const line of lines.slice(header + 1)) {
      const read = lineOf(line);
      if (read.kind === 'race') {
        race = read.name;
        continue;
      }
      if (race === null) {
        throw new ResultsFormatError(SOURCE_ID, 'a choice comes before any race');
      }
      if (read.retained !== null) {
        // A retention race asks of one judge: a second judge under one race is not this layout.
        const asked = retained.get(race);
        if (asked !== undefined && !sameJudge(asked, read.retained)) {
          throw new ResultsFormatError(SOURCE_ID, 'a retention race names two judges');
        }
        // Keep the fullest version of the judge's name (e.g. with middle name when present).
        retained.set(
          race,
          asked !== undefined && asked.length > read.retained.length ? asked : read.retained,
        );
      }
      const party = kind === 'Primary' ? read.party : null;
      const key = `${race}\u0000${party ?? ''}`;
      let contest = contests.get(key);
      if (contest === undefined) {
        contest = new ContestAccumulator(race, {
          districtText: null,
          partyText: party,
          electionLabel: title,
        });
        contests.set(key, contest);
      }
      contest.add({
        choice: read.choice,
        namedWriteIn: null,
        partyText: read.party,
        votes: read.votes,
        place: null,
        magnitude: null,
      });
    }
  }
  if (!titled) {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF is not of the election of its date');
  }
  return sortTallies(
    [...contests.values()].map((contest) => {
      const tally = contest.tally(SOURCE_ID);
      const judge = retained.get(tally.contestName);
      return judge === undefined ? tally : { ...tally, retentionCandidate: judge };
    }),
  );
}

/** The results page's files by date; null when the page is not there. */
async function totalsFiles(ctx: RunContext): Promise<ReadonlyMap<string, string> | null> {
  const page = await fetchPage(ctx, SOURCE, KS_RESULTS_URL);
  if (page === null) return null;
  return ksTotalsFiles(decodeText(page.bytes), page.finalUrl);
}

/** True when the PDF's first page carries the official canvass label (`Official Vote Totals`, never `Unofficial`). */
export async function isKsOfficialPdf(raw: Uint8Array): Promise<boolean> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    return false;
  }
  if (doc.numPages < 1) return false;
  const content = await (await doc.getPage(1)).getTextContent();
  const text = content.items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return /\bOfficial Vote Totals\b/u.test(text) && !/\bUnofficial\b/iu.test(text);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'KS',
  status: 'export',
  resolver: 'inventory',
  // The title every file carries (data/sources.yaml `certified_label`).
  certifiedLabel: 'Official Vote Totals',
  parserVersion: 4,

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return isKsOfficialPdf(raw);
  },

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    // One request; a refused or failed listing leaves the state's own dates to serve this run.
    try {
      const files = await totalsFiles(ctx);
      return files === null ? null : [...files.keys()].sort();
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'KS',
        source: SOURCE_ID,
        error: error.name,
      });
      return null;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    // No file for the date: no state canvass then, or none published yet.
    const url = (await totalsFiles(ctx))?.get(date);
    if (url === undefined) return null;
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'totals.pdf');
    return downloadExport(ctx, SOURCE, { date, url, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseKsPdf(raw, date);
  },
};
