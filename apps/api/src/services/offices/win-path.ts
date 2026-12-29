import type { OfficeSummaryRow } from '@citizenrun/db';
import { runPlanTemplate } from '@citizenrun/rules';
import type {
  OfficeDetail,
  OfficeSummary,
  WinBallotPart,
  WinMoneyPart,
  WinPath,
  WinProof,
  WinRecordPart,
  WinResultPart,
  WinVotesPart,
} from '@citizenrun/shared';
import { roundHalfAwayFromZero, sendableAddress } from '@citizenrun/shared';

// "What it takes to win" (D-943): the last result, votes to win and Ease, and getting on the ballot
// are built here from the rows the office read already holds; the money and record parts come as
// win-path-money.ts and win-path-record.ts return them, under the D-577 switches only (D-948).

/** The most supporting candidates part (e) lists (E-OFF-02's first page). */
const WIN_SUPPORT_MAX = 20;

const NO_PROOF: WinProof = { sourceUrl: null, checkedAt: null };

/** The columns of an office's summary row the win path reads (L-office-summary steps 6, 8b and 8c). */
export type WinPathRow = Pick<
  OfficeSummaryRow,
  | 'electionCandidates'
  | 'lastResultElectionDate'
  | 'lastResultTurnoutCheckedAt'
  | 'lastResultConflict'
  | 'retentionResultId'
  | 'retentionElectionDate'
  | 'retentionYesVotes'
  | 'retentionNoVotes'
  | 'retentionTotalVotes'
  | 'retentionCertified'
  | 'retentionRetained'
  | 'retentionSourceUrl'
  | 'retentionCheckedAt'
  | 'retentionTurnoutBasis'
  | 'retentionTurnoutDenominator'
  | 'retentionTurnoutSourceUrl'
  | 'retentionTurnoutConflict'
  | 'retentionTurnoutCheckedAt'
>;

/** The summary keys the win path reads. */
export type WinPathSummary = Pick<
  OfficeSummary,
  | 'slug'
  | 'state'
  | 'officeTypeId'
  | 'jurisdiction'
  | 'lastResult'
  | 'votesToWin'
  | 'votesLow'
  | 'votesHigh'
  | 'votesEstimated'
  | 'ease'
  | 'easeConfidence'
  | 'openSeat'
  | 'nextElection'
  | 'filingDeadline'
  | 'filingStatus'
  | 'fieldMeta'
>;

/** The keys of the office page's detail (without its win path, which is built from it) the win path reads. */
export type WinPathDetail = Pick<
  Omit<OfficeDetail, 'winPath'>,
  'votesBasis' | 'decidedIn' | 'easeInputs' | 'nextElectionDetail' | 'financeReports' | 'candidates'
>;

/** Everything buildWinPath reads. */
export type WinPathInput = {
  summary: WinPathSummary;
  detail: WinPathDetail;
  row: WinPathRow;
  money: WinMoneyPart;
  record: WinRecordPart;
  /** Today in the office's zone (YYYY-MM-DD): the run plan in force is the one of this date. */
  today: string;
};

/** 10000 x ballots / base, rounded half away from zero (L-rounding); null when either is null or 0: a total of no votes is no count. */
export function turnoutRateBp(ballots: number | null, base: number | null): number | null {
  if (ballots === null || ballots === 0 || base === null || base === 0) {
    return null;
  }
  return roundHalfAwayFromZero((10000 * ballots) / base);
}

/**
 * The turnout of a result that may be stated as a figure: null where a second official count of the
 * voters differs, as a share of either would look exact.
 */
export function statedTurnoutBp(
  ballots: number | null,
  voters: { readonly denominator: number | null; readonly conflict: unknown },
): number | null {
  return voters.conflict === null ? turnoutRateBp(ballots, voters.denominator) : null;
}

/** 100 x yes / (yes + no) to one decimal (L-rounding); null when either is null or both are 0. */
export function yesPointsOf(yes: number | null, no: number | null): number | null {
  if (yes === null || no === null || yes + no === 0) {
    return null;
  }
  return roundHalfAwayFromZero((100 * yes) / (yes + no), 1);
}

/** The newest retention result of a row when it is newer than the newest general (step 8c); null otherwise. */
export function newerRetentionOf(row: WinPathRow): {
  resultId: string;
  electionDate: string;
  yesVotes: number;
  noVotes: number;
  yesPoints: number;
  totalVotes: number | null;
  certified: boolean;
  /** The stored outcome under the state's threshold (D-1049); null when not stated, never guessed. */
  retained: boolean | null;
} | null {
  const date = row.retentionElectionDate;
  if (row.retentionResultId === null || date === null) {
    return null;
  }
  // Newer only by election date; a general and a retention of one day cannot exist (step 8c).
  if (row.lastResultElectionDate !== null && date <= row.lastResultElectionDate) {
    return null;
  }
  const yes = row.retentionYesVotes;
  const no = row.retentionNoVotes;
  const yesPoints = yesPointsOf(yes, no);
  if (yes === null || no === null || yesPoints === null) {
    return null;
  }
  return {
    resultId: row.retentionResultId,
    electionDate: date,
    yesVotes: yes,
    noVotes: no,
    yesPoints,
    totalVotes: row.retentionTotalVotes,
    certified: row.retentionCertified ?? false,
    retained: row.retentionRetained,
  };
}

/** The headline track's fee, signatures and where to file of the office's next election (step 8c). */
export function headlineTrackOf(
  row: Pick<WinPathRow, 'electionCandidates'>,
  electionId: string | null,
): { feeCents: number | null; signatures: number | null; whereToFile: string | null } {
  const candidate =
    electionId === null
      ? undefined
      : row.electionCandidates.find((election) => election.id === electionId);
  return {
    feeCents: candidate?.headline_fee_cents ?? null,
    signatures: candidate?.headline_signatures ?? null,
    whereToFile: candidate?.headline_where_to_file ?? null,
  };
}

/** A `checkUrl`: the jurisdiction's stored website, only an https one (rule 11). */
function checkUrlOf(summary: Pick<OfficeSummary, 'jurisdiction'>): string | null {
  const website = summary.jurisdiction.website;
  return website !== null && website.startsWith('https://') ? website : null;
}

function isHttps(url: string): boolean {
  return url.startsWith('https://');
}

/**
 * Part (a): the newest general (= OfficeSummary.lastResult), the newest retention result when it is
 * newer, the turnout of the shown result over the registered count, else the district's adults,
 * and the results conflict marker.
 */
export function resultPart(input: {
  summary: Pick<OfficeSummary, 'lastResult' | 'jurisdiction'>;
  row: WinPathRow;
}): WinResultPart {
  const { summary, row } = input;
  const general = summary.lastResult;
  const newer = newerRetentionOf(row);
  const retention: WinResultPart['retention'] =
    newer === null
      ? null
      : {
          resultId: newer.resultId,
          electionDate: newer.electionDate,
          yesVotes: newer.yesVotes,
          noVotes: newer.noVotes,
          yesPoints: newer.yesPoints,
          certified: newer.certified,
          retained: newer.retained,
          proof: {
            sourceUrl: sendableAddress(row.retentionSourceUrl),
            checkedAt: row.retentionCheckedAt,
          },
        };
  let turnout: WinResultPart['turnout'] = null;
  if (newer !== null) {
    const ballots = newer.totalVotes;
    const base = row.retentionTurnoutDenominator;
    const rateBp = statedTurnoutBp(ballots, {
      denominator: base,
      conflict: row.retentionTurnoutConflict,
    });
    if (
      ballots !== null &&
      base !== null &&
      rateBp !== null &&
      row.retentionTurnoutBasis !== null
    ) {
      turnout = {
        ballots,
        base,
        baseKind: row.retentionTurnoutBasis,
        rateBp,
        baseProof: {
          sourceUrl: sendableAddress(row.retentionTurnoutSourceUrl),
          checkedAt: row.retentionTurnoutCheckedAt,
        },
      };
    }
  } else if (general !== null) {
    const ballots = general.totalVotes;
    const base = general.turnoutDenominator;
    const rateBp = statedTurnoutBp(ballots, {
      denominator: base,
      conflict: general.turnoutConflict,
    });
    if (ballots !== null && base !== null && rateBp !== null && general.turnoutBasis !== null) {
      turnout = {
        ballots,
        base,
        baseKind: general.turnoutBasis,
        rateBp,
        baseProof: {
          sourceUrl: general.turnoutSourceUrl,
          checkedAt: row.lastResultTurnoutCheckedAt,
        },
      };
    }
  }
  return {
    status: general !== null || retention !== null ? 'known' : 'not_known',
    general,
    retention,
    turnout,
    conflict: row.lastResultConflict,
    checkUrl: checkUrlOf(summary),
  };
}

/** Part (b): votes to win and Ease as stored, with the ease_inputs row votes_to_win as the proof. */
export function votesPart(input: {
  summary: Pick<
    OfficeSummary,
    | 'votesToWin'
    | 'votesLow'
    | 'votesHigh'
    | 'votesEstimated'
    | 'ease'
    | 'easeConfidence'
    | 'openSeat'
    | 'nextElection'
    | 'jurisdiction'
  >;
  detail: Pick<WinPathDetail, 'votesBasis' | 'decidedIn' | 'easeInputs'>;
}): WinVotesPart {
  const { summary, detail } = input;
  const votesInput = detail.easeInputs?.find((item) => item.key === 'votes_to_win');
  return {
    status: summary.votesToWin === null ? 'not_known' : 'known',
    votesToWin: summary.votesToWin,
    votesLow: summary.votesLow,
    votesHigh: summary.votesHigh,
    estimated: summary.votesEstimated,
    basis: detail.votesBasis,
    ease: summary.ease,
    easeConfidence: summary.easeConfidence,
    decidedIn: detail.decidedIn,
    openSeat: summary.openSeat,
    electionDate: summary.nextElection?.electionDate ?? null,
    electionKind: summary.nextElection?.kind ?? null,
    proof:
      votesInput === undefined
        ? NO_PROOF
        : { sourceUrl: votesInput.sourceUrl, checkedAt: votesInput.checkedAt },
    checkUrl: checkUrlOf(summary),
  };
}

/**
 * Part (e): the headline track of the next fileable election (deadline, fee, signatures, where to
 * file), the run plan link, the obligations after filing (the office's finance reports, in due
 * order) and each filed candidate of that election with an https campaign link (E-OFF-02's order).
 */
export function ballotPart(input: {
  summary: Pick<
    OfficeSummary,
    | 'slug'
    | 'state'
    | 'officeTypeId'
    | 'nextElection'
    | 'filingDeadline'
    | 'filingStatus'
    | 'fieldMeta'
    | 'jurisdiction'
  >;
  detail: Pick<WinPathDetail, 'nextElectionDetail' | 'financeReports' | 'candidates'>;
  row: Pick<WinPathRow, 'electionCandidates'>;
  today: string;
}): WinBallotPart {
  const { summary, detail, row } = input;
  const next = summary.nextElection;
  const track = headlineTrackOf(row, next?.id ?? null);
  const deadline = next === null ? null : summary.filingDeadline;
  const feeCents = next === null ? null : track.feeCents;
  const signatures = next === null ? null : track.signatures;
  const meta = summary.fieldMeta.filingDeadline;
  const hasPlan = runPlanTemplate(summary.state, summary.officeTypeId, null, input.today) !== null;
  const support: WinBallotPart['support'] =
    next === null
      ? []
      : detail.candidates
          .filter((candidacy) => candidacy.electionId === next.id)
          .flatMap((candidacy) => {
            const linkOf = (kind: 'website' | 'donate' | 'volunteer') =>
              candidacy.campaignLinks.find((link) => link.kind === kind && isHttps(link.url));
            const campaign = linkOf('website');
            const donate = linkOf('donate');
            const volunteer = linkOf('volunteer');
            const first = campaign ?? donate ?? volunteer;
            if (first === undefined) {
              return [];
            }
            return [
              {
                personId: candidacy.person.id,
                name: candidacy.person.name,
                campaignUrl: campaign?.url ?? null,
                donateUrl: donate?.url ?? null,
                volunteerUrl: volunteer?.url ?? null,
                proof: { sourceUrl: first.sourceUrl, checkedAt: first.checkedAt },
              },
            ];
          })
          .slice(0, WIN_SUPPORT_MAX);
  const obligations: WinBallotPart['obligations'] =
    next === null
      ? []
      : detail.financeReports.map((report) => ({
          kind: report.name,
          dueOn: report.dueOn,
          proof: { sourceUrl: report.sourceUrl, checkedAt: report.checkedAt },
        }));
  return {
    status:
      next !== null && (deadline !== null || feeCents !== null || signatures !== null)
        ? 'known'
        : 'not_known',
    electionDate: next?.electionDate ?? null,
    electionKind: next?.kind ?? null,
    deadline,
    filingStatus: summary.filingStatus,
    feeCents,
    signatures,
    whereToFile: next === null ? null : track.whereToFile,
    conflict: (detail.nextElectionDetail?.deadlineConflict ?? null) !== null,
    proof: meta === undefined ? NO_PROOF : { sourceUrl: meta.sourceUrl, checkedAt: meta.checkedAt },
    runPlanHref: hasPlan ? `/office/${summary.slug}/run` : null,
    obligations,
    support,
    checkUrl: checkUrlOf(summary),
  };
}

/** OfficeDetail.winPath (D-943): parts (a), (b) and (e) from the civic rows, (c) and (d) as their builders return them. */
export function buildWinPath(input: WinPathInput): WinPath {
  return {
    result: resultPart(input),
    votes: votesPart(input),
    money: input.money,
    record: input.record,
    ballot: ballotPart(input),
  };
}
