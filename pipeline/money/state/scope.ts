// The windows of a state funding run (PIPE-money-state step 3). Pure: no clock, bucket or request.
import type { UsedLink } from './join.ts';
import type { Chamber, StateWindow, StateWindowRule } from './types.ts';

/** A profile whose window rule needs facts it does not give (`termYears` for the rule by chamber). */
export class ProfileInvalidError extends Error {
  override readonly name = 'ProfileInvalidError';
  readonly reason = 'profile_invalid';

  constructor(detail: string) {
    super(`profile_invalid: ${detail}`);
  }
}

function year(value: number): string {
  if (!Number.isInteger(value) || value < 1000 || value > 9999) {
    throw new RangeError('a window year has four digits');
  }
  return String(value);
}

/** The first and last day of a window, both included. */
export function windowDates(
  rule: StateWindowRule,
  cycle: number,
  chamber: Chamber | null,
  termYears: Readonly<Record<Chamber, number>> | null,
): { from: string; to: string } {
  const to = `${year(cycle)}-12-31`;
  switch (rule) {
    case 'latest_campaign':
      // The adapter selects the campaign by its election-year field; the dates bound the request.
      return { from: `${year(cycle - 1)}-01-01`, to };
    case 'two_year_dated':
      if (cycle % 2 !== 0) {
        throw new RangeError('a two_year_dated cycle is an even year');
      }
      return { from: `${year(cycle - 1)}-01-01`, to };
    case 'election_cycle_by_chamber': {
      if (termYears === null) {
        throw new ProfileInvalidError('election_cycle_by_chamber needs termYears');
      }
      if (chamber === null) {
        throw new RangeError('an election_cycle_by_chamber window has a chamber');
      }
      const term = termYears[chamber];
      if (!Number.isInteger(term) || term < 1) {
        throw new ProfileInvalidError('a chamber term is a whole number of years');
      }
      return { from: `${year(cycle - term + 1)}-01-01`, to };
    }
  }
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const CHAMBER_ORDER: Readonly<Record<Chamber, number>> = { house: 0, senate: 1 };

/** One window per distinct cycle (and chamber, for the rule by chamber), with its links' filers. */
export function windowsFor(input: {
  rule: StateWindowRule;
  links: readonly UsedLink[];
  chamberOf: (personKey: string) => Chamber;
  termYears: Readonly<Record<Chamber, number>> | null;
}): StateWindow[] {
  const byChamber = input.rule === 'election_cycle_by_chamber';
  if (byChamber && input.termYears === null) {
    throw new ProfileInvalidError('election_cycle_by_chamber needs termYears');
  }
  const groups = new Map<string, { cycle: number; chamber: Chamber | null; filers: Set<string> }>();
  for (const link of input.links) {
    const chamber = byChamber ? input.chamberOf(link.personKey) : null;
    const key = `${String(link.cycle)}|${chamber ?? ''}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { cycle: link.cycle, chamber, filers: new Set() };
      groups.set(key, group);
    }
    group.filers.add(link.filerId);
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        a.cycle - b.cycle ||
        (a.chamber === null ? -1 : CHAMBER_ORDER[a.chamber]) -
          (b.chamber === null ? -1 : CHAMBER_ORDER[b.chamber]),
    )
    .map((group) => ({
      rule: input.rule,
      cycle: group.cycle,
      ...windowDates(input.rule, group.cycle, group.chamber, input.termYears),
      chamber: group.chamber,
      filerIds: [...group.filers].sort(byteOrder),
    }));
}
