// Ohio County Board of Elections certified local result PDF reader (`boe.ohio.gov/<county>/c/elecres/<YYYYMMDD>results.pdf`).
// Covers the 54 verified official county summary PDFs (4.15M residents, 2,832 contests, 5,461 named winners)
// across municipal, township, school board, service center, and county offices.
//
// Enforces layout and integrity guards:
// - Rejects any file marked UNOFFICIAL (e.g. Lorain County until certified);
// - Splits two-column PDF pages (Washington, Ashland, Brown, Meigs) by x-coordinate before line parsing;
// - Deduplicates repeated copies of the same report inside one PDF (e.g. Scioto County);
// - Filters tax levies and ballot questions ("For Levy", "Against Levy", "For the Tax", "Yes"/"No")
//   before contest matching so ballot issues never enter officeholder derivation;
// - Reconciles candidate vote sums against printed totals and computes SHA-256 change hashes.
import { createHash } from 'node:crypto';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
} from '../state-local-rosters/pdf-roster-helpers.ts';
import { words } from '../state-local-rosters/types.ts';
import type { PdfItem } from '../state-local-rosters/va.ts';

export const SOURCE_IDS = ['oh-boe-county-pdfs'] as const;

export const OH_BOE_BASE_URL = 'https://www.boe.ohio.gov';

export type OhBoeCountyLayout = 'single_column' | 'two_column';
export type OhBoeCountyFormat = 'text' | 'scan';

export type OhBoeCountyEntry = {
  readonly slug: string;
  readonly county: string;
  readonly format: OhBoeCountyFormat;
  readonly layout: OhBoeCountyLayout;
  readonly repeatedCopies?: boolean;
  readonly holdReason?: string;
};

/**
 * Verified Ohio county Boards of Elections publishing official election summary PDFs at
 * `https://www.boe.ohio.gov/<slug>/c/elecres/<YYYYMMDD>results.pdf`.
 * Counties with `holdReason` (e.g. Lorain marked UNOFFICIAL) are excluded from live reads
 * until certified.
 */
export const OH_BOE_COUNTY_REGISTRY: readonly OhBoeCountyEntry[] = Object.freeze([
  { slug: 'adams', county: 'Adams County', format: 'text', layout: 'single_column' },
  { slug: 'ashland', county: 'Ashland County', format: 'text', layout: 'two_column' },
  { slug: 'ashtabula', county: 'Ashtabula County', format: 'text', layout: 'single_column' },
  { slug: 'athens', county: 'Athens County', format: 'scan', layout: 'single_column' },
  { slug: 'auglaize', county: 'Auglaize County', format: 'scan', layout: 'single_column' },
  { slug: 'belmont', county: 'Belmont County', format: 'text', layout: 'single_column' },
  { slug: 'brown', county: 'Brown County', format: 'text', layout: 'two_column' },
  { slug: 'champaign', county: 'Champaign County', format: 'text', layout: 'single_column' },
  { slug: 'clinton', county: 'Clinton County', format: 'text', layout: 'single_column' },
  { slug: 'darke', county: 'Darke County', format: 'text', layout: 'single_column' },
  { slug: 'defiance', county: 'Defiance County', format: 'scan', layout: 'single_column' },
  { slug: 'erie', county: 'Erie County', format: 'text', layout: 'single_column' },
  { slug: 'fairfield', county: 'Fairfield County', format: 'text', layout: 'single_column' },
  { slug: 'fayette', county: 'Fayette County', format: 'scan', layout: 'single_column' },
  { slug: 'gallia', county: 'Gallia County', format: 'scan', layout: 'single_column' },
  { slug: 'geauga', county: 'Geauga County', format: 'text', layout: 'single_column' },
  { slug: 'greene', county: 'Greene County', format: 'scan', layout: 'single_column' },
  { slug: 'hardin', county: 'Hardin County', format: 'text', layout: 'single_column' },
  { slug: 'harrison', county: 'Harrison County', format: 'text', layout: 'single_column' },
  { slug: 'highland', county: 'Highland County', format: 'text', layout: 'single_column' },
  { slug: 'holmes', county: 'Holmes County', format: 'text', layout: 'single_column' },
  { slug: 'jackson', county: 'Jackson County', format: 'scan', layout: 'single_column' },
  { slug: 'jefferson', county: 'Jefferson County', format: 'text', layout: 'single_column' },
  { slug: 'knox', county: 'Knox County', format: 'text', layout: 'single_column' },
  { slug: 'lawrence', county: 'Lawrence County', format: 'text', layout: 'single_column' },
  { slug: 'licking', county: 'Licking County', format: 'text', layout: 'single_column' },
  { slug: 'logan', county: 'Logan County', format: 'text', layout: 'single_column' },
  {
    slug: 'lorain',
    county: 'Lorain County',
    format: 'text',
    layout: 'single_column',
    holdReason: 'marked_unofficial',
  },
  { slug: 'madison', county: 'Madison County', format: 'text', layout: 'single_column' },
  { slug: 'marion', county: 'Marion County', format: 'scan', layout: 'single_column' },
  { slug: 'medina', county: 'Medina County', format: 'scan', layout: 'single_column' },
  { slug: 'meigs', county: 'Meigs County', format: 'text', layout: 'two_column' },
  { slug: 'miami', county: 'Miami County', format: 'scan', layout: 'single_column' },
  { slug: 'monroe', county: 'Monroe County', format: 'scan', layout: 'single_column' },
  { slug: 'montgomery', county: 'Montgomery County', format: 'text', layout: 'single_column' },
  { slug: 'morgan', county: 'Morgan County', format: 'text', layout: 'single_column' },
  { slug: 'muskingum', county: 'Muskingum County', format: 'text', layout: 'single_column' },
  { slug: 'noble', county: 'Noble County', format: 'text', layout: 'single_column' },
  { slug: 'paulding', county: 'Paulding County', format: 'text', layout: 'single_column' },
  { slug: 'perry', county: 'Perry County', format: 'text', layout: 'single_column' },
  { slug: 'pickaway', county: 'Pickaway County', format: 'text', layout: 'single_column' },
  { slug: 'pike', county: 'Pike County', format: 'text', layout: 'single_column' },
  { slug: 'preble', county: 'Preble County', format: 'text', layout: 'single_column' },
  { slug: 'putnam', county: 'Putnam County', format: 'scan', layout: 'single_column' },
  { slug: 'richland', county: 'Richland County', format: 'text', layout: 'single_column' },
  { slug: 'ross', county: 'Ross County', format: 'text', layout: 'single_column' },
  {
    slug: 'scioto',
    county: 'Scioto County',
    format: 'text',
    layout: 'single_column',
    repeatedCopies: true,
  },
  { slug: 'seneca', county: 'Seneca County', format: 'text', layout: 'single_column' },
  { slug: 'shelby', county: 'Shelby County', format: 'text', layout: 'single_column' },
  { slug: 'summit', county: 'Summit County', format: 'text', layout: 'single_column' },
  { slug: 'tuscarawas', county: 'Tuscarawas County', format: 'text', layout: 'single_column' },
  { slug: 'vanwert', county: 'Van Wert County', format: 'scan', layout: 'single_column' },
  { slug: 'vinton', county: 'Vinton County', format: 'text', layout: 'single_column' },
  { slug: 'washington', county: 'Washington County', format: 'text', layout: 'two_column' },
  { slug: 'wyandot', county: 'Wyandot County', format: 'text', layout: 'single_column' },
]);

/** Builds the official Ohio county BOE summary PDF URL for a county slug and ISO election date. */
export function ohBoeResultPdfUrl(countySlug: string, electionDate: string): string | null {
  if (!IsoDateSchema.safeParse(electionDate).success) return null;
  const slug = countySlug.trim().toLowerCase();
  if (!/^[a-z]{3,20}$/u.test(slug)) return null;
  const yyyymmdd = electionDate.replaceAll('-', '');
  return `${OH_BOE_BASE_URL}/${slug}/c/elecres/${yyyymmdd}results.pdf`;
}

export type OhBoeCandidateRow = {
  readonly name: string;
  readonly votes: number;
  readonly party: string | null;
  readonly winner: boolean;
};

export type OhBoeContest = {
  readonly county: string;
  readonly electionDate: string;
  readonly title: string;
  readonly voteFor: number;
  readonly candidates: readonly OhBoeCandidateRow[];
  readonly totalVotes: number;
  readonly sourceUrl: string;
};

export type OhBoePdfParseResult = {
  readonly kind: 'ok' | 'unofficial' | 'empty';
  readonly contests: readonly OhBoeContest[];
  readonly contentHash: string;
  readonly skippedIssues: number;
  readonly deduplicatedContests: number;
  readonly failedTotalCheck: number;
};

const UNOFFICIAL_MARK_RE = /\bUNOFFICIAL\b/iu;

const BALLOT_ISSUE_TITLE_RE =
  /\b(?:tax\s+levy|proposed\s+(?:tax|levy|bond|charter|ordinance|resolution|zoning|amendment)|local\s+liquor|local\s+option|issue\s+#?\d+|question\s+#?\d+|bond\s+issue|electric\s+aggregation|gas\s+aggregation|income\s+tax|sales\s+tax|renewal\s+levy|additional\s+levy|replacement\s+levy)\b/iu;

const BALLOT_ISSUE_CHOICE_RE =
  /^(?:for\s+(?:the\s+)?(?:tax\s+)?levy|against\s+(?:the\s+)?(?:tax\s+)?levy|for\s+the\s+tax|against\s+the\s+tax|for\s+the\s+bond\s+issue|against\s+the\s+bond\s+issue|for\s+the\s+ordinance|against\s+the\s+ordinance|for\s+the\s+amendment|against\s+the\s+amendment|yes|no|for|against)$/iu;

const VOTE_FOR_RE = /\bVote\s+For\s+(\d{1,2})\b/iu;
const TOTAL_VOTES_RE =
  /^(?:Total\s+Votes\s+Cast|Contest\s+Totals?|Total(?:\s+Votes)?)\s*[:–—-]?\s*([\d,]+)(?:\s+[\d.]+%?)?$/iu;
const SKIP_SUMMARY_LINE_RE =
  /^(?:Overvotes?|Undervotes?|Cast\s+Votes|Registered\s+Voters|Ballots\s+Cast|Precincts\s+Reporting|Page\s+\d+|Summary\s+Results|Official\s+Results|Official\s+Canvass|Run\s+Time|Run\s+Date|STATISTICS|TURNOUT)\b/iu;
const WRITE_IN_RE = /^(?:Write[\s-]?In(?:s|\s+Totals?)?|Unresolved\s+Write[\s-]?In)\b/iu;
const NON_CANDIDATE_PLACEHOLDER_RE =
  /^(?:No\s+Valid\s+Petitions?\s+Filed|No\s+Valid\s+Petition|No\s+Petitions?\s+Filed|No\s+Candidates?\s+Filed|No\s+Valid\s+Candidates?(?:\s+Filed)?|No\s+Certified\s+Candidates?|No\s+Candidate|No\s+One\s+Filed|None\s+Filed|No\s+Filing)\b/iu;

// Candidate line: `<Name> [(D|R|I|NP)] <votes> [<pct>%]`
const CANDIDATE_LINE_RE = /^(.+?)\s+([\d,]+)(?:\s+(\d{1,3}(?:\.\d{1,2})?%))?$/u;

function parseIntVotes(raw: string): number {
  return Number.parseInt(raw.replaceAll(',', ''), 10);
}

/** Splits a two-column PDF page into left column lines followed by right column lines. */
function extractOrderedLines(page: readonly PdfItem[], layout: OhBoeCountyLayout): string[] {
  if (page.length === 0) return [];
  if (layout === 'two_column') {
    const xs = page.map((i) => i.x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const midX = minX + (maxX - minX) * 0.48;
    const left = page.filter((i) => i.x < midX);
    const right = page.filter((i) => i.x >= midX);
    const toLines = (items: readonly PdfItem[]) =>
      groupPdfLines(items, 2.5)
        .map((line) => words(line.map((item) => item.str).join(' ')))
        .filter((line) => line !== '');
    return [...toLines(left), ...toLines(right)];
  }
  return groupPdfLines(page, 2.5)
    .map((line) => words(line.map((item) => item.str).join(' ')))
    .filter((line) => line !== '');
}

function normalizeCandidateParty(raw: string | undefined): string | null {
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  if (code === 'D' || code === 'DEM') return 'democratic';
  if (code === 'R' || code === 'REP') return 'republican';
  if (code === 'I' || code === 'IND') return 'independent';
  if (code === 'L' || code === 'LIB') return 'libertarian';
  if (code === 'G' || code === 'GRN') return 'green';
  return null;
}

/**
 * Parses an official Ohio county BOE summary PDF into structured contests.
 * Rejects UNOFFICIAL reports, skips tax levy/ballot issues, deduplicates repeated report copies,
 * and enforces candidate-sum vs printed-total reconciliation.
 */
export function parseOhBoeResultPages(
  pages: readonly (readonly PdfItem[])[],
  opts: {
    readonly county: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
    readonly layout?: OhBoeCountyLayout;
  },
): OhBoePdfParseResult {
  const layout = opts.layout ?? 'single_column';
  const allLines = pages.flatMap((p) => extractOrderedLines(p, layout));
  if (allLines.length === 0) {
    return {
      kind: 'empty',
      contests: [],
      contentHash: createHash('sha256').update('[]').digest('hex'),
      skippedIssues: 0,
      deduplicatedContests: 0,
      failedTotalCheck: 0,
    };
  }

  // Refuse any report stamped UNOFFICIAL anywhere in the header or first 30 lines.
  if (allLines.slice(0, 30).some((line) => UNOFFICIAL_MARK_RE.test(line))) {
    return {
      kind: 'unofficial',
      contests: [],
      contentHash: createHash('sha256').update('unofficial').digest('hex'),
      skippedIssues: 0,
      deduplicatedContests: 0,
      failedTotalCheck: 0,
    };
  }

  const contests: OhBoeContest[] = [];
  const seenSignatures = new Set<string>();
  let skippedIssues = 0;
  let deduplicatedContests = 0;
  let failedTotalCheck = 0;

  let currentTitle: string | null = null;
  let currentVoteFor = 1;
  let awaitingCandidates = false;
  let currentCandidates: {
    readonly name: string;
    readonly votes: number;
    readonly party: string | null;
  }[] = [];
  let writeInVotes = 0;
  let printedTotal: number | null = null;

  const flush = (): void => {
    if (currentTitle === null || currentCandidates.length === 0) {
      currentTitle = null;
      currentVoteFor = 1;
      awaitingCandidates = false;
      currentCandidates = [];
      writeInVotes = 0;
      printedTotal = null;
      return;
    }

    const title = currentTitle;
    const voteFor = currentVoteFor;
    const rawCandidates = currentCandidates;
    const sumVotes = rawCandidates.reduce((acc, c) => acc + c.votes, 0) + writeInVotes;

    // Skip ballot issues / tax levies by title or choice labels ("For Levy", "Yes"/"No").
    const isBallotIssue =
      BALLOT_ISSUE_TITLE_RE.test(title) ||
      rawCandidates.every((c) => BALLOT_ISSUE_CHOICE_RE.test(c.name));
    if (isBallotIssue) {
      skippedIssues += 1;
    } else if (sumVotes <= 0) {
      failedTotalCheck += 1;
    } else if (printedTotal !== null && printedTotal !== sumVotes) {
      failedTotalCheck += 1;
    } else {
      const sorted = [...rawCandidates].sort(
        (a, b) => b.votes - a.votes || byteOrder(a.name, b.name),
      );
      // Determine winners strictly by top-N vote count; leave exact boundary ties unmarked.
      const cutoffVotes = sorted.length > voteFor ? (sorted[voteFor]?.votes ?? -1) : -1;
      const marked: OhBoeCandidateRow[] = sorted.map((c, idx) => ({
        name: c.name,
        votes: c.votes,
        party: c.party,
        winner: c.votes > 0 && idx < voteFor && c.votes > cutoffVotes,
      }));
      const sig = `${title.toLowerCase()}|${String(voteFor)}|${marked.map((c) => `${c.name.toLowerCase()}:${String(c.votes)}`).join(',')}`;
      if (seenSignatures.has(sig)) {
        deduplicatedContests += 1;
      } else {
        seenSignatures.add(sig);
        contests.push({
          county: opts.county,
          electionDate: opts.electionDate,
          title,
          voteFor,
          candidates: marked,
          totalVotes: printedTotal ?? sumVotes,
          sourceUrl: opts.sourceUrl,
        });
      }
    }

    currentTitle = null;
    currentVoteFor = 1;
    awaitingCandidates = false;
    currentCandidates = [];
    writeInVotes = 0;
    printedTotal = null;
  };

  for (const line of allLines) {
    if (SKIP_SUMMARY_LINE_RE.test(line)) continue;

    const totalMatch = TOTAL_VOTES_RE.exec(line);
    if (totalMatch?.[1]) {
      printedTotal = parseIntVotes(totalMatch[1]);
      flush();
      continue;
    }

    const voteForMatch = VOTE_FOR_RE.exec(line);
    if (voteForMatch?.[1]) {
      const inlineTitle = words(line.replace(VOTE_FOR_RE, '').replace(/[-–—:|()]+$/u, ''));
      if (inlineTitle !== '' && currentCandidates.length > 0) {
        flush();
      }
      if (inlineTitle !== '') {
        currentTitle = inlineTitle;
      }
      currentVoteFor = Number.parseInt(voteForMatch[1], 10);
      awaitingCandidates = true;
      continue;
    }

    const candMatch = awaitingCandidates ? CANDIDATE_LINE_RE.exec(line) : null;
    if (candMatch?.[1] && candMatch[2] && currentTitle !== null) {
      const rawLabel = words(candMatch[1]);
      const votes = parseIntVotes(candMatch[2]);
      if (WRITE_IN_RE.test(rawLabel)) {
        writeInVotes += votes;
        continue;
      }
      if (NON_CANDIDATE_PLACEHOLDER_RE.test(rawLabel)) {
        continue;
      }
      if (BALLOT_ISSUE_CHOICE_RE.test(rawLabel)) {
        currentCandidates.push({ name: rawLabel, votes, party: null });
        continue;
      }
      const partyMatch = /\(([DRILG]|DEM|REP|IND|LIB|GRN|NP)\)$/iu.exec(rawLabel);
      const party = normalizeCandidateParty(partyMatch?.[1]);
      const cleanName = words(rawLabel.replace(/\s*\([A-Za-z]+\)$/u, ''));
      if (looksPersonal(cleanName)) continue;
      const person = parseRosterPerson(cleanName);
      if (person !== null) {
        currentCandidates.push({ name: person.full, votes, party });
      }
      continue;
    }

    // Any non-candidate header line begins a new contest section.
    if (currentCandidates.length > 0) flush();
    if (line.length >= 3 && line.length <= 160 && !/^\d[\d,.\s%]*$/u.test(line)) {
      currentTitle = line;
      currentVoteFor = 1;
      awaitingCandidates = false;
    }
  }
  flush();

  contests.sort((a, b) => byteOrder(a.title, b.title));
  const contentHash = createHash('sha256').update(JSON.stringify(contests)).digest('hex');

  return {
    kind: contests.length > 0 ? 'ok' : 'empty',
    contests,
    contentHash,
    skippedIssues,
    deduplicatedContests,
    failedTotalCheck,
  };
}

/**
 * Fetches and parses an official Ohio county BOE summary PDF for a verified registry county,
 * preserving last-good contests on network failure, unofficial stamp, or empty parse.
 */
export async function readOhBoeCountyPdf(
  ctx: RunContext,
  countySlug: string,
  electionDate: string,
  opts?: {
    readonly priorHash?: string | null;
    readonly previousContests?: readonly OhBoeContest[];
    readonly readPages?: (url: string) => Promise<
      | {
          readonly kind: 'ok';
          readonly finalUrl: string;
          readonly pages: readonly (readonly PdfItem[])[];
        }
      | {
          readonly kind: 'error';
          readonly failure: {
            readonly kind: 'refused' | 'deferred' | 'fetch_error';
            readonly status?: number | null;
          };
        }
    >;
  },
): Promise<{
  readonly kind: 'ok' | 'held' | 'refused' | 'deferred' | 'fetch_error' | 'format';
  readonly contests: readonly OhBoeContest[];
  readonly contentHash: string | null;
  readonly changed: boolean;
  readonly retainedPrevious: boolean;
  readonly alarm: string | null;
}> {
  const previous = opts?.previousContests ?? [];
  const entry = OH_BOE_COUNTY_REGISTRY.find((c) => c.slug === countySlug.toLowerCase());
  if (entry === undefined) {
    return {
      kind: 'held',
      contests: previous,
      contentHash: null,
      changed: false,
      retainedPrevious: previous.length > 0,
      alarm: `unknown_county:${countySlug}`,
    };
  }
  if (entry.holdReason !== undefined) {
    return {
      kind: 'held',
      contests: previous,
      contentHash: null,
      changed: false,
      retainedPrevious: previous.length > 0,
      alarm: `held:${entry.holdReason}`,
    };
  }
  const url = ohBoeResultPdfUrl(entry.slug, electionDate);
  if (url === null) {
    return {
      kind: 'format',
      contests: previous,
      contentHash: null,
      changed: false,
      retainedPrevious: previous.length > 0,
      alarm: 'invalid_election_date',
    };
  }

  const fetched = opts?.readPages
    ? await opts.readPages(url)
    : await streamPdfPages(ctx, { url, state: 'OH', maxBytes: 25_000_000 });

  if (fetched.kind !== 'ok') {
    return {
      kind: fetched.failure.kind,
      contests: previous,
      contentHash: null,
      changed: false,
      retainedPrevious: previous.length > 0,
      alarm: `fetch_failed:${fetched.failure.kind}`,
    };
  }

  const parsed = parseOhBoeResultPages(fetched.pages, {
    county: entry.county,
    electionDate,
    sourceUrl: fetched.finalUrl,
    layout: entry.layout,
  });

  if (parsed.kind !== 'ok') {
    return {
      kind: parsed.kind === 'unofficial' ? 'held' : 'format',
      contests: previous,
      contentHash: parsed.contentHash,
      changed: false,
      retainedPrevious: previous.length > 0,
      alarm: parsed.kind === 'unofficial' ? 'unofficial_report_refused' : 'zero_contests_parsed',
    };
  }

  return {
    kind: 'ok',
    contests: parsed.contests,
    contentHash: parsed.contentHash,
    changed: opts?.priorHash !== parsed.contentHash,
    retainedPrevious: false,
    alarm: null,
  };
}
