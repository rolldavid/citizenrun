// PIPE-money-categories: the givers' categories of committees (R3; D-946). An organisation's
// category comes from its filed FEC codes where they decide it, and otherwise only from an
// owner-reviewed decision of DATA-funding-committee-categories, used once the file carries
// `reviewed_on`; the rules and the model only propose, in the draft. A person's committees
// breakdown is the arithmetic of the `direct` rows its campaign committees received in the cycle,
// every stored row (the floor is a display rule), each by its giver's category. Organisations are
// not subject to the five rule: every cell's bound is SMALL_GROUP_MIN. Pure.
import { SMALL_GROUP_MIN } from '@citizenrun/shared/funding';
import type { CategoryCell, CategoryCells } from '@citizenrun/shared/funding';
import type { CategoryFiles, DonorCategoryKind } from '../../lib/data-files-categories.ts';
import type { BDonorEntity, BMoneyReceipt } from '../types.ts';
import { organisationRule } from './rules.ts';
import type { SchemeIndex } from './state.ts';

/** How a committee's category was decided: its filed codes, or an owner's reviewed decision. */
export type CommitteeMethod = 'filed_code' | 'review';

export type CommitteeCategory = { readonly code: string; readonly method: CommitteeMethod };

/** The reviewed decisions by entity key; empty while the file has no `reviewed_on` (D-580). */
export function reviewedDecisions(
  files: Pick<CategoryFiles, 'committees'>,
): ReadonlyMap<string, string> {
  if (files.committees.reviewed_on === null) return new Map();
  return new Map(files.committees.decisions.map((decision) => [decision.entity, decision.code]));
}

/** The filed codes of a donor entity as `organisationRule` reads them. */
export function filedCodesOf(entity: BDonorEntity) {
  return {
    committeeType: entity.fec_committee_type,
    designation: entity.fec_designation,
    orgType: entity.fec_org_type,
    hasConnectedOrg: entity.connected_org_name !== null,
  };
}

/**
 * A giver's category by R3: its filed codes (`organisationRule`), else a reviewed decision, else
 * none. A code the scheme does not publish, or a status, is never an organisation's category.
 */
export function committeeCategory(
  entityKey: string,
  entity: BDonorEntity | undefined,
  decisions: ReadonlyMap<string, string>,
  scheme: SchemeIndex,
): CommitteeCategory | null {
  const usable = (code: string): boolean => {
    const entry = scheme.get(code);
    return entry !== undefined && entry.kind !== 'status';
  };
  if (entity !== undefined) {
    const filed = organisationRule(filedCodesOf(entity));
    if (filed !== null && usable(filed.code)) return { code: filed.code, method: 'filed_code' };
  }
  const reviewed = decisions.get(entityKey);
  if (reviewed !== undefined && usable(reviewed)) return { code: reviewed, method: 'review' };
  return null;
}

/** Cents by how the committees' money was classified (`category_split`, committees). */
export type CommitteeMethodCents = { filed_code: number; review: number; none: number };

/** Cents by the kind of the category (the split report). */
export type KindCents = { industry: number; interest_group: number; status: number; none: number };

export const emptyCommitteeMethodCents = (): CommitteeMethodCents => ({
  filed_code: 0,
  review: 0,
  none: 0,
});

export const emptyKindCents = (): KindCents => ({
  industry: 0,
  interest_group: 0,
  status: 0,
  none: 0,
});

/** True for a federal `direct` row received by a campaign committee. */
export function isCampaignDirect(row: BMoneyReceipt): boolean {
  return (
    row.scope === 'federal' &&
    row.channel === 'direct' &&
    row.recipient_kind === 'campaign' &&
    row.recipient_committee_id !== null
  );
}

export type CommitteeCellsResult = {
  /** Null when no row was given; 'negative' when a category's rows sum below zero. */
  readonly cells: CategoryCells | 'negative' | null;
  readonly methodCents: CommitteeMethodCents;
  readonly kindCents: KindCents;
  readonly newestCheckedAt: string | null;
};

/**
 * The committees' cells of `rows` (a person's campaign committees' `direct` rows of one cycle):
 * per giver category the sum of `amount_net_cents`, every bound SMALL_GROUP_MIN, the rest not
 * classified. A cell that sums below zero (refunds read before their receipts) gives `negative`,
 * and no row is written for it.
 */
export function committeeCells(
  rows: readonly BMoneyReceipt[],
  entities: ReadonlyMap<string, BDonorEntity>,
  decisions: ReadonlyMap<string, string>,
  scheme: SchemeIndex,
): CommitteeCellsResult {
  const methodCents = emptyCommitteeMethodCents();
  const kindCents = emptyKindCents();
  if (rows.length === 0) {
    return { cells: null, methodCents, kindCents, newestCheckedAt: null };
  }
  const byCode = new Map<string, number>();
  let none = 0;
  let newest: string | null = null;
  for (const row of rows) {
    const cents = row.amount_net_cents ?? 0;
    if (newest === null || row.checked_at > newest) newest = row.checked_at;
    const category = committeeCategory(
      row.entity_key,
      entities.get(row.entity_key),
      decisions,
      scheme,
    );
    if (category === null) {
      none += cents;
      methodCents.none += cents;
      kindCents.none += cents;
      continue;
    }
    byCode.set(category.code, (byCode.get(category.code) ?? 0) + cents);
    methodCents[category.method] += cents;
    const kind: DonorCategoryKind = scheme.get(category.code)?.kind ?? 'interest_group';
    kindCents[kind] += cents;
  }
  if (none < 0 || [...byCode.values()].some((cents) => cents < 0)) {
    return { cells: 'negative', methodCents, kindCents, newestCheckedAt: newest };
  }
  const cells: CategoryCell[] = [];
  for (const [code, cents] of byCode) {
    const sort = scheme.get(code)?.sort;
    if (sort === undefined) continue;
    cells.push({ code, sort, cents, bound: SMALL_GROUP_MIN });
  }
  cells.sort((a, b) => a.sort - b.sort);
  return {
    cells: {
      subjectBound: SMALL_GROUP_MIN,
      cells,
      notClassified: { cents: none, bound: SMALL_GROUP_MIN },
      baseCents: cells.reduce((sum, cell) => sum + cell.cents, none),
    },
    methodCents,
    kindCents,
    newestCheckedAt: newest,
  };
}
