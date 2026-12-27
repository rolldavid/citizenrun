// Texas county appraisal district elected directors from November 3, 2026 county precinct CSVs
// archived in `openelections/openelections-data-tx` (Tex. Tax Code § 6.0301).
//
// Covers the 16 Texas counties whose November 3, 2026 county precinct CSVs report appraisal
// district board of directors contests (Bell, Bexar, Brazoria, Collin, Denton, Fort Bend,
// Gregg, Harris, Hidalgo, Hunt, Lubbock, Midland, Montgomery, Tom Green, Travis, Williamson).
//
// Strict invariants:
// 1. Pinned commit SHA only (40-hex commit from `api.github.com/repos/openelections/openelections-data-tx/commits/HEAD`
//    or explicit pinned commit), never unpinned `master`/`main` refs.
// 2. Every winner carries `termStart: '2027-01-01'` and `termEnd: null`:
//    - `s09-local` refuses to seat any row with `term_start > today`, so NO winner is shown
//      before January 1, 2027 (Tex. Tax Code § 6.0301(e)).
//    - Never writes one term-end date across all three seats because elected directors draw
//      lots for staggered four-year terms after taking office (Tex. Tax Code § 6.0301(e)).
// 3. Filters out non-candidate lines (`Under Votes`, `Over Votes`, `Blank`, `Write-In`, etc.)
//    before computing vote leaders, handles Fort Bend's single 3-seat at-large contest with a
//    strict 3rd/4th-place tie check, maps the 5 counties whose ballots omit "Appraisal"/"CAD"
//    strictly by county, and rejects cross-county CAD leaks (e.g., HCAD inside Fort Bend).
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['tx-appraisal-openelections'] as const;

const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;
const ISO_DAY_RE = /^20\d\d-\d\d-\d\d$/u;
const GITHUB_API_HEAD =
  'https://api.github.com/repos/openelections/openelections-data-tx/commits/HEAD';
const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com/openelections/openelections-data-tx';
const MAX_CSV_BYTES = 80_000_000;
const ELECTION_DATE = '2026-11-03';
/** Elected directors take office January 1 of the odd year following the November general election (§ 6.0301(e)). */
export const TX_APPRAISAL_2026_TERM_START = '2027-01-01';

export type TxAppraisalOpenElectionsCounty = {
  /** Official county display name without `County` suffix (e.g. `Fort Bend`). */
  readonly county: string;
  /** OpenElections filename county slug (e.g. `fort_bend`). */
  readonly slug: string;
  /** `by_place`: three single-seat contests (Places 1–3). `at_large_3`: one 3-seat at-large contest. */
  readonly contestMode: 'by_place' | 'at_large_3';
  /** County-scoped pattern when the county ballot omits "Appraisal" and "CAD". */
  readonly genericOfficeRe?: RegExp;
};

/** All 16 Texas counties whose 2026-11-03 OpenElections county precinct CSVs carry appraisal director contests. */
export const TX_APPRAISAL_OPENELECTIONS_COUNTIES: readonly TxAppraisalOpenElectionsCounty[] = [
  { county: 'Bell', slug: 'bell', contestMode: 'by_place' },
  {
    county: 'Bexar',
    slug: 'bexar',
    contestMode: 'by_place',
    genericOfficeRe: /^for\s+director,\s*place\s+([1-3])$/iu,
  },
  {
    county: 'Brazoria',
    slug: 'brazoria',
    contestMode: 'by_place',
    genericOfficeRe: /^director,\s*position\s+([1-3])$/iu,
  },
  { county: 'Collin', slug: 'collin', contestMode: 'by_place' },
  { county: 'Denton', slug: 'denton', contestMode: 'by_place' },
  { county: 'Fort Bend', slug: 'fort_bend', contestMode: 'at_large_3' },
  {
    county: 'Gregg',
    slug: 'gregg',
    contestMode: 'by_place',
    genericOfficeRe: /^board\s+of\s+directors,\s*place\s+([1-3])$/iu,
  },
  { county: 'Harris', slug: 'harris', contestMode: 'by_place' },
  { county: 'Hidalgo', slug: 'hidalgo', contestMode: 'by_place' },
  { county: 'Hunt', slug: 'hunt', contestMode: 'by_place' },
  { county: 'Lubbock', slug: 'lubbock', contestMode: 'by_place' },
  {
    county: 'Midland',
    slug: 'midland',
    contestMode: 'by_place',
    genericOfficeRe: /^board\s+of\s+directors,\s*place\s+([1-3])$/iu,
  },
  { county: 'Montgomery', slug: 'montgomery', contestMode: 'by_place' },
  {
    county: 'Tom Green',
    slug: 'tom_green',
    contestMode: 'by_place',
    genericOfficeRe: /^board\s+of\s+directors,\s*place\s+([1-3])$/iu,
  },
  { county: 'Travis', slug: 'travis', contestMode: 'by_place' },
  { county: 'Williamson', slug: 'williamson', contestMode: 'by_place' },
] as const;

export const TX_APPRAISAL_OPENELECTIONS: DirectorySource = {
  key: 'tx-appraisal-openelections',
  state: 'TX',
  name: 'Texas County Appraisal District Elected Directors (November 2026 County Results)',
  publisher: 'OpenElections',
  url: 'https://github.com/openelections/openelections-data-tx/tree/master/2026/counties',
  hosts: ['api.github.com', 'raw.githubusercontent.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://openelections.net/about/',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection', 'termStart'],
  notes:
    'Elected places (1-3) of 16 Texas county appraisal districts from pinned commits of openelections-data-tx November 3, 2026 county precinct CSVs. Sets termStart=2027-01-01 (never seated before January 1, 2027), leaves staggered termEnd null per Tex. Tax Code § 6.0301(e), filters non-candidate ballot-accounting rows, and enforces strict tie guards.',
};

const NON_CANDIDATE_LABELS: ReadonlySet<string> = new Set([
  '',
  'ballots cast',
  'blank',
  'blank votes',
  'no candidate',
  'no candidate filed',
  'none',
  'over vote',
  'over votes',
  'overvote',
  'overvotes',
  'registered voters',
  'total',
  'total votes',
  'under vote',
  'under votes',
  'undervote',
  'undervotes',
]);

const WRITE_IN_RE =
  /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?|candidate)|unresolved\s+write[\s-]*in|unqualified\s+write[\s-]*in|scattered|scattering)$|\(\s*write[\s-]*in\s*\)\s*$/iu;

const VOTE_MODE_COLS = ['election_day', 'early_voting', 'absentee', 'provisional', 'mail'] as const;

/** Unambiguous CAD acronyms whose county must match the target county. */
const CAD_ACRONYM_COUNTY: Readonly<Record<string, string>> = {
  hcad: 'harris',
  mcad: 'montgomery',
};

function normHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/u, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/gu, '');
}

function getCol(row: Readonly<Record<string, string>>, names: readonly string[]): string {
  const lowered = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    lowered.set(normHeader(k), v);
  }
  for (const n of names) {
    const val = lowered.get(n);
    if (val !== undefined) return words(val);
  }
  return '';
}

function parseVotes(raw: string): number {
  const cleaned = raw.replaceAll(',', '').trim();
  if (cleaned === '' || !/^\d{1,12}$/u.test(cleaned)) return 0;
  return Number(cleaned);
}

function rowVotes(row: Readonly<Record<string, string>>): number {
  const direct = getCol(row, ['votes', 'total_votes', 'vote_count']);
  if (direct !== '') return parseVotes(direct);
  let sum = 0;
  for (const col of VOTE_MODE_COLS) {
    const val = getCol(row, [col]);
    if (val !== '') sum += parseVotes(val);
  }
  return sum;
}

/** Builds the pinned raw URL for one county's November 3, 2026 precinct CSV; null if SHA is invalid. */
export function pinnedTxCountyCsvUrl(commitSha: string, countySlug: string): string | null {
  if (!COMMIT_SHA_RE.test(commitSha) || !/^[a-z0-9_]+$/u.test(countySlug)) return null;
  return `${GITHUB_RAW_BASE}/${commitSha}/2026/counties/20261103__tx__general__${countySlug}__precinct.csv`;
}

type MatchedContest = {
  readonly contestKey: string;
  readonly seat: 'Place 1' | 'Place 2' | 'Place 3' | null;
  readonly seatsToFill: 1 | 3;
};

/**
 * Classifies one CSV `office` cell for a given county target.
 * Rejects non-appraisal contests and cross-county CAD contests (such as `HCAD` rows appearing
 * inside Fort Bend County's multi-county precinct file).
 */
export function matchTxAppraisalContest(
  rawOffice: string,
  target: TxAppraisalOpenElectionsCounty,
): MatchedContest | null {
  const office = words(rawOffice);
  if (office === '' || looksPersonal(office)) return null;
  const lower = office.toLowerCase();

  // Check county-scoped generic pattern first (Bexar, Brazoria, Gregg, Midland, Tom Green).
  if (target.genericOfficeRe !== undefined) {
    const gm = target.genericOfficeRe.exec(office);
    if (gm?.[1] !== undefined) {
      const placeNum = gm[1];
      if (placeNum === '1' || placeNum === '2' || placeNum === '3') {
        const seat = `Place ${placeNum}` as const;
        return { contestKey: seat, seat, seatsToFill: 1 };
      }
    }
  }

  // Otherwise require an explicit Appraisal District or CAD cue.
  const hasExplicitCue =
    /\bappraisal\s+district\b/iu.test(lower) || /\b(?:cad|hcad|mcad)\b/iu.test(lower);
  if (!hasExplicitCue) return null;

  // Reject cross-county CAD acronyms (e.g., HCAD inside Fort Bend County).
  const targetLower = target.county.toLowerCase();
  for (const [acronym, ownerCounty] of Object.entries(CAD_ACRONYM_COUNTY)) {
    if (new RegExp(`\\b${acronym}\\b`, 'iu').test(lower) && ownerCounty !== targetLower) {
      return null;
    }
  }

  // If the title names a specific county before "County/Central Appraisal District" or "CAD",
  // require it to match `target.county`.
  const countyBeforeCad =
    /(?:^|\b)([a-z]+(?:\s+[a-z]+)?)\s+(?:county\s+|central\s+)?(?:appraisal\s+district|cad)\b/iu.exec(
      lower,
    );
  if (countyBeforeCad?.[1] !== undefined) {
    const mentioned = countyBeforeCad[1]
      .replace(
        /^(?:board\s+of\s+directors,?\s*|director,?\s*|for\s+)?(?:place\s+[1-3],?\s*)?/iu,
        '',
      )
      .replace(/\s+(?:central|county)$/iu, '')
      .trim();
    if (
      mentioned !== '' &&
      !/^(?:place\s+[1-3]|position\s+[1-3]|at[\s-]*large|board\s+of\s+directors?|directors?|district|central|county)$/iu.test(
        mentioned,
      ) &&
      mentioned !== targetLower
    ) {
      return null;
    }
  }

  if (target.contestMode === 'at_large_3') {
    if (/\b(?:board\s+of\s+directors?|directors?)\b/iu.test(lower)) {
      return { contestKey: 'at_large_3', seat: null, seatsToFill: 3 };
    }
    return null;
  }

  const placeMatch = /\b(?:place|position)\s+([1-3])\b/iu.exec(office);
  if (placeMatch?.[1] === undefined) return null;
  const n = placeMatch[1];
  if (n !== '1' && n !== '2' && n !== '3') return null;
  const seat = `Place ${n}` as const;
  return { contestKey: seat, seat, seatsToFill: 1 };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one Texas county's November 3, 2026 OpenElections precinct CSV into `DirectoryRow`
 * records for the county's elected appraisal district directors (`termStart: '2027-01-01'`).
 */
export function parseTxAppraisalOpenElectionsCsv(
  target: TxAppraisalOpenElectionsCounty,
  csvText: string,
  day: string,
  sourceUrl: string,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skipped: number;
} {
  if (!ISO_DAY_RE.test(day)) return { rows: [], droppedContact: 0, skipped: 0 };
  const cleaned = csvText.replace(/^\uFEFF/u, '');
  if (cleaned.trim() === '') return { rows: [], droppedContact: 0, skipped: 0 };

  let records: Record<string, string>[];
  try {
    records = parseCsv(cleaned, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    });
  } catch {
    return { rows: [], droppedContact: 0, skipped: 0 };
  }

  type CandAgg = { displayName: string; votes: number };
  type ContestAgg = {
    readonly seat: 'Place 1' | 'Place 2' | 'Place 3' | null;
    readonly seatsToFill: 1 | 3;
    readonly rawOffice: string;
    readonly candidates: Map<string, CandAgg>;
  };

  const contests = new Map<string, ContestAgg>();
  let skipped = 0;

  for (const record of records) {
    const rawOffice = getCol(record, ['office', 'contest', 'race']);
    const matched = matchTxAppraisalContest(rawOffice, target);
    if (matched === null) continue;

    const rawCandidate = getCol(record, ['candidate', 'candidate_name', 'choice']);
    if (rawCandidate === '' || looksPersonal(rawCandidate)) {
      skipped += 1;
      continue;
    }
    const loweredCand = rawCandidate.toLowerCase();
    if (NON_CANDIDATE_LABELS.has(loweredCand) || WRITE_IN_RE.test(rawCandidate)) {
      continue;
    }

    const parsedHolder = holderName(rawCandidate);
    if (parsedHolder === null || hasUnsafeComma(rawCandidate, parsedHolder)) {
      skipped += 1;
      continue;
    }

    const votes = rowVotes(record);
    let agg = contests.get(matched.contestKey);
    if (agg === undefined) {
      agg = {
        seat: matched.seat,
        seatsToFill: matched.seatsToFill,
        rawOffice,
        candidates: new Map(),
      };
      contests.set(matched.contestKey, agg);
    }

    const candKey =
      nameKey(parsedHolder.first, parsedHolder.last) ?? parsedHolder.full.toLowerCase();
    const existing = agg.candidates.get(candKey);
    if (existing !== undefined) {
      existing.votes += votes;
    } else {
      agg.candidates.set(candKey, { displayName: parsedHolder.full, votes });
    }
  }

  const unit: DirectoryUnit = {
    state: 'TX',
    name: `${target.county} County`,
    kind: 'county',
    county: target.county,
  };

  const candidatesOut: DirectoryRow[] = [];
  for (const contest of contests.values()) {
    const sorted = [...contest.candidates.values()].sort(
      (a, b) => b.votes - a.votes || byteOrder(a.displayName, b.displayName),
    );
    const k = contest.seatsToFill;
    if (sorted.length === 0) continue;

    // Strict tie check at the winning cutoff (1st vs 2nd for single-seat; 3rd vs 4th for 3-seat).
    const cutoff = sorted[k - 1];
    const nextAfterCutoff = sorted[k];
    if (cutoff === undefined) {
      skipped += sorted.length;
      continue;
    }
    if (cutoff.votes <= 0) {
      skipped += sorted.length;
      continue;
    }
    if (nextAfterCutoff !== undefined && nextAfterCutoff.votes === cutoff.votes) {
      skipped += k;
      continue;
    }

    const winners = sorted.slice(0, k);
    for (const winner of winners) {
      const holder = holderName(winner.displayName);
      if (holder === null) {
        skipped += 1;
        continue;
      }
      candidatesOut.push(
        directoryRow({
          directory: TX_APPRAISAL_OPENELECTIONS.key,
          unit,
          officeTitle: 'Appraisal District Board of Directors',
          bodyName: `${target.county} County Appraisal District Board of Directors`,
          seat: contest.seat,
          holder,
          selection: 'elected',
          // Tex. Tax Code § 6.0301(e): elected directors take office Jan 1 of odd years;
          // terms are staggered by lot after taking office, so never set one uniform termEnd.
          termStart: TX_APPRAISAL_2026_TERM_START,
          termEnd: null,
          asOf: ELECTION_DATE,
          sourceUrl,
          quote: `${contest.rawOffice} | ${holder.full} (${String(winner.votes)} votes)`,
          readOn: day,
        }),
      );
    }
  }

  candidatesOut.sort(
    (a, b) =>
      (a.seat ?? a.holder.full).localeCompare(b.seat ?? b.holder.full) ||
      a.holder.full.localeCompare(b.holder.full),
  );
  const { rows, droppedContact } = cleanRows(candidatesOut);
  return { rows, droppedContact, skipped };
}

/** Resolves the current 40-hex HEAD commit SHA of `openelections/openelections-data-tx`. */
async function resolvePinnedTxHeadSha(ctx: RunContext): Promise<string | null> {
  const fetched = await fetchBody(ctx, GITHUB_API_HEAD, {
    class: 'api',
    state: 'TX',
    maxBytes: 256_000,
    headers: { accept: 'application/vnd.github+json' },
  });
  if (fetched.kind !== 'ok') return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(fetched.bytes).toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const sha = (parsed as Record<string, unknown>)['sha'];
    return typeof sha === 'string' && COMMIT_SHA_RE.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

/**
 * Reads November 3, 2026 Texas county appraisal district election winners across the 16
 * OpenElections county precinct CSVs at a pinned 40-hex commit SHA.
 */
export async function readTxAppraisalOpenElections(
  ctx: RunContext,
  opts?: {
    readonly commitSha?: string;
    readonly counties?: readonly TxAppraisalOpenElectionsCounty[];
  },
): Promise<DirectoryRead> {
  const directory = TX_APPRAISAL_OPENELECTIONS.key;
  const commitSha =
    opts?.commitSha !== undefined
      ? COMMIT_SHA_RE.test(opts.commitSha)
        ? opts.commitSha
        : null
      : await resolvePinnedTxHeadSha(ctx);
  if (commitSha === null) {
    return readFailure(directory, { url: GITHUB_API_HEAD, reason: 'unpinned_commit_sha' });
  }

  const targets = opts?.counties ?? TX_APPRAISAL_OPENELECTIONS_COUNTIES;
  const allRows: DirectoryRow[] = [];
  const failed: { url: string; reason: string }[] = [];
  const refused: { url: string; reason: string }[] = [];
  let pagesRead = 0;
  let droppedContact = 0;
  let skipped = 0;

  for (const target of targets) {
    const url = pinnedTxCountyCsvUrl(commitSha, target.slug);
    if (url === null) continue;
    const fetched = await fetchBody(ctx, url, {
      class: 'dataset',
      state: 'TX',
      maxBytes: MAX_CSV_BYTES,
    });
    if (fetched.kind !== 'ok') {
      const fail = failureOf(url, fetched);
      if (fetched.kind === 'disallowed') {
        refused.push(fail);
      } else {
        failed.push(fail);
      }
      continue;
    }
    pagesRead += 1;
    const csvText = Buffer.from(fetched.bytes).toString('utf8');
    const parsed = parseTxAppraisalOpenElectionsCsv(target, csvText, ctx.today, url);
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    skipped += parsed.skipped;
  }

  if (pagesRead === 0 && failed.length > 0) {
    return readFailure(
      directory,
      failed[0] ?? { url: TX_APPRAISAL_OPENELECTIONS.url, reason: 'no_files' },
    );
  }

  allRows.sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.seat ?? a.holder.full).localeCompare(b.seat ?? b.holder.full),
  );

  return {
    kind: 'ok',
    directory,
    rows: allRows,
    counts: countsOf(allRows, pagesRead, droppedContact, skipped),
    refused,
    failed,
    unreadLines: [],
  };
}
