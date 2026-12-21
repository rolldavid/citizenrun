// One scope's ledger: each in-horizon opportunity's routes through the catalog's evaluators, each
// requirement's cell partitioned once by status, the cumulative intersection of a compatible route,
// the holder, record, funding and support dimensions apart, and each seat's outcome. Pure.
import { officialLinkForRoute } from '@citizenrun/shared';
import type {
  BCampaignLink,
  BElection,
  BFiling,
  BFilingTrack,
  BFinanceReportDeadline,
  BForm,
  BJurisdiction,
  BOffice,
  BOfficeholder,
} from '@citizenrun/shared';
import type { BMoneyPersonCycleSchema, BRecordBodyMember } from '@citizenrun/shared/kinds';
import type { z } from 'zod';

type BMoneyPersonCycle = z.infer<typeof BMoneyPersonCycleSchema>;
import {
  CELL_STATUSES,
  EVIDENCE_QUALITIES,
  REQUIREMENTS,
  evaluateCandidacy,
  evaluateOpportunity,
  evaluateTenure,
} from '../catalog/index.ts';
import type {
  Cell,
  CellStatus,
  OpportunityResult,
  RouteExtras,
  RouteResult,
} from '../catalog/index.ts';
import {
  ballotLineOf,
  electionReports,
  linksByFiling,
  officeForms,
  routeOffice,
  templateSteps,
  windowOf,
  wireCandidacy,
  wireElection,
  wireHolder,
  wireTrack,
} from './adapt.ts';
import type { ProofContext, TemplateLookup } from './adapt.ts';
import {
  GAP_KEYS_MAX,
  LEVELS,
  OPPORTUNITY_STATUSES,
  SEAT_CODES,
  TRACK_KINDS,
  WINDOWS,
} from './schema.ts';
import type { SeatCode, StateLedger, StatusCounts } from './schema.ts';

/** One scope's rows, already narrowed to it by the reader. A null list is a file the edition lacks. */
export type ScopeRows = {
  readonly state: string;
  /** False when the scope is some jurisdictions of the state, not all of it. */
  readonly wholeState: boolean;
  readonly jurisdictions: readonly BJurisdiction[];
  readonly offices: readonly BOffice[];
  readonly elections: readonly BElection[];
  readonly tracks: readonly BFilingTrack[];
  readonly holders: readonly BOfficeholder[];
  /** Person keys with a name in the edition; the names themselves are never kept. */
  readonly namedPeople: ReadonlySet<string>;
  readonly forms: readonly BForm[] | null;
  readonly financeReports: readonly BFinanceReportDeadline[] | null;
  readonly filings: {
    readonly source: 'filings' | 'full';
    readonly rows: readonly BFiling[];
  } | null;
  readonly campaignLinks: readonly BCampaignLink[] | null;
  readonly recordMembers: readonly BRecordBodyMember[] | null;
  readonly moneyCycles: readonly BMoneyPersonCycle[] | null;
  /** Rows read per `<kind>:<file>`. */
  readonly inputs: Readonly<Record<string, number>>;
};

export type MeasureContext = {
  readonly asOf: Date;
  readonly horizonDays: number;
  /** Each office type's level, from data/office-types.yaml. */
  readonly levels: ReadonlyMap<string, string>;
  readonly templateFor: TemplateLookup;
  /** The state's office total in the edition's existing coverage report; null when it has none. */
  readonly coverageOffices: number | null;
};

export type Measured = {
  readonly ledger: StateLedger;
  readonly seats: Record<string, SeatCode>;
  readonly gaps: { readonly keys: string[]; readonly truncated: number };
};

const DAY_MS = 86_400_000;
const COUNTING = REQUIREMENTS.filter((item) => item.countsTowardRoute).map((item) => item.id);
const RUN_IDS = REQUIREMENTS.filter((item) => item.dimension === 'run').map((item) => item.id);
const SEAT_RANK: readonly OpportunityResult['status'][] = [
  'supported',
  'unsupported',
  'no_route',
  'inapplicable',
];

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function zeros<K extends string>(keys: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of keys) {
    out[key] = 0;
  }
  return out;
}

function statusCounts(): StatusCounts {
  return zeros(CELL_STATUSES);
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Nearest-rank percentile of sorted values. */
function percentile(sorted: readonly number[], p: number): number {
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? 0;
}

/** First of each key; the rest counted. */
function unique<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
): { rows: T[]; duplicates: number; ambiguous: Set<string> } {
  const seen = new Set<string>();
  const out: T[] = [];
  const ambiguous = new Set<string>();
  let duplicates = 0;
  for (const row of rows) {
    const key = keyOf(row);
    if (seen.has(key)) {
      ambiguous.add(key);
      duplicates += 1;
      continue;
    }
    seen.add(key);
    out.push(row);
  }
  return { rows: out, duplicates, ambiguous };
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = out.get(key) ?? [];
    list.push(row);
    out.set(key, list);
  }
  return out;
}

function isUsable(status: CellStatus): boolean {
  return status === 'usable';
}

/** The counting requirements a route clears in order, before the first that is not usable. */
function prefixOf(route: RouteResult): number {
  let cleared = 0;
  for (const id of COUNTING) {
    const cell = route.cells.find((item) => item.requirement === id);
    if (cell === undefined || !isUsable(cell.status)) {
      break;
    }
    cleared += 1;
  }
  return cleared;
}

/** True when the election's routes reach a closing date and a cost only by combining tracks or the office. */
function crossTrackOnly(office: BOffice, tracks: readonly BFilingTrack[]): boolean {
  const open = tracks.filter((track) => track.track !== 'incumbent');
  const hasCost = (track: BFilingTrack): boolean =>
    track.fee_cents !== null || track.signatures !== null;
  const single = open.some((track) => track.closes_on !== null && hasCost(track));
  const anyDate = open.some((track) => track.closes_on !== null);
  const anyCost =
    open.some(hasCost) || office.filing_fee_cents !== null || office.signatures_required !== null;
  return !single && anyDate && anyCost;
}

/** One scope measured. */
export function measureScope(rows: ScopeRows, ctx: MeasureContext): Measured {
  const today = ctx.asOf.toISOString().slice(0, 10);
  const horizonEnd = addDays(today, ctx.horizonDays);

  const offices = unique(rows.offices, (row) => row.slug);
  const elections = unique(rows.elections, (row) => row.source_key);
  const trackRows = unique(rows.tracks, (row) => row.source_key);
  const routes = unique(trackRows.rows, (row) => `${row.election_key}\u0000${row.track}`);
  const holders = unique(rows.holders, (row) => row.source_key);

  const units = unique(rows.jurisdictions, (row) => row.source_key);
  const jurisdictions = new Map(rows.jurisdictions.map((row) => [row.source_key, row]));
  const officialLinks = { matched: 0, offices: 0, supported: 0, additional: 0 };
  const windowOpen = routes.rows.some(
    (track) =>
      track.opens_on !== null &&
      track.opens_on <= today &&
      track.closes_on !== null &&
      track.closes_on >= today,
  );
  const proof: ProofContext = { now: ctx.asOf, windowOpen };
  const electionsByOffice = groupBy(elections.rows, (row) => row.office_key);
  const tracksByElection = groupBy(routes.rows, (row) => row.election_key);
  const holdersByOffice = groupBy(holders.rows, (row) => row.office_key);

  const levelCounts = zeros(LEVELS);
  const electionCounts = { in_horizon: 0, past: 0, beyond_horizon: 0 };
  const byStatus = zeros(OPPORTUNITY_STATUSES);
  const byWindow = Object.fromEntries(
    WINDOWS.map((window) => [window, zeros(OPPORTUNITY_STATUSES)]),
  ) as StateLedger['run']['opportunities']['by_window'];
  let crossTrack = 0;
  const routeCounts = {
    evaluated: 0,
    applicable: 0,
    supported: 0,
    incumbent: 0,
    inapplicable: 0,
    unmeasured_only: 0,
  };
  const byTrack = Object.fromEntries(
    TRACK_KINDS.map((kind) => [kind, { applicable: 0, supported: 0 }]),
  ) as StateLedger['run']['routes']['by_track'];
  const requirements = Object.fromEntries(
    RUN_IDS.map((id) => [id, statusCounts()]),
  ) as StateLedger['run']['requirements'];
  const intersections = COUNTING.map(() => 0);
  const firstFailure: StateLedger['run']['first_failure'] = zeros(COUNTING);
  const quality = zeros(EVIDENCE_QUALITIES);
  const templates = { state: 0, none: 0, errors: 0 };
  const ages: number[] = [];
  let checkedAfter = 0;
  const seatCounts = zeros(SEAT_CODES);
  const seats: Record<string, SeatCode> = {};
  const gapKeys: string[] = [];

  const holderSummary = {
    seats: 0,
    occupied: 0,
    unresolved: 0,
    tenures: 0,
    requirements: { 'holder.occupant': statusCounts(), 'holder.term': statusCounts() },
  };
  const recordCells = statusCounts();
  const fundingCells = statusCounts();
  const memberOf = new Map<string, BRecordBodyMember[]>();
  for (const member of rows.recordMembers ?? []) {
    if (member.office_key === null) continue;
    const key = `${member.office_key}\u0000${member.person_key}`;
    memberOf.set(key, [...(memberOf.get(key) ?? []), member]);
  }
  const fundedTenures = new Set(
    (rows.moneyCycles ?? [])
      .filter((cycle) => cycle.office_key !== null)
      .map((cycle) => `${cycle.office_key ?? ''}\u0000${cycle.person_key}`),
  );
  let recordJoined = 0;
  let recordComplete = 0;
  let fundingJoined = 0;

  const officeList = [...offices.rows].sort((a, b) => byteOrder(a.slug, b.slug));
  let seatCapacity = 0;
  let placeholders = 0;
  for (const office of officeList) {
    const level = ctx.levels.get(office.office_type_id) ?? 'unknown';
    const levelKey = (LEVELS as readonly string[]).includes(level)
      ? (level as (typeof LEVELS)[number])
      : 'unknown';
    levelCounts[levelKey] += 1;
    seatCapacity += office.seats;
    if (office.placeholder) placeholders += 1;
    const wireOffice = routeOffice(office, proof);
    const jurisdiction = jurisdictions.get(office.jurisdiction_key);
    const timezone = jurisdiction?.timezone ?? null;
    const linkOffice =
      jurisdiction &&
      !units.ambiguous.has(office.jurisdiction_key) &&
      !offices.ambiguous.has(office.slug) &&
      office.source_key === office.slug
        ? {
            id: office.slug,
            officeTypeId: office.office_type_id,
            partisan: office.partisan,
            placeholder: office.placeholder,
            state: rows.state,
            jurisdiction,
          }
        : null;
    let hadLink = false;

    // Holders: current tenures, each evaluated; the record and funding sides apart.
    const current = (holdersByOffice.get(office.slug) ?? []).filter(
      (row) => row.until === null || row.until >= today,
    );
    if (!office.placeholder) {
      const occupied = Math.min(office.seats, current.length);
      holderSummary.seats += office.seats;
      holderSummary.occupied += occupied;
      holderSummary.unresolved += office.seats - occupied;
    }
    for (const holder of current) {
      holderSummary.tenures += 1;
      const cells = evaluateTenure(
        wireHolder(holder, rows.namedPeople.has(holder.person_key), proof),
        { record: 'unknown', funding: 'unknown' },
      );
      for (const cell of cells) {
        if (cell.requirement === 'holder.occupant' || cell.requirement === 'holder.term') {
          holderSummary.requirements[cell.requirement][cell.status] += 1;
        } else if (cell.requirement === 'record.pointer') {
          recordCells[cell.status] += 1;
        } else if (cell.requirement === 'funding.pointer') {
          fundingCells[cell.status] += 1;
        }
      }
      const tenure = `${office.slug}\u0000${holder.person_key}`;
      const members = memberOf.get(tenure) ?? [];
      if (members.length > 0) {
        recordJoined += 1;
        if (members.some((member) => member.is_current && member.complete)) recordComplete += 1;
      }
      if (fundedTenures.has(tenure)) fundingJoined += 1;
    }

    // Opportunities within the horizon.
    const outcomes: OpportunityResult['status'][] = [];
    const officeElections = [...(electionsByOffice.get(office.slug) ?? [])].sort((a, b) =>
      byteOrder(a.source_key, b.source_key),
    );
    for (const election of officeElections) {
      if (election.election_date < today) {
        electionCounts.past += 1;
        continue;
      }
      if (election.election_date > horizonEnd) {
        electionCounts.beyond_horizon += 1;
        continue;
      }
      electionCounts.in_horizon += 1;
      const electionTracks = [...(tracksByElection.get(election.source_key) ?? [])].sort((a, b) =>
        byteOrder(a.source_key, b.source_key),
      );
      const window = windowOf(electionTracks, today);
      const wireTracks = electionTracks.map((track) => wireTrack(track, timezone, proof));
      const view = wireElection(election, wireTracks, window, proof);
      const templateOf = new Map<string, 'state' | 'none' | 'errors'>();
      const extrasFor = (track: (typeof wireTracks)[number]): RouteExtras => {
        let steps: RouteExtras['steps'] = null;
        try {
          const template = ctx.templateFor(rows.state, office.office_type_id, track.track, today);
          steps = templateSteps(template);
          templateOf.set(track.id, template === null ? 'none' : 'state');
        } catch {
          templateOf.set(track.id, 'errors');
        }
        return {
          ballotLine: ballotLineOf(track.track, election.party),
          forms: officeForms(rows.forms, office),
          method: null,
          steps,
          financeReports: electionReports(rows.financeReports, office, level, election),
        };
      };
      const result = evaluateOpportunity(wireOffice, view, extrasFor);
      byStatus[result.status] += 1;
      byWindow[window][result.status] += 1;
      outcomes.push(result.status);
      if (crossTrackOnly(office, electionTracks) && result.status !== 'supported') {
        crossTrack += 1;
      }

      let best: { prefix: number; failure: string } | null = null;
      for (const route of result.routes) {
        routeCounts.evaluated += 1;
        if (!route.applicable) {
          routeCounts.inapplicable += 1;
          continue;
        }
        if (route.track === 'incumbent') {
          routeCounts.incumbent += 1;
          continue;
        }
        routeCounts.applicable += 1;
        byTrack[route.track].applicable += 1;
        if (route.supported) {
          routeCounts.supported += 1;
          byTrack[route.track].supported += 1;
        }
        // A publisher reference is separate from a hosted form. Require a unique
        // join before the first-wins projection and never borrow another route's dates.
        if (
          linkOffice &&
          !elections.ambiguous.has(election.source_key) &&
          !trackRows.ambiguous.has(route.trackId) &&
          !routes.ambiguous.has(`${election.source_key}\u0000${route.track}`)
        ) {
          const track = wireTracks.find((t) => t.id === route.trackId);
          if (
            track &&
            officialLinkForRoute(linkOffice, view, track, ballotLineOf(track.track, view.party))
          ) {
            officialLinks.matched += 1;
            if (!hadLink) officialLinks.offices += 1;
            hadLink = true;
            if (
              COUNTING.every(
                (id) =>
                  id === 'run.documents' ||
                  route.cells.some((cell) => cell.requirement === id && cell.status === 'usable'),
              )
            ) {
              officialLinks.supported += 1;
              if (
                route.cells.some(
                  (cell) => cell.requirement === 'run.documents' && cell.status === 'missing',
                )
              )
                officialLinks.additional += 1;
            }
          }
        }
        countRoute(route, requirements, quality, intersections, firstFailure);
        if (unmeasuredOnly(route.cells)) routeCounts.unmeasured_only += 1;
        const template = templateOf.get(route.trackId) ?? 'none';
        templates[template] += 1;
        const age =
          (ctx.asOf.getTime() -
            Date.parse(wireTracks.find((t) => t.id === route.trackId)?.checkedAt ?? '')) /
          DAY_MS;
        if (Number.isFinite(age)) {
          if (age < 0) checkedAfter += 1;
          else ages.push(Math.floor(age));
        }
        const prefix = prefixOf(route);
        const failure = COUNTING[prefix] ?? 'supported';
        if (best === null || prefix > best.prefix) best = { prefix, failure };
      }
      if (result.status === 'no_route') {
        gapKeys.push(`${office.slug}|${election.election_date}|${election.kind}|no_route`);
      } else if (result.status === 'unsupported' && best !== null) {
        gapKeys.push(`${office.slug}|${election.election_date}|${election.kind}|${best.failure}`);
      }
    }

    // The seat's outcome over the horizon.
    let code: SeatCode;
    if (office.placeholder) {
      code = 'placeholder';
    } else if (outcomes.length === 0) {
      const due = current.some((row) => row.term_end !== null && row.term_end <= horizonEnd);
      code = due ? 'due_without_election' : 'no_election';
      if (due) gapKeys.push(`${office.slug}|none|none|due_without_election`);
    } else {
      code = SEAT_RANK.find((status) => outcomes.includes(status)) ?? 'inapplicable';
    }
    seats[office.slug] = code;
    seatCounts[code] += 1;
  }

  ages.sort((a, b) => a - b);
  gapKeys.sort(byteOrder);
  const kept = gapKeys.slice(0, GAP_KEYS_MAX);

  const ledger: StateLedger = {
    inputs: Object.fromEntries(Object.entries(rows.inputs).sort(([a], [b]) => byteOrder(a, b))),
    duplicates: {
      offices: offices.duplicates,
      elections: elections.duplicates,
      filing_tracks: trackRows.duplicates,
      routes: routes.duplicates,
      officeholders: holders.duplicates,
    },
    discovery: {
      universe: null,
      jurisdictions: rows.jurisdictions.length,
      offices: officeList.length,
      seat_capacity: seatCapacity,
      placeholders,
      offices_by_level: levelCounts,
      coverage_report_offices: rows.wholeState ? ctx.coverageOffices : null,
      coverage_report_agrees:
        rows.wholeState && ctx.coverageOffices !== null
          ? ctx.coverageOffices === officeList.length + offices.duplicates
          : null,
    },
    run: {
      horizon: { from: today, to: horizonEnd },
      elections: electionCounts,
      opportunities: {
        total: electionCounts.in_horizon,
        by_status: byStatus,
        by_window: byWindow,
        cross_track_only: crossTrack,
      },
      routes: { ...routeCounts, by_track: byTrack },
      official_links: officialLinks,
      requirements,
      intersections: COUNTING.map((id, index) => ({
        through: id,
        usable: intersections[index] ?? 0,
      })),
      first_failure: firstFailure,
      quality,
      templates,
      source_age:
        ages.length === 0 && checkedAfter === 0
          ? null
          : {
              n: ages.length,
              median_days: ages.length === 0 ? 0 : percentile(ages, 50),
              p95_days: ages.length === 0 ? 0 : percentile(ages, 95),
              checked_after_as_of: checkedAfter,
            },
      seats: seatCounts,
    },
    holder: holderSummary,
    record: {
      kind: rows.recordMembers === null ? 'absent' : 'pinned',
      tenures: holderSummary.tenures,
      joined: rows.recordMembers === null ? null : recordJoined,
      complete: rows.recordMembers === null ? null : recordComplete,
      cells: recordCells,
    },
    funding: {
      kind: rows.moneyCycles === null ? 'absent' : 'pinned',
      tenures: holderSummary.tenures,
      joined: rows.moneyCycles === null ? null : fundingJoined,
      complete: null,
      cells: fundingCells,
    },
    support: measureSupport(rows, today, horizonEnd, new Set(officeList.map((row) => row.slug))),
  };
  return { ledger, seats, gaps: { keys: kept, truncated: gapKeys.length - kept.length } };
}

function countRoute(
  route: RouteResult,
  requirements: StateLedger['run']['requirements'],
  quality: Record<(typeof EVIDENCE_QUALITIES)[number], number>,
  intersections: number[],
  firstFailure: StateLedger['run']['first_failure'],
): void {
  for (const cell of route.cells) {
    const counts = requirements[cell.requirement];
    if (counts !== undefined) counts[cell.status] += 1;
    if (cell.status === 'usable' && cell.quality !== null) quality[cell.quality] += 1;
  }
  let open = true;
  COUNTING.forEach((id, index) => {
    const cell = route.cells.find((item) => item.requirement === id);
    const usable = cell !== undefined && isUsable(cell.status);
    if (open && !usable) {
      firstFailure[id] = (firstFailure[id] ?? 0) + 1;
    }
    open = open && usable;
    if (open) intersections[index] = (intersections[index] ?? 0) + 1;
  });
}

/** Every counting cell usable or unmeasured, and at least one unmeasured: a route only a missing measurement keeps from counting. */
function unmeasuredOnly(cells: readonly Cell[]): boolean {
  const counting = cells.filter((cell) => COUNTING.includes(cell.requirement));
  return (
    counting.every((cell) => cell.status === 'usable' || cell.status === 'unmeasured') &&
    counting.some((cell) => cell.status === 'unmeasured')
  );
}

function measureSupport(
  rows: ScopeRows,
  today: string,
  horizonEnd: string,
  officeSlugs: ReadonlySet<string>,
): StateLedger['support'] {
  if (rows.filings === null) {
    return null;
  }
  const links = linksByFiling(rows.campaignLinks ?? []);
  const requirements = { 'support.candidacy': statusCounts(), 'support.action': statusCounts() };
  const linkCounts = { reachable: 0, unreachable: 0, unchecked: 0 };
  let candidacies = 0;
  let outOfHorizon = 0;
  let unlinked = 0;
  for (const filing of unique(rows.filings.rows, (row) => row.filing_key).rows) {
    const linked = filing.office_hint !== null && officeSlugs.has(filing.office_hint);
    if (!linked) {
      // A filing no office of the scope claims; counted only when the scope is the whole state.
      if (rows.wholeState) unlinked += 1;
      continue;
    }
    if (filing.raw.election_date < today || filing.raw.election_date > horizonEnd) {
      outOfHorizon += 1;
      continue;
    }
    candidacies += 1;
    const own = links.get(filing.filing_key) ?? [];
    for (const link of own) {
      if (link.reachable === true) linkCounts.reachable += 1;
      else if (link.reachable === false) linkCounts.unreachable += 1;
      else linkCounts.unchecked += 1;
    }
    // The tool gate is the app's; the pipeline cannot see it, so the action reads unmeasured.
    for (const cell of evaluateCandidacy(wireCandidacy(filing, own), 'unknown')) {
      if (cell.requirement === 'support.candidacy' || cell.requirement === 'support.action') {
        requirements[cell.requirement][cell.status] += 1;
      }
    }
  }
  return {
    source: rows.filings.source,
    candidacies,
    out_of_horizon: outOfHorizon,
    unlinked: rows.wholeState ? unlinked : null,
    requirements,
    links: linkCounts,
  };
}
