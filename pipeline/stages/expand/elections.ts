// The elections of every office with a schedule (PIPE-expand step 8): this stage's offices and the
// legislative and congressional offices of stage 2, each contest of the window an election row
// with its turnout class and the proof of its date. A congressional office whose next regular
// general lies beyond the window gets that one election too (D-940).
import { BElectionSchema } from '@citizenrun/shared';
import type { BElection } from '@citizenrun/shared';
import type { StateRules } from '@citizenrun/rules';
import { resolve } from '../../lib/confidence.ts';
import { federalOfficeOf, nextFederalGeneral } from '../federal.ts';
import { officeContests } from '../shared/contests.ts';
import type { WindowContest } from '../shared/contests.ts';
import { computedEvidence } from '../shared/evidence.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { turnoutClasses, turnoutKey } from './turnout.ts';
import type { DatedContest } from './turnout.ts';

export type ElectionRef = { readonly ref: OfficeRefRow; readonly statewide: boolean };

/** The rules' contests of a stage 2 congressional office with no general after `today` gain its next. */
function withNextFederal(
  ref: OfficeRefRow,
  contests: readonly WindowContest[],
  today: string,
): readonly WindowContest[] {
  const federal = ref.origin === 's02-known' ? federalOfficeOf(ref) : null;
  if (federal === null || contests.some((c) => c.kind === 'general' && c.date > today)) {
    return contests;
  }
  return [...contests, nextFederalGeneral(federal, today)];
}

/**
 * The election rows of `refs`, each office's contests by slug for its seats up next, and the number
 * of offices whose election years no cited source gives (D-923). With no rules module there are none.
 */
export function buildElections(input: {
  readonly refs: readonly ElectionRef[];
  readonly rules: StateRules | null;
  readonly state: string;
  readonly today: string;
  readonly now: Date;
  readonly newestRetrievedOn: string | null;
}): {
  readonly elections: readonly BElection[];
  readonly contestsBySlug: ReadonlyMap<string, readonly WindowContest[]>;
  readonly yearsUnknown: number;
} {
  const contestsBySlug = new Map<string, readonly WindowContest[]>();
  const rules = input.rules;
  if (rules === null) {
    return { elections: [], contestsBySlug, yearsUnknown: 0 };
  }
  let yearsUnknown = 0;
  const dated: DatedContest[] = [];
  const pending: { ref: OfficeRefRow; contest: WindowContest }[] = [];
  for (const { ref, statewide } of input.refs) {
    const office = officeContests(ref, input.state, rules, input.today);
    if (office.yearsUnknown) {
      yearsUnknown += 1;
    }
    const contests = withNextFederal(ref, office.contests, input.today);
    contestsBySlug.set(ref.slug, contests);
    for (const contest of contests) {
      dated.push({
        state: input.state,
        date: contest.date,
        kind: contest.kind,
        party: contest.party,
        officeTypeId: ref.office_type_id,
        statewide,
      });
      pending.push({ ref, contest });
    }
  }
  const classes = turnoutClasses(dated);
  const elections: BElection[] = [];
  const seen = new Set<string>();
  for (const { ref, contest } of pending) {
    const sourceKey = `${ref.slug}|${turnoutKey(contest)}`;
    if (seen.has(sourceKey)) {
      continue;
    }
    seen.add(sourceKey);
    const evidence = computedEvidence(
      contest.date,
      contest.dateCitation,
      input.newestRetrievedOn,
      input.now,
    );
    const { meta } = resolve('election_date', [evidence], input.now);
    elections.push(
      BElectionSchema.parse({
        source_key: sourceKey,
        office_key: ref.slug,
        election_date: contest.date,
        kind: contest.kind,
        party: contest.party,
        turnout_class: classes.get(turnoutKey(contest)),
        deadline_conflict: null,
        field_meta: meta === null ? {} : { election_date: meta },
      }),
    );
  }
  return { elections, contestsBySlug, yearsUnknown };
}
