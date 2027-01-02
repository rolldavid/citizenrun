// The windows of a state funding run (PIPE-money-state step 3), and its person cycles with the
// race rule, finance links and scope row (steps 5 and 7). Pure: no clock, bucket or request.
import { IsoDateSchema } from '@citizenrun/shared';
import type { NoReportReason } from '@citizenrun/shared/kinds';
import {
  financeLinkKey,
  moneyAgreement,
  moneyScopeKey,
  personCycleKey,
} from '@citizenrun/shared/funding';
import type { TotalsAgreement } from '@citizenrun/shared/funding';
import {
  CLEARED_GIFT_FIGURE_FIELDS,
  CLEARED_NO_REPORT_FIELDS,
  clearedGiftFigures,
} from '../bundle-overrides.ts';
import { EMPTY_GIFT_FIGURES, GiftFiguresSchema } from '../categories/gift-figures.ts';
import { cycleOfYear } from '../period.ts';
import type { BFinanceFilerLink, BMoneyPersonCycle, BMoneyScope } from '../types.ts';
import type { StatePerson } from './inputs.ts';
import type { UsedLink } from './join.ts';
import type { PersonTotals } from './rows.ts';
import { EMPTY_STATE_GIFT_FIGURES } from './rows-individuals.ts';
import type { StateGiftFigures } from './rows-individuals.ts';
import type {
  Chamber,
  HeldNoReportMark,
  PersonCycleFigures,
  SeatGroup,
  StateAdapterProfile,
  StateFiler,
  StateNoReportMarkKind,
  StateNoReportRegisterMark,
  StateScopeEntry,
  StateWindow,
  StateWindowRule,
} from './types.ts';

/**
 * The first year every state money scope reads (D-1024): each adapter lists its filers, and the
 * join proposes its campaigns and two-year periods, from this year on, never from a lookback.
 */
export const STATE_MONEY_FIRST_YEAR = 2018;

/**
 * The two-year cycles from the one holding STATE_MONEY_FIRST_YEAR to `lastCycle`, oldest first;
 * empty when `lastCycle` is before the floor's cycle.
 */
export function datedCyclesSince(lastCycle: number): number[] {
  if (!Number.isInteger(lastCycle) || lastCycle % 2 !== 0) {
    throw new RangeError('a two_year_dated cycle is an even year');
  }
  const cycles: number[] = [];
  for (let cycle = cycleOfYear(STATE_MONEY_FIRST_YEAR); cycle <= lastCycle; cycle += 2) {
    cycles.push(cycle);
  }
  return cycles;
}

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

/**
 * The first and last day of a window, both included. Under election_cycle_by_chamber a null
 * chamber is the statewide seat group, whose window spans `statewideTermYears`.
 */
export function windowDates(
  rule: StateWindowRule,
  cycle: number,
  chamber: Chamber | null,
  termYears: Readonly<Record<Chamber, number>> | null,
  statewideTermYears: number | null = null,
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
      if (chamber === null && statewideTermYears === null) {
        throw new ProfileInvalidError(
          'statewide filers under election_cycle_by_chamber need statewideTermYears',
        );
      }
      const term = chamber === null ? statewideTermYears : termYears[chamber];
      if (term === null || !Number.isInteger(term) || term < 1) {
        throw new ProfileInvalidError('a term is a whole number of years');
      }
      return { from: `${year(cycle - term + 1)}-01-01`, to };
    }
  }
}

/**
 * A profile that lists statewide filers under election_cycle_by_chamber gives their term: a filer
 * whose office text names a statewide office, this rule and no `statewideTermYears` fail the run
 * with profile_invalid.
 */
export function assertStatewideProfile(
  rule: StateWindowRule,
  profile: Pick<StateAdapterProfile, 'statewideOfficeOf' | 'statewideTermYears'>,
  filers: readonly StateFiler[],
): void {
  if (rule !== 'election_cycle_by_chamber' || profile.statewideOfficeOf === undefined) {
    return;
  }
  const statewideOfficeOf = profile.statewideOfficeOf.bind(profile);
  if (!filers.some((filer) => statewideOfficeOf(filer.officeText) !== null)) {
    return;
  }
  const term = profile.statewideTermYears ?? null;
  if (term === null || !Number.isInteger(term) || term < 1) {
    throw new ProfileInvalidError(
      'statewide filers under election_cycle_by_chamber need statewideTermYears',
    );
  }
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The seat group of a person: `local` for a local office's person, else its chamber, or `statewide`. */
export function seatGroupOf(
  person: Pick<StatePerson, 'chamber'> & Partial<Pick<StatePerson, 'jurisdictionKey'>>,
): SeatGroup {
  if (person.jurisdictionKey !== undefined && person.jurisdictionKey !== null) {
    return 'local';
  }
  return person.chamber ?? 'statewide';
}

const SEAT_GROUP_ORDER: Readonly<Record<SeatGroup, number>> = {
  house: 0,
  senate: 1,
  statewide: 2,
  local: 3,
};

/**
 * One window per distinct cycle with its links' filers; under election_cycle_by_chamber one per
 * distinct cycle and seat group: the person's `seatGroupOf` where given, else its chamber or, when
 * `chamberOf` gives null, statewide. A statewide or local window spans `statewideTermYears`.
 */
export function windowsFor(input: {
  rule: StateWindowRule;
  links: readonly UsedLink[];
  /** The person's chamber; null for a statewide or local person. */
  chamberOf: (personKey: string) => Chamber | null;
  /** The person's seat group; absent: its chamber, or statewide. */
  seatGroupOf?: (personKey: string) => SeatGroup;
  termYears: Readonly<Record<Chamber, number>> | null;
  statewideTermYears?: number | null;
}): StateWindow[] {
  const byChamber = input.rule === 'election_cycle_by_chamber';
  if (byChamber && input.termYears === null) {
    throw new ProfileInvalidError('election_cycle_by_chamber needs termYears');
  }
  const groups = new Map<string, { cycle: number; group: SeatGroup | null; filers: Set<string> }>();
  for (const link of input.links) {
    const group = byChamber
      ? (input.seatGroupOf?.(link.personKey) ??
        seatGroupOf({ chamber: input.chamberOf(link.personKey) }))
      : null;
    const key = `${String(link.cycle)}|${group ?? ''}`;
    let entry = groups.get(key);
    if (entry === undefined) {
      entry = { cycle: link.cycle, group, filers: new Set() };
      groups.set(key, entry);
    }
    entry.filers.add(link.filerId);
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        a.cycle - b.cycle ||
        (a.group === null ? -1 : SEAT_GROUP_ORDER[a.group]) -
          (b.group === null ? -1 : SEAT_GROUP_ORDER[b.group]),
    )
    .map((entry) => {
      const chamber = entry.group === 'house' || entry.group === 'senate' ? entry.group : null;
      return {
        rule: input.rule,
        cycle: entry.cycle,
        ...windowDates(
          input.rule,
          entry.cycle,
          chamber,
          input.termYears,
          input.statewideTermYears ?? null,
        ),
        chamber,
        ...(entry.group === null ? {} : { seatGroup: entry.group }),
        filerIds: [...entry.filers].sort(byteOrder),
      };
    });
}

// ---------------------------------------------------------------------------------------------
// Person cycles, the race rule, finance links and the scope row

/**
 * The cycle a filed candidate's race is held in: its election year, or under `two_year_dated` the
 * even year that ends the two-year period holding it (that rule's cycles are even).
 */
export function raceCycle(rule: StateWindowRule, electionYear: number): number {
  return rule === 'two_year_dated' ? cycleOfYear(electionYear) : electionYear;
}

function personWindow(
  rule: StateWindowRule,
  cycle: number,
  person: StatePerson,
  termYears: Readonly<Record<Chamber, number>> | null,
  statewideTermYears: number | null,
): { from: string; to: string } {
  return windowDates(
    rule,
    cycle,
    rule === 'election_cycle_by_chamber' ? person.chamber : null,
    termYears,
    statewideTermYears,
  );
}

/** The agency's own summary figure of a person window and the page it links to. */
export type StateSecondSource = { readonly cents: number; readonly url: string };

/** Explanation for a person cycle whose coverage is `no_report`. */
export type StateNoReport = {
  readonly reason: NoReportReason;
  readonly thresholdCents: number | null;
  readonly url: string;
  /** Official date the state register recorded or published this person-specific mark (YYYY-MM-DD). */
  readonly asOfDate?: string | null;
  /**
   * Precedence of the reason: `'person_register'` (candidate-specific official register mark from
   * KY, MT, WA, NC, FL) always beats `'statutory_law'` (generic statutory-law sentence).
   */
  readonly precedence?: 'person_register' | 'statutory_law';
  /** Which state register emitted a per-person mark, when applicable (DN-231). */
  readonly markKind?: StateNoReportMarkKind | null;
  /** Raw printed register status label (no personal data). */
  readonly printedMark?: string | null;
};

/**
 * Kentucky KRS 121.180 exemption ceiling in cents ($5,000): any candidate marked exempt in KREF
 * whose reported total exceeds this amount is held (quarantined), never emitted as `no_report`.
 */
export const KY_EXEMPTION_HOLD_THRESHOLD_CENTS = 500_000;

function isRealIsoDate(date: string): boolean {
  if (!IsoDateSchema.safeParse(date).success) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/**
 * Validates a per-person no-report register mark (DN-231):
 * - Requires a real ISO date (`markDate`) and an `https://` `sourceUrl`.
 * - Enforces the Kentucky KREF trap: any `ky_kref_exemption` mark whose `reportedAmountCents`
 *   exceeds $5,000 (`> 500_000` cents) is HELD and never emitted as exempt/`no_report`.
 */
export function validateNoReportMark(
  mark: StateNoReportRegisterMark,
):
  | { readonly ok: true; readonly mark: StateNoReportRegisterMark }
  | { readonly ok: false; readonly held: HeldNoReportMark } {
  if (!isRealIsoDate(mark.markDate)) {
    return {
      ok: false,
      held: {
        mark,
        reason: 'invalid_mark_date',
        detail: `invalid markDate: ${mark.markDate}`,
      },
    };
  }
  if (!mark.sourceUrl.startsWith('https://')) {
    return {
      ok: false,
      held: {
        mark,
        reason: 'invalid_source_url',
        detail: 'sourceUrl must use https://',
      },
    };
  }
  if (
    mark.kind === 'ky_kref_exemption' &&
    mark.reportedAmountCents !== undefined &&
    mark.reportedAmountCents !== null &&
    mark.reportedAmountCents > KY_EXEMPTION_HOLD_THRESHOLD_CENTS
  ) {
    return {
      ok: false,
      held: {
        mark,
        reason: 'ky_exempt_over_threshold',
        detail: `KY exempt candidate reported ${String(mark.reportedAmountCents)} cents (> ${String(KY_EXEMPTION_HOLD_THRESHOLD_CENTS)})`,
      },
    };
  }
  return { ok: true, mark };
}

/** Converts a validated per-person register mark into a `StateNoReport` record with source and date. */
export function noReportFromRegisterMark(mark: StateNoReportRegisterMark): StateNoReport {
  return {
    reason: mark.reason,
    thresholdCents: mark.thresholdCents,
    url: mark.sourceUrl,
    asOfDate: mark.markDate,
    precedence: 'person_register',
    markKind: mark.kind,
    printedMark: mark.printedMark,
  };
}

/**
 * Resolves a person's no-report explanation, giving strict precedence to a valid per-person
 * register mark over a generic statutory-law sentence (DN-231). If the per-person register mark
 * is held (for example, a KY exempt candidate over $5,000), returns `null` and surfaces the held
 * record — never silently falling back to a generic statutory exemption for a held candidate!
 */
export function resolvePersonNoReport(input: {
  readonly registerMark: StateNoReportRegisterMark | null | undefined;
  readonly statutoryFallback?: StateNoReport | null;
}): { readonly noReport: StateNoReport | null; readonly held: HeldNoReportMark | null } {
  if (input.registerMark !== null && input.registerMark !== undefined) {
    const verdict = validateNoReportMark(input.registerMark);
    if (!verdict.ok) {
      return { noReport: null, held: verdict.held };
    }
    return { noReport: noReportFromRegisterMark(verdict.mark), held: null };
  }
  const fallback = input.statutoryFallback ?? null;
  if (fallback === null) {
    return { noReport: null, held: null };
  }
  return {
    noReport: {
      ...fallback,
      precedence: fallback.precedence ?? 'statutory_law',
    },
    held: null,
  };
}

function sanitizeStateGiftFigures(raw: StateGiftFigures | null | undefined): StateGiftFigures {
  if (raw === null || raw === undefined) {
    return EMPTY_STATE_GIFT_FIGURES;
  }
  const parsed = GiftFiguresSchema.safeParse({
    gift_donor_count: raw.gift_donor_count,
    gift_count: raw.gift_count,
    gift_cents: raw.gift_cents,
    gift_median_cents: raw.gift_median_cents,
    gift_through: raw.gift_through,
  });
  const gifts = parsed.success ? parsed.data : EMPTY_GIFT_FIGURES;
  const smallDonorCents =
    raw.small_donor_cents !== null &&
    Number.isSafeInteger(raw.small_donor_cents) &&
    raw.small_donor_cents >= 0
      ? raw.small_donor_cents
      : null;
  return { ...gifts, small_donor_cents: smallDonorCents };
}

type TotalsCheckFields = {
  second_source_cents: number | null;
  second_source_url: string | null;
  totals_agreement: TotalsAgreement;
};

/**
 * The three totals-check columns of a state person cycle (L-money-agreement): `no_second_source`
 * with both figures null when the totals or the second source are unknown; else both figures as
 * filed and their agreement. A conflict changes no figure.
 */
export function totalsCheckFields(
  totalCents: number | null,
  second: StateSecondSource | null,
): TotalsCheckFields {
  if (totalCents === null || second === null) {
    return {
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    };
  }
  return {
    second_source_cents: second.cents,
    second_source_url: second.url,
    totals_agreement: moneyAgreement(totalCents, second.cents),
  };
}

/**
 * One person cycle per person and cycle of the used links, then the race rule (L-42): when a filed
 * candidate of a race has no used link for the race's cycle, every candidate of the race gets a
 * `race_pending` person cycle of that cycle. A person with no used link and no pending race gets
 * none. `type_breakdown` holds the party and caucus share only when the state files a party or
 * caucus class (`partyClassFiled`), and is null whenever the totals are. A window holding
 * `unclassified` cents stores the full total and no share: `committee_money_cents`,
 * `individual_itemised_cents` and `type_breakdown` null (D-414 rule 1). Every person cycle carries the totals
 * check of `secondSourceOf` (none when absent: `no_second_source`).
 */
export function buildStatePersonCycles(input: {
  state: string;
  rule: StateWindowRule;
  persons: readonly StatePerson[];
  links: readonly UsedLink[];
  termYears: Readonly<Record<Chamber, number>> | null;
  /** election_cycle_by_chamber only: the statewide persons' term. */
  statewideTermYears?: number | null;
  totalsOf: (personKey: string, cycle: number) => PersonTotals;
  partyClassFiled: boolean;
  secondSourceOf?: (personKey: string, cycle: number) => StateSecondSource | null;
  /** Optional per-window unitemised individual contributions published by state summaries. */
  unitemisedCentsOf?: (personKey: string, cycle: number) => number | null;
  /** Optional per-window gift figures and small-donor totals across linked filers. */
  giftFiguresOf?: (personKey: string, cycle: number) => StateGiftFigures | null;
  /** Statutory itemisation threshold in cents (only set when the scope also sets itemisation_rule_url). */
  itemisationThresholdCents?: number | null;
  /** Optional balanced filed-report figures (opening, raised, spent, closing cash + period) per person cycle (DN-230). */
  cycleFiguresOf?: (personKey: string, cycle: number) => PersonCycleFigures | null;
  /** Optional fallback total spent in cents (e.g. from expenditureTotals) when `cycleFiguresOf` gives none. */
  totalSpentCentsOf?: (personKey: string, cycle: number) => number | null;
  /** Optional no-report explanation for an unlinked person cycle. */
  noReportOf?: (personKey: string, cycle: number) => StateNoReport | null;
  now: string;
}): { personCycles: BMoneyPersonCycle[]; racesPending: string[] } {
  const { state, rule, termYears, now } = input;
  const statewideTermYears = input.statewideTermYears ?? null;
  const persons = new Map(input.persons.map((person) => [person.personKey, person]));
  const filersOf = new Map<string, Set<string>>();
  for (const link of input.links) {
    if (!persons.has(link.personKey)) {
      continue;
    }
    const key = JSON.stringify([link.personKey, link.cycle]);
    const filers = filersOf.get(key) ?? new Set<string>();
    filers.add(link.filerId);
    filersOf.set(key, filers);
  }

  const electionKeyOf = (person: StatePerson, cycle: number): string | null =>
    person.electionYear !== null && raceCycle(rule, person.electionYear) === cycle
      ? person.electionKey
      : null;

  const cycles = new Map<string, BMoneyPersonCycle>();
  for (const [key, filers] of filersOf) {
    const [personKey, cycle] = JSON.parse(key) as [string, number];
    const person = persons.get(personKey);
    if (person === undefined) {
      continue;
    }
    const totals = input.totalsOf(personKey, cycle);
    const figures = input.cycleFiguresOf?.(personKey, cycle) ?? null;
    const known = totals.totalCents !== null;
    // Money the state filed with no class leaves no share it did not file (D-414 rule 1).
    const shares = known && (totals.unclassifiedCents ?? 0) <= 0;
    const effectiveFirst = totals.firstDate ?? figures?.coveredFrom ?? null;
    const effectiveLast = totals.lastDate ?? figures?.periodTo ?? null;
    const dated = personWindow(rule, cycle, person, termYears, statewideTermYears);
    const window =
      rule === 'latest_campaign' && effectiveFirst !== null && effectiveLast !== null
        ? { from: effectiveFirst, to: effectiveLast }
        : dated;
    const rawSpent = figures?.spentCents ?? input.totalSpentCentsOf?.(personKey, cycle) ?? null;
    const totalSpentCents =
      rawSpent !== null && Number.isSafeInteger(rawSpent) && rawSpent >= 0 ? rawSpent : null;
    const rawCash =
      figures?.closingCashCents !== null &&
      figures?.closingCashCents !== undefined &&
      Number.isSafeInteger(figures.closingCashCents) &&
      figures.closingCashCents >= 0
        ? figures.closingCashCents
        : null;
    const rawDebts =
      figures?.debtsCents !== null &&
      figures?.debtsCents !== undefined &&
      Number.isSafeInteger(figures.debtsCents) &&
      figures.debtsCents >= 0
        ? figures.debtsCents
        : null;
    const balancesAsOf =
      rawCash !== null || rawDebts !== null
        ? (figures?.periodTo ?? figures?.reportDate ?? null)
        : null;
    const cashOnHandCents = balancesAsOf === null ? null : rawCash;
    const debtsCents = balancesAsOf === null ? null : rawDebts;
    const effectiveThrough =
      totals.lastDate !== null && figures?.periodTo !== null && figures?.periodTo !== undefined
        ? totals.lastDate >= figures.periodTo
          ? totals.lastDate
          : figures.periodTo
        : (totals.lastDate ?? figures?.periodTo ?? null);
    const rawCoveredFrom = figures?.coveredFrom ?? null;
    const coveredFrom =
      rawCoveredFrom !== null && (effectiveThrough === null || rawCoveredFrom <= effectiveThrough)
        ? rawCoveredFrom
        : null;
    const totalReceiptsCents = totals.totalCents ?? figures?.raisedCents ?? null;
    const campaignReportFiled =
      totals.rows > 0 || (figures !== null && figures.reportIds.length > 0);
    const campaignFigureFields =
      input.cycleFiguresOf !== undefined || input.totalSpentCentsOf !== undefined
        ? {
            total_spent_cents: totalSpentCents,
            cash_on_hand_cents: cashOnHandCents,
            debts_cents: debtsCents,
            balances_as_of: balancesAsOf,
            covered_from: coveredFrom,
          }
        : {};
    const sourceKey = personCycleKey({ personKey, scope: state, cycle });
    cycles.set(sourceKey, {
      source_key: sourceKey,
      person_key: personKey,
      scope: state,
      cycle,
      office_key: person.officeKey,
      election_key: electionKeyOf(person, cycle),
      role: person.role,
      seat_class: null,
      seat_up_in_cycle: null,
      next_election_year: null,
      window_first_cycle: cycle,
      window_from: window.from,
      window_to: window.to,
      linked_committees: [...filers]
        .sort(byteOrder)
        .map((filerId) => ({ filer_id: filerId, link_kind: 'campaign' as const })),
      candidate_ids: [],
      candidate_ids_checked: true,
      campaign_report_filed: campaignReportFiled,
      elections_in_cycle: null,
      total_receipts_cents: totalReceiptsCents,
      committee_money_cents:
        shares && totals.organisationCents !== null && totals.partyCaucusCents !== null
          ? totals.organisationCents + totals.partyCaucusCents
          : null,
      type_breakdown:
        !shares || !input.partyClassFiled
          ? null
          : [{ fec_kind: 'party', cents: totals.partyCaucusCents ?? 0 }],
      lobbyist_pac_cents: null,
      individual_itemised_cents: shares ? totals.individualCents : null,
      individual_unitemised_cents: input.unitemisedCentsOf?.(personKey, cycle) ?? null,
      form3l_lobbyist_count: null,
      form3l_lobbyist_cents: null,
      platform_totals: [],
      ...totalsCheckFields(
        totals.totalCents,
        known ? (input.secondSourceOf?.(personKey, cycle) ?? null) : null,
      ),
      ...sanitizeStateGiftFigures(input.giftFiguresOf?.(personKey, cycle)),
      itemisation_threshold_cents: input.itemisationThresholdCents ?? null,
      ...CLEARED_NO_REPORT_FIELDS,
      ...campaignFigureFields,
      coverage: 'covered',
      through: effectiveThrough,
      checked_at: now,
    });
  }

  // Persons with an explicit no-report ruling for their cycle (not linked to a filer).
  if (input.noReportOf !== undefined) {
    for (const person of input.persons) {
      if (person.electionYear === null) {
        continue;
      }
      const cycle = raceCycle(rule, person.electionYear);
      const filerKey = JSON.stringify([person.personKey, cycle]);
      if (filersOf.has(filerKey)) {
        continue;
      }
      const noReport = input.noReportOf(person.personKey, cycle);
      if (noReport === null) {
        continue;
      }
      const sourceKey = personCycleKey({ personKey: person.personKey, scope: state, cycle });
      const dated = personWindow(rule, cycle, person, termYears, statewideTermYears);
      cycles.set(sourceKey, {
        source_key: sourceKey,
        person_key: person.personKey,
        scope: state,
        cycle,
        office_key: person.officeKey,
        election_key: electionKeyOf(person, cycle),
        role: person.role,
        seat_class: null,
        seat_up_in_cycle: null,
        next_election_year: null,
        window_first_cycle: cycle,
        window_from: dated.from,
        window_to: dated.to,
        linked_committees: [],
        candidate_ids: [],
        candidate_ids_checked: true,
        campaign_report_filed: false,
        elections_in_cycle: null,
        total_receipts_cents: null,
        committee_money_cents: null,
        type_breakdown: null,
        lobbyist_pac_cents: null,
        individual_itemised_cents: null,
        individual_unitemised_cents: null,
        form3l_lobbyist_count: null,
        form3l_lobbyist_cents: null,
        platform_totals: [],
        ...totalsCheckFields(null, null),
        ...CLEARED_GIFT_FIGURE_FIELDS,
        itemisation_threshold_cents: input.itemisationThresholdCents ?? null,
        no_report_reason: noReport.reason,
        no_report_threshold_cents: noReport.thresholdCents,
        no_report_url: noReport.url,
        coverage: 'no_report',
        through: noReport.asOfDate ?? null,
        checked_at: now,
      });
    }
  }

  // The race rule over the filed candidates, by race.
  const races = new Map<string, StatePerson[]>();
  for (const person of input.persons) {
    if (person.raceKey === null || person.electionYear === null) {
      continue;
    }
    const list = races.get(person.raceKey) ?? [];
    list.push(person);
    races.set(person.raceKey, list);
  }
  const racesPending: string[] = [];
  for (const [raceKey, candidates] of races) {
    const settled = candidates.every((person) => {
      const cycle = raceCycle(rule, person.electionYear ?? 0);
      if (filersOf.has(JSON.stringify([person.personKey, cycle]))) {
        return true;
      }
      const sourceKey = personCycleKey({ personKey: person.personKey, scope: state, cycle });
      return cycles.get(sourceKey)?.coverage === 'no_report';
    });
    if (settled) {
      continue;
    }
    racesPending.push(raceKey);
    for (const person of candidates) {
      const cycle = raceCycle(rule, person.electionYear ?? 0);
      const sourceKey = personCycleKey({ personKey: person.personKey, scope: state, cycle });
      const existing = cycles.get(sourceKey);
      if (existing !== undefined) {
        cycles.set(sourceKey, {
          ...existing,
          ...CLEARED_NO_REPORT_FIELDS,
          ...clearedGiftFigures(existing),
          individual_unitemised_cents: null,
          coverage: 'race_pending',
        });
        continue;
      }
      const dated = personWindow(rule, cycle, person, termYears, statewideTermYears);
      cycles.set(sourceKey, {
        source_key: sourceKey,
        person_key: person.personKey,
        scope: state,
        cycle,
        office_key: person.officeKey,
        election_key: electionKeyOf(person, cycle),
        role: person.role,
        seat_class: null,
        seat_up_in_cycle: null,
        next_election_year: null,
        window_first_cycle: cycle,
        window_from: dated.from,
        window_to: dated.to,
        linked_committees: [],
        candidate_ids: [],
        candidate_ids_checked: true,
        campaign_report_filed: false,
        elections_in_cycle: null,
        total_receipts_cents: null,
        committee_money_cents: null,
        type_breakdown: null,
        lobbyist_pac_cents: null,
        individual_itemised_cents: null,
        individual_unitemised_cents: null,
        form3l_lobbyist_count: null,
        form3l_lobbyist_cents: null,
        platform_totals: [],
        ...totalsCheckFields(null, null),
        ...CLEARED_GIFT_FIGURE_FIELDS,
        itemisation_threshold_cents: input.itemisationThresholdCents ?? null,
        ...CLEARED_NO_REPORT_FIELDS,
        coverage: 'race_pending',
        through: null,
        checked_at: now,
      });
    }
  }
  return {
    personCycles: [...cycles.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    racesPending: racesPending.sort(byteOrder),
  };
}

/** One `state_filer` finance link per used link. */
export function stateFinanceLinks(
  state: string,
  links: readonly UsedLink[],
  now: string,
): BFinanceFilerLink[] {
  return links
    .map((link): BFinanceFilerLink => ({
      source_key: financeLinkKey({
        personKey: link.personKey,
        filerId: `${state}:${link.filerId}`,
        cycle: link.cycle,
      }),
      person_key: link.personKey,
      scope: state,
      cycle: link.cycle,
      filer_kind: 'state_filer',
      fec_candidate_id: null,
      fec_committee_id: null,
      state_filer_id: link.filerId,
      committee_name: link.committeeName,
      fec_committee_type: null,
      fec_designation: null,
      link_kind: 'campaign',
      campaign_group: null,
      method: link.method,
      reviewed_on: link.reviewedOn,
      checked_at: now,
    }))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/**
 * Statutory itemisation threshold and backing rule URL from a scope entry. Returns both null if
 * the threshold is absent or has no rule URL, so a threshold never ships without its law page.
 */
export function scopeItemisationRule(
  entry: Pick<StateScopeEntry, 'itemisation_threshold_cents' | 'itemisation_rule_url'>,
): {
  readonly itemisation_threshold_cents: number | null;
  readonly itemisation_rule_url: string | null;
} {
  const threshold = entry.itemisation_threshold_cents ?? null;
  const url = entry.itemisation_rule_url ?? null;
  if (threshold === null || url === null) {
    return { itemisation_threshold_cents: null, itemisation_rule_url: null };
  }
  return { itemisation_threshold_cents: threshold, itemisation_rule_url: url };
}

/**
 * The state's `money_scopes` row, or null when no person cycle exists. Hosts, the search page,
 * `totals_as_filed` and the topic fields are copied from the state's `scopes.yaml` entry: the run
 * never sets `topic_lines_live`.
 */
export function stateScopeRow(input: {
  state: string;
  entry: StateScopeEntry;
  personCycles: readonly BMoneyPersonCycle[];
  periods: ReadonlyMap<number, { summaryThrough: string | null; spendingThrough: string | null }>;
  now: string;
}): BMoneyScope | null {
  if (input.personCycles.length === 0) {
    return null;
  }
  const cycles = [...new Set(input.personCycles.map((row) => row.cycle))].sort((a, b) => a - b);
  const periods = cycles.map((cycle) => {
    const period = input.periods.get(cycle);
    return {
      cycle,
      summary_through: period?.summaryThrough ?? null,
      spending_through: period?.spendingThrough ?? null,
    };
  });
  let through: string | null = null;
  for (const period of periods) {
    if (period.summary_through !== null && (through === null || period.summary_through > through)) {
      through = period.summary_through;
    }
  }
  const { entry } = input;
  const itemisation = scopeItemisationRule(entry);
  return {
    source_key: moneyScopeKey(input.state),
    scope: input.state,
    topic_lines_live: entry.topic_lines_live,
    topics_matched_on: entry.topics_matched_on,
    cycles,
    current_cycle: cycles[cycles.length - 1] ?? 0,
    through,
    periods,
    window_rule: entry.window_rule,
    rule_m: null,
    official_hosts: [...entry.official_hosts],
    totals_as_filed: entry.totals_as_filed,
    state_site_url: entry.state_site_url,
    itemisation_rule_url: itemisation.itemisation_rule_url,
    checked_at: input.now,
  };
}
