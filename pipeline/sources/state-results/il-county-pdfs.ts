// Illinois official county canvass PDF and CSV reader (`il-county-results`):
// loads the verified April 2023 and April 2025 Illinois consolidated election file registry from
// `data/county-result-files.yaml` (signed abstracts, two-column Dominion summaries, Dominion
// Statement of Votes Cast tables, Hart cumulative reports, ES&S/EL45 summaries, and McLean CSV
// exports), delegating PDF parsing, election-night guards, and arithmetic verification to
// `county-canvass-pdf.ts`. Image-only scan entries (`form: pdf_scan`) stay recorded in the
// registry and are safely skipped by the text-layer fetch loop until OCR is wired.
//
// Explicit exclusions enforced by guard:
// - Hancock County April 2025 PDF: election-night print differing on 132 of 149 contests (use the
//   official ElectionStats CSV feed via `il-electionstats-results` instead).
// - Ford County: host refuses automated requests.
// - McDonough County: printed 7 days after election day, inside the mail-ballot window.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import type { CountyCanvassParseResult } from './county-canvass-pdf.ts';
import {
  ContestAccumulator,
  cleanCanvassContestTitle,
  cleanCell,
  countCell,
  decodeText,
  parseSeatCountFromTitle,
  sortTallies,
  stripBom,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['il-county-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export const IL_COUNTY_RESULT_FILES_PATH = 'data/county-result-files.yaml';

export type IlCountyPdfVendor = 'signed_abstract' | 'dominion' | 'electionware' | 'hart';
export type IlCountyResultForm = 'pdf_text' | 'pdf_scan' | 'pdf_or_csv' | 'csv';

export type IlCountyPdfEntry = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly date: string;
  readonly url: string;
  readonly vendor: IlCountyPdfVendor;
  readonly form: IlCountyResultForm;
  /** Optional x-coordinate column splits for multi-column Dominion summary PDFs. */
  readonly columns?: readonly number[] | undefined;
  /** True when the published document is a verified post-canvass official/final abstract. */
  readonly officialAbstract: boolean;
  readonly canvassNote: string;
};

const RawIlCountyResultFileSchema = z
  .object({
    slug: z.string().min(1),
    county: z.string().min(1),
    county_fips: z.string().regex(/^17\d{3}$/u),
    date: IsoDateSchema,
    url: z.url().startsWith('https://'),
    vendor: z.enum(['signed_abstract', 'dominion', 'electionware', 'hart']),
    form: z.enum(['pdf_text', 'pdf_scan', 'pdf_or_csv', 'csv']),
    columns: z.array(z.number().min(0)).min(2).optional(),
    official_abstract: z.boolean(),
    canvass_note: z.string().min(1),
  })
  .strict();

const RawIlCountyResultFilesSchema = z
  .object({
    files: z.array(RawIlCountyResultFileSchema).min(1),
  })
  .strict();

function loadIlCountyResultFilesSync(): readonly IlCountyPdfEntry[] {
  const fullPath = join(repoRoot(), IL_COUNTY_RESULT_FILES_PATH);
  const raw = readFileSync(fullPath, 'utf8');
  const parsed = parseYamlWith(raw, IL_COUNTY_RESULT_FILES_PATH, RawIlCountyResultFilesSchema);
  return Object.freeze(
    parsed.files.map((row) => ({
      slug: row.slug,
      county: row.county,
      countyFips: row.county_fips,
      date: row.date,
      url: row.url,
      vendor: row.vendor,
      form: row.form,
      ...(row.columns !== undefined ? { columns: Object.freeze([...row.columns]) } : {}),
      officialAbstract: row.official_abstract,
      canvassNote: row.canvass_note,
    })),
  );
}

/**
 * Verified official county abstracts, Dominion summaries/SOVC reports, Hart cumulative reports,
 * ES&S/EL45 reports, and McLean CSV exports for Illinois April 2023 and April 2025 consolidated
 * elections, loaded from `data/county-result-files.yaml`.
 */
export const IL_OFFICIAL_COUNTY_PDFS: readonly IlCountyPdfEntry[] = loadIlCountyResultFilesSync();

/** County hosts explicitly excluded from text-layer PDF ingestion and why. */
export const EXCLUDED_IL_COUNTY_PDF_HOSTS: Readonly<Record<string, string>> = Object.freeze({
  'hancockcounty-il.gov': 'election_night_pdf_use_electionstats_feed',
  'fordcounty.illinois.gov': 'refuses_automated_requests',
  'mcg.mcdonough.il.us': 'printed_inside_mail_ballot_window',
});

const ENTRY_BY_URL: ReadonlyMap<string, IlCountyPdfEntry> = new Map(
  IL_OFFICIAL_COUNTY_PDFS.map((entry) => [entry.url, entry]),
);

const ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(IL_OFFICIAL_COUNTY_PDFS.map((entry) => entry.date))].sort(),
);

/**
 * Returns verified Illinois official county result entries for an election date.
 * By default returns only machine-readable (non-scan) entries so `fetchDate` never fails on
 * image-only scanned PDFs; pass `{ includeScans: true }` to inspect every registered file.
 */
export function ilCountyPdfEntriesForDate(
  date: string,
  options?: { readonly includeScans?: boolean | undefined },
): readonly IlCountyPdfEntry[] {
  const includeScans = options?.includeScans === true;
  return IL_OFFICIAL_COUNTY_PDFS.filter(
    (entry) => entry.date === date && (includeScans || entry.form !== 'pdf_scan'),
  );
}

/** Validates that a PDF URL belongs to the verified Illinois text-layer registry and is not excluded. */
export function assertAllowedIlCountyPdfUrl(url: string): IlCountyPdfEntry {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ResultsFormatError(SOURCE_ID, `invalid Illinois county PDF URL: ${url}`);
  }
  const excludedReason = EXCLUDED_IL_COUNTY_PDF_HOSTS[parsed.hostname.toLowerCase()];
  if (excludedReason !== undefined) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `excluded Illinois county PDF host (${excludedReason}): ${parsed.hostname}`,
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new ResultsFormatError(SOURCE_ID, `Illinois county PDF URL must use https: ${url}`);
  }
  const entry = ENTRY_BY_URL.get(url);
  if (entry === undefined) {
    throw new ResultsFormatError(SOURCE_ID, `unregistered Illinois county PDF URL: ${url}`);
  }
  return entry;
}

/** Resolves a verified Illinois county PDF entry from a stored export's URL or FIPS-prefixed key. */
export function ilCountyPdfEntryFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
): IlCountyPdfEntry | null {
  const byUrl = ENTRY_BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips === undefined) return null;
  return (
    IL_OFFICIAL_COUNTY_PDFS.find(
      (entry) => entry.countyFips === fips && entry.date === stored.date,
    ) ?? null
  );
}

const CSV_NON_CANDIDATE_RE =
  /^(?:over\s*votes?|under\s*votes?|total\s*votes?(?:\s+cast)?|ballots?\s+cast|registered\s+voters?|times\s+(?:cast|counted)|blanks?|contest\s+totals?|cast\s+votes?)$/iu;
const CSV_QUESTION_CHOICE_RE =
  /^(?:yes|no|for|against|retain|do\s+not\s+retain|approve|reject|in\s+favor|opposed)$/iu;
const CSV_WRITE_IN_RE =
  /^(?:write[\s-]*ins?(?:\s+(?:totals?|votes?|#?\d+|unqualified|scattered))?|unresolved\s+write[\s-]*ins?|scattered)$/iu;
const CSV_NAMED_WRITE_IN_RE = /^(.+?)\s*\(write[\s-]*in\)$/iu;
const CSV_UNOFFICIAL_BANNER_RE = /\b(?:unofficial|preliminary|test\s+deck|draft)\b/iu;

function isPdfBuffer(raw: Uint8Array): boolean {
  return (
    raw.length >= 5 &&
    raw[0] === 0x25 &&
    raw[1] === 0x50 &&
    raw[2] === 0x44 &&
    raw[3] === 0x46 &&
    raw[4] === 0x2d
  );
}

/**
 * Parses an Illinois county CSV election results export (such as McLean County's consolidated
 * election abstract CSV, used instead of the sideways-column summary PDF) into canonical
 * `ContestTally` rows.
 */
export function parseIlCountyCsv(
  raw: Uint8Array | string,
  entry: Pick<IlCountyPdfEntry, 'county' | 'date'>,
): readonly ContestTally[] {
  const text = typeof raw === 'string' ? stripBom(raw) : decodeText(raw);
  const trimmed = text.trimStart();
  if (trimmed === '' || trimmed.startsWith('<')) {
    throw new ResultsFormatError(SOURCE_ID, 'the Illinois county CSV export is empty or HTML');
  }
  const firstLines = trimmed.split(/\r?\n/u).slice(0, 3).join(' ');
  if (CSV_UNOFFICIAL_BANNER_RE.test(firstLines)) {
    throw new ResultsFormatError(SOURCE_ID, 'unofficial Illinois county CSV export rejected');
  }

  let rows: string[][];
  try {
    rows = parseCsv(text, {
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the Illinois county CSV export is not valid CSV');
  }

  const [headerRow, ...body] = rows;
  if (headerRow === undefined) {
    throw new ResultsFormatError(SOURCE_ID, 'the Illinois county CSV export has no header');
  }
  const normHeader = headerRow.map((h) =>
    cleanCell(h)
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim(),
  );
  const findCol = (aliases: readonly string[]): number => {
    for (const alias of aliases) {
      const idx = normHeader.indexOf(alias);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const colContest = findCol([
    'contest',
    'contest name',
    'contest title',
    'race',
    'office',
    'office name',
  ]);
  const colCandidate = findCol(['candidate', 'candidate name', 'choice', 'choice name']);
  const colParty = findCol(['party', 'party name']);
  const colVotes = findCol(['votes', 'total votes', 'vote total', 'total', 'count']);
  const colVoteFor = findCol(['vote for', 'vote for value', 'seats', 'magnitude']);

  if (colContest < 0 || colCandidate < 0 || colVotes < 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the Illinois county CSV header lacks required contest/candidate/votes columns',
    );
  }

  const year = entry.date.slice(0, 4);
  const electionLabel = `${year} Consolidated Election`;
  const buckets = new Map<
    string,
    { readonly acc: ContestAccumulator; readonly rawChoices: Set<string> }
  >();

  for (const row of body) {
    const contestName = cleanCell(row[colContest]).replace(/\s+/gu, ' ');
    const candidateRaw = cleanCell(row[colCandidate]).replace(/\s+/gu, ' ');
    if (contestName === '' || candidateRaw === '' || looksPersonal(contestName)) continue;
    if (CSV_NON_CANDIDATE_RE.test(candidateRaw)) continue;

    const votes = countCell(SOURCE_ID, row[colVotes]) ?? 0;
    const partyText = colParty >= 0 ? cleanCell(row[colParty]) || null : null;
    const voteForCell = colVoteFor >= 0 ? countCell(SOURCE_ID, row[colVoteFor]) : null;
    const magnitude =
      voteForCell !== null && voteForCell > 0 ? voteForCell : parseSeatCountFromTitle(contestName);

    let bucket = buckets.get(contestName);
    if (bucket === undefined) {
      bucket = {
        acc: new ContestAccumulator(contestName, {
          districtText: null,
          partyText: null,
          electionLabel,
        }),
        rawChoices: new Set(),
      };
      buckets.set(contestName, bucket);
    }
    bucket.rawChoices.add(candidateRaw);

    if (CSV_WRITE_IN_RE.test(candidateRaw)) {
      bucket.acc.add({
        choice: 'WRITE-IN',
        namedWriteIn: null,
        partyText: null,
        votes,
        place: entry.county,
        magnitude,
      });
      continue;
    }

    const namedWi = CSV_NAMED_WRITE_IN_RE.exec(candidateRaw);
    const name = namedWi?.[1] !== undefined ? cleanCell(namedWi[1]) : candidateRaw;
    if (name === '' || looksPersonal(name)) continue;

    bucket.acc.add({
      choice: name,
      namedWriteIn: namedWi !== null ? name : null,
      partyText,
      votes,
      place: entry.county,
      magnitude,
    });
  }

  const tallies: ContestTally[] = [];
  for (const { acc, rawChoices } of buckets.values()) {
    const choices = [...rawChoices];
    if (choices.length > 0 && choices.every((c) => CSV_QUESTION_CHOICE_RE.test(c))) {
      continue;
    }
    const tally = acc.tally(SOURCE_ID, entry.county);
    if (tally.candidates.length > 0 || tally.writeInTotal > 0) {
      tallies.push(tally);
    }
  }
  return sortTallies(tallies);
}

/** Parses one verified Illinois county abstract PDF into `CountyCanvassParseResult`. */
export async function parseIlCountyAbstractPdf(
  raw: Uint8Array,
  entry: Pick<IlCountyPdfEntry, 'county' | 'date' | 'columns'>,
): Promise<CountyCanvassParseResult> {
  const year = entry.date.slice(0, 4);
  const parsed = await parseCountyCanvassPdf(raw, {
    sourceId: SOURCE_ID,
    jurisdictionText: entry.county,
    electionLabel: `${year} Consolidated Election`,
    ...(entry.columns !== undefined ? { columns: entry.columns } : {}),
    requireExplicitCertification: false,
    skipBallotQuestions: true,
  });
  const cleanTally = (tally: ContestTally): ContestTally | null => {
    const cleaned = cleanCanvassContestTitle(tally.contestName);
    return cleaned === '' ? null : { ...tally, contestName: cleaned };
  };
  const contests = parsed.contests.flatMap((record) => {
    const tally = cleanTally(record.tally);
    return tally === null ? [] : [{ ...record, tally }];
  });
  const tallies = contests.map((record) => record.tally);
  const withheld = parsed.withheld.flatMap((record) => {
    const tally = cleanTally(record.tally);
    return tally === null ? [] : [{ ...record, contestName: tally.contestName, tally }];
  });
  return { ...parsed, contests, tallies, withheld };
}

export const ilCountyPdfResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return ilCountyPdfEntriesForDate(date).map((entry) => entry.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = ilCountyPdfEntriesForDate(date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      try {
        const stored = await downloadExport(ctx, ilCountyPdfResults, {
          date,
          url: entry.url,
          fileName: `${entry.countyFips}-${entry.slug}-${date}.pdf`,
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (first === null && lastError !== null) {
      throw lastError;
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = assertAllowedIlCountyPdfUrl(stored.url);
    if (entry.form === 'pdf_scan') return [];
    if (entry.form === 'csv' || (entry.form === 'pdf_or_csv' && !isPdfBuffer(raw))) {
      return parseIlCountyCsv(raw, entry);
    }
    const parsed = await parseIlCountyAbstractPdf(raw, entry);
    return parsed.tallies;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const parsed = await parseIlCountyAbstractPdf(raw, { county: 'St. Clair County', date });
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const entry = assertAllowedIlCountyPdfUrl(stored.url);
      if (entry.form === 'pdf_scan') return false;
      if (entry.form === 'csv' || (entry.form === 'pdf_or_csv' && !isPdfBuffer(raw))) {
        return entry.officialAbstract && parseIlCountyCsv(raw, entry).length > 0;
      }
      const parsed = await parseIlCountyAbstractPdf(raw, entry);
      if (parsed.tallies.length === 0 || !parsed.certification.accepted) {
        return false;
      }
      return parsed.certification.certified || entry.officialAbstract;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = ilCountyPdfResults;
