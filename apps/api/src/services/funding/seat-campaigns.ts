import type { Db, Tx } from '@citizenrun/db';
import { seatCampaignRows } from '@citizenrun/db/records';
import type { ResultView, SeatCampaigns } from '@citizenrun/shared';
import { shareBp } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { personNames } from '../civic/person-summary.ts';
import { loadDisputedPeriods } from './disputed.ts';
import { httpsOrNull } from './figures.ts';

// What the campaigns of the winner and the runner-up raised and spent in the last races of a seat.
// The votes are the listed result's of that day, and a day with several contests gives none.

/** The most races of a seat an office page tells of. */
const SEAT_RACES_MAX = 5;

const FEDERAL = 'federal';
/** The kinds of a contest that fills a seat. */
const DECIDING: readonly ResultView['kind'][] = ['general', 'general_runoff', 'special'];

export const NO_SEAT_CAMPAIGNS: SeatCampaigns = { races: [] };

type Votes = { winner: number | null; runnerUp: number | null; marginBp: number | null };
const NO_VOTES: Votes = { winner: null, runnerUp: null, marginBp: null };

/** The votes of the one contest that filled the seat on a day. */
export function votesOf(
  results: readonly Pick<
    ResultView,
    'electionDate' | 'kind' | 'winnerVotes' | 'marginVotes' | 'totalVotes' | 'candidates'
  >[],
  electionDate: string,
): Votes {
  const [result, ...more] = results.filter(
    (each) => each.electionDate === electionDate && DECIDING.includes(each.kind),
  );
  if (result === undefined || more.length > 0) {
    return NO_VOTES;
  }
  // With several winners no one of them is "the winner" and no margin is between two campaigns.
  if ((result.candidates ?? []).filter((candidate) => candidate.winner).length > 1) {
    return NO_VOTES;
  }
  const { winnerVotes: winner, marginVotes: margin, totalVotes: total } = result;
  const runnerUp = winner === null || margin === null || margin > winner ? null : winner - margin;
  return {
    winner,
    runnerUp,
    marginBp:
      margin === null || margin < 0 || total === null || total <= 0 || margin > total
        ? null
        : shareBp(margin, total),
  };
}

function perVote(spentCents: number | null, votes: number | null): number | null {
  return spentCents === null || votes === null || votes <= 0
    ? null
    : Math.round(spentCents / votes);
}

/** The last races of an office's seat; none while the scope's money does not show. */
export async function loadSeatCampaigns(
  tx: Db | Tx,
  ctx: RecordContext,
  input: { officeId: string; moneyScope: string; results: readonly ResultView[] },
): Promise<SeatCampaigns> {
  const { moneyScope: scope } = input;
  if (!fundingShown(ctx, FEDERAL) || !fundingShown(ctx, scope)) {
    return NO_SEAT_CAMPAIGNS;
  }
  const rows = await seatCampaignRows(tx, {
    officeId: input.officeId,
    scope,
    races: SEAT_RACES_MAX,
  });
  const personIds = rows.flatMap((row) => (row.personId === null ? [] : [row.personId]));
  const [disputed, names] =
    personIds.length === 0
      ? [null, new Map<string, { name: string; slug: string }>()]
      : await Promise.all([
          loadDisputedPeriods(tx, { personIds, scopes: [scope] }),
          personNames(tx, personIds),
        ]);
  const races = new Map<string, SeatCampaigns['races'][number]>();
  for (const row of rows) {
    const { personId, electionDate, cycle } = row;
    if (personId !== null && disputed?.figures({ personId, scope, cycle }) === true) {
      continue;
    }
    const votes = votesOf(input.results, electionDate);
    const race = races.get(electionDate) ?? {
      electionDate,
      cycle,
      marginBp: votes.marginBp,
      campaigns: [],
    };
    const own = row.finish === 'winner' ? votes.winner : votes.runnerUp;
    const person = personId === null ? undefined : names.get(personId);
    race.campaigns.push({
      finish: row.finish,
      name: person?.name ?? null,
      slug: person?.slug ?? null,
      raisedCents: row.totalReceiptsCents,
      spentCents: row.totalSpentCents,
      votes: own,
      spentPerVoteCents: perVote(row.totalSpentCents, own),
      through: row.through,
      sourceUrl: httpsOrNull(row.sourceUrl),
    });
    races.set(electionDate, race);
  }
  return { races: [...races.values()] };
}
