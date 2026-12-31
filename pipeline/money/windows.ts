// Person cycles (PIPE-money-windows): for every covered person, the role, the Senate
// seat, the window, the default-cycle flag, the coverage, the race rule and the totals of each
// period. Pure: every input is given, and `today` and `now` are the run's clock.
import { BMoneyPersonCycleSchema } from '@citizenrun/shared/kinds';
import { personCycleKey } from '@citizenrun/shared/funding';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { EMPTY_GIFT_FIGURES, GiftFiguresSchema } from './categories/gift-figures.ts';
import type { GiftFigures } from './categories/gift-figures.ts';
import { cycleEnd, cycleOfDate, cycleStart } from './period.ts';
import type { FederalExecutive } from './inputs.ts';
import type {
  BFinanceFilerLink,
  BMoneyPersonCycle,
  BMoneyReceipt,
  CandidateSummaryRow,
  CclRow,
  CmRow,
  FederalElection,
  FiledCandidate,
  Legislator,
} from './types.ts';

export type WindowInputs = {
  cycles: readonly number[];
  currentCycle: number;
  /** Already linked statutory candidates with no current membership or ballot assignment. */
  statutoryCandidates?: ReadonlySet<string>;
  today: string;
  legislators: readonly Legislator[];
  /** Past members of Congress preserving closed-cycle history. */
  pastLegislators?: readonly Legislator[];
  /** Current President and Vice President. */
  executives?: readonly FederalExecutive[];
  officeholders: readonly {
    personKey: string;
    officeKey: string;
    officeType: 'us-house' | 'us-senate';
  }[];
  filedCandidates: readonly FiledCandidate[];
  elections: readonly FederalElection[];
  /** Office keys whose newest general result is certified. */
  certifiedSenate: ReadonlySet<string>;
  specials: FundingFiles['senateSpecialElections'];
  links: readonly BFinanceFilerLink[];
  /** `${personKey}|${cycle}` of each reviewed `unregistered` decision. */
  unregistered: ReadonlySet<string>;
  /** `${personKey}|${cycle}`: the links stage's re-check of the person's candidate ids. */
  checked: ReadonlyMap<string, { candidateIds: string[]; candidateIdsChecked: boolean }>;
  /** `${cycle}|${candidateId}`. */
  candidateSummaries: ReadonlyMap<string, CandidateSummaryRow>;
  ccl: readonly CclRow[];
  /** `${cycle}|${committeeId}`. */
  cm: ReadonlyMap<string, CmRow>;
  rows: readonly BMoneyReceipt[];
  /** Statutory individual itemisation threshold in cents (only set when scope has itemisation_rule_url). */
  itemisationThresholdCents?: number | null;
  /** Optional per-person-cycle itemised individual gift figures from the bulk pass. */
  giftFiguresOf?: (personKey: string, cycle: number) => GiftFigures | null;
  now: string;
};

export type WindowBuild = { personCycles: BMoneyPersonCycle[]; racePending: string[] };

type SenateClass = 1 | 2 | 3;

/** The year of each class's regular elections, modulo 6 (class 1: 2024, 2: 2026, 3: 2028). */
const CLASS_BASE: Readonly<Record<SenateClass, number>> = { 1: 2024, 2: 2026, 3: 2028 };

function isClassYear(senateClass: SenateClass, year: number): boolean {
  return (((year - CLASS_BASE[senateClass]) % 6) + 6) % 6 === 0;
}

/** The general election day of a year: the Tuesday after the first Monday in November. */
export function generalElectionDay(year: number): string {
  for (let day = 2; day <= 8; day += 1) {
    if (new Date(Date.UTC(year, 10, day)).getUTCDay() === 2) {
      return `${String(year)}-11-${String(day).padStart(2, '0')}`;
    }
  }
  throw new RangeError('no Tuesday in the first week of November');
}

/**
 * An election year is behind the seat on the earlier of the certification of the office's general
 * result (after its election day) and 3 January after it, when the new Senate sits.
 */
function electionPassed(year: number, today: string, certified: boolean): boolean {
  return today >= `${String(year + 1)}-01-03` || (certified && today > generalElectionDay(year));
}

/**
 * A seat's class, whether it is up in the cycle and its next election year. Seat status comes from
 * the class and the special-elections list only, never from the candidate file. A House seat (no
 * class) has all three null.
 */
export function seatOf(
  senateClass: SenateClass | null,
  special: { year: number } | null,
  cycle: number,
  today: string,
  certified: boolean,
): { seatClass: number | null; seatUpInCycle: boolean | null; nextElectionYear: number | null } {
  if (senateClass === null) {
    return { seatClass: null, seatUpInCycle: null, nextElectionYear: null };
  }
  const isElectionYear = (year: number) => isClassYear(senateClass, year) || special?.year === year;
  const todayYear = Number(today.slice(0, 4));
  let next: number | null = null;
  for (let year = todayYear - 1; year <= todayYear + 7; year += 1) {
    if (isElectionYear(year) && !electionPassed(year, today, certified)) {
      next = year;
      break;
    }
  }
  return { seatClass: senateClass, seatUpInCycle: isElectionYear(cycle), nextElectionYear: next };
}

/** The cycle in which a seat was last elected, as of `cycle`; the cycle itself when it is up. */
function lastElectedCycle(
  senateClass: SenateClass,
  special: { year: number } | null,
  cycle: number,
): number {
  if (isClassYear(senateClass, cycle) || special?.year === cycle) {
    return cycle;
  }
  const regular = cycle - ((((cycle - CLASS_BASE[senateClass]) % 6) + 6) % 6);
  return special !== null && special.year < cycle && special.year > regular
    ? special.year
    : regular;
}

const PAC_TYPES = new Set(['N', 'Q', 'O', 'V', 'W']);
const ORG_KINDS: Readonly<Record<string, FecKind>> = {
  C: 'pac_corporation',
  L: 'pac_labor',
  M: 'pac_membership',
  T: 'pac_trade',
  V: 'pac_cooperative',
  W: 'pac_corporation_without_stock',
};
const FEC_KINDS = [
  'party',
  'pac_corporation',
  'pac_labor',
  'pac_membership',
  'pac_trade',
  'pac_cooperative',
  'pac_corporation_without_stock',
  'pac_other',
  'leadership_pac',
  'candidate_committee',
  'other_committee',
] as const;
type FecKind = (typeof FEC_KINDS)[number];

/** The giver's kind for the type breakdown, from its committee type, designation and ORG_TP. */
export function fecKindOf(cm: CmRow | undefined): FecKind {
  const type = cm?.type ?? null;
  if (type === 'X' || type === 'Y' || type === 'Z') {
    return 'party';
  }
  if (cm?.designation === 'D') {
    return 'leadership_pac';
  }
  if (type === 'H' || type === 'S' || type === 'P') {
    return 'candidate_committee';
  }
  if (type !== null && PAC_TYPES.has(type)) {
    return ORG_KINDS[cm?.orgType ?? ''] ?? 'pac_other';
  }
  return 'other_committee';
}

type Role = 'officeholder' | 'candidate' | 'both';

/** One planned row before its totals: who, which cycle, and what the period serves. */
type Plan = {
  personKey: string;
  cycle: number;
  role: Role;
  officeKey: string | null;
  electionKey: string | null;
  countOffice: string | null;
  seat: ReturnType<typeof seatOf>;
  windowFirst: number;
};

function sum(values: readonly (number | null)[]): number | null {
  let total: number | null = null;
  for (const value of values) {
    if (value !== null) {
      total = (total ?? 0) + value;
    }
  }
  return total;
}

/**
 * The candidate's own contributions or loans over the period's summaries (D-943), as the summaries
 * state them; null when none states it, and null for a net negative sum, which the column cannot
 * hold (money_person_cycles_own_check).
 */
function ownMoney(values: readonly (number | null | undefined)[]): number | null {
  const total = sum(values.map((value) => value ?? null));
  return total === null || total < 0 ? null : total;
}

function maxDate(values: readonly (string | null)[]): string | null {
  let latest: string | null = null;
  for (const value of values) {
    if (value !== null && (latest === null || value > latest)) {
      latest = value;
    }
  }
  return latest;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}

/** The date of an election: from the elections output, else the date part of its key. */
function electionDate(key: string, byKey: ReadonlyMap<string, FederalElection>): string | null {
  const date = byKey.get(key)?.date ?? key.split('|')[1] ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

/** Use the same incumbent and election resolution before receipt classification and at totals. */
export function windowPeople(
  inputs: Pick<
    WindowInputs,
    'cycles' | 'currentCycle' | 'elections' | 'officeholders' | 'legislators' | 'filedCandidates'
  >,
) {
  const loaded = new Set(inputs.cycles);
  const current = inputs.currentCycle;
  const electionByKey = new Map(inputs.elections.map((e) => [e.electionKey, e]));
  const holdersOfOffice = new Map<string, string[]>();
  for (const holder of inputs.officeholders) {
    push(holdersOfOffice, holder.officeKey, holder.personKey);
  }
  const legislatorByKey = new Map(inputs.legislators.map((l) => [l.personKey, l]));
  const legislatorByFecId = new Map<string, Legislator>();
  for (const legislator of inputs.legislators) {
    for (const id of legislator.fecIds) {
      legislatorByFecId.set(id, legislator);
    }
  }

  /** The sitting member a filing belongs to: by its FEC id, else by the seat holder's name. */
  const incumbentOf = (filing: FiledCandidate): string | null => {
    if (filing.fecCandidateId !== null) {
      const byId = legislatorByFecId.get(filing.fecCandidateId);
      if (byId !== undefined) {
        return byId.personKey;
      }
    }
    const tokens = new Set(filing.nameTokens);
    for (const holder of holdersOfOffice.get(filing.officeKey) ?? []) {
      const legislator = legislatorByKey.get(holder);
      if (
        legislator !== undefined &&
        legislator.nameTokens.length > 0 &&
        legislator.nameTokens.every((token) => tokens.has(token)) &&
        (filing.fecCandidateId === null || legislator.fecIds.length === 0)
      ) {
        return legislator.personKey;
      }
    }
    return null;
  };

  // The covered filed candidates: a filing for an election of a loaded cycle from the current one.
  type Filing = FiledCandidate & { cycle: number; personOf: string };
  const filings: Filing[] = [];
  for (const filing of inputs.filedCandidates) {
    const date = electionDate(filing.electionKey, electionByKey);
    if (date === null) {
      continue;
    }
    const cycle = cycleOfDate(date);
    if (!loaded.has(cycle) || cycle < current) {
      continue;
    }
    filings.push({ ...filing, cycle, personOf: incumbentOf(filing) ?? filing.personKey });
  }

  const filingsOf = new Map<string, Filing[]>();
  for (const filing of filings) {
    push(filingsOf, filing.personOf, filing);
  }
  for (const list of filingsOf.values()) {
    list.sort((a, b) => byteOrder(a.electionKey, b.electionKey));
  }

  return { filingsOf, legislatorByKey };
}

/** Every covered person's federal person cycles, and the elections whose race is pending. */
export function buildWindows(inputs: WindowInputs): WindowBuild {
  const loaded = new Set(inputs.cycles);
  const current = inputs.currentCycle;
  const electionByKey = new Map(inputs.elections.map((e) => [e.electionKey, e]));
  const electionsByOffice = new Map<string, FederalElection[]>();
  for (const election of inputs.elections) {
    push(electionsByOffice, election.officeKey, election);
  }
  const linksByPerson = new Map<string, BFinanceFilerLink[]>();
  for (const link of inputs.links) {
    if (link.scope === 'federal') {
      push(linksByPerson, `${link.person_key}|${String(link.cycle)}`, link);
    }
  }
  const linkedCycles = new Map<string, Set<number>>();
  for (const link of inputs.links) {
    if (link.scope === 'federal' && loaded.has(link.cycle)) {
      const set = linkedCycles.get(link.person_key) ?? new Set<number>();
      set.add(link.cycle);
      linkedCycles.set(link.person_key, set);
    }
  }
  const officeOf = new Map(inputs.officeholders.map((o) => [o.personKey, o]));
  const specialOf = new Map(inputs.specials.map((s) => [s.person, s]));
  const { filingsOf, legislatorByKey } = windowPeople(inputs);

  const generalOf = (officeKey: string, cycle: number): string | null => {
    const generals = (electionsByOffice.get(officeKey) ?? [])
      .filter((e) => e.kind === 'general' && cycleOfDate(e.date) === cycle)
      .sort((a, b) => byteOrder(a.date, b.date));
    return generals[0]?.electionKey ?? null;
  };

  const plans: Plan[] = [];

  for (const legislator of inputs.legislators) {
    const person = legislator.personKey;
    const office = officeOf.get(person) ?? null;
    const senate = legislator.chamber === 'senate';
    const specialEntry = senate ? (specialOf.get(person) ?? null) : null;
    const special = specialEntry === null ? null : { year: specialEntry.special_election_year };
    const senateClass = senate
      ? ((specialEntry?.class ?? legislator.senateClass) as SenateClass | null)
      : null;
    const certified = office !== null && inputs.certifiedSenate.has(office.officeKey);
    const windowAt = (cycle: number) =>
      senateClass === null ? cycle : lastElectedCycle(senateClass, special, cycle);
    const own = filingsOf.get(person) ?? [];
    const cycles = new Set<number>();
    for (let cycle = windowAt(current); cycle <= current; cycle += 2) {
      cycles.add(cycle);
    }
    for (const cycle of linkedCycles.get(person) ?? []) {
      cycles.add(cycle);
    }
    for (const filing of own) {
      cycles.add(filing.cycle);
    }
    for (const cycle of cycles) {
      const seat = seatOf(senateClass, special, cycle, inputs.today, certified);
      const filed = own.filter((f) => f.cycle === cycle);
      const upInCycle = senateClass === null || seat.seatUpInCycle === true;
      // Only the current holding is known: an earlier period whose seat was up was a campaign.
      const role: Role =
        cycle >= current
          ? filed.length > 0
            ? 'both'
            : 'officeholder'
          : upInCycle
            ? 'candidate'
            : 'officeholder';
      const first =
        filed.find((f) => electionByKey.get(f.electionKey)?.kind === 'general') ?? filed[0];
      let officeKey: string | null = null;
      let electionKey: string | null = null;
      if (first !== undefined) {
        officeKey = first.officeKey;
        electionKey = first.electionKey;
      } else if (cycle === current && office !== null && upInCycle) {
        officeKey = office.officeKey;
        electionKey = generalOf(office.officeKey, cycle);
      }
      plans.push({
        personKey: person,
        cycle,
        role,
        officeKey,
        electionKey,
        countOffice: officeKey ?? office?.officeKey ?? null,
        seat,
        windowFirst: Math.min(windowAt(cycle), cycle),
      });
    }
  }

  const candidateIdsOf = (person: string): Set<string> => {
    const ids = new Set<string>();
    for (const link of inputs.links) {
      if (link.person_key === person && link.fec_candidate_id !== null) {
        ids.add(link.fec_candidate_id);
      }
    }
    return ids;
  };

  for (const [person, own] of filingsOf) {
    if (legislatorByKey.has(person)) {
      continue;
    }
    for (const filing of own) {
      const ids = candidateIdsOf(person);
      if (filing.fecCandidateId !== null) {
        ids.add(filing.fecCandidateId);
      }
      const electionYear = filing.cycle;
      const date = electionDate(filing.electionKey, electionByKey);
      const year = date === null ? electionYear : Number(date.slice(0, 4));
      let first = filing.cycle;
      for (const row of inputs.ccl) {
        if (ids.has(row.candidateId) && row.candidateElectionYear === year && row.cycle < first) {
          first = row.cycle;
        }
      }
      const cycles = new Set<number>();
      for (let cycle = first; cycle <= filing.cycle; cycle += 2) {
        if (loaded.has(cycle)) {
          cycles.add(cycle);
        }
      }
      for (const cycle of linkedCycles.get(person) ?? []) {
        cycles.add(cycle);
      }
      for (const cycle of cycles) {
        // A filed candidate's earlier periods serve the coming election, but only the election's
        // own period names it, so a race groups one period per candidate.
        plans.push({
          personKey: person,
          cycle,
          role: 'candidate',
          officeKey: filing.officeKey,
          electionKey: cycle === filing.cycle ? filing.electionKey : null,
          countOffice: filing.officeKey,
          seat: { seatClass: null, seatUpInCycle: null, nextElectionYear: null },
          windowFirst: Math.min(first, cycle),
        });
      }
    }
  }

  // Current President and Vice President: build person cycles for each loaded cycle they link in.
  const executiveKeys = new Set<string>();
  for (const executive of inputs.executives ?? []) {
    if (legislatorByKey.has(executive.personKey)) {
      continue;
    }
    executiveKeys.add(executive.personKey);
    for (const cycle of linkedCycles.get(executive.personKey) ?? []) {
      plans.push({
        personKey: executive.personKey,
        cycle,
        role: cycle >= current ? 'officeholder' : 'candidate',
        officeKey: cycle === current ? executive.officeKey : null,
        electionKey: null,
        countOffice: executive.officeKey,
        windowFirst: cycle,
        seat: { seatClass: null, seatUpInCycle: null, nextElectionYear: null },
      });
    }
  }

  // Departing / past members of Congress: keep closed-cycle person cycles where they have links.
  for (const past of inputs.pastLegislators ?? []) {
    if (
      legislatorByKey.has(past.personKey) ||
      executiveKeys.has(past.personKey) ||
      filingsOf.has(past.personKey)
    ) {
      continue;
    }
    for (const cycle of linkedCycles.get(past.personKey) ?? []) {
      if (cycle >= current) {
        continue;
      }
      plans.push({
        personKey: past.personKey,
        cycle,
        role: 'candidate',
        officeKey: null,
        electionKey: null,
        countOffice: null,
        windowFirst: cycle,
        seat: { seatClass: null, seatUpInCycle: null, nextElectionYear: null },
      });
    }
  }

  // A statutory candidate's registration proves activity in that financial period only.
  // It establishes neither current service nor a filing in any particular election.
  for (const personKey of inputs.statutoryCandidates ?? []) {
    if (
      loaded.has(current) &&
      linkedCycles.get(personKey)?.has(current) &&
      !legislatorByKey.has(personKey) &&
      !executiveKeys.has(personKey) &&
      !filingsOf.has(personKey)
    ) {
      plans.push({
        personKey,
        cycle: current,
        role: 'candidate',
        officeKey: null,
        electionKey: null,
        countOffice: null,
        windowFirst: current,
        seat: { seatClass: null, seatUpInCycle: null, nextElectionYear: null },
      });
    }
  }

  // One row per person and cycle: a second filing of the same person and cycle is not a second row.
  const byKey = new Map<string, Plan>();
  for (const plan of plans) {
    const key = `${plan.personKey}|${String(plan.cycle)}`;
    if (!byKey.has(key)) {
      byKey.set(key, plan);
    }
  }

  const directByRecipient = new Map<string, BMoneyReceipt[]>();
  for (const row of inputs.rows) {
    if (
      row.scope === 'federal' &&
      row.channel === 'direct' &&
      row.recipient_kind === 'campaign' &&
      row.recipient_committee_id !== null
    ) {
      push(directByRecipient, `${String(row.cycle)}|${row.recipient_committee_id}`, row);
    }
  }

  const personCycle = (plan: Plan): BMoneyPersonCycle => {
    const { personKey: person, cycle } = plan;
    const links = linksByPerson.get(`${person}|${String(cycle)}`) ?? [];
    const committeeLinks = links
      .filter(
        (l) =>
          l.filer_kind === 'fec_committee' &&
          l.fec_committee_id !== null &&
          l.fec_designation !== null &&
          l.link_kind !== null,
      )
      .sort((a, b) => byteOrder(a.fec_committee_id ?? '', b.fec_committee_id ?? ''));
    const campaign = committeeLinks.filter(
      (l) => l.link_kind === 'campaign' && (l.fec_designation === 'P' || l.fec_designation === 'A'),
    );
    const candidateIds = [
      ...new Set(campaign.map((l) => l.fec_candidate_id).filter((id) => id !== null)),
    ].sort();
    const summaries = candidateIds
      .map((id) => inputs.candidateSummaries.get(`${String(cycle)}|${id}`))
      .filter((s) => s !== undefined);
    const hasSummary = summaries.length > 0;
    const other = sum(summaries.map((s) => s.otherCommitteeContributionsCents));
    const party = sum(summaries.map((s) => s.partyContributionsCents));
    const refunds = sum(summaries.map((s) => s.committeeRefundsCents));
    const through = maxDate(summaries.map((s) => s.coverageEnd));
    const reported = summaries.some(
      (s) =>
        s.coverageEnd !== null &&
        s.coverageEnd >= cycleStart(cycle) &&
        s.coverageEnd <= cycleEnd(cycle),
    );

    const campaignCommittees = new Set(campaign.map((l) => l.fec_committee_id ?? ''));
    const byKind = new Map<FecKind, number>();
    let lobbyist = 0;
    for (const committee of campaignCommittees) {
      for (const row of directByRecipient.get(`${String(cycle)}|${committee}`) ?? []) {
        const amount = row.amount_net_cents ?? 0;
        const giver =
          row.committee_id === null
            ? undefined
            : inputs.cm.get(`${String(cycle)}|${row.committee_id}`);
        const kind = fecKindOf(giver);
        byKind.set(kind, (byKind.get(kind) ?? 0) + amount);
        if (giver?.designation === 'B') {
          lobbyist += amount;
        }
      }
    }
    const typeBreakdown = hasSummary
      ? FEC_KINDS.filter((kind) => (byKind.get(kind) ?? 0) > 0).map((kind) => ({
          fec_kind: kind,
          cents: byKind.get(kind) ?? 0,
        }))
      : null;

    let coverage: BMoneyPersonCycle['coverage'];
    if (!loaded.has(cycle)) {
      coverage = 'window_gap';
    } else if (inputs.unregistered.has(`${person}|${String(cycle)}`)) {
      coverage = 'no_registration';
    } else if (campaign.length === 0) {
      coverage = 'no_committee_link';
    } else {
      coverage = 'covered';
    }

    const checked = inputs.checked.get(`${person}|${String(cycle)}`);
    let electionsInCycle: number | null = null;
    if (plan.countOffice !== null) {
      const distinct = new Set(
        (electionsByOffice.get(plan.countOffice) ?? [])
          .filter((e) => cycleOfDate(e.date) === cycle)
          .map((e) => `${e.date}|${e.kind}`),
      );
      electionsInCycle = distinct.size >= 1 && distinct.size <= 4 ? distinct.size : null;
    }

    return BMoneyPersonCycleSchema.parse({
      source_key: personCycleKey({ personKey: person, scope: 'federal', cycle }),
      person_key: person,
      scope: 'federal',
      cycle,
      office_key: plan.officeKey,
      election_key: plan.electionKey,
      role: plan.role,
      seat_class: plan.seat.seatClass,
      seat_up_in_cycle: plan.seat.seatUpInCycle,
      next_election_year: plan.seat.nextElectionYear,
      window_first_cycle: plan.windowFirst,
      window_from: null,
      window_to: null,
      linked_committees: [
        ...new Map(
          committeeLinks.map((l) => [
            l.fec_committee_id,
            {
              committee_id: l.fec_committee_id,
              designation: l.fec_designation,
              link_kind: l.link_kind,
            },
          ]),
        ).values(),
      ],
      candidate_ids: candidateIds,
      candidate_ids_checked: checked?.candidateIdsChecked ?? candidateIds.length === 0,
      campaign_report_filed: reported,
      elections_in_cycle: electionsInCycle,
      total_receipts_cents: hasSummary ? sum(summaries.map((s) => s.totalReceiptsCents)) : null,
      committee_money_cents:
        other === null || party === null || refunds === null ? null : other + party - refunds,
      type_breakdown: typeBreakdown,
      lobbyist_pac_cents: hasSummary ? Math.max(0, lobbyist) : null,
      individual_itemised_cents: hasSummary
        ? sum(summaries.map((s) => s.individualItemisedCents))
        : null,
      individual_unitemised_cents: hasSummary
        ? sum(summaries.map((s) => s.individualUnitemisedCents))
        : null,
      candidate_contributions_cents: hasSummary
        ? ownMoney(summaries.map((s) => s.candidateContributionsCents))
        : null,
      candidate_loans_cents: hasSummary
        ? ownMoney(summaries.map((s) => s.candidateLoansCents))
        : null,
      form3l_lobbyist_count: null,
      form3l_lobbyist_cents: null,
      platform_totals: [],
      ...(() => {
        const raw =
          coverage === 'covered' ? (inputs.giftFiguresOf?.(plan.personKey, cycle) ?? null) : null;
        if (raw === null) return EMPTY_GIFT_FIGURES;
        const parsed = GiftFiguresSchema.safeParse(raw);
        return parsed.success ? parsed.data : EMPTY_GIFT_FIGURES;
      })(),
      small_donor_cents: null,
      itemisation_threshold_cents: inputs.itemisationThresholdCents ?? null,
      no_report_reason: null,
      no_report_threshold_cents: null,
      no_report_url: null,
      coverage,
      through,
      checked_at: inputs.now,
    });
  };

  const rows = [...byKey.values()].map(personCycle);

  // The race rule (money_gate_12): every person cycle of one election is covered or reviewed
  // as unregistered, each with a link to a candidate id or an unregistered decision, or every one of
  // them is race_pending.
  const byElection = new Map<string, BMoneyPersonCycle[]>();
  for (const row of rows) {
    if (row.election_key !== null && loaded.has(row.cycle)) {
      push(byElection, row.election_key, row);
    }
  }
  const hasCandidateLink = (person: string, cycle: number) =>
    (linksByPerson.get(`${person}|${String(cycle)}`) ?? []).some(
      (l) => l.filer_kind === 'fec_candidate' && l.fec_candidate_id !== null,
    );
  const racePending: string[] = [];
  for (const [election, members] of byElection) {
    const pending = members.some((row) => {
      const unregistered = inputs.unregistered.has(`${row.person_key}|${String(row.cycle)}`);
      return (
        !(unregistered || hasCandidateLink(row.person_key, row.cycle)) ||
        !isRaceSettledCoverage(row.coverage)
      );
    });
    if (pending) {
      racePending.push(election);
      for (const row of members) {
        row.coverage = 'race_pending';
        row.no_report_reason = null;
        row.no_report_threshold_cents = null;
        row.no_report_url = null;
      }
    }
  }

  return {
    personCycles: rows.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    racePending: racePending.sort(byteOrder),
  };
}

/** Coverage values that satisfy the race rule without lowering other candidates to race_pending. */
export function isRaceSettledCoverage(coverage: string): boolean {
  return coverage === 'covered' || coverage === 'no_registration' || coverage === 'no_report';
}
