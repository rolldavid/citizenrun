import type { CategoryBreakdownRead, MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { MoneyRow } from '@citizenrun/shared';
import {
  committeeLink,
  mayCountPeople,
  namedGiftsSumShown,
  passedOnShown,
} from '@citizenrun/shared/funding';
import type { FewGivers, PlatformTotalInput } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';
import type { PeriodRow } from './rows.ts';

/** A row of the gifts individuals gave the person's campaign through a committee. */
function isPassedOn(row: MoneyRow): boolean {
  return row.channel === 'earmarked_through' && row.recipientKind === 'campaign';
}

/** A passed-on row that had an amount, without it: as for a small group, with the committee's page alone. */
function withoutAmount(row: MoneyRow): MoneyRow {
  if (!isPassedOn(row) || row.amountCents === null) {
    return row;
  }
  const { committee, cycle } = row;
  return {
    ...row,
    amountCents: null,
    count: null,
    line: line('money.earmarked_withheld', {
      recipientCommittee: row.recipientCommittee.name,
      committee: committee.name,
      cycle,
    }),
    sideLine: null,
    notes: [],
    links: committee.fecId === null ? [] : [committeeLink(committee.fecId, cycle, committee.name)],
  };
}

/**
 * A period's rows and platform totals as an answer may give them (INV-75, `passedOnShown`): without
 * the platforms' sums, and with the passed-on rows without an amount, where either would leave what a
 * few people gave directly. `rows` holds every passed-on row of the period.
 */
export function shownPassedOn(
  pc: MoneyPersonCycleRow,
  few: FewGivers,
  input: {
    rows: readonly PeriodRow[];
    platforms: readonly PlatformTotalInput[];
    sources: readonly CategoryBreakdownRead[];
  },
): { rows: PeriodRow[]; platforms: readonly PlatformTotalInput[] } {
  const listed = input.sources.find((row) => row.givers === 'individuals');
  const baseCents = listed?.withheld === null ? listed.baseCents : null;
  const secondSourceCents = listed?.secondSourceCents ?? null;
  const shown = passedOnShown(pc, few, {
    platformCents: input.platforms.reduce(
      (sum, entry) => (mayCountPeople(entry.contributionCount) ? sum + entry.amountCents : sum),
      0,
    ),
    earmarkedCents: input.rows.reduce(
      (sum, { row }) => (isPassedOn(row) ? sum + (row.amountCents ?? 0) : sum),
      0,
    ),
    listedCents:
      baseCents !== null &&
      few === 'none' &&
      namedGiftsSumShown(pc, { baseCents, secondSourceCents })
        ? baseCents
        : null,
    giversWithheld: (listed?.withheld ?? null) !== null,
  });
  return {
    platforms: shown.platforms ? input.platforms : [],
    rows: shown.earmarked
      ? [...input.rows]
      : input.rows.map((each) => ({ ...each, row: withoutAmount(each.row) })),
  };
}
