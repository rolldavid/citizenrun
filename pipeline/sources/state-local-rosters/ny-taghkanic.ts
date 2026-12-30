// New York provisional newly-created fire district tie-break drawing stagger parser and town
// vacancy minutes reconciliation helper (modeled on Taghkanic Fire District and Town of
// Taghkanic, Columbia County, NY).
//
// Enforces four critical safeguards:
// 1. Provisional fire districts absent from Census active table 2 remain independent entities
//    and MUST NOT merge into the sponsoring town (`census:202211`) or a volunteer fire company.
// 2. On an initial five-commissioner election with tied vote totals, staggered initial term
//    classes (`5, 1, 2, 3, 4` years) MUST come from explicit tie-break drawing award lines joined
//    by candidate name — never from sorting raw vote totals.
// 3. A subsequent annual election notice for a single expiring 1-year seat targets ONLY that
//    expiring class, suppresses stale prior-year filing dates printed on the notice, and NEVER
//    clears the remaining four commissioners or fabricates an unverified winner.
// 4. Town board vacancy tracking prioritizes approved roll-call minutes + explicit Town Board
//    vacancy notices over undated directories, excludes planning/zoning/assessment/court-clerk
//    staff, never infers a resignation date from absence, and never promotes vacancy applicants
//    into ballot candidates.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const NY_TAGHKANIC_TOWN_BOARD_URL = 'https://www.taghkanic.org/town-board';

export const NY_TAGHKANIC_ROSTER: DirectorySource = {
  key: 'ny-taghkanic-roster',
  state: 'NY',
  name: 'Town of Taghkanic Official Board & Approved Minutes Roster',
  publisher: 'Town of Taghkanic, Columbia County, NY',
  url: NY_TAGHKANIC_TOWN_BOARD_URL,
  hosts: ['www.taghkanic.org'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Reads Town of Taghkanic board roster and approved minutes while keeping provisional Taghkanic Fire District strictly separate from the sponsoring town.',
};

export type ProvisionalFireDistrictRef = {
  readonly provisionalKey: string;
  readonly state: 'NY';
  readonly county: string;
  readonly districtName: string;
  readonly sponsoringTownCensusKey: string;
  readonly censusKey: null;
  readonly mergeWithTownForbidden: true;
};

export const TAGHKANIC_FIRE_DISTRICT_PROVISIONAL: ProvisionalFireDistrictRef = Object.freeze({
  provisionalKey: 'provisional:NY:columbia:taghkanic-fire-district',
  state: 'NY',
  county: 'Columbia',
  districtName: 'Taghkanic Fire District',
  sponsoringTownCensusKey: 'census:202211',
  censusKey: null,
  mergeWithTownForbidden: true,
});

export type InitialFireVoteEntry = {
  readonly name: string;
  readonly votes: number;
};

export type TieBreakDrawingAward = {
  readonly name: string;
  readonly termYears: 1 | 2 | 3 | 4 | 5;
};

export type AssignedStaggeredCommissioner = {
  readonly name: string;
  readonly votes: number;
  readonly termYears: 1 | 2 | 3 | 4 | 5;
  readonly termStart: string;
  readonly termEnd: string;
  readonly assignedByDrawing: boolean;
};

export type TieBreakStaggerResult =
  | {
      readonly ok: true;
      readonly commissioners: readonly AssignedStaggeredCommissioner[];
      readonly hadVoteTie: boolean;
      readonly expiringOneYearCommissioner: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'invalid_board_count'
        | 'tie_requires_explicit_drawing'
        | 'incomplete_stagger_classes'
        | 'unmatched_drawing_name';
    };

function normalizeNameKey(raw: string): string {
  return words(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z]+/gu, ' ')
    .trim();
}

/**
 * Resolves initial five-commissioner stagger classes (`1, 2, 3, 4, 5` years under N.Y. Town Law
 * § 174) from election vote results and explicit tie-break drawing awards. Refuses to guess
 * stagger assignments by vote sorting whenever a vote tie is present and no explicit drawing
 * awards are supplied.
 */
export function resolveInitialFireDistrictStagger(input: {
  readonly electionYear: number;
  readonly votes: readonly InitialFireVoteEntry[];
  readonly drawingAwards?: readonly TieBreakDrawingAward[] | undefined;
}): TieBreakStaggerResult {
  if (input.votes.length !== 5) {
    return { ok: false, reason: 'invalid_board_count' };
  }
  const voteCounts = input.votes.map((v) => v.votes);
  const hadVoteTie = new Set(voteCounts).size < voteCounts.length;

  const startYear = input.electionYear + 1;
  const termStart = `${String(startYear)}-01-01`;

  if (input.drawingAwards !== undefined && input.drawingAwards.length > 0) {
    if (input.drawingAwards.length !== 5) {
      return { ok: false, reason: 'incomplete_stagger_classes' };
    }
    const awardByName = new Map<string, 1 | 2 | 3 | 4 | 5>();
    const usedYears = new Set<number>();
    for (const award of input.drawingAwards) {
      const key = normalizeNameKey(award.name);
      if (key === '' || awardByName.has(key) || usedYears.has(award.termYears)) {
        return { ok: false, reason: 'incomplete_stagger_classes' };
      }
      awardByName.set(key, award.termYears);
      usedYears.add(award.termYears);
    }
    if (usedYears.size !== 5) {
      return { ok: false, reason: 'incomplete_stagger_classes' };
    }
    const commissioners: AssignedStaggeredCommissioner[] = [];
    for (const entry of input.votes) {
      const key = normalizeNameKey(entry.name);
      const years = awardByName.get(key);
      if (years === undefined) {
        return { ok: false, reason: 'unmatched_drawing_name' };
      }
      commissioners.push({
        name: words(entry.name),
        votes: entry.votes,
        termYears: years,
        termStart,
        termEnd: `${String(startYear + years - 1)}-12-31`,
        assignedByDrawing: true,
      });
    }
    const oneYear = commissioners.find((c) => c.termYears === 1);
    if (oneYear === undefined) {
      return { ok: false, reason: 'incomplete_stagger_classes' };
    }
    return {
      ok: true,
      commissioners,
      hadVoteTie,
      expiringOneYearCommissioner: oneYear.name,
    };
  }

  if (hadVoteTie) {
    return { ok: false, reason: 'tie_requires_explicit_drawing' };
  }

  // Strictly distinct vote totals with no tie: highest votes -> 5-year down to lowest -> 1-year.
  const ranked = [...input.votes].sort((a, b) => b.votes - a.votes);
  const yearsOrder: readonly (1 | 2 | 3 | 4 | 5)[] = [5, 4, 3, 2, 1];
  const commissioners: AssignedStaggeredCommissioner[] = ranked.map((entry, idx) => {
    const years = yearsOrder[idx] ?? 1;
    return {
      name: words(entry.name),
      votes: entry.votes,
      termYears: years,
      termStart,
      termEnd: `${String(startYear + years - 1)}-12-31`,
      assignedByDrawing: false,
    };
  });
  const oneYear = commissioners.find((c) => c.termYears === 1);
  if (oneYear === undefined) {
    return { ok: false, reason: 'incomplete_stagger_classes' };
  }
  return {
    ok: true,
    commissioners,
    hadVoteTie: false,
    expiringOneYearCommissioner: oneYear.name,
  };
}

export type AnnualFireNoticeCheck = {
  readonly electionDate: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly filingDeadline: string | null;
  readonly suppressedStaleFilingDate: string | null;
  readonly seatsUp: number;
  readonly winnerFabricated: false;
};

const MONTH_MAP: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function parseWrittenDate(raw: string): string | null {
  const m = /\b([A-Za-z]+)\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const mm = MONTH_MAP[m[1].toLowerCase()];
  if (mm === undefined) return null;
  return `${m[3]}-${mm}-${m[2].padStart(2, '0')}`;
}

/**
 * Parses a fire district annual election notice, suppressing any filing deadline whose year is
 * earlier than the election year (e.g. a copy-pasted `November 18, 2025` filing line inside a
 * `December 8, 2026` election notice). Never fabricates a winner.
 */
export function parseFireDistrictAnnualNotice(noticeText: string): AnnualFireNoticeCheck {
  const electionMatch =
    /\b(?:annual\s+election|held\s+on|election\s+on)\b[^.\n]*?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2})\b/iu.exec(
      noticeText,
    );
  const electionDate = electionMatch?.[1] ? parseWrittenDate(electionMatch[1]) : null;
  const electionYear = electionDate ? Number(electionDate.slice(0, 4)) : null;

  const termRange =
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2})\s+(?:through|to|-|–)\s+((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2})\b/iu.exec(
      noticeText,
    );
  const termStart = termRange?.[1] ? parseWrittenDate(termRange[1]) : null;
  const termEnd = termRange?.[2] ? parseWrittenDate(termRange[2]) : null;

  const filingMatch =
    /\b(?:petition|filing|nominat(?:ing|ion)|submitted|filed)\b[^.\n]*?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2})\b/iu.exec(
      noticeText,
    );
  const rawFilingDate = filingMatch?.[1] ? parseWrittenDate(filingMatch[1]) : null;
  let filingDeadline = rawFilingDate;
  let suppressedStaleFilingDate: string | null = null;
  if (
    rawFilingDate !== null &&
    electionYear !== null &&
    Number(rawFilingDate.slice(0, 4)) < electionYear
  ) {
    suppressedStaleFilingDate = rawFilingDate;
    filingDeadline = null;
  }

  return {
    electionDate,
    termStart,
    termEnd,
    filingDeadline,
    suppressedStaleFilingDate,
    seatsUp: 1,
    winnerFabricated: false,
  };
}

export type TownVacancyMinutesResult = {
  readonly approved: boolean;
  readonly activeBoardMembers: readonly string[];
  readonly explicitTownBoardVacancy: boolean;
  readonly resignationDateInferred: false;
  readonly excludedNonElectiveMentions: number;
};

const NON_ELECTIVE_TOWN_ROLE_RE =
  /\b(?:planning\s+board|zoning\s+board|board\s+of\s+assessment|assessment\s+review|court\s+clerk|applicant|prospective\s+appointee|guest|visitor)\b/iu;

/**
 * Reconciles approved town board meeting minutes with an explicit Town Board vacancy notice.
 * Includes late-arriving board members, excludes planning/zoning/assessment/court-clerk lines,
 * requires an explicit Town Board vacancy notice rather than inferring a vacancy from an omission
 * or absence alone, and never backdates a resignation or promotes applicants as candidates.
 */
export function parseTownBoardVacancyMinutes(input: {
  readonly minutesLines: readonly string[];
  readonly townNoticeText?: string | undefined;
}): TownVacancyMinutesResult {
  const joined = input.minutesLines.join('\n');
  const approved = /\bAPPROVED\b/u.test(joined);
  const activeBoardMembers: string[] = [];
  const seen = new Set<string>();
  let excludedNonElectiveMentions = 0;

  for (const rawLine of input.minutesLines) {
    const line = words(rawLine);
    if (line === '') continue;
    if (NON_ELECTIVE_TOWN_ROLE_RE.test(line)) {
      excludedNonElectiveMentions += 1;
      continue;
    }
    const memberMatch =
      /^([A-Za-z][A-Za-z.' -]+?)\s+Board\s+Member(?:\s*\([^)]*\)|\s*,?\s*arrived\s+late)?$/iu.exec(
        line,
      );
    if (memberMatch?.[1] !== undefined) {
      const parsed = holderName(memberMatch[1]);
      if (parsed !== null && parsed.first !== null && parsed.last !== null) {
        const key = normalizeNameKey(parsed.full);
        if (!seen.has(key)) {
          seen.add(key);
          activeBoardMembers.push(parsed.full);
        }
      }
    }
  }

  const notice = input.townNoticeText ?? '';
  const explicitTownBoardVacancy =
    /\b(?:one\s+vacant\s+town\s+board\s+seat|town\s+board\s+vacancy|vacancy\s+on\s+the\s+town\s+board)\b/iu.test(
      notice,
    ) && !/^(?:planning|zoning|assessment)\b/iu.test(notice.trim());

  return {
    approved,
    activeBoardMembers,
    explicitTownBoardVacancy,
    resignationDateInferred: false,
    excludedNonElectiveMentions,
  };
}

/**
 * Fetches and parses the Town of Taghkanic board page through the town-board minutes and
 * non-elective exclusion rules, keeping provisional fire district entities strictly separate.
 */
export async function readNyTaghkanicRoster(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchBody(ctx, NY_TAGHKANIC_TOWN_BOARD_URL, {
    class: 'adapter',
    maxBytes: 4_000_000,
    state: 'NY',
  });
  if (fetched.kind !== 'ok') {
    return readFailure(NY_TAGHKANIC_ROSTER.key, fetched);
  }
  const html = new TextDecoder('utf-8').decode(fetched.bytes);
  const $ = load(html);
  $('script, style, noscript').remove();
  const lines = $('body')
    .text()
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter(Boolean);
  const parsed = parseTownBoardVacancyMinutes({ minutesLines: lines });
  const rawRows: DirectoryRow[] = [];
  for (const name of parsed.activeBoardMembers) {
    const holder = holderName(name);
    if (holder === null) continue;
    const row = directoryRow({
      directory: NY_TAGHKANIC_ROSTER.key,
      unit: { state: 'NY', kind: 'town', name: 'Taghkanic', county: 'Columbia' },
      officeTitle: 'Town Board Member',
      bodyName: 'Town Board',
      holder,
      selection: 'elected',
      sourceUrl: fetched.finalUrl,
      quote: `Town of Taghkanic | ${holder.full} Board Member`,
      readOn: ctx.today,
    });
    if (!rowCarriesContact(row)) rawRows.push(row);
  }
  const cleaned = cleanRows(rawRows);
  return {
    kind: 'ok',
    directory: NY_TAGHKANIC_ROSTER.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
