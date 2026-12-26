// L-money-lines: which money template applies to a row, a group and a period. The small-group test
// runs first, then the floor, then the channel. Every line goes through line(), never a sentence.
import { assertNever } from '../errors.ts';
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import type { MoneyCoverage, MoneyGroupName } from '../schemas/funding.ts';
import { roundDiv } from '../num/rounding.ts';
import { PLATFORM_GIFTS_MIN_CENTS, ROW_FLOOR_CENTS } from './constants.ts';
import { limitLine } from './limit.ts';
import { medianLine } from './median.ts';
import { ieNoneSafe, noCommitteeMoneySafe } from './none.ts';
import { shownSmallDonorCents } from './small-donors.ts';
import { mayCountPeople } from './small-group.ts';
import type { MoneyRowInput, PeriodInput, RowContext } from './types.ts';

/** No type breakdown when committee money is under 5% of total receipts. */
export const TYPE_BREAKDOWN_MIN_BP = 500;
/** A candidate who has raised or spent $5,000 or less need not register. */
export const NO_REGISTRATION_THRESHOLD_CENTS = 500_000;
/** The footer under every person's Funding section. */
export const LIMITS_FOOTER: RenderedLine = line('money.limits', {});

type Amounts = Pick<MoneyRowInput, 'amountNetCents'>;

function aboveZero(r: Amounts): boolean {
  return r.amountNetCents !== null && r.amountNetCents > 0;
}

function fromFloor(r: Amounts): boolean {
  return r.amountNetCents !== null && r.amountNetCents >= ROW_FLOOR_CENTS;
}

function underFloor(r: Amounts): boolean {
  return aboveZero(r) && !fromFloor(r);
}

function voidedOnly(r: MoneyRowInput): boolean {
  return (
    r.amountNetCents !== null &&
    r.amountNetCents <= 0 &&
    r.voidsUnloadedCents !== null &&
    r.voidsUnloadedCents > 0
  );
}

/** True when the row has a line: rows under the floor have one only for a committee's own and earmarked money. */
export function hasRowLine(r: MoneyRowInput): boolean {
  // A Form 3L row is a committee's and a state row an organisation's: neither is a small group.
  if (r.channel === 'bundled_3l') {
    return aboveZero(r);
  }
  if (r.channel === 'state_direct' || r.channel === 'state_ie') {
    return fromFloor(r);
  }
  if (r.smallGroup) {
    return true;
  }
  if (r.channel === 'earmarked_through') {
    if (r.recipientKind === 'campaign' || r.recipientKind === 'leadership_pac') {
      return aboveZero(r);
    }
    return r.recipientKind === 'jfc' && fromFloor(r);
  }
  if (r.channel === 'direct') {
    if (r.recipientKind === 'campaign') {
      return aboveZero(r) || voidedOnly(r);
    }
    return r.recipientKind === 'leadership_pac' && fromFloor(r);
  }
  return fromFloor(r);
}

function amountOf(r: MoneyRowInput): number {
  if (r.amountNetCents === null) {
    throw new RangeError('the row has no amount');
  }
  return r.amountNetCents;
}

function recipientOf(r: MoneyRowInput): string {
  if (r.recipientCommittee === null) {
    throw new RangeError('the row has no recipient committee');
  }
  return r.recipientCommittee.name;
}

function refundNotes(r: MoneyRowInput): RenderedLine[] {
  if (r.refundsCents === null || r.refundsCents <= 0 || r.refundSource === null) {
    return [];
  }
  const values = {
    committee: r.committee.name,
    amountCents: r.refundsCents,
    recipientCommittee: recipientOf(r),
    cycle: r.cycle,
  };
  return [
    line(
      r.refundSource === 'recipient_22z'
        ? 'money.refunded_by_recipient'
        : 'money.refunded_by_giver',
      values,
    ),
  ];
}

function filerAsOf(r: MoneyRowInput, ctx: RowContext): RenderedLine | null {
  const filer = ctx.bulkFiler;
  if (r.channel !== 'direct' || filer === null) {
    return null;
  }
  const committee = r.committee.name;
  const sCents = filer.summaryCents;
  const oCents = filer.itemisedCents;
  switch (filer.status) {
    case 'complete':
      return line('money.filer_asof_complete', {
        sCents,
        committee,
        cycle: r.cycle,
        through: filer.summaryThrough,
      });
    case 'lagging':
      return line('money.filer_asof_lagging', {
        oCents,
        sCents,
        committee,
        cycle: r.cycle,
        through: filer.summaryThrough,
      });
    case 'over_itemised':
      return line('money.filer_asof_over_itemised', { committee, cycle: r.cycle, oCents, sCents });
    default:
      return assertNever(filer.status);
  }
}

type Lines = { line: RenderedLine; sideLine: RenderedLine | null; notes: RenderedLine[] };

/** The fact a row's line needs and does not have; null when it lacks none. */
export function rowLineMissing(
  r: MoneyRowInput,
  ctx: RowContext,
): 'form3l_facts' | 'state_count' | 'state_position' | 'state_window' | null {
  if (r.channel === 'bundled_3l') {
    return (ctx.form3l ?? null) === null ? 'form3l_facts' : null;
  }
  if (r.channel === 'state_direct') {
    return r.count === null ? 'state_count' : null;
  }
  if (r.channel === 'state_ie') {
    if ((r.position ?? null) === null) return 'state_position';
    return (ctx.stateWindow ?? null) === null ? 'state_window' : null;
  }
  return null;
}

function needs<T>(value: T | null | undefined, fact: string): T {
  if (value === null || value === undefined) {
    throw new RangeError(`the row's line needs ${fact}`);
  }
  return value;
}

/** The lines of a Form 3L row and of the two state channels; null for every other channel. */
function laterLines(r: MoneyRowInput, ctx: RowContext): Lines | null {
  if (r.channel === 'bundled_3l') {
    const facts = needs(ctx.form3l, 'form3l_facts');
    return {
      line: line('money.bundled', {
        recipientCommittee: recipientOf(r),
        committee: r.committee.name,
        amountCents: amountOf(r),
        periodFrom: facts.periodFrom,
        periodTo: facts.periodTo,
        thresholdCents: facts.thresholdCents,
      }),
      sideLine: null,
      notes: [],
    };
  }
  if (r.channel === 'state_direct') {
    return {
      line: line('money.state_row', {
        entity: r.committee.name,
        amountCents: amountOf(r),
        count: needs(r.count, 'state_count'),
      }),
      sideLine: null,
      notes: [],
    };
  }
  if (r.channel === 'state_ie') {
    const position = needs(r.position, 'state_position');
    const span = needs(ctx.stateWindow, 'state_window');
    const values = { entity: r.committee.name, amountCents: amountOf(r), name: ctx.personName };
    const support = position === 'support';
    return {
      line:
        'year' in span
          ? line(support ? 'money.state_ie_support_year' : 'money.state_ie_oppose_year', {
              ...values,
              year: span.year,
            })
          : line(support ? 'money.state_ie_support' : 'money.state_ie_oppose', {
              ...values,
              from: span.from,
              to: span.to,
            }),
      sideLine: null,
      notes: [],
    };
  }
  return null;
}

function earmarkedLines(r: MoneyRowInput, ctx: RowContext): Lines {
  const committee = r.committee.name;
  const recipientCommittee = recipientOf(r);
  const cycle = r.cycle;
  if (r.smallGroup) {
    return {
      line: line('money.earmarked_small', { recipientCommittee, committee, cycle }),
      sideLine: null,
      notes: [],
    };
  }
  if (r.recipientKind === 'jfc') {
    return {
      line: line('money.jfc_line', {
        jfc: recipientCommittee,
        amountCents: amountOf(r),
        committee,
        cycle,
      }),
      sideLine: null,
      notes: [],
    };
  }
  if (underFloor(r)) {
    return {
      line: line('money.under_earmarked', {
        floorCents: ROW_FLOOR_CENTS,
        recipientCommittee,
        committee,
        cycle,
      }),
      sideLine: null,
      notes: [],
    };
  }
  const amountCents = amountOf(r);
  const main =
    r.count === null
      ? line('money.earmarked_no_count', { amountCents, recipientCommittee, committee, cycle })
      : line('money.earmarked', {
          amountCents,
          recipientCommittee,
          count: r.count,
          committee,
          cycle,
        });
  const median =
    r.recipientKind === 'campaign'
      ? medianLine(
          {
            channel: r.channel,
            recipientKind: r.recipientKind,
            amountShown: true,
            cycle,
            committeeName: committee,
          },
          ctx.campaignGroup,
          ctx.comparison,
        )
      : null;
  return {
    line: main,
    sideLine: median === null ? null : line(median.template, median.values),
    notes: [],
  };
}

function directLines(r: MoneyRowInput, ctx: RowContext): Lines {
  const committee = r.committee.name;
  const recipientCommittee = recipientOf(r);
  const cycle = r.cycle;
  if (r.recipientKind === 'leadership_pac') {
    return {
      line: line('money.leadership', {
        committee,
        amountCents: amountOf(r),
        leadershipPac: recipientCommittee,
        name: ctx.personName,
        cycle,
      }),
      sideLine: null,
      notes: refundNotes(r),
    };
  }
  if (underFloor(r)) {
    return {
      line: line('money.under_direct', {
        committee,
        floorCents: ROW_FLOOR_CENTS,
        recipientCommittee,
        cycle,
      }),
      sideLine: null,
      notes: refundNotes(r),
    };
  }
  if (voidedOnly(r)) {
    return {
      line: line('money.voided', {
        committee,
        amountCents: r.voidsUnloadedCents,
        recipientCommittee,
      }),
      sideLine: null,
      notes: [],
    };
  }
  const limit = limitLine(
    { channel: r.channel, recipientKind: 'campaign', cycle, committeeName: committee },
    ctx.isMulticandidate,
  );
  return {
    line: line('money.direct', { committee, amountCents: amountOf(r), recipientCommittee, cycle }),
    sideLine: limit === null ? null : line(limit.template, limit.values),
    notes: refundNotes(r),
  };
}

function spendingContext(r: MoneyRowInput, ctx: RowContext): RenderedLine | null {
  const spender = ctx.spender;
  if (spender === null || spender.totalCents === null) {
    return null;
  }
  const values = {
    committee: r.committee.name,
    totalCents: spender.totalCents,
    cycle: r.cycle,
    through: spender.through,
    count: spender.candidateCount,
  };
  if (spender.status === 'partial' && spender.noticeCents !== null) {
    return line('money.ie_context_partial', {
      ...values,
      noticesCents: spender.noticeCents,
      noticesSince: spender.noticesSince,
    });
  }
  return line('money.ie_context', values);
}

function spendingLines(r: MoneyRowInput, ctx: RowContext): Lines {
  const committee = r.committee.name;
  const amountCents = amountOf(r);
  const name = ctx.personName;
  switch (r.channel) {
    case 'ie_support':
    case 'ie_oppose':
      return {
        line: line(r.channel === 'ie_support' ? 'money.ie_support' : 'money.ie_oppose', {
          committee,
          fecKind: r.committee.fecKind ?? 'other',
          amountCents,
          name,
          election: r.election,
          year: r.electionYear,
        }),
        sideLine: spendingContext(r, ctx),
        notes: ctx.spender?.status === 'partial' ? [line('money.ie_partial', { committee })] : [],
      };
    case 'comm_cost_support':
    case 'comm_cost_oppose':
      return {
        line: line(
          r.channel === 'comm_cost_support' ? 'money.comm_cost_support' : 'money.comm_cost_oppose',
          {
            organization: committee,
            amountCents,
            name,
            election: r.election,
            year: r.electionYear,
          },
        ),
        sideLine: null,
        notes: [],
      };
    case 'ec':
      return {
        line: line('money.ec', {
          organization: committee,
          amountCents,
          name,
          year: r.electionYear,
        }),
        sideLine: null,
        notes: [],
      };
    case 'via_jfc':
      return {
        line: line('money.via_jfc', {
          committee,
          jfc: r.viaCommitteeName,
          recipientCommittee: recipientOf(r),
          amountCents,
          cycle: r.cycle,
        }),
        sideLine: null,
        notes: [],
      };
    case 'jfc_transfer':
      return {
        line: line('money.jfc_transfer', {
          jfc: committee,
          name,
          amountCents,
          recipientCommittee: recipientOf(r),
          cycle: r.cycle,
        }),
        sideLine: null,
        notes: [],
      };
    case 'direct':
    case 'earmarked_through':
    case 'bundled_3l':
    case 'state_direct':
    case 'state_ie':
      throw new RangeError(`no spending line for channel ${r.channel}`);
    default:
      return assertNever(r.channel);
  }
}

/** The row's line, side line, notes and filer note; throws RangeError for a row with no line. */
export function rowLines(
  r: MoneyRowInput,
  ctx: RowContext,
): {
  line: RenderedLine;
  sideLine: RenderedLine | null;
  notes: RenderedLine[];
  filerAsOf: RenderedLine | null;
} {
  if (!hasRowLine(r)) {
    throw new RangeError('the row has no line');
  }
  const missing = rowLineMissing(r, ctx);
  if (missing !== null) {
    throw new RangeError(`the row's line needs ${missing}`);
  }
  if (ctx.held) {
    return { line: line('money.under_review', {}), sideLine: null, notes: [], filerAsOf: null };
  }
  const later = laterLines(r, ctx);
  if (later !== null) {
    return { ...later, filerAsOf: null };
  }
  if (r.channel === 'earmarked_through') {
    return { ...earmarkedLines(r, ctx), filerAsOf: null };
  }
  if (r.channel === 'direct') {
    return { ...directLines(r, ctx), filerAsOf: filerAsOf(r, ctx) };
  }
  return { ...spendingLines(r, ctx), filerAsOf: null };
}

/** The sub-heading of a group, or null. */
export function groupHeading(group: MoneyGroupName, personName: string): RenderedLine | null {
  switch (group) {
    case 'others':
      return line('money.others_heading', { name: personName });
    case 'leadership':
      return line('money.leadership_heading', { name: personName });
    case 'jfc':
      return line('money.jfc_heading', { name: personName });
    case 'campaign':
    case 'earmarked':
    case 'bundled':
    case 'state':
      return null;
    default:
      return assertNever(group);
  }
}

/** What the line about no independent spending reads of a period. */
export type IeNoneInput = Pick<
  PeriodInput,
  'coverage' | 'listedSpendingRows' | 'heldSpendingRows' | 'spendingThrough' | 'ieLineHeld'
>;

/** `money.ie_none` where it is safe to say, else that it is not checked; null with a listed row or no coverage. */
export function ieNoneLine(p: IeNoneInput, personName: string): RenderedLine | null {
  if (p.coverage !== 'covered' || p.listedSpendingRows > 0) {
    return null;
  }
  if (p.ieLineHeld) {
    return line('money.under_review', {});
  }
  const safe = ieNoneSafe({
    coverage: p.coverage,
    spendingThrough: p.spendingThrough,
    listedSpendingRows: p.listedSpendingRows,
    heldSpendingRows: p.heldSpendingRows,
    lineHeld: p.ieLineHeld,
  });
  return safe
    ? line('money.ie_none', { name: personName, through: p.spendingThrough })
    : line('money.ie_unchecked', {});
}

function noCommitteeMoneyLine(p: PeriodInput): RenderedLine | null {
  if (p.committeeMoneyLineHeld && p.coverage === 'covered') {
    return line('money.under_review', {});
  }
  const safe = noCommitteeMoneySafe({
    coverage: p.coverage,
    committeeMoneyCents: p.committeeMoneyCents,
    lineHeld: p.committeeMoneyLineHeld,
  });
  return safe ? line('money.no_committee_money', { cycle: p.cycle }) : null;
}

function typeBreakdownLine(p: PeriodInput): RenderedLine | null {
  const committee = p.committeeMoneyCents;
  const total = p.totalReceiptsCents;
  if (
    p.coverage !== 'covered' ||
    committee === null ||
    total === null ||
    committee <= 0 ||
    total <= 0 ||
    committee * 10_000 < TYPE_BREAKDOWN_MIN_BP * total
  ) {
    return null;
  }
  return line('money.type_breakdown', { committeeCents: committee, cycle: p.cycle });
}

/**
 * One line per stored entry of a covered federal period, in stored order. An entry with fewer than
 * five gifts has none. The line names the number of gifts and their average only from the amount that
 * proves five givers (D-1120), and the amount alone below it. A platform is never a row and never
 * summed with a channel or another platform (L-35).
 */
function platformTotalLines(p: PeriodInput): RenderedLine[] {
  const scope = p.scope ?? 'federal';
  const entries = p.platformTotals ?? null;
  if (scope !== 'federal' || p.coverage !== 'covered' || entries === null) {
    return [];
  }
  return entries
    .filter((e) => e.amountCents > 0 && mayCountPeople(e.contributionCount))
    .map((e) => {
      const values = {
        platform: e.displayName ?? e.nameAsFiled,
        amountCents: e.amountCents,
        cycle: p.cycle,
      };
      return e.amountCents < PLATFORM_GIFTS_MIN_CENTS
        ? line('money.platform_total', values)
        : line('money.platform_total_gifts', {
            ...values,
            giftCount: e.contributionCount,
            averageCents: roundDiv(e.amountCents, e.contributionCount),
          });
    });
}

/**
 * What individuals gave; the itemised amount alone when the unitemised one is not known or not
 * shown, and nothing when the itemised one is not: small-donor money has a line of its own.
 */
function individualsLine(p: PeriodInput): RenderedLine | null {
  const itemizedCents = p.individualItemisedCents;
  const unitemizedCents = shownSmallDonorCents(p.individualUnitemisedCents);
  if (itemizedCents === null) {
    return null;
  }
  if (unitemizedCents !== null) {
    return line('money.individuals_total', { itemizedCents, unitemizedCents, cycle: p.cycle });
  }
  return line('money.individuals_itemized', { itemizedCents, cycle: p.cycle });
}

/** Every line of one period. */
export function periodLines(
  p: PeriodInput,
  personName: string,
): {
  heading: RenderedLine | null;
  raised: RenderedLine | null;
  noCommitteeMoney: RenderedLine | null;
  typeBreakdown: RenderedLine | null;
  typeBreakdownRows: RenderedLine[];
  registrantTotal: RenderedLine | null;
  individualsTotal: RenderedLine | null;
  ieNone: RenderedLine | null;
  platformTotals: RenderedLine[];
} {
  const covered = p.coverage === 'covered';
  const typeBreakdown = typeBreakdownLine(p);
  return {
    heading: p.soFar ? line('money.so_far', { cycle: p.cycle }) : null,
    raised:
      covered && p.totalReceiptsCents !== null
        ? line(p.campaignCandidateIds >= 2 ? 'money.raised_campaigns' : 'money.raised', {
            name: personName,
            totalCents: p.totalReceiptsCents,
            cycle: p.cycle,
          })
        : null,
    noCommitteeMoney: noCommitteeMoneyLine(p),
    typeBreakdown,
    typeBreakdownRows:
      typeBreakdown === null || p.typeBreakdown === null
        ? []
        : p.typeBreakdown.map((entry) =>
            line('money.type_breakdown_row', { kind: entry.fecKind, amountCents: entry.cents }),
          ),
    registrantTotal:
      p.lobbyistPacCents !== null && p.lobbyistPacCents > 0
        ? line('money.registrant_total', { amountCents: p.lobbyistPacCents, cycle: p.cycle })
        : null,
    individualsTotal: covered ? individualsLine(p) : null,
    ieNone: ieNoneLine(p, personName),
    platformTotals: platformTotalLines(p),
  };
}

/** Why no campaign report is on file (D-1110), with the amount the reason names. */
export type NoReport = {
  reason: 'office_exempt' | 'declared_under' | 'none_listed' | 'none_on_file';
  thresholdCents: number | null;
};

/** The sentence of a known reason; a reason that names an amount and has none reads as not covered. */
function noReportLine(r: NoReport | null): RenderedLine {
  switch (r?.reason) {
    case 'office_exempt':
      return line('money.no_report_exempt', {});
    case 'none_listed':
      return line('money.no_report_none_listed', {});
    case 'declared_under':
    case 'none_on_file':
      if (r.thresholdCents !== null) {
        return line(
          r.reason === 'declared_under'
            ? 'money.no_report_declared'
            : 'money.no_report_none_on_file',
          { thresholdCents: r.thresholdCents },
        );
      }
      break;
    case undefined:
      break;
  }
  return line('money.not_covered', {});
}

/** The line of a period or person that is not covered; null when covered. */
export function coverageLine(
  c: MoneyCoverage,
  personName: string,
  cycle: number | null,
  noReport: NoReport | null,
): RenderedLine | null {
  switch (c) {
    case 'covered':
      return null;
    case 'no_committee_link':
      return line('money.no_link', { name: personName, cycle });
    case 'no_registration':
      return line('money.no_registration', { thresholdCents: NO_REGISTRATION_THRESHOLD_CENTS });
    case 'race_pending':
      return line('money.race_pending', {});
    case 'window_gap':
      return line('money.window_gap', { cycle });
    case 'no_report':
      return noReportLine(noReport);
    case 'not_covered':
    case 'no_data_source':
      return line('money.not_covered', {});
    default:
      return assertNever(c);
  }
}
