// Tennessee local board, constable, and road commissioner results reader for counties whose
// August local election results are published directly by county election commissions or verified
// local newsrooms (Hickman County, Haywood County, and Carroll County special school districts).
//
// Safety rules:
//   - Only verified counties are registered (Hickman, Haywood, Carroll); unproven counties are not
//     guessed or claimed.
//   - Road commissioners are emitted ONLY when a county's election results explicitly print a road
//     commission / highway commissioner / road board contest, normalizing all title variants.
//   - Unofficial or partial precinct counts (e.g. 16 of 17 polling places in Carroll County) carry
//     explicit `officialStatus: 'unofficial'` metadata and are never promoted as certified official
//     holders until complete/official results arrive.
//   - Personal contact info (emails, phones, street addresses, PO boxes) is stripped in memory and
//     dropped by `cleanRows`.
//   - Last-good rows are preserved on fetch or parse failure.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['tn-local-boards'] as const;

export type TnLocalBoardCategory = 'school_board' | 'constable' | 'road_commissioner';
export type TnResultOfficialStatus = 'official' | 'unofficial';

export type TnLocalSourceSpec = {
  readonly id: string;
  readonly county: string;
  readonly url: string;
  readonly host: string;
  readonly officialStatus: TnResultOfficialStatus;
  readonly kind: 'precinct_text' | 'html_results';
};

/** Verified open-access Tennessee county result sources for school boards, constables, and road boards. */
export const TN_LOCAL_SOURCES: readonly TnLocalSourceSpec[] = Object.freeze([
  {
    id: 'tn-hickman-local',
    county: 'Hickman County',
    url: 'https://hickmancountytn.gov/images/uploads/portal_files/Precinct_Results-8-7-2026_09-22-51_AM.pdf',
    host: 'hickmancountytn.gov',
    officialStatus: 'official',
    kind: 'precinct_text',
  },
  {
    id: 'tn-haywood-local',
    county: 'Haywood County',
    url: 'https://haywoodvotes.com/wp-content/uploads/2026/08/Precinct-Results-8-7-2026-11-19-31-AM.pdf',
    host: 'haywoodvotes.com',
    officialStatus: 'official',
    kind: 'precinct_text',
  },
  {
    id: 'tn-carroll-local',
    county: 'Carroll County',
    url: 'https://carrollobserver.com/carroll-county-tn-election-results/',
    host: 'carrollobserver.com',
    officialStatus: 'unofficial',
    kind: 'html_results',
  },
]);

/** The five Carroll County special school districts covered by local election reporting. */
export const CARROLL_SPECIAL_SCHOOL_DISTRICTS: readonly string[] = Object.freeze([
  'Hollow Rock-Bruceton Special School District',
  'Huntingdon Special School District',
  'McKenzie Special School District',
  'South Carroll Special School District',
  'West Carroll Special School District',
]);

export const TN_LOCAL_BOARDS: DirectorySource = {
  key: 'tn-local-boards',
  state: 'TN',
  name: 'Tennessee County Local Election Results (School Boards, Constables, Road Commissioners)',
  publisher: 'Hickman County, Haywood County, and Carroll County election reporting',
  url: 'https://hickmancountytn.gov/images/uploads/portal_files/Precinct_Results-8-7-2026_09-22-51_AM.pdf',
  hosts: ['hickmancountytn.gov', 'haywoodvotes.com', 'carrollobserver.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'seat', 'holder', 'termStart', 'selection'],
  notes:
    'Extracts school board, constable, and road commissioner winners from verified Tennessee county August election reports. Emits road commissioners only where explicitly printed and flags incomplete unofficial counts.',
};

const MAX_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const ROAD_TITLE_RE =
  /\b(?:road\s+commission(?:er)?s?|highway\s+commission(?:er)?s?|road\s+board(?:\s+member)?s?|county\s+road\s+(?:superintendent|commissioner|board))\b/iu;
const CONSTABLE_TITLE_RE = /\bconstables?\b/iu;
const SCHOOL_TITLE_RE =
  /\b(?:school\s+board|board\s+of\s+education|special\s+school\s+district|ssd\b|school\s+district\s+board)\b/iu;

const WRITE_IN_OR_TOTAL_RE =
  /^(?:write[\s-]*ins?|total(?:\s+votes)?|overvotes?|undervotes?|cast\s+votes|ballots?\s+cast|registered\s+voters|turnout|none|blank)$/iu;

const VOTE_FOR_RE = /\bvote\s+for\s+(?:up\s+to\s+)?(\d+)\b/iu;
const SEAT_RE =
  /\b((?:district|dist\.?|zone|ward|position|pos\.?|seat)\s*#?\s*\d+[A-Za-z]?|at[\s-]*large)\b/iu;
const PRECINCT_PROGRESS_RE = /\b(\d+)\s+of\s+(\d+)\s+(?:precincts?|polling\s+places?)\b/iu;

/** Classifies a Tennessee local contest header into school board, constable, or road commissioner. */
export function classifyTnLocalOffice(rawHeading: string): TnLocalBoardCategory | null {
  const cleaned = words(rawHeading);
  if (cleaned === '') return null;
  if (ROAD_TITLE_RE.test(cleaned)) return 'road_commissioner';
  if (CONSTABLE_TITLE_RE.test(cleaned)) return 'constable';
  if (SCHOOL_TITLE_RE.test(cleaned)) return 'school_board';
  return null;
}

/** Resolves a Carroll County special school district name from a contest heading, if present. */
export function resolveCarrollSpecialSchoolDistrict(rawHeading: string): string | null {
  const lower = words(rawHeading).toLowerCase();
  if (lower.includes('hollow rock') || lower.includes('bruceton')) {
    return 'Hollow Rock-Bruceton Special School District';
  }
  if (lower.includes('huntingdon')) return 'Huntingdon Special School District';
  if (lower.includes('mckenzie')) return 'McKenzie Special School District';
  if (lower.includes('south carroll')) return 'South Carroll Special School District';
  if (lower.includes('west carroll')) return 'West Carroll Special School District';
  return null;
}

export type TnLocalCandidateTally = {
  readonly name: string;
  readonly votes: number;
};

export type TnLocalContestResult = {
  readonly county: string;
  readonly category: TnLocalBoardCategory;
  readonly rawHeading: string;
  readonly schoolDistrict: string | null;
  readonly seat: string | null;
  readonly magnitude: number;
  readonly officialStatus: TnResultOfficialStatus;
  readonly precinctsReported: number | null;
  readonly precinctsTotal: number | null;
  readonly candidates: readonly TnLocalCandidateTally[];
  readonly winners: readonly TnLocalCandidateTally[];
  readonly tieAtCutoff: boolean;
};

export type TnLocalParseResult = {
  readonly contests: readonly TnLocalContestResult[];
  readonly rows: readonly DirectoryRow[];
  readonly heldUnofficialRows: readonly DirectoryRow[];
  readonly strippedPiiCount: number;
  readonly unreadLines: readonly string[];
};

function normalizeSeatLabel(rawHeading: string): string | null {
  const match = SEAT_RE.exec(rawHeading);
  if (!match?.[1]) return null;
  const cleaned = words(match[1])
    .replace(/^dist\.?\s+/iu, 'District ')
    .replace(/^pos\.?\s+/iu, 'Position ')
    .replace(/^at[\s-]*large$/iu, 'At Large');
  return cleaned;
}

function canonicalTnOfficeTitle(category: TnLocalBoardCategory): string {
  switch (category) {
    case 'school_board':
      return 'Board of Education';
    case 'constable':
      return 'Constable';
    case 'road_commissioner':
      return 'Road Commissioner';
  }
}

function selectContestWinners(
  candidates: readonly TnLocalCandidateTally[],
  magnitude: number,
): { readonly winners: readonly TnLocalCandidateTally[]; readonly tieAtCutoff: boolean } {
  const eligible = candidates.filter((c) => c.votes > 0);
  if (eligible.length === 0 || magnitude < 1) {
    return { winners: [], tieAtCutoff: false };
  }
  const sorted = [...eligible].sort((a, b) => b.votes - a.votes);
  const cutoff = sorted[magnitude - 1];
  const next = sorted[magnitude];
  if (cutoff !== undefined && next !== undefined && cutoff.votes === next.votes) {
    // Keep only candidates strictly above the tied cutoff; never guess a tie winner.
    return {
      winners: sorted.filter((c) => c.votes > cutoff.votes),
      tieAtCutoff: true,
    };
  }
  return {
    winners: sorted.slice(0, magnitude),
    tieAtCutoff: false,
  };
}

/**
 * Parses Tennessee county precinct-results text (such as Hickman County or Haywood County
 * August precinct PDF text) or flattened HTML results (such as Carroll County special school
 * district reporting).
 *
 * - Normalizes Road Commission / Highway Commissioner / Road Board variants to `Road Commissioner`,
 *   creating rows ONLY when the county's result text explicitly prints that contest.
 * - Flags incomplete unofficial results (e.g. `16 of 17 polling places`) and holds them in
 *   `heldUnofficialRows` rather than emitting them as certified `rows`.
 * - Scrubs all personal contact info in memory before extraction.
 */
export function parseTnLocalResultsText(
  rawText: string,
  opts: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly officialStatus: TnResultOfficialStatus;
    readonly termStartDate?: string | null;
    readonly requireCompleteOfficial?: boolean;
  },
): TnLocalParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return {
      contests: [],
      rows: [],
      heldUnofficialRows: [],
      strippedPiiCount: 0,
      unreadLines: [],
    };
  }

  const { text: scrubbed, strippedCount } = scrubPiiText(rawText);
  const lines = scrubbed.split(/\r?\n/u).map((l) => words(l));

  let globalReported: number | null = null;
  let globalTotal: number | null = null;
  for (const line of lines) {
    const progress = PRECINCT_PROGRESS_RE.exec(line);
    if (progress?.[1] && progress[2]) {
      globalReported = Number(progress[1]);
      globalTotal = Number(progress[2]);
      break;
    }
  }

  const contests: TnLocalContestResult[] = [];
  const unreadLines: string[] = [];

  let active: {
    category: TnLocalBoardCategory;
    rawHeading: string;
    schoolDistrict: string | null;
    seat: string | null;
    magnitude: number;
    candidates: Map<string, number>;
  } | null = null;

  const flush = (): void => {
    if (active === null) return;
    const candidates: TnLocalCandidateTally[] = [...active.candidates.entries()].map(
      ([name, votes]) => ({ name, votes }),
    );
    const { winners, tieAtCutoff } = selectContestWinners(candidates, active.magnitude);
    contests.push({
      county: opts.county,
      category: active.category,
      rawHeading: active.rawHeading,
      schoolDistrict: active.schoolDistrict,
      seat: active.seat,
      magnitude: active.magnitude,
      officialStatus: opts.officialStatus,
      precinctsReported: globalReported,
      precinctsTotal: globalTotal,
      candidates,
      winners,
      tieAtCutoff,
    });
    active = null;
  };

  for (const line of lines) {
    if (line === '') continue;

    // Candidate vote line: "Jane Doe .... 1,245" or "Jane Doe   1245   54.2%" or "Jane Doe - 1,245"
    const voteLine =
      /^(?<name>[A-Za-z][A-Za-z .,'’()-]{2,80}?)(?:\s*\.{2,}\s*|\s*[-–—|:]\s*|\s+)(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u.exec(
        line,
      );

    const headingCategory = !voteLine ? classifyTnLocalOffice(line) : null;
    if (headingCategory !== null) {
      flush();
      const magMatch = VOTE_FOR_RE.exec(line);
      const carrollSsd =
        headingCategory === 'school_board' && /carroll/iu.test(opts.county)
          ? resolveCarrollSpecialSchoolDistrict(line)
          : null;
      const defaultSchool =
        headingCategory === 'school_board'
          ? (carrollSsd ?? `${opts.county} School District`)
          : null;
      active = {
        category: headingCategory,
        rawHeading: line,
        schoolDistrict: defaultSchool,
        seat: normalizeSeatLabel(line),
        magnitude: magMatch?.[1] ? Math.max(1, Number(magMatch[1])) : 1,
        candidates: new Map(),
      };
      continue;
    }

    if (active !== null && VOTE_FOR_RE.test(line) && !voteLine) {
      const m = VOTE_FOR_RE.exec(line);
      if (m?.[1]) active.magnitude = Math.max(1, Number(m[1]));
      continue;
    }

    if (active === null) continue;

    // Stop collecting candidates if another non-target county/state contest heading begins.
    if (
      !voteLine &&
      /\b(?:county\s+mayor|county\s+commission|sheriff|trustee|register\s+of\s+deeds|circuit\s+court\s+clerk|county\s+clerk|assessor|governor|u\.s\.\s+house|state\s+senate|state\s+house)\b/iu.test(
        line,
      )
    ) {
      flush();
      continue;
    }

    if (voteLine?.groups?.['name'] && voteLine.groups['votes']) {
      const rawName = words(voteLine.groups['name'])
        .replace(/\((?:R|D|I|Ind\.?|Rep\.?|Dem\.?|NP)\)\s*$/iu, '')
        .replace(/\s*\(I\)\s*$/iu, '')
        .trim();
      if (WRITE_IN_OR_TOTAL_RE.test(rawName)) continue;
      if (containsPii(rawName) || looksPersonal(rawName)) {
        unreadLines.push('pii_candidate_dropped');
        continue;
      }
      const parsed = holderName(rawName);
      if (parsed === null || parsed.first === null || parsed.last === null) {
        unreadLines.push(rawName);
        continue;
      }
      const votes = Number(voteLine.groups['votes'].replace(/,/gu, ''));
      if (!Number.isInteger(votes) || votes < 0) continue;
      active.candidates.set(parsed.full, (active.candidates.get(parsed.full) ?? 0) + votes);
    }
  }
  flush();

  const isIncomplete =
    globalReported !== null && globalTotal !== null && globalReported < globalTotal;
  const requireCompleteOfficial = opts.requireCompleteOfficial ?? true;
  const shouldHoldUnofficial =
    requireCompleteOfficial && (opts.officialStatus === 'unofficial' || isIncomplete);

  const builtRows: DirectoryRow[] = [];
  for (const contest of contests) {
    const officeTitle = canonicalTnOfficeTitle(contest.category);
    const isSchool = contest.category === 'school_board';
    const unitKind: DirectoryUnitKind = isSchool ? 'school_district' : 'county';
    const unitName = isSchool
      ? (contest.schoolDistrict ?? `${contest.county} School District`)
      : contest.county;
    const unitCounty = isSchool ? contest.county : null;

    for (const winner of contest.winners) {
      const holder = holderName(winner.name);
      if (!holder) continue;
      const statusTag =
        contest.officialStatus === 'unofficial'
          ? isIncomplete
            ? `Unofficial (${String(globalReported)}/${String(globalTotal)} polling places)`
            : 'Unofficial'
          : 'Official';
      const quote = `${unitName} | ${officeTitle}${contest.seat ? ` (${contest.seat})` : ''} | ${holder.full} | ${String(winner.votes)} votes | ${statusTag}`;
      builtRows.push(
        directoryRow({
          directory: TN_LOCAL_BOARDS.key,
          unit: { state: 'TN', name: unitName, kind: unitKind, county: unitCounty },
          officeTitle,
          seat: contest.seat,
          holder,
          termStart: opts.termStartDate ?? null,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote,
          readOn: opts.readOn,
        }),
      );
    }
  }

  const { rows: clean, droppedContact } = cleanRows(builtRows);
  return {
    contests,
    rows: shouldHoldUnofficial ? [] : clean,
    heldUnofficialRows: shouldHoldUnofficial ? clean : [],
    strippedPiiCount: strippedCount + droppedContact,
    unreadLines: withoutContact(unreadLines),
  };
}

/** Extracts text lines from a Tennessee local news HTML election results page (e.g. Carroll Observer). */
export function parseTnLocalResultsHtml(
  html: string,
  opts: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly officialStatus: TnResultOfficialStatus;
    readonly termStartDate?: string | null;
    readonly requireCompleteOfficial?: boolean;
  },
): TnLocalParseResult {
  const $ = load(html);
  $('script, style, nav, footer').remove();
  const lines: string[] = [];
  $('h1, h2, h3, h4, h5, p, li, tr').each((_, el) => {
    if (el.tagName === 'tr') {
      const cells = $(el)
        .children('th, td')
        .toArray()
        .map((cell) => words($(cell).text()))
        .filter((t) => t !== '');
      if (cells.length > 0) lines.push(cells.join('  '));
      return;
    }
    const text = words($(el).text());
    if (text !== '') lines.push(text);
  });
  return parseTnLocalResultsText(lines.join('\n'), opts);
}

/** Maps a Tennessee local-boards row to its exact canonical template title for stage wiring. */
export function tnLocalBoardTitle(unitName: string, officeTitle: string): string | null {
  const unit = words(unitName);
  const office = words(officeTitle);
  if (unit === '' || office === '') return null;
  if (office === 'Road Commissioner' && unit.endsWith(' County')) {
    return `${unit} Road Commissioner`;
  }
  if (office === 'Constable' && unit.endsWith(' County')) {
    return `${unit} Constable`;
  }
  if (office === 'Board of Education') {
    return `${unit} Board of Education`;
  }
  return null;
}

/** Preserves last-good Tennessee local rows whenever a read fails or yields no certified rows. */
export function preserveLastGoodTnLocalRows(
  previousRows: readonly DirectoryRow[],
  latestRead: DirectoryRead,
): readonly DirectoryRow[] {
  if (latestRead.kind !== 'ok' || latestRead.rows.length === 0) {
    return previousRows;
  }
  return latestRead.rows;
}

/**
 * Reads one verified Tennessee county local-results source via `ctx.fetcher`.
 * Returns `DirectoryRead` with certified rows only; incomplete/unofficial reports do not overwrite
 * last-good rows when callers use `preserveLastGoodTnLocalRows`.
 */
export async function readTnLocalSource(
  ctx: RunContext,
  spec: TnLocalSourceSpec,
  opts?: { readonly termStartDate?: string | null },
): Promise<DirectoryRead> {
  const fetched = await fetchBody(ctx, spec.url, {
    class: 'adapter',
    state: 'TN',
    maxBytes: MAX_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(TN_LOCAL_BOARDS.key, fetched);

  const decoded = Buffer.from(fetched.bytes).toString('utf8');
  const parsed =
    spec.kind === 'html_results'
      ? parseTnLocalResultsHtml(decoded, {
          county: spec.county,
          sourceUrl: fetched.finalUrl,
          readOn: ctx.today,
          officialStatus: spec.officialStatus,
          termStartDate: opts?.termStartDate ?? '2026-09-01',
        })
      : parseTnLocalResultsText(decoded, {
          county: spec.county,
          sourceUrl: fetched.finalUrl,
          readOn: ctx.today,
          officialStatus: spec.officialStatus,
          termStartDate: opts?.termStartDate ?? '2026-09-01',
        });

  const { rows, droppedContact } = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: TN_LOCAL_BOARDS.key,
    rows,
    counts: countsOf(rows, 1, droppedContact + parsed.strippedPiiCount, parsed.unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unreadLines,
  };
}

/**
 * Reads verified Tennessee county local-results sources (`TN_LOCAL_SOURCES`), combining
 * certified official rows across counties while keeping unofficial sources out of seated
 * officeholder promotion.
 */
export async function readTnLocalBoards(
  ctx: RunContext,
  opts?: {
    readonly sources?: readonly TnLocalSourceSpec[];
    readonly termStartDate?: string | null;
  },
): Promise<DirectoryRead> {
  const sources = (opts?.sources ?? TN_LOCAL_SOURCES).filter(
    (spec) => spec.officialStatus === 'official',
  );
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const spec of sources) {
    const read = await readTnLocalSource(ctx, spec, {
      ...(opts?.termStartDate !== undefined ? { termStartDate: opts.termStartDate } : {}),
    });
    if (read.kind !== 'ok') {
      if (read.kind === 'refused') refused.push(spec.url);
      else failed.push(spec.url);
      continue;
    }
    documents += read.counts.documents;
    droppedContact += read.counts.droppedContact;
    allRows.push(...read.rows);
    refused.push(...read.refused);
    failed.push(...read.failed);
    unreadLines.push(...read.unreadLines);
  }

  if (documents === 0 && failed.length > 0 && refused.length === 0) {
    return readFailure(TN_LOCAL_BOARDS.key, {
      kind: 'fetch_error',
      url: sources[0]?.url ?? TN_LOCAL_BOARDS.url,
    });
  }

  const cleaned = cleanRows(allRows);
  const safeUnread = withoutContact(unreadLines);
  return {
    kind: 'ok',
    directory: TN_LOCAL_BOARDS.key,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedContact + cleaned.droppedContact,
      safeUnread.length,
    ),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
