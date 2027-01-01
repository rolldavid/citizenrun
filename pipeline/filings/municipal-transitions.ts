// Municipal filing, qualification, hearing-transition, reopening, and runoff parsers across
// clerk and board publication families:
// - South Portland ME nomination log (pickups, certifications, wrapped-cell withdrawals, N/A)
// - Leeds AL qualification ledger (qualified, requalified, pending ethics, withdrawn; typo year guard)
// - Grafton MA paired nomination snapshots (Feb 19 -> Mar 11 diff, address strip, seat != board size)
// - Las Vegas / Washoe NV candidate headings & deceased-on-ballot separation
// - NYC BOE Prima Facie tentative defect notices (never auto-disqualification)
// - Central Falls RI Board of Canvassers approved lot-order minutes (agenda != approval)
// - Lewiston ME nonpartisan charter omission & appointed councilor separation
// - Churchill County NV reopened sheriff filing track (death reopening June 15-July 24 vs July 26
//   date conflict, independent per-office deadlines, draft rejection, REP vs NP)
// - Huntsville AL municipal runoff advancement, unopposed declarations & surname spelling review
// - Madison WI Spring 2027 clerk tracker (10 odd aldermanic districts, 5 independent milestone
//   states including noncandidacy which never terminates current service)
// - Oneida County / Utica NY petition party-line parser (petition ID/date across page breaks,
//   explicit candidateParty kept distinct from petitionLine and servingAffiliation)
import { load } from 'cheerio';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';

function words(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// 1. Municipal filing & hearing transitions (6 clerk & board publication families)
// ---------------------------------------------------------------------------

export type MunicipalFilingEventState =
  | 'papers_issued'
  | 'papers_returned'
  | 'filed'
  | 'partial_qualification_pending_ethics'
  | 'qualified'
  | 'requalified'
  | 'withdrawn'
  | 'prima_facie_defect_tentative'
  | 'ballot_lot_order'
  | 'declared_elected_sole_candidate'
  | 'declared_elected_in_primary'
  | 'deceased_on_ballot';

export type MunicipalTransitionEvent = {
  readonly state: string;
  readonly jurisdiction: string;
  readonly office: string;
  readonly candidateName: string;
  readonly eventState: MunicipalFilingEventState;
  readonly eventDate: string | null;
  readonly note: string | null;
  /** True only when the candidate appears on a ballot despite an inactive candidacy (e.g. deceased). */
  readonly ballotPresentOnly?: boolean;
  /** True when a tentative defect (e.g. NYC Prima Facie) has NOT been adjudicated as disqualification. */
  readonly tentativeOnly?: boolean;
};

const VALID_YEAR_RE = /\b(20\d{2})\b/u;

/** Rejects malformed/typo years such as footer `"205"` while accepting valid 2000-2099 dates. */
export function parseSafeMunicipalDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = words(raw);
  if (text === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(text) && IsoDateSchema.safeParse(text).success) return text;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text);
  if (slash?.[1] && slash[2] && slash[3] && VALID_YEAR_RE.test(slash[3])) {
    const iso = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  const monthNames: Readonly<Record<string, string>> = {
    jan: '01',
    january: '01',
    feb: '02',
    february: '02',
    mar: '03',
    march: '03',
    apr: '04',
    april: '04',
    may: '05',
    jun: '06',
    june: '06',
    jul: '07',
    july: '07',
    aug: '08',
    august: '08',
    sep: '09',
    sept: '09',
    september: '09',
    oct: '10',
    october: '10',
    nov: '11',
    november: '11',
    dec: '12',
    december: '12',
  };
  const mdy =
    /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})$/iu.exec(
      text,
    );
  if (mdy?.[1] && mdy[2] && mdy[3] && VALID_YEAR_RE.test(mdy[3])) {
    const mm = monthNames[mdy[1].toLowerCase()];
    if (mm !== undefined) {
      const iso = `${mdy[3]}-${mm}-${mdy[2].padStart(2, '0')}`;
      return IsoDateSchema.safeParse(iso).success ? iso : null;
    }
  }
  return null;
}

export type SouthPortlandNominationRow = {
  readonly office: string;
  readonly candidateName: string;
  readonly pickedUpOn: string | null;
  readonly certifiedOn: string | null;
  /** Raw withdrawal cell text, which may wrap across lines (e.g. `"Withdrew\nAugust 28, 2026"`). */
  readonly withdrawalCell: string | null;
  /** Ignored in memory (never persisted). */
  readonly address?: string | null;
};

/**
 * Parses South Portland ME nomination log rows into independent dated events (papers issued,
 * clerk certified, and wrapped-cell withdrawals), dropping any address column in memory.
 */
export function parseSouthPortlandNominationLog(
  rows: readonly SouthPortlandNominationRow[],
): readonly MunicipalTransitionEvent[] {
  const events: MunicipalTransitionEvent[] = [];
  for (const row of rows) {
    const name = words(row.candidateName);
    const office = words(row.office);
    if (name === '' || office === '' || looksPersonal(name)) continue;

    const pickupDate = parseSafeMunicipalDate(row.pickedUpOn);
    if (pickupDate !== null) {
      events.push({
        state: 'ME',
        jurisdiction: 'South Portland',
        office,
        candidateName: name,
        eventState: 'papers_issued',
        eventDate: pickupDate,
        note: null,
      });
    } else if (row.pickedUpOn !== null && /^n\/a$/iu.test(words(row.pickedUpOn))) {
      events.push({
        state: 'ME',
        jurisdiction: 'South Portland',
        office,
        candidateName: name,
        eventState: 'papers_issued',
        eventDate: null,
        note: 'pickup_date_na',
      });
    }

    const certDate = parseSafeMunicipalDate(row.certifiedOn);
    if (certDate !== null) {
      events.push({
        state: 'ME',
        jurisdiction: 'South Portland',
        office,
        candidateName: name,
        eventState: 'qualified',
        eventDate: certDate,
        note: 'clerk_certified',
      });
    }

    const withdrawRaw = words(row.withdrawalCell ?? '');
    if (withdrawRaw !== '' && /\bwithdr/iu.test(withdrawRaw)) {
      const stripped = words(withdrawRaw.replace(/\bwithdr(?:ew|awn|awal)\b[:\s-]*/giu, ''));
      events.push({
        state: 'ME',
        jurisdiction: 'South Portland',
        office,
        candidateName: name,
        eventState: 'withdrawn',
        eventDate: parseSafeMunicipalDate(stripped),
        note: null,
      });
    }
  }
  return events;
}

export type LeedsQualificationRow = {
  readonly office: string;
  readonly candidateName: string;
  readonly statusText: string;
  readonly eventDateRaw: string | null;
};

/**
 * Parses Leeds AL qualification ledger rows:
 * - distinguishes `qualified`, `requalified`, `partial_qualification_pending_ethics`, and `withdrawn`;
 * - rejects malformed footer years such as `205` via `parseSafeMunicipalDate`.
 */
export function parseLeedsQualificationLedger(
  rows: readonly LeedsQualificationRow[],
): readonly MunicipalTransitionEvent[] {
  const out: MunicipalTransitionEvent[] = [];
  for (const row of rows) {
    const name = words(row.candidateName);
    const office = words(row.office);
    const status = words(row.statusText);
    if (name === '' || office === '' || looksPersonal(name)) continue;

    let eventState: MunicipalFilingEventState = 'qualified';
    if (/\bwithdr/iu.test(status)) {
      eventState = 'withdrawn';
    } else if (/\brequalif/iu.test(status)) {
      eventState = 'requalified';
    } else if (/\b(?:pending\s+ethics|partial)\b/iu.test(status)) {
      eventState = 'partial_qualification_pending_ethics';
    }

    out.push({
      state: 'AL',
      jurisdiction: 'Leeds',
      office,
      candidateName: name,
      eventState,
      eventDate: parseSafeMunicipalDate(row.eventDateRaw),
      note: status,
    });
  }
  return out;
}

export type GraftonPaperLogEntry = {
  readonly officeTitle: string;
  /** Raw candidate column (may include appended street address which is stripped in memory). */
  readonly candidateAndAddress: string;
  readonly papersReturned: boolean;
  readonly returnedOn?: string | null;
};

function normalizeGraftonOffice(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\bseats\b/gu, 'seat')
    .replace(/[^\w\s-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function stripTrailingAddress(raw: string): string {
  // Keep only the leading name before any street number or comma-separated address.
  const beforeNum = words(raw).split(/\s+\d{1,5}\s+/u)[0] ?? '';
  const beforeComma = beforeNum.split(',')[0] ?? '';
  return words(beforeComma);
}

/**
 * Diffs paired Grafton MA nomination-paper snapshots (e.g. Feb 19 vs March 11) while stripping
 * addresses in memory, normalizing `seat`/`seats` punctuation differences, and tracking newly
 * added pickups separately from existing rows that later returned papers.
 */
export function diffGraftonNominationSnapshots(
  earlier: readonly GraftonPaperLogEntry[],
  later: readonly GraftonPaperLogEntry[],
): {
  readonly addedPickups: number;
  readonly newlyReturned: number;
  readonly totalLaterPickups: number;
  readonly totalLaterReturns: number;
  readonly cleanNames: readonly string[];
  /** Ballot counts on a log NEVER establish full board size. */
  readonly establishesBoardSize: false;
} {
  const earlierMap = new Map<string, boolean>();
  for (const row of earlier) {
    const cleanName = stripTrailingAddress(row.candidateAndAddress);
    if (cleanName === '' || looksPersonal(cleanName)) continue;
    const key = `${normalizeGraftonOffice(row.officeTitle)}|${cleanName.toLowerCase()}`;
    earlierMap.set(key, row.papersReturned);
  }

  let addedPickups = 0;
  let newlyReturned = 0;
  let totalLaterPickups = 0;
  let totalLaterReturns = 0;
  const cleanNames: string[] = [];

  for (const row of later) {
    const cleanName = stripTrailingAddress(row.candidateAndAddress);
    if (cleanName === '' || looksPersonal(cleanName)) continue;
    totalLaterPickups += 1;
    if (row.papersReturned) totalLaterReturns += 1;
    cleanNames.push(cleanName);

    const key = `${normalizeGraftonOffice(row.officeTitle)}|${cleanName.toLowerCase()}`;
    const prevReturned = earlierMap.get(key);
    if (prevReturned === undefined) {
      addedPickups += 1;
      if (row.papersReturned) newlyReturned += 1;
    } else if (!prevReturned && row.papersReturned) {
      newlyReturned += 1;
    }
  }

  return {
    addedPickups,
    newlyReturned,
    totalLaterPickups,
    totalLaterReturns,
    cleanNames: [...new Set(cleanNames)].sort(byteOrder),
    establishesBoardSize: false,
  };
}

export type NycPrimaFacieRow = {
  readonly office: string;
  readonly candidateName: string;
  /** True ONLY when explicitly tagged as the candidate (never objector/contact/attorney). */
  readonly isTaggedCandidate: boolean;
  readonly defectReason: string;
  readonly reportDate: string;
};

/**
 * Parses NYC BOE Prima Facie defect rows: keeps every defect strictly `prima_facie_defect_tentative`
 * with `tentativeOnly: true` (proves a review event, NEVER disqualification by itself), and
 * extracts only names explicitly tagged as candidate.
 */
export function parseNycPrimaFacieReport(
  rows: readonly NycPrimaFacieRow[],
): readonly MunicipalTransitionEvent[] {
  const out: MunicipalTransitionEvent[] = [];
  for (const row of rows) {
    if (!row.isTaggedCandidate) continue;
    const name = words(row.candidateName);
    if (name === '' || looksPersonal(name)) continue;
    out.push({
      state: 'NY',
      jurisdiction: 'New York City',
      office: words(row.office),
      candidateName: name,
      eventState: 'prima_facie_defect_tentative',
      eventDate: parseSafeMunicipalDate(row.reportDate),
      note: words(row.defectReason),
      tentativeOnly: true,
    });
  }
  return out;
}

export type CentralFallsLotMinuteItem = {
  readonly office: string;
  readonly candidateName: string;
  readonly roleInMinutes: 'selected_candidate' | 'canvasser' | 'voter' | 'motion_maker';
  readonly lotOrder: number | null;
  /** True ONLY when minutes record board approval (agenda text alone is NOT approval). */
  readonly approvedInMinutes: boolean;
  readonly meetingDate: string;
};

/**
 * Parses Central Falls RI Board of Canvassers lot-order selections: admits ONLY approved
 * `selected_candidate` entries and excludes canvassers, voters, motion makers, and unapproved
 * agenda-only items.
 */
export function parseCentralFallsLotMinutes(
  items: readonly CentralFallsLotMinuteItem[],
): readonly MunicipalTransitionEvent[] {
  return items
    .filter((it) => it.approvedInMinutes && it.roleInMinutes === 'selected_candidate')
    .filter((it) => {
      const n = words(it.candidateName);
      return n !== '' && !looksPersonal(n);
    })
    .map((it): MunicipalTransitionEvent => ({
      state: 'RI',
      jurisdiction: 'Central Falls',
      office: words(it.office),
      candidateName: words(it.candidateName),
      eventState: 'ballot_lot_order',
      eventDate: parseSafeMunicipalDate(it.meetingDate),
      note: it.lotOrder !== null ? `lot_order:${String(it.lotOrder)}` : null,
    }));
}

export type LasVegasHeadingEntry = {
  readonly office: string;
  readonly headingStatus:
    | 'declared_elected_sole_candidate'
    | 'declared_elected_in_primary'
    | 'on_ballot'
    | 'deceased_on_ballot';
  readonly candidateName: string;
  readonly unexpiredTermEndYear?: number | null;
};

/**
 * Parses Las Vegas / Washoe NV candidate headings: separates sole-candidate and primary-elected
 * outcomes, preserves unexpired court department end years, and keeps deceased-on-ballot entries
 * marked `ballotPresentOnly: true` (distinct from active candidacy).
 */
export function parseNvMunicipalHeadings(
  entries: readonly LasVegasHeadingEntry[],
): readonly MunicipalTransitionEvent[] {
  const out: MunicipalTransitionEvent[] = [];
  for (const e of entries) {
    const name = words(e.candidateName);
    if (name === '' || looksPersonal(name)) continue;
    const eventState: MunicipalFilingEventState =
      e.headingStatus === 'declared_elected_sole_candidate'
        ? 'declared_elected_sole_candidate'
        : e.headingStatus === 'declared_elected_in_primary'
          ? 'declared_elected_in_primary'
          : e.headingStatus === 'deceased_on_ballot'
            ? 'deceased_on_ballot'
            : 'filed';
    out.push({
      state: 'NV',
      jurisdiction: 'Clark / Washoe',
      office: words(e.office),
      candidateName: name,
      eventState,
      eventDate: null,
      note:
        e.unexpiredTermEndYear != null
          ? `unexpired_through:${String(e.unexpiredTermEndYear)}`
          : null,
      ...(e.headingStatus === 'deceased_on_ballot' ? { ballotPresentOnly: true } : {}),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Nevada reopened filing tracks & Alabama municipal runoffs
// ---------------------------------------------------------------------------

export type NvReopenedOfficeSpec = {
  readonly office: string;
  readonly originalCloseDate: string;
  readonly reopenedOpenDate: string | null;
  readonly reopenedNoticeCloseDate: string | null;
  /** Published table close date when it disagrees with the official packet/notice (e.g. July 26 vs July 24). */
  readonly publishedTableCloseDate?: string | null;
  readonly isPartisanContest: boolean;
  readonly totalBoardSeats?: number | null;
  readonly seatsUpThisCycle?: number | null;
};

export type NvFilingCandidateInput = {
  readonly office: string;
  readonly candidateName: string;
  readonly filedOn: string;
  readonly partyCode: string | null;
  /** Online draft entries have NO filing status and are strictly excluded. */
  readonly isDraft?: boolean;
};

export type NvReopenedTrackEvaluation = {
  readonly office: string;
  readonly filingRounds: readonly {
    readonly candidateName: string;
    readonly filedOn: string;
    readonly round: 'initial_window' | 'reopened_window';
    readonly declaredParty: string | null;
  }[];
  readonly rejectedDrafts: number;
  readonly dateConflictFlag: boolean;
  readonly scheduledWatchCloseDate: string;
  readonly continuedWatchThroughDate: string | null;
  /** Board size NEVER shrinks to `seatsUpThisCycle` (e.g. 4 of 7 school, 3 of 5 mosquito). */
  readonly preservedBoardSize: number | null;
};

/**
 * Evaluates a Nevada county office filing track with optional death-triggered reopening
 * (e.g. Churchill County Sheriff reopened June 15–July 24 while other races keep March closes):
 * - reopens ONLY the affected office without changing other offices' deadlines;
 * - flags notice-vs-table close conflicts (July 24 vs July 26) and watches both dates;
 * - separates initial-window vs reopened-window filings and rejects online drafts;
 * - keeps `REP` on partisan races separate from `NP` on nonpartisan races (`declaredParty: null`);
 * - preserves full board size independently of seats up this cycle.
 */
export function evaluateNvReopenedFilingTrack(
  spec: NvReopenedOfficeSpec,
  candidates: readonly NvFilingCandidateInput[],
): NvReopenedTrackEvaluation {
  const filingRounds: {
    readonly candidateName: string;
    readonly filedOn: string;
    readonly round: 'initial_window' | 'reopened_window';
    readonly declaredParty: string | null;
  }[] = [];
  let rejectedDrafts = 0;

  for (const c of candidates) {
    if (c.isDraft === true) {
      rejectedDrafts += 1;
      continue;
    }
    const name = words(c.candidateName);
    if (name === '' || looksPersonal(name)) continue;
    const isReopened = spec.reopenedOpenDate !== null && c.filedOn >= spec.reopenedOpenDate;
    const rawParty = c.partyCode?.trim().toUpperCase() ?? '';
    const declaredParty =
      spec.isPartisanContest && rawParty !== '' && rawParty !== 'NP' ? rawParty : null;
    filingRounds.push({
      candidateName: name,
      filedOn: c.filedOn,
      round: isReopened ? 'reopened_window' : 'initial_window',
      declaredParty,
    });
  }

  const noticeClose = spec.reopenedNoticeCloseDate ?? spec.originalCloseDate;
  const tableClose = spec.publishedTableCloseDate ?? null;
  const dateConflictFlag = tableClose !== null && tableClose !== noticeClose;
  const earlierDate = tableClose !== null && tableClose < noticeClose ? tableClose : noticeClose;
  const laterDate =
    tableClose !== null && tableClose > noticeClose
      ? tableClose
      : dateConflictFlag
        ? noticeClose
        : null;

  return {
    office: spec.office,
    filingRounds,
    rejectedDrafts,
    dateConflictFlag,
    scheduledWatchCloseDate: earlierDate,
    continuedWatchThroughDate: laterDate,
    preservedBoardSize: spec.totalBoardSeats ?? null,
  };
}

export type AlRunoffContestInput = {
  readonly jurisdiction: string;
  readonly office: string;
  readonly unopposedDeclaredOn?: string | null;
  readonly firstRoundCandidates: readonly { readonly name: string; readonly votes: number }[];
  readonly majorityThresholdPct?: number;
  readonly runoffCertification?: {
    readonly certifiedOn: string;
    readonly winnerName: string;
  } | null;
  /** Optional current roster or oath spelling to cross-check for surname discrepancies. */
  readonly rosterOrOathName?: string | null;
};

export type AlRunoffEvaluation = {
  readonly office: string;
  readonly stage:
    | 'unopposed_declared'
    | 'runoff_required_hold_winner'
    | 'runoff_certified'
    | 'first_round_majority_winner';
  readonly certifiedWinner: string | null;
  readonly runoffAdvancers: readonly string[];
  readonly surnameReviewRequired: boolean;
};

/**
 * Evaluates an Alabama municipal election contest (e.g. Huntsville Aug 25 -> Sept 1 runoff
 * declaration -> Sept 29 runoff certification):
 * - holds winner declaration when the first-round leader does not achieve >50% majority (NEVER
 *   auto-promotes a first-round plurality leader before runoff certification);
 * - flags certification-table vs roster/oath surname discrepancies for review without auto-merge.
 */
export function evaluateAlMunicipalRunoff(input: AlRunoffContestInput): AlRunoffEvaluation {
  if (input.unopposedDeclaredOn != null && input.firstRoundCandidates.length === 1) {
    const sole = input.firstRoundCandidates[0]?.name ?? null;
    const surnameReviewRequired =
      sole !== null &&
      input.rosterOrOathName != null &&
      words(sole).toLowerCase() !== words(input.rosterOrOathName).toLowerCase();
    return {
      office: input.office,
      stage: 'unopposed_declared',
      certifiedWinner: sole,
      runoffAdvancers: [],
      surnameReviewRequired,
    };
  }

  const sorted = [...input.firstRoundCandidates].sort(
    (a, b) => b.votes - a.votes || byteOrder(a.name, b.name),
  );
  const totalVotes = sorted.reduce((sum, c) => sum + c.votes, 0);
  const threshold = input.majorityThresholdPct ?? 50;
  const leader = sorted[0];

  if (leader !== undefined && totalVotes > 0 && (leader.votes / totalVotes) * 100 > threshold) {
    const surnameReviewRequired =
      input.rosterOrOathName != null &&
      words(leader.name).toLowerCase() !== words(input.rosterOrOathName).toLowerCase();
    return {
      office: input.office,
      stage: 'first_round_majority_winner',
      certifiedWinner: leader.name,
      runoffAdvancers: [],
      surnameReviewRequired,
    };
  }

  const advancers = sorted.slice(0, 2).map((c) => c.name);
  if (input.runoffCertification != null) {
    const winner = words(input.runoffCertification.winnerName);
    const surnameReviewRequired =
      input.rosterOrOathName != null &&
      winner.toLowerCase() !== words(input.rosterOrOathName).toLowerCase();
    return {
      office: input.office,
      stage: 'runoff_certified',
      certifiedWinner: winner,
      runoffAdvancers: advancers,
      surnameReviewRequired,
    };
  }

  return {
    office: input.office,
    stage: 'runoff_required_hold_winner',
    certifiedWinner: null,
    runoffAdvancers: advancers,
    surnameReviewRequired: false,
  };
}

// ---------------------------------------------------------------------------
// 3. Madison WI Spring 2027 Clerk Tracker & Oneida/Utica NY Petition Party-Line Parser
// ---------------------------------------------------------------------------

export type MadisonDocumentState = 'filed' | 'not_observed';

export type MadisonCouncilFilingEntry = {
  readonly district: number;
  readonly candidateName: string;
  readonly financeRegistration: MadisonDocumentState;
  readonly declarationOfCandidacy: MadisonDocumentState;
  readonly economicInterest: MadisonDocumentState;
  readonly nominationPapersAudited: MadisonDocumentState;
  readonly noncandidacy: MadisonDocumentState;
  /** A noncandidacy record NEVER terminates current sitting council service. */
  readonly terminatesCurrentService: false;
};

export type MadisonFilingEntry = {
  readonly office: 'Mayor' | 'Common Council';
  readonly district: number | null;
  readonly candidateName: string;
  readonly financeRegistration: MadisonDocumentState;
  readonly declarationOfCandidacy: MadisonDocumentState;
  readonly economicInterest: MadisonDocumentState;
  readonly nominationPapersAudited: MadisonDocumentState;
  readonly noncandidacy: MadisonDocumentState;
  readonly filedOn: string | null;
  /** A noncandidacy record NEVER terminates current sitting officeholder service. */
  readonly terminatesCurrentService: false;
};

const MADISON_EMPTY_VALUE_RE =
  /^(?:|[-–—]+|n\/?a|none|no|not\s+(?:filed|submitted|received|observed|audited|required|applicable)|pending|blank|tbd|0)$/iu;

const MADISON_FINANCE_LABEL_RE =
  /\b(?:campaign\s+finance|finance\s+registration|cf-?1(?:s)?|registration\s+statement)\b/iu;
const MADISON_DECLARATION_LABEL_RE = /\b(?:declaration\s+of\s+candidacy|el-?162)\b/iu;
const MADISON_ECONOMIC_LABEL_RE =
  /\b(?:statement\s+of\s+economic\s+interests?|economic\s+interests?|sei)\b/iu;
const MADISON_NOMINATION_AUDITED_LABEL_RE =
  /\b(?:nomination\s+papers?(?:\s+(?:audited|filed|verified|submitted))?|audited\s+(?:nomination\s+)?(?:papers?|signatures?)|papers?\s+audited|signatures?\s+(?:audited|verified|sufficient)|valid\s+signatures?)\b/iu;
const MADISON_NONCANDIDACY_LABEL_RE =
  /\b(?:notification\s+of\s+non-?candidacy|non-?candidacy|el-?163)\b/iu;

const MADISON_CONTACT_FIELD_RE =
  /\b(?:address|phone|telephone|email|e-mail|website|facebook|twitter|instagram|treasurer)\b/iu;

type MadisonMilestoneField =
  | 'financeRegistration'
  | 'declarationOfCandidacy'
  | 'economicInterest'
  | 'nominationPapersAudited'
  | 'noncandidacy';

function classifyMadisonMilestoneLabel(label: string): MadisonMilestoneField | null {
  if (MADISON_NONCANDIDACY_LABEL_RE.test(label)) return 'noncandidacy';
  if (MADISON_FINANCE_LABEL_RE.test(label)) return 'financeRegistration';
  if (MADISON_DECLARATION_LABEL_RE.test(label)) return 'declarationOfCandidacy';
  if (MADISON_ECONOMIC_LABEL_RE.test(label)) return 'economicInterest';
  if (MADISON_NOMINATION_AUDITED_LABEL_RE.test(label)) return 'nominationPapersAudited';
  return null;
}

function isPositiveMadisonValue(rawValue: string): boolean {
  const value = words(rawValue);
  if (MADISON_EMPTY_VALUE_RE.test(value)) return false;
  if (/^(?:no\b|not\s+)/iu.test(value)) return false;
  return true;
}

function extractMadisonIsoDate(raw: string): string | null {
  const text = words(raw);
  const direct = parseSafeMunicipalDate(text);
  if (direct !== null) return direct;
  const slash = /\b(\d{1,2}\/\d{1,2}\/20\d{2})\b/u.exec(text);
  if (slash?.[1] !== undefined) return parseSafeMunicipalDate(slash[1]);
  const mdy =
    /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+20\d{2})\b/iu.exec(
      text,
    );
  if (mdy?.[1] !== undefined) return parseSafeMunicipalDate(mdy[1]);
  return null;
}

function evaluateMadisonMilestones(
  $: ReturnType<typeof load>,
  nodes: ReturnType<ReturnType<typeof load>>,
): {
  readonly financeRegistration: MadisonDocumentState;
  readonly declarationOfCandidacy: MadisonDocumentState;
  readonly economicInterest: MadisonDocumentState;
  readonly nominationPapersAudited: MadisonDocumentState;
  readonly noncandidacy: MadisonDocumentState;
  readonly filedOn: string | null;
} {
  const state: Record<MadisonMilestoneField, MadisonDocumentState> = {
    financeRegistration: 'not_observed',
    declarationOfCandidacy: 'not_observed',
    economicInterest: 'not_observed',
    nominationPapersAudited: 'not_observed',
    noncandidacy: 'not_observed',
  };
  let earliestDate: string | null = null;
  const noteDate = (raw: string): void => {
    const dt = extractMadisonIsoDate(raw);
    if (dt !== null && (earliestDate === null || dt < earliestDate)) {
      earliestDate = dt;
    }
  };

  const applyPair = (labelRaw: string, valueRaw: string | null): void => {
    const label = words(labelRaw);
    if (label === '' || MADISON_CONTACT_FIELD_RE.test(label)) return;
    const field = classifyMadisonMilestoneLabel(label);
    if (field === null) return;
    if (valueRaw === null) {
      // Standalone label without a colon/value cell: ignore negative wording or empty trailing colon.
      if (label.endsWith(':') || /^(?:no\b|not\s+)/iu.test(label)) return;
      state[field] = 'filed';
      noteDate(label);
      return;
    }
    if (isPositiveMadisonValue(valueRaw)) {
      state[field] = 'filed';
      noteDate(valueRaw);
    }
  };

  const applyLine = (lineRaw: string): void => {
    const segments = lineRaw
      .split(/[\r\n;]+/u)
      .map((s) => words(s))
      .filter((s) => s !== '');
    for (const seg of segments) {
      const colonIdx = seg.indexOf(':');
      if (colonIdx !== -1) {
        const label = seg.slice(0, colonIdx);
        const value = seg.slice(colonIdx + 1);
        applyPair(label, value);
      } else {
        applyPair(seg, null);
      }
    }
  };

  const handledStructured = new Set<unknown>();
  // 1. Inspect table rows (`<tr><td>Label</td><td>Value</td></tr>`) and `<dl>` pairs (`<dt>/<dd>`).
  nodes
    .find('tr')
    .addBack('tr')
    .each((_, tr) => {
      const cells = $(tr)
        .children('th, td')
        .toArray()
        .map((cell) => words($(cell).text()));
      if (cells.length >= 2) {
        handledStructured.add(tr);
        applyPair(cells[0] ?? '', cells.slice(1).join(' '));
      }
    });
  nodes
    .find('dt')
    .addBack('dt')
    .each((_, dt) => {
      const dd = $(dt).next('dd');
      if (dd.length > 0) {
        handledStructured.add(dt);
        applyPair($(dt).text(), dd.text());
      }
    });

  // 2. Inspect line-oriented leaf elements (`li`, `p`, `div` without nested structured blocks).
  if (handledStructured.size === 0) {
    const lineEls = nodes
      .find('li, p, div')
      .addBack('li, p, div')
      .toArray()
      .filter((el) => $(el).find('li, p, tr, dt, dd').length === 0);
    if (lineEls.length > 0) {
      for (const el of lineEls) {
        const clone = $(el).clone();
        clone.find('br').replaceWith('\n');
        applyLine(clone.text());
      }
    } else {
      const clone = nodes.clone();
      clone.find('br').replaceWith('\n');
      applyLine(clone.text());
    }
  }

  return { ...state, filedOn: earliestDate };
}

function cleanMadisonCandidateName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s*\((?:incumbent|i)\)\s*$/iu, '')
    .replace(/\*+$/u, '')
    .trim();
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  if (
    /^(?:district\s+\d|common\s+council|mayor|school\s+board|alder|candidates?\b|filed\b)/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (/\d/u.test(cleaned) || cleaned.includes(':')) return null;
  const tokens = cleaned.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 6) return null;
  return cleaned;
}

/**
 * Parses both the Mayor and Common Council (10 odd aldermanic districts) sections of the City of
 * Madison Clerk Spring 2027 candidate filings tracker HTML:
 * - ignores empty milestone lines (e.g., `Statement of Economic Interests:` with blank value);
 * - recognizes audited nomination paper phrasings (`Audited`, `Signatures Audited`, valid counts);
 * - tracks all 5 document milestones independently and strips any contact/PII lines;
 * - keeps School Board and even-numbered districts separate, and sets `terminatesCurrentService: false`.
 */
export function parseMadisonClerkAllFilingsHtml(html: string): readonly MadisonFilingEntry[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer').remove();

  const entries: MadisonFilingEntry[] = [];
  const seen = new Set<string>();
  const headings = $('h2').toArray();

  for (const h2 of headings) {
    const headingText = words($(h2).text());
    const isMayor =
      /\bmayor\b/iu.test(headingText) && !/\bcouncil|alder|school/iu.test(headingText);
    const isCouncil = /\b(?:common\s+council|alder)/iu.test(headingText);
    if (!isMayor && !isCouncil) continue;

    let currentDistrict: number | null = null;
    let cursor = $(h2).next();

    while (cursor.length > 0 && cursor[0]?.tagName.toLowerCase() !== 'h2') {
      const tag = cursor[0]?.tagName.toLowerCase() ?? '';
      const text = words(cursor.text());

      if (isCouncil) {
        const distMatch = /^(?:Aldermanic\s+)?District\s+(\d{1,2})\b/iu.exec(text);
        if ((tag === 'h3' || tag === 'h4') && distMatch?.[1] !== undefined) {
          const dist = Number(distMatch[1]);
          // Only the ten odd-numbered aldermanic districts are up in Spring 2027.
          currentDistrict = dist >= 1 && dist <= 19 && dist % 2 === 1 ? dist : null;
          cursor = cursor.next();
          continue;
        }
      }

      const inScope = isMayor || currentDistrict !== null;
      if (
        inScope &&
        (tag === 'h3' || tag === 'h4' || tag === 'div' || tag === 'article' || tag === 'li')
      ) {
        const rawPersonName =
          tag === 'h3' || tag === 'h4'
            ? text
            : words(cursor.find('h3, h4, .candidate-name, strong').first().text());
        const personName = cleanMadisonCandidateName(rawPersonName);
        if (personName !== null) {
          const milestoneNodes =
            tag === 'h3' || tag === 'h4' ? cursor.nextUntil('h2, h3, h4') : cursor;
          const milestones = evaluateMadisonMilestones($, milestoneNodes);
          const office: 'Mayor' | 'Common Council' = isMayor ? 'Mayor' : 'Common Council';
          const key = `${office}|${String(currentDistrict ?? '')}|${personName.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            entries.push({
              office,
              district: isMayor ? null : currentDistrict,
              candidateName: personName,
              financeRegistration: milestones.financeRegistration,
              declarationOfCandidacy: milestones.declarationOfCandidacy,
              economicInterest: milestones.economicInterest,
              nominationPapersAudited: milestones.nominationPapersAudited,
              noncandidacy: milestones.noncandidacy,
              filedOn: milestones.filedOn,
              terminatesCurrentService: false,
            });
          }
        }
      }

      cursor = cursor.next();
    }
  }

  return entries.sort(
    (a, b) =>
      byteOrder(a.office, b.office) ||
      (a.district ?? -1) - (b.district ?? -1) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/**
 * Parses the City of Madison Clerk Spring 2027 Common Council filing tracker HTML:
 * - reads ONLY the odd-numbered aldermanic districts (`1, 3, 5, 7, 9, 11, 13, 15, 17, 19`)
 *   scoped inside the Common Council `h2` section (keeping Mayor and School seats separate);
 * - tracks all 5 document milestones independently (`filed` vs `not_observed` for blanks/empty lines);
 * - enforces `terminatesCurrentService: false` on every noncandidacy entry.
 */
export function parseMadisonClerkFilingsHtml(html: string): readonly MadisonCouncilFilingEntry[] {
  return parseMadisonClerkAllFilingsHtml(html)
    .filter(
      (entry): entry is MadisonFilingEntry & { readonly district: number } =>
        entry.office === 'Common Council' && entry.district !== null,
    )
    .map((entry) => ({
      district: entry.district,
      candidateName: entry.candidateName,
      financeRegistration: entry.financeRegistration,
      declarationOfCandidacy: entry.declarationOfCandidacy,
      economicInterest: entry.economicInterest,
      nominationPapersAudited: entry.nominationPapersAudited,
      noncandidacy: entry.noncandidacy,
      terminatesCurrentService: false as const,
    }));
}

export type OneidaPetitionRawRow = {
  /** Null on wrapped/child rows after a page break — inherits from the preceding petition header. */
  readonly petitionId: string | null;
  readonly filedDate: string | null;
  readonly office: string;
  readonly candidateName: string;
  readonly petitionPresenter?: string | null;
  readonly petitionLine: string;
  readonly candidateParty: string | null;
  readonly requiredSignatures?: number | null;
  readonly scope: 'initial' | 'supplement';
};

export type OneidaParsedPetitionLine = {
  readonly petitionId: string;
  readonly filedDate: string | null;
  readonly office: string;
  readonly candidateName: string;
  readonly petitionLine: string;
  /** Explicitly labeled candidate enrollment party — NEVER overwritten by `petitionLine`. */
  readonly candidateParty: string | null;
  readonly partyLineMismatch: boolean;
  readonly requiredSignatures: number | null;
  readonly scope: 'initial' | 'supplement';
  /** Candidate party from a petition NEVER mutates an officeholder's serving affiliation. */
  readonly mutatesServingAffiliation: false;
};

/**
 * Parses Oneida County / Utica NY petition report lines across page breaks and supplements:
 * - carries `petitionId` and `filedDate` across page breaks and multi-child rows;
 * - extracts `candidateName` (never `petitionPresenter`);
 * - keeps explicit `candidateParty` strictly distinct from `petitionLine` (flagging mismatches);
 * - merges `supplement` lines additively without truncating the `initial` table.
 */
export function parseOneidaPetitionLines(
  rows: readonly OneidaPetitionRawRow[],
): readonly OneidaParsedPetitionLine[] {
  let currentId: string | null = null;
  let currentDate: string | null = null;
  const byKey = new Map<string, OneidaParsedPetitionLine>();

  for (const row of rows) {
    if (row.petitionId !== null && words(row.petitionId) !== '') {
      currentId = words(row.petitionId);
    }
    if (row.filedDate !== null && words(row.filedDate) !== '') {
      currentDate = parseSafeMunicipalDate(row.filedDate);
    }
    if (currentId === null) continue;

    const name = words(row.candidateName);
    const office = words(row.office);
    const petitionLine = words(row.petitionLine);
    if (name === '' || office === '' || petitionLine === '' || looksPersonal(name)) continue;

    const candidateParty = row.candidateParty !== null ? words(row.candidateParty) || null : null;
    const partyLineMismatch =
      candidateParty !== null && candidateParty.toLowerCase() !== petitionLine.toLowerCase();

    const key = [
      row.scope,
      currentId,
      office.toLowerCase(),
      name.toLowerCase(),
      petitionLine.toLowerCase(),
    ].join('|');

    if (!byKey.has(key)) {
      byKey.set(key, {
        petitionId: currentId,
        filedDate: currentDate,
        office,
        candidateName: name,
        petitionLine,
        candidateParty,
        partyLineMismatch,
        requiredSignatures: row.requiredSignatures ?? null,
        scope: row.scope,
        mutatesServingAffiliation: false,
      });
    }
  }

  return [...byKey.values()].sort(
    (a, b) =>
      byteOrder(a.office, b.office) ||
      byteOrder(a.candidateName, b.candidateName) ||
      byteOrder(a.petitionLine, b.petitionLine),
  );
}
