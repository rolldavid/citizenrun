import type { Db, Tx } from '@citizenrun/db';
import { seatCampaignRows, seatContestsOf } from '@citizenrun/db/records';
import type { SeatCampaignRow, SeatContest, SeatContests } from '@citizenrun/db/records';
import type { SeatCampaigns } from '@citizenrun/shared';
import { shareBp } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { personNames } from '../civic/person-summary.ts';
import { loadDisputedPeriods } from './disputed.ts';
import { httpsOrNull } from './figures.ts';
import { measureOf } from './race-campaigns.ts';

// What the campaigns of the winner and the runner-up raised and spent in the last races of a seat.
// Who won, the votes and the margin are said only where one contest proves them: a certified result
// of an office with one seat, whose only winner is the person of the winner's row; and who came
// second only where that result places the person of the runner-up's row second (D-1169). Any other
// campaign stands with its name and its money alone.

/** The most races of a seat an office page tells of. */
const SEAT_RACES_MAX = 5;

const FEDERAL = 'federal';

type Race = SeatCampaigns['races'][number];
type Names = ReadonlyMap<string, { id: string; name: string; slug: string }>;

/** The votes of a contest's winner and runner-up, and the lead as a share of all votes. */
export type ContestVotes = {
  winner: number | null;
  runnerUp: number | null;
  marginBp: number | null;
  tied: boolean;
};

const NO_VOTES: ContestVotes = { winner: null, runnerUp: null, marginBp: null, tied: false };

/** The votes of a contest; with one candidate, or no votes for another, there is no lead to say. */
export function votesOf(contest: SeatContest): ContestVotes {
  const { winnerVotes: winner, marginVotes: margin, totalVotes: total } = contest;
  if (
    contest.contested === false ||
    contest.candidates < 2 ||
    winner === null ||
    margin === null ||
    margin < 0 ||
    margin >= winner
  ) {
    return { ...NO_VOTES, winner };
  }
  return {
    winner,
    runnerUp: winner - margin,
    marginBp:
      margin === 0 || total === null || total < winner + (winner - margin)
        ? null
        : // A lead of a few votes is still a lead.
          Math.max(1, shareBp(margin, total)),
    tied: margin === 0,
  };
}

function perVote(spentCents: number | null, votes: number | null): number | null {
  return spentCents === null || votes === null || votes <= 0
    ? null
    : Math.round(spentCents / votes);
}

/** The contests of a day that the person of a winner's row won, as the official results say. */
function wonBy(
  row: SeatCampaignRow,
  contests: readonly SeatContest[],
  names: Names,
): SeatContest[] {
  const own = row.personId === null ? undefined : names.get(row.personId)?.id;
  return own === undefined
    ? []
    : contests.filter(
        (each) =>
          each.certified &&
          each.winners === 1 &&
          each.winnerId !== null &&
          names.get(each.winnerId)?.id === own,
      );
}

type Placed = { row: SeatCampaignRow; finish: Race['campaigns'][number]['finish'] };
type PlacedRace = { kind: Race['kind']; votes: ContestVotes; placed: Placed[] };

/** The rows of one day, each with the contest it is of as far as the results prove it. */
function racesOfDay(
  rows: readonly SeatCampaignRow[],
  seat: SeatContests,
  names: Names,
): PlacedRace[] {
  const contests = seat.contests.filter((each) => each.electionDate === rows[0]?.electionDate);
  const [only, ...others] = contests;
  const kindOfDay = only !== undefined && others.length === 0 ? only.kind : null;
  const idOf = (row: SeatCampaignRow): string | undefined => names.get(row.personId ?? '')?.id;
  // Two accounts of one person are each a part of what the campaign raised, so neither is its money.
  const alone = (row: SeatCampaignRow): boolean =>
    rows.filter((each) => each.finish === row.finish && idOf(each) === idOf(row)).length === 1;
  const won: PlacedRace[] = [];
  const rest: SeatCampaignRow[] = [];
  for (const row of rows) {
    const proven =
      seat.oneSeat && row.finish === 'winner' && alone(row) ? wonBy(row, contests, names) : [];
    const [contest] = proven;
    // The same person may have won both contests of a day: they won, and the votes are of neither.
    if (contest === undefined) {
      rest.push(row);
    } else if (proven.length > 1) {
      won.push({ kind: null, votes: NO_VOTES, placed: [{ row, finish: 'winner' }] });
    } else {
      won.push({
        kind: contest.kind,
        votes: votesOf(contest),
        placed: [{ row, finish: 'winner' }],
      });
    }
  }
  const left: Placed[] = [];
  const [first] = won;
  // The day's one contest is the one every campaign of the day was in; of two nothing says which.
  const proven = contests.length === 1 ? first : undefined;
  const second = only?.secondId == null ? undefined : names.get(only.secondId)?.id;
  for (const row of rest) {
    const own = idOf(row);
    // With no name and no place in the race there is nothing to say of a campaign.
    if (own === undefined) continue;
    const isSecond = row.finish === 'runner_up' && own === second && alone(row);
    if (proven === undefined) {
      left.push({ row, finish: null });
    } else {
      proven.placed.push({ row, finish: isSecond ? 'runner_up' : null });
    }
  }
  return left.length === 0 ? won : [...won, { kind: kindOfDay, votes: NO_VOTES, placed: left }];
}

function campaignOf({ row, finish }: Placed, votes: ContestVotes, names: Names) {
  const person = row.personId === null ? undefined : names.get(row.personId);
  const own = finish === null ? null : finish === 'winner' ? votes.winner : votes.runnerUp;
  return {
    finish,
    name: person?.name ?? null,
    slug: person?.slug ?? null,
    raisedCents: row.totalReceiptsCents,
    spentCents: row.totalSpentCents,
    votes: own,
    spentPerVoteCents: perVote(row.totalSpentCents, own),
    through: row.through,
    sourceUrl: httpsOrNull(row.sourceUrl),
  };
}

/** The last races of an office's seat; none while the scope's money does not show. */
export async function loadSeatCampaigns(
  tx: Db | Tx,
  ctx: RecordContext,
  input: { officeId: string; moneyScope: string; today: string },
): Promise<SeatCampaigns> {
  const { moneyScope: scope } = input;
  const measure = measureOf(scope);
  if (!fundingShown(ctx, FEDERAL) || !fundingShown(ctx, scope)) {
    return { measure, races: [] };
  }
  const which = { officeId: input.officeId, scope, races: SEAT_RACES_MAX };
  const [rows, seat] = await Promise.all([
    seatCampaignRows(tx, which),
    seatContestsOf(tx, { ...which, today: input.today }),
  ]);
  const personIds = rows.flatMap((row) => (row.personId === null ? [] : [row.personId]));
  const placedIds = seat.contests
    .flatMap((each) => [each.winnerId, each.secondId])
    .filter((id) => id !== null);
  const [disputed, names] =
    personIds.length === 0
      ? [null, new Map<string, { id: string; name: string; slug: string }>()]
      : await Promise.all([
          loadDisputedPeriods(tx, { personIds, scopes: [scope] }),
          personNames(tx, [...new Set([...personIds, ...placedIds])]),
        ]);
  const byDay = new Map<string, SeatCampaignRow[]>();
  for (const row of rows) {
    const { personId, electionDate, cycle } = row;
    if (personId === null || disputed?.figures({ personId, scope, cycle }) !== true) {
      byDay.set(electionDate, [...(byDay.get(electionDate) ?? []), row]);
    }
  }
  const races = [...byDay].flatMap(([electionDate, ofDay]) =>
    racesOfDay(ofDay, seat, names).map(({ kind, votes, placed }): Race => {
      const [first] = placed;
      return {
        electionDate,
        kind,
        cycle: first?.row.cycle ?? 0,
        // A special election fills what is left of a term; beside a regular one it is not the last.
        last:
          electionDate === seat.newestOn &&
          first?.finish === 'winner' &&
          (kind !== 'special' ||
            seat.contests.filter((each) => each.electionDate === electionDate).length === 1),
        marginBp: votes.marginBp,
        tied: votes.tied,
        campaigns: placed.map((each) => campaignOf(each, votes, names)),
      };
    }),
  );
  return { measure, races };
}
