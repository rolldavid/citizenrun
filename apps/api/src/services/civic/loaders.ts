import {
  electionStandsAloneSql,
  officeSummaryRows,
  officeZoneSql,
  personTakenDown,
  personToolsStateSql,
  stateZoneSql,
  wholeElectorateSql,
} from '@citizenrun/db';
import type { Db, OfficeSummaryRow, Tx } from '@citizenrun/db';
import {
  addressOf,
  BallotTrackSchema,
  civicId,
  displayPersonName,
  effectiveHourlyCents,
  electoralVotesToWin,
  FALLBACK_TIME_ZONE,
  fieldFamily,
  fieldMetaEntries,
  freshnessOf,
  headlineDispute,
  isElectoralOfficeType,
  isNearDeadline,
  localDateTimeIn,
  nextVoteOf,
  roundDiv,
  roundHalfAwayFromZero,
  sendableAddress,
  statedFiledOn,
  statusDayKnown,
  termPayCents,
  toFieldMeta,
  toPartyLabel,
  soleRunOf,
  standingWindow,
  sureWindow,
} from '@citizenrun/shared';
import type {
  CampaignLinkView,
  CandidacyStatus,
  CandidacyView,
  Confidence,
  DeadlineBasis,
  ElectionKind,
  ElectionView,
  ElectoralSummary,
  ElectorContestView,
  FieldMeta,
  FieldMetaOptions,
  FilingTrack,
  FinanceReportView,
  FreshnessFamily,
  Logger,
  OfficeSummary,
  OfficeWinLine,
  OpeningBasis,
  PartyLabel,
  PersonSummary,
  ResultView,
  TrackKind,
  WindowDispute,
  TurnoutClass,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { officePayForReader } from '../../lib/day-pay.ts';
import type { MediaBucket } from '../../lib/media.ts';
import { filingStatusFor, officeFilingStatus } from '../offices/filing-status.ts';
import { partyLabelInOffice } from '../offices/office-detail.ts';
import { headlineTrackOf, newerRetentionOf, statedTurnoutBp } from '../offices/win-path.ts';
import { buildWinLineMoney } from '../offices/win-path-money.ts';
import type { HolderUpNextRef } from '../offices/win-path-money.ts';
import { buildWinLineRecord } from '../offices/win-path-record.ts';
import { pickNextElection } from './next-election.ts';
import type { ElectionCandidate } from './next-election.ts';
import { resultNoVote, storedNoVoteSql } from './no-vote.ts';
import { personSummaryRows } from './person-summary.ts';

// The batch loaders (L-civic-loaders, D-480): one loader per shape, ids in, a Map keyed by the
// requested id out. A loader leaves an id it cannot resolve out and decides nothing about
// visibility: a retired row comes back with retiredAt set and the caller filters.

export type { MediaBucket } from '../../lib/media.ts';

/**
 * What a civic read needs beside the database: the media bucket that signs photo URLs, the logger,
 * and the service dependencies the win line's money and record builders read (D-948). A context
 * without `deps` shows neither item.
 */
export type CivicReadContext = { media: MediaBucket; log: Logger; deps?: Deps };

/** The media bucket loadMe passes to toAvatarMedia, the request's logger and the dependencies. */
export function civicReadContextOf(deps: Deps): CivicReadContext {
  return { media: deps.storage.media, log: deps.logger, deps };
}

/**
 * The civic context of the feed and the suggestions: without `deps`, so their office summaries
 * carry no win line money or record item and no read of those tables (12c 13.2: nothing from the
 * record or money tables enters the feed or suggestions).
 */
export function feedReadContextOf(deps: Deps): CivicReadContext {
  return { media: deps.storage.media, log: deps.logger };
}

// The one date a deadline prefilter takes: every deadline still open anywhere is on or after it.
const PREFILTER_ZONE = 'Pacific/Pago_Pago';

/** An instant column as ISO 8601 UTC with milliseconds and Z, the wire form. */
function isoInstant(column: SQL): SQL {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

function logInvalid(ctx: CivicReadContext, columns: readonly string[]): void {
  for (const column of columns) {
    ctx.log.warn('civic.field_meta_invalid', { column });
  }
}

/** A stored proof as FieldMeta; one that is present but does not parse is dropped and logged. */
function storedProof(
  ctx: CivicReadContext,
  stored: unknown,
  column: string,
  opts: FieldMetaOptions,
): FieldMeta | null {
  if (stored === null || stored === undefined) {
    return null;
  }
  const meta = toFieldMeta(stored, opts);
  if (meta === null) {
    logInvalid(ctx, [column]);
  }
  return meta;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------------------------------
// OfficeSummary

type StoredElection = OfficeSummaryRow['electionCandidates'][number];

const storedWindow = (row: StoredElection) => ({
  opensOn: row.filing_opens,
  closesOn: row.filing_deadline,
  closesTime: row.filing_deadline_time,
});

const storedDispute = (row: StoredElection): WindowDispute =>
  headlineDispute(storedWindow(row), row.window_tracks ?? [], row.deadline_conflict);

function toCandidate(row: StoredElection): ElectionCandidate {
  return {
    id: row.id,
    electionDate: row.election_date,
    kind: row.kind,
    party: row.party,
    filingOpens: row.filing_opens,
    filingDeadline: row.filing_deadline,
    filingDeadlineTime: row.filing_deadline_time,
    lastDay: standingWindow(storedWindow(row), storedDispute(row)).closesOn,
    proof: row.proof,
  };
}

function outlineOf(row: OfficeSummaryRow): OfficeSummary['outline'] {
  const bbox = row.districtOutlineBbox;
  if (row.districtOutlineSvg === null || bbox === null) {
    return null;
  }
  const [minX, minY, maxX, maxY] = bbox;
  if (minX === undefined || minY === undefined || maxX === undefined || maxY === undefined) {
    return null;
  }
  return { svg: row.districtOutlineSvg, bbox: [minX, minY, maxX, maxY] };
}

type VoteCounts = Pick<ResultView, 'totalVotes' | 'winnerVotes' | 'marginVotes'>;

/** The votes of a stored result. A total of 0 is no count: none of the three is known then. */
function countedVotes(votes: VoteCounts): VoteCounts {
  return votes.totalVotes === 0
    ? { totalVotes: null, winnerVotes: null, marginVotes: null }
    : votes;
}

/**
 * The newest general result (L-office-summary step 8b); null when the office has none. The answer has no
 * names, so whether nobody else ran is decided here; where the row names nobody who stood (soleRunOf),
 * `contested` is sent as not known, and no reader says more than the row does.
 */
function lastResultOf(
  row: OfficeSummaryRow,
  log: Pick<Logger, 'warn'>,
): OfficeSummary['lastResult'] {
  if (row.lastResultId === null || row.lastResultElectionDate === null) {
    return null;
  }
  const counted = countedVotes({
    totalVotes: row.lastResultTotalVotes,
    winnerVotes: row.lastResultWinnerVotes,
    marginVotes: row.lastResultMarginVotes,
  });
  const { totalVotes: total, marginVotes: margin } = counted;
  const race = {
    contested: row.lastResultContested,
    candidates: row.lastResultCandidates,
    totalVotes: total,
    winnerVotes: counted.winnerVotes,
  };
  const sole = soleRunOf({
    ...race,
    noVote: resultNoVote(
      {
        ...race,
        id: row.lastResultId,
        sourceUrl: row.lastResultSourceUrl,
        noVote: row.lastResultNoVote,
      },
      log,
    ),
  });
  return {
    resultId: row.lastResultId,
    electionDate: row.lastResultElectionDate,
    totalVotes: total,
    winnerVotes: counted.winnerVotes,
    marginVotes: margin,
    // Points in TypeScript with the shared rounding, never SQL round() (L-rounding).
    marginPoints:
      margin !== null && total !== null && total > 0
        ? roundHalfAwayFromZero((100 * margin) / total, 1)
        : null,
    contested: race.contested === false && sole === null ? null : race.contested,
    nobodyElseRan: sole === 'nobody_else',
    certified: row.lastResultCertified ?? false,
    sourceUrl: sendableAddress(row.lastResultSourceUrl),
    checkedAt: row.lastResultCheckedAt,
    ...turnoutOf(total, row),
  };
}

/** The turnout keys of a last result (step 8b, D-942): the denominator as the row states it, the rate in TypeScript (L-rounding). */
function turnoutOf(
  totalVotes: number | null,
  row: OfficeSummaryRow,
): Pick<
  NonNullable<OfficeSummary['lastResult']>,
  | 'turnoutRate'
  | 'turnoutBasis'
  | 'turnoutDenominator'
  | 'turnoutAsOf'
  | 'turnoutPopulationYear'
  | 'turnoutSourceUrl'
  | 'turnoutConflict'
> {
  const denominator = row.lastResultTurnoutDenominator;
  const conflict = row.lastResultTurnoutConflict;
  return {
    // A share of either of two counts that differ would look exact.
    turnoutRate:
      conflict === null && totalVotes !== null && denominator !== null && denominator > 0
        ? roundHalfAwayFromZero((100 * totalVotes) / denominator, 1)
        : null,
    turnoutBasis: row.lastResultTurnoutBasis,
    turnoutDenominator: denominator,
    turnoutAsOf: row.lastResultTurnoutAsOf,
    turnoutPopulationYear: row.lastResultTurnoutPopulationYear,
    turnoutSourceUrl: sendableAddress(row.lastResultTurnoutSourceUrl),
    turnoutConflict:
      conflict === null
        ? null
        : {
            registered: conflict.registered,
            basis: conflict.basis,
            asOf: conflict.asOf,
            sourceUrl: sendableAddress(conflict.sourceUrl),
          },
  };
}

/** One candidate of an elector contest as stored (T-elector_contests `candidates`). */
const StoredElectorCandidateSchema = z.object({
  name: z.string(),
  party: z.string().nullable(),
  votes: z.number().int().nullable(),
  electoral_votes: z.number().int().nullable(),
  winner: z.boolean(),
});

type StoredElectorCandidate = z.infer<typeof StoredElectorCandidateSchema>;

/** The contests of the newest election with electoral votes recorded, as the summary statement returns them. */
const StoredLastContestsSchema = z.array(
  z.object({
    state: z.string(),
    unit: z.string(),
    candidates: z.array(StoredElectorCandidateSchema).nullable(),
    source_url: z.string().nullable(),
    checked_at: z.string().nullable(),
  }),
);

/**
 * The last presidential election of a national office (ElectoralSummary.last): the electoral votes
 * of each candidate summed over that election's contests; the winner is the candidate with the
 * most, and on a tie for the most there is no winner to name (D-943). The source is the first
 * contest's, in state then unit order, and the check is the latest.
 */
function electoralLastOf(
  row: OfficeSummaryRow,
  ctx: CivicReadContext,
): NonNullable<ElectoralSummary['last']> | null {
  if (row.electoralLastElectionDate === null || row.electoralLastContests === null) {
    return null;
  }
  const parsed = StoredLastContestsSchema.safeParse(row.electoralLastContests);
  if (!parsed.success) {
    logInvalid(ctx, ['candidates']);
    return null;
  }
  const byName = new Map<string, { votes: number; party: string | null }>();
  let total = 0;
  let sourceUrl: string | null = null;
  let checkedAt: string | null = null;
  for (const contest of parsed.data) {
    sourceUrl ??= sendableAddress(contest.source_url);
    if (contest.checked_at !== null && (checkedAt === null || contest.checked_at > checkedAt)) {
      checkedAt = contest.checked_at;
    }
    for (const candidate of contest.candidates ?? []) {
      if (candidate.electoral_votes === null) {
        continue;
      }
      total += candidate.electoral_votes;
      const entry = byName.get(candidate.name);
      if (entry === undefined) {
        byName.set(candidate.name, { votes: candidate.electoral_votes, party: candidate.party });
      } else {
        entry.votes += candidate.electoral_votes;
        entry.party ??= candidate.party;
      }
    }
  }
  const most = Math.max(0, ...[...byName.values()].map((entry) => entry.votes));
  const leaders = [...byName].filter(([, entry]) => entry.votes === most);
  const [winner] = leaders;
  const single = leaders.length === 1 && winner !== undefined && most > 0 ? winner : null;
  return {
    electionDate: row.electoralLastElectionDate,
    winnerName: single === null ? null : displayPersonName(single[0]),
    winnerParty: single === null ? null : single[1].party,
    winnerElectoralVotes: single === null ? null : single[1].votes,
    totalElectoralVotes: byName.size === 0 ? null : total,
    sourceUrl,
    checkedAt,
  };
}

/** The electoral college figures of the President's and the Vice President's offices; null on every other office (D-943). */
function electoralOf(row: OfficeSummaryRow, ctx: CivicReadContext): ElectoralSummary | null {
  if (!isElectoralOfficeType(row.officeTypeId)) {
    return null;
  }
  const total = row.electoralTotalElectors;
  return {
    electionDate: row.electoralElectionDate,
    totalElectors: total,
    // L-electoral-votes-to-win; null with the total.
    electoralVotesToWin: total === null || total <= 0 ? null : electoralVotesToWin(total),
    last: electoralLastOf(row, ctx),
  };
}

/** The calendar year of a `YYYY-MM-DD` date. */
function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

const WIN_LINE_PARTS = ['result', 'votes', 'ballot', 'money', 'record'] as const;

/**
 * The parts of a win line that are null because nothing is known, in order (step 8c). A money or
 * record item that is not shown (switched off, held) is never listed.
 */
function notKnownOf(
  line: Omit<OfficeWinLine, 'notKnown'>,
  shown: { money: boolean; record: boolean },
): OfficeWinLine['notKnown'] {
  return WIN_LINE_PARTS.filter((part) => {
    if ((part === 'money' || part === 'record') && !shown[part]) {
      return false;
    }
    return line[part] === null;
  });
}

/**
 * The win line of a summary from its row (L-office-summary step 8c, D-943): the last result, or the
 * newest retention result when it is newer; turnout of that result over the registered count, else
 * the district's adults; votes to win; and the headline track of the next election. The money and
 * record items are null here and not listed as not known; `withWinLineItems` sets them from the
 * builders.
 */
export function winLineOf(
  row: OfficeSummaryRow,
  summary: Omit<OfficeSummary, 'winLine'>,
): OfficeWinLine {
  const general = summary.lastResult;
  const retention = newerRetentionOf(row);
  let result: OfficeWinLine['result'] = null;
  let turnout: OfficeWinLine['turnout'] = null;
  if (retention !== null) {
    // The stored outcome under the state's cited threshold, never yes against no (D-1049); with
    // none stated, the yes share alone.
    result = {
      kind:
        retention.retained === null
          ? 'retention'
          : retention.retained
            ? 'retained'
            : 'not_retained',
      year: yearOf(retention.electionDate),
      yesPoints: retention.yesPoints,
      certified: retention.certified,
    };
    const rateBp = statedTurnoutBp(retention.totalVotes, {
      denominator: row.retentionTurnoutDenominator,
      conflict: row.retentionTurnoutConflict,
    });
    turnout =
      rateBp === null || row.retentionTurnoutBasis === null
        ? null
        : { rateBp, baseKind: row.retentionTurnoutBasis };
  } else if (general !== null) {
    const sole = soleRunOf(general);
    if (sole !== null) {
      result = {
        kind: 'unopposed',
        year: yearOf(general.electionDate),
        nobodyElseRan: sole === 'nobody_else',
        certified: general.certified,
      };
    } else if (general.marginVotes !== null) {
      result = {
        kind: 'margin',
        year: yearOf(general.electionDate),
        marginVotes: general.marginVotes,
        marginPoints: general.marginPoints,
        seats: summary.seatsKnown ? summary.seats : null,
        certified: general.certified,
      };
    }
    const rateBp = statedTurnoutBp(general.totalVotes, {
      denominator: general.turnoutDenominator,
      conflict: general.turnoutConflict,
    });
    turnout =
      result === null || rateBp === null || general.turnoutBasis === null
        ? null
        : { rateBp, baseKind: general.turnoutBasis };
  }
  const votes: OfficeWinLine['votes'] =
    summary.votesToWin === null
      ? null
      : { votesToWin: summary.votesToWin, estimated: summary.votesEstimated === true };
  const track = headlineTrackOf(row, summary.nextElection?.id ?? null);
  const ballot: OfficeWinLine['ballot'] =
    summary.nextElection === null
      ? null
      : {
          deadline: summary.filingDeadline,
          feeCents: track.feeCents,
          signatures: track.signatures,
        };
  const line = { result, turnout, votes, ballot, money: null, record: null };
  return { ...line, notKnown: notKnownOf(line, { money: false, record: false }) };
}

/**
 * A win line with the builders' money and record items (D-948): an office in a builder's map shows
 * its item (null when not known); an office out of it shows none.
 */
export function withWinLineItems(
  line: OfficeWinLine,
  items: {
    money: ReadonlyMap<string, OfficeWinLine['money']>;
    record: ReadonlyMap<string, OfficeWinLine['record']>;
    officeId: string;
  },
): OfficeWinLine {
  const shown = {
    money: items.money.has(items.officeId),
    record: items.record.has(items.officeId),
  };
  const next = {
    result: line.result,
    turnout: line.turnout,
    votes: line.votes,
    ballot: line.ballot,
    money: items.money.get(items.officeId) ?? null,
    record: items.record.get(items.officeId) ?? null,
  };
  return { ...next, notKnown: notKnownOf(next, shown) };
}

/** A list response holding a money or record item is never stored by a shared cache (12c 1.4). */
export function winLineNeedsNoStore(summaries: Iterable<Pick<OfficeSummary, 'winLine'>>): boolean {
  for (const summary of summaries) {
    if (summary.winLine.money !== null || summary.winLine.record !== null) {
      return true;
    }
  }
  return false;
}

/** A value sent rounded (PB-04, L-rounding); null stays null. */
function rounded(value: number | null): number | null {
  return value === null ? null : roundHalfAwayFromZero(value);
}

function toOfficeSummary(
  row: OfficeSummaryRow,
  input: {
    now: Date;
    ctx: CivicReadContext;
    persons: ReadonlyMap<string, PersonSummary>;
  },
): Omit<OfficeSummary, 'winLine'> {
  const zone = row.jurisdictionTimezone;
  const next = pickNextElection(
    {
      storedId: row.nextElectionId,
      candidates: row.electionCandidates.map(toCandidate),
      zone,
    },
    input.now,
  );
  const headline = row.electionCandidates.find((candidate) => candidate.id === next?.id);
  // Every card, row, picture and list says what stands here: no day or hour two sources differ on.
  const dispute = headline === undefined ? null : storedDispute(headline);
  const sure =
    headline === undefined || dispute === null ? null : sureWindow(storedWindow(headline), dispute);
  const filingDeadline =
    sure === null || sure.closesOn === null
      ? null
      : { date: sure.closesOn, time: sure.closesTime, timezone: zone };
  const status = officeFilingStatus(
    {
      // Never closed before the last of the days a source gives has passed.
      next:
        headline === undefined || dispute === null
          ? null
          : {
              ...standingWindow(storedWindow(headline), dispute),
              openingBasis: headline.headline_opening_not_set === true ? 'not_set_by_law' : null,
              zone,
            },
      lastElectionDate: row.lastElectionDate,
      zone,
    },
    input.now,
  );
  const nextVote = nextVoteOf(
    row.comingElections.map(({ electionDate, kind, proof }) => ({
      electionDate,
      kind,
      electionDateMeta: storedProof(input.ctx, proof, 'election_date', {
        family: fieldFamily('elections', 'election_date'),
        now: input.now,
      }),
    })),
    localDateTimeIn(zone, input.now).date,
    row.endedOn,
  );
  // The office of a government that ended has no election to file for (D-1111).
  const filingStatus = row.endedOn === null ? status : 'no_election';
  // An open filing window shortens the target of the registrations family (PIPE-freshness).
  const windowOpen = filingStatus === 'open';
  const pay = officePayForReader(row);
  // A pay kept from an older reader is still known, so no minimum stands in for it (D-1111).
  const payMinCents = pay === row ? row.payMinCents : null;
  const { entries, invalid } = fieldMetaEntries(
    row.fieldMeta,
    [
      ['payAnnualCents', 'pay_annual_cents', row.payAnnualCents],
      ['payAmountCents', 'pay_amount_cents', pay.payAmountCents],
      ['payMaxCents', 'pay_max_cents', row.payMaxCents],
      ['payMinCents', 'pay_min_cents', payMinCents],
      ['hoursPerWeek', 'hours_per_week', row.hoursPerWeek],
      ['termYears', 'term_years', row.termYears],
      ['filingFeeCents', 'filing_fee_cents', row.filingFeeCents],
    ],
    { table: 'offices', now: input.now, windowOpen },
  );
  logInvalid(input.ctx, invalid);
  const fieldMeta: OfficeSummary['fieldMeta'] = { ...entries };
  if (filingDeadline !== null) {
    // The headline track's proof covers closes_on (T-filing_tracks).
    const proof = storedProof(input.ctx, next?.proof, 'closes_on', {
      family: fieldFamily('filing_tracks', 'closes_on'),
      now: input.now,
      windowOpen,
      lastChecked: isNearDeadline(
        { opensOn: headline?.headline_opens_on ?? null, closesOn: filingDeadline.date },
        input.now,
      ),
    });
    if (proof !== null) {
      fieldMeta.filingDeadline = proof;
    }
  }
  const personal = row.impactMode === 'personal';
  const featured =
    row.featuredPersonId === null ? undefined : input.persons.get(row.featuredPersonId);
  // The featured holder's dates and their proof, only when the holder resolved (featuredOfficeholder).
  const featuredHolderSince = featured === undefined ? null : row.featuredHolderSince;
  const featuredHolderTermEnd = featured === undefined ? null : row.featuredHolderTermEnd;
  const holder = fieldMetaEntries(
    row.featuredHolderFieldMeta,
    [
      ['featuredHolderSince', 'since', featuredHolderSince],
      ['featuredHolderTermEnd', 'term_end', featuredHolderTermEnd],
    ],
    { table: 'officeholders', now: input.now, windowOpen },
  );
  logInvalid(input.ctx, holder.invalid);
  Object.assign(fieldMeta, holder.entries);
  // The featured holder's party in this office's context (D-944); the proof of partisan is read
  // only when it decides the label.
  const featuredHolderParty =
    featured === undefined
      ? null
      : partyLabelInOffice(
          featured.partyLabel,
          {
            partisan: row.partisan,
            partisanMeta:
              row.partisan === false && isRecord(row.fieldMeta)
                ? storedProof(input.ctx, row.fieldMeta['partisan'], 'partisan', {
                    family: fieldFamily('offices', 'partisan'),
                    now: input.now,
                    windowOpen,
                  })
                : null,
          },
          input.now,
        );
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    officeTypeId: row.officeTypeId,
    level: row.level,
    electorate: row.electorate,
    state: row.state,
    jurisdiction: {
      id: row.jurisdictionId,
      name: row.jurisdictionName,
      kind: row.jurisdictionKind,
      state: row.jurisdictionState,
      website: sendableAddress(row.jurisdictionWebsite),
      timezone: zone,
    },
    district: {
      id: row.districtId,
      tileId: row.districtTileId,
      name: row.districtName,
      level: row.districtLevel,
      geometryQuality: row.districtGeometryQuality,
    },
    outline: outlineOf(row),
    placeholder: row.placeholder,
    completeness: row.completeness,
    partisan: row.partisan,
    partySelection: row.partySelection,
    seats: row.seats,
    seatsKnown: row.seatsKnown,
    bodySize: row.bodySize,
    seatsUpNext: row.seatsUpNext,
    payAnnualCents: row.payAnnualCents,
    payKind: pay.payKind,
    payAmountCents: pay.payAmountCents,
    payPeriod: pay.payPeriod,
    payMaxCents: row.payMaxCents,
    payMaxPeriod: row.payMaxPeriod,
    payMaxAnnualCents: row.payMaxAnnualCents,
    // Shown as the law's minimum and never pay: paySort below does not read it (D-1111).
    payMinCents,
    payMinPeriod: payMinCents === null ? null : row.payMinPeriod,
    payMinAnnualCents: payMinCents === null ? null : row.payMinAnnualCents,
    // L-pay-rank as J-score.offices stored it: an "up to" figure stays marked.
    paySort: { cents: row.paySortCents, basis: row.paySortBasis },
    // From the pay shown, as J-score.offices stores them for the orders by them.
    termPayCents: termPayCents(row.payAnnualCents, row.termYears),
    effectiveHourlyCents: effectiveHourlyCents(row.payAnnualCents, row.hoursPerWeek),
    hoursPerWeek: row.hoursPerWeek,
    fitsDayJob: row.fitsDayJob,
    fullTime: row.fullTime,
    signaturesRequired: row.signaturesRequired,
    filingFeeCents: row.filingFeeCents,
    costToRunCents: row.costToRunCents,
    ease: row.ease,
    easeConfidence: row.easeConfidence,
    // Sorting and filtering use the unrounded values; the response carries whole numbers (PB-04).
    impact: rounded(row.impactExact),
    impactMode: row.impactMode,
    impactIssueId: row.impactIssueId,
    opportunity: rounded(row.opportunityExact),
    // L-overall: the unrounded Opportunity times both stored factors, rounded for sending.
    overall: rounded(row.overallExact),
    votesToWin: row.votesToWin,
    votesLow: row.votesLow,
    votesHigh: row.votesHigh,
    votesEstimated: row.votesEstimated,
    nextElection:
      next === null
        ? null
        : { id: next.id, electionDate: next.electionDate, kind: next.kind, party: next.party },
    nextVote:
      nextVote === null
        ? null
        : {
            electionDate: nextVote.electionDate,
            kind: nextVote.kind,
            expected: nextVote.electionDateMeta?.derived !== undefined,
          },
    filingOpens: sure === null ? null : sure.opensOn,
    filingDeadline,
    filingStatus,
    headlineIssueId: personal ? row.headlineIssueId : row.singleIssueHeadlineId,
    issues: row.issues,
    featuredOfficeholder: featured ?? null,
    featuredHolderSince,
    featuredHolderTermEnd,
    featuredHolderTermEndedOn: row.featuredHolderTermEndedOn,
    featuredHolderParty,
    openSeat: row.openSeat,
    lastResult: lastResultOf(row, input.ctx.log),
    electoral: electoralOf(row, input.ctx),
    fieldMeta,
    retiredAt: row.retiredAt,
    endedOn: row.endedOn,
    // L-office-summary step 4: the viewer's open declaration, null when logged out (00 6.10).
    viewer: {
      following: row.following,
      bookmarked: row.bookmarked,
      running: row.viewerDeclarationId !== null,
      declarationId: row.viewerDeclarationId,
    },
  };
}

/** An OfficeSummary with the unrounded Impact and the row it was built from, neither of which is sent. */
export type OfficeSummaryEntry = {
  summary: OfficeSummary;
  impactExact: number | null;
  row: OfficeSummaryRow;
};

/** What a summary read takes beside the ids and the viewer. */
type OfficeSummaryReadInput = {
  ids: readonly string[];
  viewerId: string | null;
  now: Date;
  ctx: CivicReadContext;
  singleIssueId?: string | null;
  /** A public page: no viewer (D-949); the record item reads each office's impactIssueId. */
  publicPage?: boolean;
};

/**
 * The holder up next of a summary as the win line builders take it: the featured holder as read,
 * also where step 8 took the portrait off a live body's card (12c 13.1, D-948); null with none or
 * when the person does not resolve.
 */
function winLineHolderRef(
  row: OfficeSummaryRow,
  persons: ReadonlyMap<string, PersonSummary>,
): HolderUpNextRef | null {
  const holder = row.winLineHolder;
  const person = holder === null ? undefined : persons.get(holder.personId);
  if (holder === null || person === undefined) {
    return null;
  }
  return {
    personId: person.id,
    slug: person.slug,
    name: person.name,
    cashOnHandCents: holder.cashOnHandCents,
    cashAsOf: holder.cashAsOf,
  };
}

/** OfficeSummary of each id with the viewer's flags (L-office-summary); viewerId null gives single-issue mode and flags false. */
export async function loadOfficeSummaries(
  db: Db | Tx,
  input: OfficeSummaryReadInput,
): Promise<Map<string, OfficeSummary>> {
  const entries = await loadOfficeSummaryEntries(db, input);
  return new Map([...entries].map(([id, entry]) => [id, entry.summary]));
}

/**
 * loadOfficeSummaries with each summary's unrounded Impact and row beside it, for the office page's
 * Impact block (L-impact-office) and win path. The win line's money and record items come from one
 * batched call of each builder for the whole page (step 8c, D-948).
 */
export async function loadOfficeSummaryEntries(
  db: Db | Tx,
  input: OfficeSummaryReadInput,
): Promise<Map<string, OfficeSummaryEntry>> {
  const singleIssueId = input.singleIssueId ?? null;
  const rows = await officeSummaryRows(db, {
    officeIds: [...new Set(input.ids)],
    viewerId: input.viewerId,
    singleIssueId,
    todayPagoPago: localDateTimeIn(PREFILTER_ZONE, input.now).date,
    now: input.now,
  });
  // The featured holders, and the win line's holders a live body's card keeps (step 8).
  const personIds = rows.flatMap((row) => [
    ...(row.featuredPersonId === null ? [] : [row.featuredPersonId]),
    ...(row.winLineHolder === null ? [] : [row.winLineHolder.personId]),
  ]);
  const persons =
    personIds.length === 0
      ? new Map<string, PersonSummary>()
      : await loadPersonSummaries(db, {
          ids: [...new Set(personIds)],
          viewerId: input.viewerId,
          now: input.now,
          ctx: input.ctx,
        });
  const built = rows.map((row) => {
    const summary = toOfficeSummary(row, { now: input.now, ctx: input.ctx, persons });
    return {
      row,
      summary,
      line: winLineOf(row, summary),
      holder: winLineHolderRef(row, persons),
    };
  });
  const items = await winLineItems(built, input);
  const result = new Map<string, OfficeSummaryEntry>();
  for (const { row, summary, line } of built) {
    result.set(row.id, {
      summary: {
        ...summary,
        winLine: withWinLineItems(line, { ...items, officeId: row.id }),
      },
      impactExact: row.impactExact,
      row,
    });
  }
  return result;
}

/** The money and record items of a page of win lines: one call of each builder (D-948); none without the dependencies. */
async function winLineItems(
  built: ReadonlyArray<{
    row: OfficeSummaryRow;
    summary: Pick<OfficeSummary, 'level'>;
    holder: HolderUpNextRef | null;
  }>,
  input: OfficeSummaryReadInput,
): Promise<{
  money: ReadonlyMap<string, OfficeWinLine['money']>;
  record: ReadonlyMap<string, OfficeWinLine['record']>;
}> {
  const deps = input.ctx.deps;
  if (deps === undefined || built.length === 0) {
    return { money: new Map(), record: new Map() };
  }
  const publicPage = input.publicPage ?? false;
  // The viewer's issues come with the summary statement (step 8c); a public page has no viewer.
  const viewerIssueIds = publicPage ? [] : (built[0]?.row.viewerIssueIds ?? []);
  const offices = built.map(({ row, summary, holder }) => ({
    officeId: row.id,
    state: row.state,
    officeTypeId: row.officeTypeId,
    level: summary.level,
    holder,
  }));
  const [money, record] = await Promise.all([
    buildWinLineMoney(deps, { offices, publicPage, now: input.now }),
    buildWinLineRecord(deps, {
      offices: offices.map(({ officeId, officeTypeId, holder }) => ({
        officeId,
        officeTypeId,
        holder,
      })),
      viewerIssueIds,
      publicPage,
      now: input.now,
    }),
  ]);
  return { money, record };
}

// ---------------------------------------------------------------------------------------------------
// PersonSummary

/** PersonSummary of each id, merges resolved to the survivor; roster-only people are left out. */
export function loadPersonSummaries(
  db: Db | Tx,
  input: { ids: readonly string[]; viewerId: string | null; now: Date; ctx: CivicReadContext },
): Promise<Map<string, PersonSummary>> {
  return personSummaryRows(db, { ...input, includeRosterOnly: false });
}

// ---------------------------------------------------------------------------------------------------
// Party names

/** The display name of each party key and where it was read (`parties`, D-944); a key with no row is left out. */
export async function loadPartyNames(
  db: Db | Tx,
  keys: readonly string[],
): Promise<Map<string, { name: string; sourceUrl: string | null }>> {
  const result = new Map<string, { name: string; sourceUrl: string | null }>();
  const wanted = [...new Set(keys)];
  if (wanted.length === 0) {
    return result;
  }
  // index: parties_pkey
  const rows = await db.execute<{ key: string; name: string; sourceUrl: string | null }>(
    sql`select key, name, source_url as "sourceUrl"
        from parties
        where key = any(${sql.param(wanted)}::text[])`,
    'objects',
  );
  for (const row of rows) {
    result.set(row.key, { name: row.name, sourceUrl: row.sourceUrl });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------
// ElectionView

type StoredTrack = {
  id: string;
  track: TrackKind;
  opens_on: string | null;
  /** Not in the tracks an elector contest stores. */
  opening_basis?: OpeningBasis | null | undefined;
  closes_on: string | null;
  closes_time: string | null;
  petition_opens: string | null;
  petition_due: string | null;
  fee_cents: number | null;
  signatures: number | null;
  where_to_file: string | null;
  basis: DeadlineBasis;
  source_url: string | null;
  quote: string | null;
  rule_citation: string | null;
  confidence: Confidence;
  checked_at: string;
  field_meta: unknown;
};

type StoredConflict = {
  track: TrackKind;
  field: string;
  computed?: { value?: string | null; rule_citation?: string | null } | null;
  scraped?: {
    value?: string | null;
    source_url?: string | null;
    quote?: string | null;
    checked_at?: string | null;
  } | null;
};

type ElectionDbRow = {
  id: string;
  officeId: string;
  electionDate: string;
  kind: ElectionKind;
  party: string | null;
  turnoutClass: TurnoutClass;
  filingOpens: string | null;
  filingDeadline: string | null;
  filingDeadlineTime: string | null;
  petitionDue: string | null;
  deadlineBasis: DeadlineBasis | null;
  deadlineConflict: StoredConflict[] | null;
  electionDateMeta: unknown;
  timezone: string | null;
  candidatesCount: number;
  tracks: StoredTrack[];
};

// The act-on columns of a track, wire key and stored key (FilingTrack.fieldMeta).
const TRACK_PROOF_COLUMNS = [
  ['opensOn', 'opens_on'],
  ['closesOn', 'closes_on'],
  ['closesTime', 'closes_time'],
  ['petitionOpens', 'petition_opens'],
  ['petitionDue', 'petition_due'],
  ['feeCents', 'fee_cents'],
  ['signatures', 'signatures'],
  ['whereToFile', 'where_to_file'],
] as const satisfies ReadonlyArray<readonly [keyof FilingTrack['fieldMeta'], keyof StoredTrack]>;

function toFilingTrack(
  track: StoredTrack,
  zone: string | null,
  ctx: CivicReadContext,
  read: { now: Date; windowOpen: boolean; lastChecked: boolean },
): FilingTrack {
  const stored = isRecord(track.field_meta) ? track.field_meta : {};
  const fieldMeta: FilingTrack['fieldMeta'] = {};
  for (const [wireKey, storedKey] of TRACK_PROOF_COLUMNS) {
    if (track[storedKey] === null) {
      continue;
    }
    const opts: FieldMetaOptions = {
      family: fieldFamily('filing_tracks', storedKey),
      now: read.now,
      windowOpen: read.windowOpen,
      lastChecked: read.lastChecked,
    };
    if (Object.hasOwn(stored, storedKey)) {
      const meta = storedProof(ctx, stored[storedKey], storedKey, opts);
      if (meta !== null) {
        fieldMeta[wireKey] = meta;
      }
    } else {
      // A column with no entry of its own shares the track's proof (T-filing_tracks).
      fieldMeta[wireKey] = {
        ...addressOf(track.source_url),
        quote: track.quote,
        confidence: track.confidence,
        checkedAt: track.checked_at,
        ruleCitation: track.rule_citation,
        ...freshnessOf(track.checked_at, opts),
        secondSourceUrl: null,
        conflict: null,
      };
    }
  }
  return {
    id: track.id,
    track: track.track,
    opensOn: track.opens_on,
    openingBasis: track.opening_basis ?? null,
    closesOn: track.closes_on,
    closesTime: track.closes_time,
    timezone: zone,
    petitionOpens: track.petition_opens,
    petitionDue: track.petition_due,
    feeCents: track.fee_cents,
    signatures: track.signatures,
    whereToFile: track.where_to_file,
    basis: track.basis,
    sourceUrl: sendableAddress(track.source_url),
    quote: track.quote,
    ruleCitation: track.rule_citation,
    confidence: track.confidence,
    checkedAt: track.checked_at,
    fieldMeta,
  };
}

function toConflict(item: StoredConflict): NonNullable<ElectionView['deadlineConflict']>[number] {
  return {
    track: item.track,
    field: item.field,
    computed: {
      value: item.computed?.value ?? null,
      ruleCitation: item.computed?.rule_citation ?? null,
    },
    scraped: {
      value: item.scraped?.value ?? null,
      sourceUrl: sendableAddress(item.scraped?.source_url ?? null),
      quote: item.scraped?.quote ?? null,
      checkedAt: item.scraped?.checked_at ?? null,
    },
  };
}

/** ElectionView of each id, with its tracks in track order and its candidacy count. */
export async function loadElectionViews(
  db: Db | Tx,
  input: { ids: readonly string[]; now: Date; ctx: CivicReadContext },
): Promise<Map<string, ElectionView>> {
  const result = new Map<string, ElectionView>();
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) {
    return result;
  }
  // index: elections_pkey, offices_pkey, jurisdictions_pkey
  // index: filing_tracks_track_key (election prefix), candidacies_election
  const rows = await db.execute<ElectionDbRow>(
    sql`select e.id,
               e.office_id as "officeId",
               e.election_date::text as "electionDate",
               e.kind,
               e.party,
               e.turnout_class as "turnoutClass",
               e.filing_opens::text as "filingOpens",
               e.filing_deadline::text as "filingDeadline",
               to_char(e.filing_deadline_time, 'HH24:MI') as "filingDeadlineTime",
               e.petition_due::text as "petitionDue",
               e.deadline_basis as "deadlineBasis",
               e.deadline_conflict as "deadlineConflict",
               e.field_meta -> 'election_date' as "electionDateMeta",
               ${officeZoneSql('j')} as timezone,
               (select count(*) from candidacies c
                where c.election_id = e.id
                  and not ${personTakenDown(sql`c.person_id`)})::int as "candidatesCount",
               coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', ft.id,
                          'track', ft.track,
                          'opens_on', ft.opens_on,
                          'opening_basis', ft.opening_basis,
                          'closes_on', ft.closes_on,
                          'closes_time', to_char(ft.closes_time, 'HH24:MI'),
                          'petition_opens', ft.petition_opens,
                          'petition_due', ft.petition_due,
                          'fee_cents', ft.fee_cents,
                          'signatures', ft.signatures,
                          'where_to_file', ft.where_to_file,
                          'basis', ft.basis,
                          'source_url', ft.source_url,
                          'quote', ft.quote,
                          'rule_citation', ft.rule_citation,
                          'confidence', ft.confidence,
                          'checked_at', ${isoInstant(sql`ft.checked_at`)},
                          'field_meta', ft.field_meta)
                        order by array_position(array['party_primary', 'nonpartisan', 'independent',
                                                      'write_in', 'incumbent'], ft.track))
                 from filing_tracks ft
                 where ft.election_id = e.id), '[]'::jsonb) as tracks
        from elections e
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where e.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  for (const row of rows) {
    const zone = row.timezone;
    const main = {
      opensOn: row.filingOpens,
      closesOn: row.filingDeadline,
      closesTime: row.filingDeadlineTime,
      petitionDue: row.petitionDue,
    };
    const dispute = headlineDispute(
      main,
      row.tracks.map((track) => ({
        track: track.track,
        opensOn: track.opens_on,
        closesOn: track.closes_on,
        closesTime: track.closes_time,
        petitionDue: track.petition_due,
      })),
      row.deadlineConflict,
    );
    const filingStatus = filingStatusFor(
      {
        ...standingWindow(main, dispute),
        openingBasis: row.tracks.some(
          (track) =>
            track.closes_on === row.filingDeadline && track.opening_basis === 'not_set_by_law',
        )
          ? 'not_set_by_law'
          : null,
        zone,
      },
      input.now,
    );
    const read = { now: input.now, windowOpen: filingStatus === 'open' };
    // A near track and the election of one are stored with their last check (D-1119).
    const tracks = row.tracks.map((track) => ({
      track,
      lastChecked: isNearDeadline(
        { opensOn: track.opens_on, closesOn: track.closes_on },
        input.now,
      ),
    }));
    result.set(row.id, {
      id: row.id,
      officeId: row.officeId,
      electionDate: row.electionDate,
      electionDateMeta: storedProof(input.ctx, row.electionDateMeta, 'election_date', {
        family: fieldFamily('elections', 'election_date'),
        ...read,
        lastChecked: tracks.some(({ lastChecked }) => lastChecked),
      }),
      kind: row.kind,
      party: row.party,
      turnoutClass: row.turnoutClass,
      filingOpens: row.filingOpens,
      filingDeadline:
        row.filingDeadline === null
          ? null
          : { date: row.filingDeadline, time: row.filingDeadlineTime, timezone: zone },
      petitionDue: row.petitionDue,
      deadlineBasis: row.deadlineBasis,
      deadlineConflict: row.deadlineConflict === null ? null : row.deadlineConflict.map(toConflict),
      filingStatus,
      tracks: tracks.map(({ track, lastChecked }) =>
        toFilingTrack(track, zone, input.ctx, { ...read, lastChecked }),
      ),
      candidatesCount: row.candidatesCount,
    });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------
// ResultView

type ResultDbRow = {
  id: string;
  electionDate: string;
  kind: ElectionKind;
  party: string | null;
  seat: string | null;
  turnoutClass: TurnoutClass;
  totalVotes: number | null;
  winnerVotes: number | null;
  marginVotes: number | null;
  contested: boolean | null;
  candidates: { name: string; party: string | null; votes: number; winner: boolean }[] | null;
  certified: boolean;
  sourceUrl: string | null;
  checkedAt: string | null;
  yesVotes: number | null;
  noVotes: number | null;
  retained: boolean | null;
  noVote: unknown;
  population18: number | null;
};

/** The yes and no votes of a retention result (O-E); null for every other kind. */
function retentionOf(row: ResultDbRow): ResultView['retention'] {
  if (row.kind !== 'retention') {
    return null;
  }
  const { yesVotes, noVotes } = row;
  const sum = yesVotes === null || noVotes === null ? 0 : yesVotes + noVotes;
  return {
    yesVotes,
    noVotes,
    // The shared rounding in TypeScript (L-rounding); null when either is null or the sum is 0.
    yesPct:
      yesVotes === null || noVotes === null || sum === 0
        ? null
        : roundHalfAwayFromZero((100 * yesVotes) / sum, 1),
    retained: row.retained,
  };
}

/**
 * ResultView of each id; turnoutPct over the office district's adult population (D-532), null for a seat
 * that not every voter of the office may have voted on.
 */
export async function loadResultViews(
  db: Db | Tx,
  input: { ids: readonly string[]; log: Pick<Logger, 'warn'> },
): Promise<Map<string, ResultView>> {
  const result = new Map<string, ResultView>();
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) {
    return result;
  }
  // index: results_pkey, offices_pkey, districts_pkey
  const rows = await db.execute<ResultDbRow>(
    sql`select r.id,
               r.election_date::text as "electionDate",
               r.kind,
               r.party,
               r.seat,
               r.turnout_class as "turnoutClass",
               r.total_votes as "totalVotes",
               r.winner_votes as "winnerVotes",
               r.margin_votes as "marginVotes",
               r.contested,
               r.candidates,
               r.certified,
               r.source_url as "sourceUrl",
               ${isoInstant(sql`r.checked_at`)} as "checkedAt",
               r.yes_votes as "yesVotes",
               r.no_votes as "noVotes",
               r.retained,
               ${storedNoVoteSql(sql`r`)} as "noVote",
               case when ${wholeElectorateSql(sql`r`)} then d.population_18 end as "population18"
        from results r
        join offices o on o.id = r.office_id
        join districts d on d.id = o.district_id
        where r.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  for (const row of rows) {
    const { totalVotes, winnerVotes, marginVotes } = countedVotes(row);
    const known =
      totalVotes !== null && row.population18 !== null && row.population18 > 0
        ? { votes: totalVotes, population: row.population18 }
        : null;
    result.set(row.id, {
      id: row.id,
      electionDate: row.electionDate,
      kind: row.kind,
      party: row.party,
      seat: row.seat,
      turnoutClass: row.turnoutClass,
      totalVotes,
      turnoutPct: known === null ? null : roundDiv(100 * known.votes, known.population),
      winnerVotes,
      marginVotes,
      contested: row.contested,
      candidates:
        row.candidates === null
          ? null
          : row.candidates.map((candidate) => ({
              name: displayPersonName(candidate.name),
              party: candidate.party,
              votes: candidate.votes,
              winner: candidate.winner,
            })),
      certified: row.certified,
      sourceUrl: sendableAddress(row.sourceUrl),
      checkedAt: row.checkedAt,
      retention: retentionOf(row),
      noVote: resultNoVote(row, input.log),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------
// ElectorContestView

type ElectorContestDbRow = {
  id: string;
  officeId: string;
  sourceKey: string;
  electionDate: string;
  state: string;
  unit: string;
  allocation: 'statewide' | 'district';
  electoralVotes: number;
  totalVotes: number | null;
  marginVotes: number | null;
  candidates: unknown;
  certified: boolean;
  ballotTracks: unknown;
  sourceUrl: string | null;
  checkedAt: string | null;
  fieldMeta: unknown;
  /** The state's zone, for the ballot tracks' deadlines. */
  timezone: string | null;
};

// The family of each proof of a contest: the apportionment is reference data; the votes are results.
const ELECTOR_CONTEST_PROOFS = [
  ['electoralVotes', 'electoral_votes', 'reference'],
  ['allocation', 'allocation', 'reference'],
  ['candidates', 'candidates', 'results'],
] as const satisfies ReadonlyArray<
  readonly [keyof ElectorContestView['fieldMeta'], string, FreshnessFamily]
>;

function electorCandidatesOf(
  stored: unknown,
  ctx: CivicReadContext,
): ElectorContestView['candidates'] {
  if (stored === null) {
    return null;
  }
  const parsed = z.array(StoredElectorCandidateSchema).safeParse(stored);
  if (!parsed.success) {
    logInvalid(ctx, ['candidates']);
    return null;
  }
  return parsed.data.map((candidate: StoredElectorCandidate) => ({
    name: displayPersonName(candidate.name),
    party: candidate.party,
    votes: candidate.votes,
    electoralVotes: candidate.electoral_votes,
    winner: candidate.winner,
  }));
}

/** The ways onto the ballot as FilingTrack (A3's presidentialTracks); null: not known yet. Each act-on value shares its track's proof. */
function ballotAccessOf(
  row: ElectorContestDbRow,
  ctx: CivicReadContext,
  now: Date,
): ElectorContestView['ballotAccess'] {
  if (row.ballotTracks === null) {
    return null;
  }
  // The stored rows are B-elector_contests' ballot tracks (A3's presidentialTracks).
  const parsed = z.array(BallotTrackSchema).safeParse(row.ballotTracks);
  if (!parsed.success) {
    logInvalid(ctx, ['ballot_tracks']);
    return null;
  }
  return parsed.data.map((track) =>
    toFilingTrack(
      // A ballot track has no row of its own: its id is the civic id of the contest's key and track.
      { ...track, id: civicId('filing_tracks', `${row.sourceKey}|${track.track}`), field_meta: {} },
      row.timezone,
      ctx,
      // A load writes every contest with its last check.
      { now, windowOpen: false, lastChecked: true },
    ),
  );
}

function toElectorContestView(
  row: ElectorContestDbRow,
  ctx: CivicReadContext,
  now: Date,
): ElectorContestView {
  const stored = isRecord(row.fieldMeta) ? row.fieldMeta : {};
  const values: Record<(typeof ELECTOR_CONTEST_PROOFS)[number][1], unknown> = {
    electoral_votes: row.electoralVotes,
    allocation: row.allocation,
    candidates: row.candidates,
  };
  const fieldMeta: ElectorContestView['fieldMeta'] = {};
  for (const [wireKey, storedKey, family] of ELECTOR_CONTEST_PROOFS) {
    if (values[storedKey] === null || !Object.hasOwn(stored, storedKey)) {
      continue;
    }
    const meta = storedProof(ctx, stored[storedKey], storedKey, {
      family,
      now,
      certified: row.certified,
      electionDate: row.electionDate,
      lastChecked: true,
    });
    if (meta !== null) {
      fieldMeta[wireKey] = meta;
    }
  }
  const total = row.totalVotes;
  const margin = row.marginVotes;
  return {
    id: row.id,
    electionDate: row.electionDate,
    state: row.state,
    unit: row.unit,
    allocation: row.allocation,
    electoralVotes: row.electoralVotes,
    totalVotes: total,
    marginVotes: margin,
    // Points in TypeScript with the shared rounding (L-rounding).
    marginPoints:
      margin !== null && total !== null && total > 0
        ? roundHalfAwayFromZero((100 * margin) / total, 1)
        : null,
    candidates: electorCandidatesOf(row.candidates, ctx),
    certified: row.certified,
    ballotAccess: ballotAccessOf(row, ctx, now),
    sourceUrl: sendableAddress(row.sourceUrl),
    checkedAt: row.checkedAt,
    fieldMeta,
  };
}

/**
 * The elector contests of each office id (OfficeDetail.electorContests, D-943): those of its target
 * election (offices.next_election_id), then those of its newest past election, each by state then
 * unit. An office with no contest, which is every office but the President's and the Vice
 * President's, has no entry, and its caller reads [].
 */
export async function loadElectorContests(
  db: Db | Tx,
  input: { ids: readonly string[]; now: Date; ctx: CivicReadContext },
): Promise<Map<string, ElectorContestView[]>> {
  const ids = [...new Set(input.ids)];
  const result = new Map<string, ElectorContestView[]>();
  if (ids.length === 0) {
    return result;
  }
  // The nation has no zone of its own (jurisdictions.timezone null): its today is the fallback
  // zone's (L-days-until).
  const today = localDateTimeIn(null, input.now).date;
  // index: offices_pkey, elector_contests_election, elector_contests_contest_key (office prefix),
  // jurisdictions_source_key_key
  const rows = await db.execute<ElectorContestDbRow>(
    sql`with o as (
          select o.id, o.next_election_id from offices o
          where o.id = any(${sql.param(ids)}::uuid[])
        ), past as (
          select ec.office_id, max(ec.election_date) as election_date
          from o join elector_contests ec on ec.office_id = o.id
          where ec.election_date < ${today}::date
            and ec.election_id is distinct from o.next_election_id
          group by ec.office_id
        )
        select ec.id,
               ec.office_id as "officeId",
               ec.source_key as "sourceKey",
               ec.election_date::text as "electionDate",
               ec.state::text as "state",
               ec.unit,
               ec.allocation,
               ec.electoral_votes as "electoralVotes",
               ec.total_votes as "totalVotes",
               ec.margin_votes as "marginVotes",
               ec.candidates,
               ec.certified,
               ec.ballot_tracks as "ballotTracks",
               ec.source_url as "sourceUrl",
               ${isoInstant(sql`ec.checked_at`)} as "checkedAt",
               ec.field_meta as "fieldMeta",
               coalesce((select sj.timezone from jurisdictions sj
                         where sj.source_key = 'state:' || ec.state::text),
                        ${stateZoneSql(sql`ec.state`)}) as timezone
        from o
        join elector_contests ec on ec.office_id = o.id
        left join past p on p.office_id = o.id
        where (o.next_election_id is not null and ec.election_id = o.next_election_id)
           or (ec.election_date = p.election_date
               and ec.election_id is distinct from o.next_election_id)
        order by ec.office_id,
                 case when ec.election_id = o.next_election_id then 0 else 1 end,
                 ec.state, ec.unit collate "C"`,
    'objects',
  );
  for (const row of rows) {
    const view = toElectorContestView(row, input.ctx, input.now);
    const list = result.get(row.officeId);
    if (list === undefined) {
      result.set(row.officeId, [view]);
    } else {
      list.push(view);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------
// CandidacyView

type CandidacyDbRow = {
  id: string;
  personId: string;
  electionId: string;
  electionDate: string;
  electionKind: ElectionKind;
  electionParty: string | null;
  party: string | null;
  status: CandidacyStatus;
  statusHistory: { status: CandidacyStatus; on: string; source_url?: string | null }[];
  filedOn: string | null;
  /** The list the candidacy was first read from; its stored day is that list's. */
  source: string;
  sourceUrl: string | null;
  /** parties.name of party; null when no row names it. */
  partyName: string | null;
  /** The newest last_seen_at of the candidacy's filing rows: when its source last stated it. */
  checkedAt: string | null;
  /** The parties of every candidacy of the same person in the same election, the earliest filed first. */
  lines: { key: string; name: string | null }[];
  officePartisan: boolean | null;
  /** offices.field_meta.partisan as stored. */
  partisanMeta: unknown;
  officeId: string;
  officeSlug: string;
  officeTitle: string;
  officeState: string;
  jurisdictionName: string;
  officeRetiredAt: string | null;
};

/**
 * A candidacy's PartyLabel (L-party-label, D-944): `candidacies.party` in the office's context,
 * with the source of the candidacy and the newest time its list was read; the lines are the
 * parties of the same person's candidacies in the same election, the earliest filed first.
 */
function candidacyPartyLabel(row: CandidacyDbRow, now: Date, ctx: CivicReadContext): PartyLabel {
  const names = new Map<string, string>();
  for (const line of row.lines) {
    if (line.name !== null) {
      names.set(line.key, line.name);
    }
  }
  if (row.party !== null && row.partyName !== null) {
    names.set(row.party, row.partyName);
  }
  const partisanMeta =
    row.officePartisan === false
      ? storedProof(ctx, row.partisanMeta, 'partisan', {
          family: fieldFamily('offices', 'partisan'),
          now,
        })
      : null;
  return toPartyLabel({
    partyKey: row.party,
    officePartisan: row.officePartisan,
    lines: row.lines.map((line) => line.key),
    names,
    // A candidacy states one party on one list; it carries no second source or conflict.
    // Every match of its state stamps the time its list was read, so that time never lags.
    proof: {
      sourceUrl: row.sourceUrl,
      checkedAt: row.checkedAt,
      conflict: false,
      lastChecked: true,
    },
    officeProof:
      partisanMeta === null
        ? null
        : { sourceUrl: partisanMeta.sourceUrl, checkedAt: partisanMeta.checkedAt, conflict: false },
    now,
  });
}

/** CandidacyView of each id; a candidacy whose person does not resolve is left out. */
export async function loadCandidacyViews(
  db: Db | Tx,
  input: { ids: readonly string[]; viewerId: string | null; now: Date; ctx: CivicReadContext },
): Promise<Map<string, CandidacyView>> {
  const result = new Map<string, CandidacyView>();
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) {
    return result;
  }
  // index: candidacies_pkey, elections_pkey, offices_pkey, jurisdictions_pkey, parties_pkey
  // index: candidacy_filings_candidacy, candidacies_person_election_key (person and election prefix)
  const rows = await db.execute<CandidacyDbRow>(
    sql`select c.id,
               c.person_id as "personId",
               c.election_id as "electionId",
               e.election_date::text as "electionDate",
               e.kind as "electionKind",
               e.party as "electionParty",
               c.party,
               c.status,
               c.status_history as "statusHistory",
               c.filed_on::text as "filedOn",
               c.source,
               c.source_url as "sourceUrl",
               pa.name as "partyName",
               (select ${isoInstant(sql`max(cf.last_seen_at)`)}
                from candidacy_filings cf
                where cf.candidacy_id = c.id) as "checkedAt",
               coalesce((
                 select jsonb_agg(jsonb_build_object('key', s.party, 'name', sp.name)
                                  order by s.filed_on nulls last, s.created_at, s.id)
                 from candidacies s
                 left join parties sp on sp.key = s.party
                 where s.person_id = c.person_id
                   and s.election_id = c.election_id
                   and s.party is not null), '[]'::jsonb) as lines,
               o.partisan as "officePartisan",
               o.field_meta -> 'partisan' as "partisanMeta",
               o.id as "officeId",
               o.slug as "officeSlug",
               o.title as "officeTitle",
               o.state::text as "officeState",
               j.name as "jurisdictionName",
               ${isoInstant(sql`o.retired_at`)} as "officeRetiredAt"
        from candidacies c
        join elections e on e.id = c.election_id
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        left join parties pa on pa.key = c.party
        where c.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  const personIds = rows.map((row) => row.personId);
  const [persons, links] = await Promise.all([
    personSummaryRows(db, {
      ids: personIds,
      viewerId: input.viewerId,
      includeRosterOnly: false,
      now: input.now,
      ctx: input.ctx,
    }),
    loadCampaignLinks(db, { ids: personIds, now: input.now }),
  ]);
  for (const row of rows) {
    const person = persons.get(row.personId);
    if (person === undefined) {
      continue;
    }
    result.set(row.id, {
      id: row.id,
      person,
      office: {
        id: row.officeId,
        slug: row.officeSlug,
        title: row.officeTitle,
        state: row.officeState,
        jurisdictionName: row.jurisdictionName,
        retiredAt: row.officeRetiredAt,
      },
      electionId: row.electionId,
      electionDate: row.electionDate,
      electionKind: row.electionKind,
      electionParty: row.electionParty,
      party: row.party,
      partyLabel: candidacyPartyLabel(row, input.now, input.ctx),
      status: row.status,
      statusHistory: row.statusHistory.map((entry, index) => ({
        status: entry.status,
        on: entry.on,
        dayKnown: statusDayKnown(entry, index, row.filedOn),
        sourceUrl: sendableAddress(entry.source_url ?? null),
      })),
      filedOn: statedFiledOn(row),
      sourceUrl: sendableAddress(row.sourceUrl),
      campaignLinks: candidacyLinks(links.get(row.personId), row.id),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------
// FinanceReportView

// The most report deadlines an office page lists (FinanceReportView).
const OFFICE_FINANCE_REPORTS_MAX = 12;
// The most upcoming elections an office page lists (PB-38); a report of an election past them is not listed.
const OFFICE_UPCOMING_ELECTIONS_MAX = 10;

/** A finance_report_deadlines row as the readers select it. */
export type FinanceReportDbRow = {
  name: string;
  dueOn: string;
  periodStart: string | null;
  periodEnd: string | null;
  filedWith: FinanceReportView['filedWith'];
  agencyName: string | null;
  citation: string;
  sourceUrl: string;
  quote: string | null;
  calendarSourceUrl: string | null;
  calendarAgrees: boolean | null;
  checkedAt: string;
  /** field_meta.due_on.confidence as stored. */
  storedConfidence: unknown;
};

/** The columns of FinanceReportDbRow, from the alias `f`. */
export const FINANCE_REPORT_COLUMNS = sql`f.name,
       f.due_on::text as "dueOn",
       f.period_start::text as "periodStart",
       f.period_end::text as "periodEnd",
       f.filed_with as "filedWith",
       f.agency_name as "agencyName",
       f.citation,
       f.source_url as "sourceUrl",
       f.quote,
       f.calendar_source_url as "calendarSourceUrl",
       f.calendar_agrees as "calendarAgrees",
       ${isoInstant(sql`f.checked_at`)} as "checkedAt",
       f.field_meta -> 'due_on' -> 'confidence' as "storedConfidence"`;

const CONFIDENCES: readonly Confidence[] = ['high', 'medium', 'low'];

/**
 * The stored confidence of the due date; when it is missing or does not parse, the pipeline's own
 * rule (R2): the calendar agrees high, no calendar medium, a conflict low.
 */
function reportConfidence(row: FinanceReportDbRow, ctx: CivicReadContext): Confidence {
  const stored = CONFIDENCES.find((value) => value === row.storedConfidence);
  if (stored !== undefined) {
    return stored;
  }
  if (row.storedConfidence !== null && row.storedConfidence !== undefined) {
    logInvalid(ctx, ['due_on']);
  }
  return row.calendarAgrees === true ? 'high' : row.calendarAgrees === null ? 'medium' : 'low';
}

/** FinanceReportView of a selected row. */
export function toFinanceReportView(
  row: FinanceReportDbRow,
  ctx: CivicReadContext,
): FinanceReportView {
  return {
    name: row.name,
    dueOn: row.dueOn,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    filedWith: row.filedWith,
    agencyName: row.agencyName,
    citation: row.citation,
    sourceUrl: sendableAddress(row.sourceUrl),
    quote: row.quote,
    calendarSourceUrl: sendableAddress(row.calendarSourceUrl),
    calendarAgrees: row.calendarAgrees,
    checkedAt: row.checkedAt,
    confidence: reportConfidence(row, ctx),
  };
}

/**
 * The report deadlines of each office (OfficeDetail.financeReports): the live rows of the office's
 * state and type's level whose office types are null or hold the office's type, either calendar
 * reports or reports of one of the office's upcoming elections (same date and kind), due on or after
 * today in the office's zone; by due date, then name; at most 12. Every requested office that
 * resolves is in the map, with [] when none applies.
 */
export async function loadFinanceReports(
  db: Db | Tx,
  input: { ids: readonly string[]; now: Date; ctx: CivicReadContext },
): Promise<Map<string, FinanceReportView[]>> {
  const result = new Map<string, FinanceReportView[]>();
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) {
    return result;
  }
  // index: offices_pkey, office_types_pkey, jurisdictions_pkey, elections_contest_key,
  // finance_report_deadlines_state_due
  // An office with no report comes back once, with the report columns null.
  const rows = await db.execute<
    Omit<FinanceReportDbRow, 'name'> & { officeId: string; name: string | null }
  >(
    sql`with o as (
          select o.id, o.state::text as state, o.office_type_id, ot.level,
                 (${input.now.toISOString()}::timestamptz
                    at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date as today
          from offices o
          join office_types ot on ot.id = o.office_type_id
          join jurisdictions j on j.id = o.jurisdiction_id
          where o.id = any(${sql.param(ids)}::uuid[])
        )
        select o.id as "officeId", r.*
        from o
        left join lateral (
          select ${FINANCE_REPORT_COLUMNS}
          from finance_report_deadlines f
          where f.state = o.state
            and f.level = o.level
            and f.retired_at is null
            and (f.office_type_ids is null or o.office_type_id = any(f.office_type_ids))
            and f.due_on >= o.today
            and (f.election_date is null or exists (
              select 1
              from (select e.election_date, e.kind
                    from elections e
                    where e.office_id = o.id
                      and e.retired_at is null
                      and e.election_date >= o.today
                      and ${electionStandsAloneSql('e')}
                    order by e.election_date,
                             array_position(array['primary', 'primary_runoff', 'general',
                                                  'general_runoff', 'special', 'retention']::text[],
                                            e.kind),
                             e.party nulls first
                    limit ${OFFICE_UPCOMING_ELECTIONS_MAX}) u
              where u.election_date = f.election_date and u.kind = f.election_kind))
          order by f.due_on, f.name
          limit ${OFFICE_FINANCE_REPORTS_MAX}
        ) r on true
        order by o.id, r."dueOn", r.name`,
    'objects',
  );
  for (const row of rows) {
    const list = result.get(row.officeId) ?? [];
    result.set(row.officeId, list);
    if (row.name !== null) {
      list.push(toFinanceReportView({ ...row, name: row.name }, input.ctx));
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------
// CampaignLinkView

/** A person's live campaign link, with the candidacy it was read for (null for a holder's link). */
export type CampaignLinkEntry = { candidacyId: string | null; view: CampaignLinkView };

type CampaignLinkDbRow = CampaignLinkView & { personId: string; candidacyId: string | null };

/** The links of one candidacy: those read for it and those read for no candidacy, in the loader's order. */
export function candidacyLinks(
  entries: readonly CampaignLinkEntry[] | undefined,
  candidacyId: string,
): CampaignLinkView[] {
  return (entries ?? []).flatMap((entry) =>
    entry.candidacyId === null || entry.candidacyId === candidacyId ? [entry.view] : [],
  );
}

/**
 * The live campaign links of each person (PersonDetail.campaignLinks and, by candidacy,
 * CandidacyView.campaignLinks), ordered website, donate, volunteer, then by source kind. A donate or
 * volunteer link is left out unless `state_rules.candidate_tools` is on for the person's tools state
 * (L-person-resolve rule 4; D-095, R3); a person with no tools state has every tool off. A website is
 * always sent. The stored URL is served as it is and never fetched (rule 11); a link that has personal
 * data in its own address, or in its source's, is left out (D-084). A person with no link is left out
 * of the map.
 */
export async function loadCampaignLinks(
  db: Db | Tx,
  input: { ids: readonly string[]; now: Date },
): Promise<Map<string, CampaignLinkEntry[]>> {
  const result = new Map<string, CampaignLinkEntry[]>();
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) {
    return result;
  }
  // index: campaign_links_person, state_rules_pkey
  // index: candidacies_person_election_key (person prefix), elections_pkey, offices_pkey, officeholders_person
  const rows = await db.execute<CampaignLinkDbRow>(
    sql`with p as (
          select distinct cl.person_id
          from campaign_links cl
          where cl.person_id = any(${sql.param(ids)}::uuid[]) and cl.retired_at is null
        ), t as (
          select p.person_id, ${personToolsStateSql(sql`p.person_id`, input.now)} as state
          from p
        )
        select cl.person_id as "personId",
               cl.candidacy_id as "candidacyId",
               cl.kind,
               cl.url,
               cl.source_kind as "sourceKind",
               cl.source_url as "sourceUrl",
               cl.reachable,
               ${isoInstant(sql`cl.checked_at`)} as "checkedAt"
        from campaign_links cl
        join t on t.person_id = cl.person_id
        left join state_rules sr on sr.state = t.state
        where cl.retired_at is null
          and (cl.kind = 'website' or coalesce(sr.candidate_tools, false))
        order by cl.person_id,
                 array_position(array['website', 'donate', 'volunteer']::text[], cl.kind),
                 array_position(array['fec_form1', 'state_list', 'state_finance',
                                      'campaign_site']::text[], cl.source_kind),
                 cl.url, cl.id`,
    'objects',
  );
  for (const row of rows) {
    if (sendableAddress(row.url) === null || sendableAddress(row.sourceUrl) === null) {
      continue;
    }
    const list = result.get(row.personId) ?? [];
    result.set(row.personId, list);
    list.push({
      candidacyId: row.candidacyId,
      view: {
        kind: row.kind,
        url: row.url,
        sourceKind: row.sourceKind,
        sourceUrl: row.sourceUrl,
        reachable: row.reachable,
        checkedAt: row.checkedAt,
      },
    });
  }
  return result;
}
