// A daily build copies finance links and person cycles from the same prior full build.
// The latest link stage can have advanced separately (e.g. a chain stopped before build).
import { FUNDING_STAGE, LINKS_STAGE, MissingInput, indexLinks } from './build-inputs.ts';
import type { LinkIndexes } from './build-inputs.ts';
import type { BFinanceFilerLink, BMoneyScope } from './types.ts';

function candidatePeople(links: readonly BFinanceFilerLink[], cycles: readonly number[]) {
  const byCycle = new Map<string, Set<string>>();
  for (const link of links) {
    if (
      link.scope !== 'federal' ||
      link.filer_kind !== 'fec_candidate' ||
      link.fec_candidate_id === null ||
      !cycles.includes(link.cycle)
    ) {
      continue;
    }
    const key = `${link.fec_candidate_id}|${String(link.cycle)}`;
    const people = byCycle.get(key) ?? new Set<string>();
    people.add(link.person_key);
    byCycle.set(key, people);
  }
  return byCycle;
}

/** Only new candidate-periods may wait for the next full build. A withdrawn link or a
 * different set of people on a retained candidate-period makes daily reuse unsafe. */
export function spendingSnapshot(
  prior: Pick<BMoneyScope, 'cycles' | 'current_cycle'>,
  retained: readonly BFinanceFilerLink[],
  current: { cycles: readonly number[]; currentCycle: number; links: readonly BFinanceFilerLink[] },
): { idx: LinkIndexes; deferredCandidateCycles: number } {
  if (
    prior.current_cycle !== current.currentCycle ||
    prior.cycles.length !== current.cycles.length ||
    !current.cycles.every((cycle) => prior.cycles.includes(cycle))
  ) {
    throw new MissingInput(FUNDING_STAGE, 'loaded periods changed, run a full money-build');
  }
  const previous = candidatePeople(retained, current.cycles);
  const latest = candidatePeople(current.links, current.cycles);
  let withdrawn = 0;
  let changed = 0;
  for (const [key, before] of previous) {
    const after = latest.get(key);
    if (after === undefined) {
      withdrawn += 1;
    } else if (before.size !== after.size || ![...before].every((person) => after.has(person))) {
      changed += 1;
    }
  }
  if (withdrawn + changed > 0) {
    throw new MissingInput(
      LINKS_STAGE,
      `candidate cycles withdrawn=${String(withdrawn)} changed=${String(changed)}, run a full money-build`,
    );
  }
  return { idx: indexLinks(retained), deferredCandidateCycles: latest.size - previous.size };
}
