// Nebraska official results exports (`ne-sos-results`): the Secretary of State's results site
// publishes CSV exports by contest group (natural resources, public power, utilities, reclamation
// and educational service unit districts, community colleges, the learning community, county and
// local contests). Contests resolve through the contest inventory.
import { IsoDateSchema } from '@citizenrun/shared';
import { TUESDAY, novemberElectionDay, nthWeekdayOfMonth, rulesFor } from '@citizenrun/rules';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ExportSidecarSchema, EXPORT_MAX_BYTES, downloadExport, exportKey } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ne-sos-results'] as const;

const SOURCE_ID = 'ne-sos-results';

/** First even election year listed for Nebraska statewide results checks. */
export const NE_HISTORY_FROM = 2020;

/** Official Nebraska Secretary of State results landing page showing the newest election. */
export const NE_RESULTS_PAGE_URL =
  'https://electionresults.nebraska.gov/resultsSW.aspx?text=All&type=SW&map=CTY';

/** Official Nebraska Secretary of State statewide CSV export URL (fetched only after date check). */
export const NE_RESULTS_CSV_URL =
  'https://electionresults.nebraska.gov/resultsCSV.aspx?text=All&type=All&map=CTY';

const NE_FEDERAL_SEAT = {
  state: 'NE',
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  schedule: 'ne_federal',
  trackSet: 'ne_partisan',
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
} as const;

const MONTH_INDEX: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

/** Nebraska statewide primary date (Neb. Rev. Stat. 32-401: first Tuesday after second Monday in May). */
export function nePrimaryDate(year: number): string | null {
  if (year % 2 !== 0 || year < NE_HISTORY_FROM) return null;
  let contests;
  try {
    contests = rulesFor('NE')?.contests({ office: NE_FEDERAL_SEAT, year }) ?? [];
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return nthWeekdayOfMonth(year, 5, TUESDAY, 2);
  }
  const dates = new Set(contests.filter((c) => c.kind === 'primary').map((c) => c.date));
  const [only] = dates;
  return dates.size === 1 && only !== undefined ? only : nthWeekdayOfMonth(year, 5, TUESDAY, 2);
}

/** Sorted Nebraska primary and general election dates up to `today` (`YYYY-MM-DD`). */
export function neElectionDatesUpTo(today: string): readonly string[] {
  const lastYear = Number(today.slice(0, 4));
  const dates: string[] = [];
  for (let year = NE_HISTORY_FROM; year <= lastYear; year += 2) {
    const primary = nePrimaryDate(year);
    if (primary !== null && primary <= today) dates.push(primary);
    const general = novemberElectionDay(year);
    if (general <= today) dates.push(general);
  }
  return dates.sort();
}

function formatValidIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * Extracts the embedded election date (`YYYY-MM-DD`) printed on a Nebraska results page or
 * header (for example `"Official Results General Election November 3, 2026"`). Returns null when
 * no unambiguous election date is named (never guessing from export `CurrentDateTime` timestamps).
 */
export function extractNeEmbeddedElectionDate(text: string): string | null {
  const plain = text
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/\s+/gu, ' ');

  const found = new Set<string>();

  // 1. Named month dates near an election heading or anywhere in page headers ("November 3, 2026").
  const namedRe =
    /\b(January|Jan\.?|February|Feb\.?|March|Mar\.?|April|Apr\.?|May|June|Jun\.?|July|Jul\.?|August|Aug\.?|September|Sept?\.?|October|Oct\.?|November|Nov\.?|December|Dec\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/giu;
  for (const match of plain.matchAll(namedRe)) {
    const monthKey = (match[1] ?? '').replace(/\.$/u, '').toLowerCase();
    const month = MONTH_INDEX[monthKey];
    const day = Number(match[2]);
    const year = Number(match[3]);
    if (month !== undefined) {
      const iso = formatValidIsoDate(year, month, day);
      if (iso !== null) found.add(iso);
    }
  }

  // 2. Explicit election-date labelled numeric formats ("Election Date: 11/3/2026" or "2026-11-03").
  const labelledSlashRe =
    /\b(?:general|primary|special)?\s*election(?:\s+date)?\s*[:\-–—]?\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/giu;
  for (const match of plain.matchAll(labelledSlashRe)) {
    const iso = formatValidIsoDate(Number(match[3]), Number(match[1]), Number(match[2]));
    if (iso !== null) found.add(iso);
  }
  const labelledIsoRe =
    /\b(?:general|primary|special)?\s*election(?:\s+date)?\s*[:\-–—]?\s*(20\d{2})-(\d{2})-(\d{2})\b/giu;
  for (const match of plain.matchAll(labelledIsoRe)) {
    const iso = formatValidIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
    if (iso !== null) found.add(iso);
  }

  if (found.size !== 1) return null;
  const [only] = found;
  return only ?? null;
}

function extractNeCsvHref(html: string): string | null {
  const match = /href\s*=\s*["']([^"']*resultsCSV\.aspx[^"']*)["']/iu.exec(html);
  if (match?.[1] === undefined) return null;
  const rawHref = match[1].replaceAll('&amp;', '&').trim();
  try {
    const resolved = new URL(rawHref, NE_RESULTS_PAGE_URL);
    if (
      resolved.protocol !== 'https:' ||
      resolved.hostname.toLowerCase() !== 'electionresults.nebraska.gov'
    ) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

function hasKnownNeHeader(text: string): boolean {
  try {
    layoutOf(text, NE_RESULTS_LAYOUTS);
    return true;
  } catch {
    return false;
  }
}

/** One field layout of an export: its header as written and the columns read from it. */
export type NeResultsLayout = {
  readonly delimiter: ',' | ';' | '\t' | '|';
  readonly header: readonly string[];
  /** Optional unique race identifier column so distinct races with matching labels never collide. */
  readonly raceId?: string | null;
  readonly contest: string;
  /** The county of a row; a contest whose rows all name one county carries it when it has no unit. */
  readonly county: string | null;
  /** The district or local unit field: one contest name in two units is two contests. */
  readonly unit: string | null;
  readonly district: string | null;
  readonly candidate: string;
  readonly party: string | null;
  readonly votes: string;
  /** The "vote for" field. */
  readonly voteFor: string | null;
  /** The column and value that mark a named write-in candidate; null when the layout has none. */
  readonly namedWriteIn: { readonly column: string; readonly value: string } | null;
};

/** Official Nebraska Secretary of State media CSV export layout. */
export const NE_MEDIA_LAYOUT: NeResultsLayout = {
  delimiter: ',',
  header: [
    'RaceID',
    'RaceName',
    'PartyCode',
    'AreaType',
    'AreaNum',
    'OfficeSeqNo',
    'BallotOrder',
    'CandidateID',
    'CandidateName',
    'CurrentDateTime',
    'VoteFor',
    'CandidateVotes',
    'CandidatePercentage',
    'PrecinctsReporting',
  ],
  raceId: 'RaceID',
  contest: 'RaceName',
  county: null,
  unit: null,
  district: 'AreaNum',
  candidate: 'CandidateName',
  party: 'PartyCode',
  votes: 'CandidateVotes',
  voteFor: 'VoteFor',
  namedWriteIn: null,
};

/** The layouts recognized in saved exports, one per layout. */
export const NE_RESULTS_LAYOUTS: readonly NeResultsLayout[] = [NE_MEDIA_LAYOUT];

const NO_CANDIDATE_FILED_RE = /^NO\s+CANDIDATE(?:S)?(?:\s+FILED)?(?:\s+ON\s+BALLOT)?$/iu;

const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'RETAIN',
  'DO NOT RETAIN',
  'FOR RETENTION',
  'AGAINST RETENTION',
  'REPEAL',
]);

function records(text: string, delimiter: string): string[][] {
  try {
    const rows: string[][] = parseCsv(text, {
      delimiter,
      relax_quotes: true,
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return rows;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a delimited file of its layout');
  }
}

function firstLine(text: string): string {
  const end = text.search(/\r?\n/u);
  return end === -1 ? text : text.slice(0, end);
}

function layoutOf(text: string, layouts: readonly NeResultsLayout[]): NeResultsLayout {
  const line = firstLine(text);
  for (const layout of layouts) {
    let header: readonly string[] | undefined;
    try {
      header = records(line, layout.delimiter)[0];
    } catch {
      continue;
    }
    if (
      header !== undefined &&
      header.length === layout.header.length &&
      header.every((cell, i) => cell === layout.header[i])
    ) {
      return layout;
    }
  }
  throw new ResultsFormatError(SOURCE_ID, 'the export has a header no known layout has');
}

/** The index of a layout's column; a layout naming a column its header lacks is a programming error. */
function columnOf(layout: NeResultsLayout, name: string | null): number {
  if (name === null) return -1;
  const index = layout.header.indexOf(name);
  if (index === -1) throw new Error(`the layout names the column ${name} its header lacks`);
  return index;
}

/**
 * The tallies of one export's text: every row summed by contest, district and unit, the unit (or the
 * one county the rows name) as the contest's place.
 */
export function parseNeText(
  text: string,
  layouts: readonly NeResultsLayout[] = NE_RESULTS_LAYOUTS,
): readonly ContestTally[] {
  const layout = layoutOf(text, layouts);
  const cols = {
    raceId: columnOf(layout, layout.raceId ?? null),
    contest: columnOf(layout, layout.contest),
    county: columnOf(layout, layout.county),
    unit: columnOf(layout, layout.unit),
    district: columnOf(layout, layout.district),
    candidate: columnOf(layout, layout.candidate),
    party: columnOf(layout, layout.party),
    votes: columnOf(layout, layout.votes),
    voteFor: columnOf(layout, layout.voteFor),
    writeIn: columnOf(layout, layout.namedWriteIn?.column ?? null),
  };
  const contests = new Map<
    string,
    {
      contest: ContestAccumulator;
      unit: string | null;
      choices: Set<string>;
      sawNoCandidateFiled: boolean;
    }
  >();
  for (const rawRecord of records(text, layout.delimiter).slice(1)) {
    const record =
      rawRecord.length === layout.header.length + 1 && rawRecord.at(-1) === ''
        ? rawRecord.slice(0, -1)
        : rawRecord;
    if (record.length !== layout.header.length) {
      throw new ResultsFormatError(SOURCE_ID, 'the export is not a delimited file of its layout');
    }
    const cell = (index: number): string | null =>
      index === -1 ? null : cleanCell(record[index]) || null;
    const contestName = cell(cols.contest);
    if (contestName === null) {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const raceId = cell(cols.raceId);
    const district = cell(cols.district);
    const unit = cell(cols.unit);
    const key =
      raceId !== null ? `id:${raceId}` : `${contestName}\u0000${district ?? ''}\u0000${unit ?? ''}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(contestName, {
          districtText: district,
          partyText: null,
          electionLabel: null,
        }),
        unit,
        choices: new Set<string>(),
        sawNoCandidateFiled: false,
      };
      contests.set(key, entry);
    }
    const choice = record[cols.candidate] ?? '';
    const cleanedChoice = cleanCell(choice).replace(/\s+/gu, ' ');
    if (cleanedChoice !== '') {
      entry.choices.add(cleanedChoice.toUpperCase());
    }
    if (NO_CANDIDATE_FILED_RE.test(cleanedChoice)) {
      entry.sawNoCandidateFiled = true;
    }
    const named = layout.namedWriteIn !== null && cell(cols.writeIn) === layout.namedWriteIn.value;
    entry.contest.add({
      choice,
      namedWriteIn: named ? cleanCell(choice) : null,
      partyText: cell(cols.party),
      votes: countCell(SOURCE_ID, record[cols.votes]) ?? 0,
      place: cell(cols.county),
      magnitude: cols.voteFor === -1 ? null : countCell(SOURCE_ID, record[cols.voteFor]),
    });
  }
  const tallies: ContestTally[] = [];
  for (const { contest, unit, choices, sawNoCandidateFiled } of contests.values()) {
    if (choices.size > 0 && [...choices].every((choice) => QUESTION_CHOICES.has(choice))) {
      continue;
    }
    const built = contest.tally(SOURCE_ID, unit ?? undefined);
    const noBallotCandidate =
      !built.candidates.some((candidate) => !candidate.writeIn) &&
      (sawNoCandidateFiled || built.writeInTotal > 0 || built.candidates.length > 0);
    tallies.push(noBallotCandidate ? { ...built, noBallotCandidate: true } : built);
  }
  return sortTallies(tallies);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NE',
  status: 'export',
  resolver: 'inventory',
  // data/sources.yaml `certified_label`, matched with its case so that "Unofficial Results" does not match.
  certifiedLabel: 'Official Results',
  parserVersion: 3,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    return Promise.resolve(neElectionDatesUpTo(ctx.today));
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (!IsoDateSchema.safeParse(date).success) return null;

    // Fetch the live statewide page first; it shows only the newest election and carries no date in its URL.
    const page = await ctx.fetcher.fetch({
      url: NE_RESULTS_PAGE_URL,
      class: 'adapter',
      state: 'NE',
      maxBytes: EXPORT_MAX_BYTES,
    });
    if (page.kind === 'not_modified') return null;
    if (page.kind === 'error') {
      if (page.status === 404) return null;
      throw new ResultsFetchError(SOURCE_ID, page.reason);
    }
    if (page.kind === 'disallowed') {
      throw new ResultsFetchError(SOURCE_ID, page.reason);
    }
    if (page.kind === 'challenge') {
      throw new ResultsFetchError(SOURCE_ID, 'challenge');
    }

    const raw = await ctx.bucket.getBytes(page.cacheKey);
    if (raw === null) {
      throw new ResultsFetchError(SOURCE_ID, 'cache_missing');
    }
    const text = decodeText(raw);

    // Strictly refuse any fetched file whose embedded election date does not match the requested date.
    const embeddedDate = extractNeEmbeddedElectionDate(text);
    if (embeddedDate === null || embeddedDate !== date) {
      ctx.log.info('results.ne.date_mismatch_refused', {
        source_id: SOURCE_ID,
        requested_date: date,
        embedded_date: embeddedDate,
      });
      return null;
    }

    // If the response itself is already a recognized CSV export with the matching embedded date, store it directly.
    if (hasKnownNeHeader(text)) {
      const key = exportKey(SOURCE, date, ctx.today, `ne-${date}.csv`);
      const fetchedAt = ctx.now.toISOString();
      await ctx.bucket.putBytes(key, raw, 'text/csv; charset=utf-8');
      await ctx.bucket.putJson(
        `${key}.json`,
        {
          url: NE_RESULTS_PAGE_URL,
          fetched_at: fetchedAt,
          sha256: page.sha256,
          etag: page.etag,
          last_modified: page.lastModified,
          bytes: raw.byteLength,
        },
        ExportSidecarSchema,
      );
      return {
        date,
        objectKey: key,
        url: NE_RESULTS_PAGE_URL,
        sha256: page.sha256,
        etag: page.etag,
        lastModified: page.lastModified,
        fetchedAt,
      };
    }

    // Otherwise download the matching statewide CSV export linked from the verified page.
    const csvUrl = extractNeCsvHref(text) ?? NE_RESULTS_CSV_URL;
    return downloadExport(ctx, SOURCE, {
      date,
      url: csvUrl,
      fileName: `ne-${date}.csv`,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseNeText(decodeText(raw)));
  },
};
