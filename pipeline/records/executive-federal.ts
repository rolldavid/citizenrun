// PIPE-records-executive, scope US: the President's bill actions (BILLSTATUS), executive orders
// (the Federal Register) and the Vice President's tie-breaking votes (the Senate's roll-call XML),
// as executive drafts with the holder on each date (R1). Each act is written only as its source
// states it; the Federal Register's President is compared with the holder by name and never links
// anyone on its own (D-944).
import { rollCallKey } from '@citizenrun/shared/record';
import { appendAll } from '../lib/arrays.ts';
import type { BillPresidentActions } from '../sources/govinfo.ts';
import { billStatusFileUrl } from '../sources/govinfo-bill.ts';
import type { ExecutiveOrder, OrdersSkipped } from '../sources/federal-register.ts';
import { senatePageUrl } from '../sources/senate-lis.ts';
import type { SenateTieBreaker } from '../sources/senate-lis.ts';
import { buildExecutiveOutput } from './executive-holders.ts';
import type { HolderIndex } from './executive-holders.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';

const SCOPE = 'US';

/** `by_whom` names the Vice President (saved file: "Vice President of the United States"). */
const VICE_PRESIDENT = /\bVice President\b/iu;

/** True when a Senate tie-breaker carries a Vice President vote. */
export function isVicePresidentTieBreaker(tie: Pick<SenateTieBreaker, 'byWhom' | 'vote'>): boolean {
  return tie.byWhom !== null && VICE_PRESIDENT.test(tie.byWhom) && tie.vote !== null;
}

export type FederalBillStatusInput = {
  readonly bills: readonly BillPresidentActions[];
  /** The readers' own counters (`unknown_president_action`, `override_one_chamber`). */
  readonly counts?: Readonly<Record<string, number>>;
};

export type FederalOrdersInput =
  | {
      readonly status: 'ok';
      readonly orders: readonly ExecutiveOrder[];
      readonly skipped?: Readonly<OrdersSkipped>;
    }
  | { readonly status: 'refused' | 'unavailable' };

export type FederalTieBreakersInput =
  | {
      readonly status: 'ok';
      readonly tieBreakers: readonly SenateTieBreaker[];
      readonly unavailable?: number;
    }
  | {
      readonly status: 'refused';
      readonly tieBreakers?: readonly SenateTieBreaker[];
      readonly unavailable?: number;
    };

export type FederalExecutiveInput = {
  readonly billStatus: FederalBillStatusInput;
  readonly orders: FederalOrdersInput;
  readonly tieBreakers: FederalTieBreakersInput;
  readonly holders: HolderIndex;
  readonly presidentOfficeKey: string;
  readonly vicePresidentOfficeKey: string;
  readonly now: Date;
};

/** The Senate roll calls worth reading for a tie-breaker: those whose yeas equal their nays. */
export function tieBreakerCandidates(
  rollCalls: Iterable<{ readonly key: string; readonly yeas: number; readonly nays: number }>,
): string[] {
  const out = new Set<string>();
  for (const call of rollCalls) {
    if (call.yeas > 0 && call.yeas === call.nays && call.key.startsWith('senate:')) {
      out.add(call.key);
    }
  }
  return [...out].sort();
}

function billDrafts(bill: BillPresidentActions, officeKey: string): ExecutiveDraft[] {
  const sourceUrl = billStatusFileUrl(bill.congress, bill.type, bill.number);
  const law = bill.laws[0] ?? null;
  return bill.acts.map((act) => ({
    scope: SCOPE,
    kind: act.kind,
    ref: act.kind === 'veto_overridden' ? `${bill.measureKey}@${act.date}` : bill.measureKey,
    officeKey,
    namedActor: null,
    measureKey: bill.measureKey,
    identifier: bill.identifier,
    title: bill.title,
    date: act.date,
    actionText: act.text,
    // A law's number belongs to the act that made the law, never to a veto.
    number: act.kind === 'bill_vetoed' ? null : law,
    agreementModel: null,
    sourceUrl,
    documentUrl: bill.enrolledTextUrl,
  }));
}

function orderDraft(order: ExecutiveOrder, officeKey: string): ExecutiveDraft {
  return {
    scope: SCOPE,
    kind: 'executive_order',
    ref: order.orderNumber,
    officeKey,
    namedActor: order.presidentName,
    measureKey: null,
    identifier: `E.O. ${order.orderNumber}`,
    title: order.title,
    date: order.signingDate,
    actionText: `${order.documentType} ${order.orderNumber}`,
    number: order.orderNumber,
    agreementModel: null,
    sourceUrl: order.htmlUrl,
    documentUrl: order.rawTextUrl,
  };
}

function tieDraft(tie: SenateTieBreaker, officeKey: string): ExecutiveDraft | null {
  if (tie.vote === null) return null;
  return {
    scope: SCOPE,
    kind: 'tie_breaking_vote',
    ref: rollCallKey({
      chamber: 'senate',
      congress: tie.congress,
      session: tie.session,
      number: tie.voteNumber,
    }),
    officeKey,
    // `by_whom` names the office, not a person: the holder rests on the dates alone.
    namedActor: null,
    measureKey: null,
    identifier: null,
    title: tie.questionText === '' ? tie.question : tie.questionText,
    date: tie.voteDate,
    actionText: tie.vote,
    number: null,
    agreementModel: null,
    sourceUrl: senatePageUrl(tie.congress, tie.session, tie.voteNumber),
    documentUrl: null,
  };
}

/** Every draft of the three sources, with the counters of what was read and not written. */
export function federalDrafts(input: FederalExecutiveInput): {
  drafts: ExecutiveDraft[];
  dropped: Record<string, number>;
} {
  const dropped = new Map<string, number>();
  const add = (name: string, count: number): void => {
    if (count > 0) dropped.set(name, (dropped.get(name) ?? 0) + count);
  };
  const drafts: ExecutiveDraft[] = [];

  for (const [name, count] of Object.entries(input.billStatus.counts ?? {})) add(name, count);
  for (const bill of input.billStatus.bills) {
    appendAll(drafts, billDrafts(bill, input.presidentOfficeKey));
  }

  if (input.orders.status === 'ok') {
    for (const [name, count] of Object.entries(input.orders.skipped ?? {})) {
      add(`eo_${name}`, count);
    }
    for (const order of input.orders.orders) {
      drafts.push(orderDraft(order, input.presidentOfficeKey));
    }
  } else {
    add(`federal_register_${input.orders.status}`, 1);
  }

  if (input.tieBreakers.status === 'refused') {
    add('senate_refused', 1);
  }
  add('senate_unavailable', input.tieBreakers.unavailable ?? 0);
  for (const tie of input.tieBreakers.tieBreakers ?? []) {
    if (tie.byWhom === null) continue;
    if (!VICE_PRESIDENT.test(tie.byWhom)) {
      add('tie_breaker_not_vice_president', 1);
      continue;
    }
    const draft = tieDraft(tie, input.vicePresidentOfficeKey);
    if (draft === null) {
      add('tie_breaker_no_vote', 1);
      continue;
    }
    drafts.push(draft);
  }

  const sorted: Record<string, number> = {};
  for (const name of [...dropped.keys()].sort()) sorted[name] = dropped.get(name) ?? 0;
  return { drafts, dropped: sorted };
}

/**
 * The scope-US output: the President's bill actions and executive orders on the President's
 * office, the tie-breaking votes on the Vice President's, each with the holder on its date by R1
 * (`resolveHolder` through the output builder), sorted by key, with the conflicts queue and the
 * report. A refused host writes none of its kind and is counted (`senate_refused`,
 * `federal_register_refused`).
 */
export function buildFederalExecutive(input: FederalExecutiveInput): ExecutiveOutput {
  const { drafts, dropped } = federalDrafts(input);
  return buildExecutiveOutput(input.holders, {
    scope: SCOPE,
    drafts,
    checkedAt: input.now.toISOString(),
    dropped,
  });
}
