// Evaluates the requirements against projection-shaped values: one route of one election, one tenure,
// one candidacy. Pure: it reads only its arguments and keeps no value, only statuses and reasons.
import { assertNever } from '@citizenrun/shared';
import type {
  CandidacyView,
  Confidence,
  ElectionView,
  FieldMeta,
  FilingTrack,
  FormView,
  OfficeDetail,
  RunPlanStep,
} from '@citizenrun/shared';
import type { CoverageDimension, EvidencePolicy } from './entries.ts';
import { REQUIREMENTS } from './requirements.ts';
import type { Requirement } from './requirements.ts';

/**
 * Every status a cell can take. Applicability comes first (unknown, inapplicable, not yet due); a due
 * cell takes the first boundary it fails, in the order listed; `unmeasured` marks an input nobody
 * supplied, which is never read as missing.
 */
export const CELL_STATUSES = [
  'unknown',
  'inapplicable',
  'not_yet_due',
  'missing',
  'blocked',
  'unlinked',
  'disputed',
  'withheld',
  'stale',
  'usable',
  'unmeasured',
] as const;
export type CellStatus = (typeof CELL_STATUSES)[number];

/** How a usable value was reached; a separate dimension from its status. */
export const EVIDENCE_QUALITIES = ['direct', 'derived', 'estimate', 'default'] as const;
export type EvidenceQuality = (typeof EVIDENCE_QUALITIES)[number];

/** One requirement's answer for one unit. */
export type Cell = {
  readonly requirement: string;
  readonly dimension: CoverageDimension;
  readonly status: CellStatus;
  /** The alternative that decided the status; null when none was evaluated. */
  readonly alternative: string | null;
  /** Every reason found, the deciding one first. */
  readonly reasons: readonly string[];
  readonly quality: EvidenceQuality | null;
};

/** What a value's proof shows, without the proof's text. */
export type Proof = {
  readonly hasSource: boolean;
  readonly hasRule: boolean;
  readonly confidence: Confidence;
  readonly stale: boolean;
  readonly conflict: boolean;
  readonly derived: boolean;
};

/** The proof of a wire FieldMeta; null for none. */
export function proofOfMeta(meta: FieldMeta | null | undefined): Proof | null {
  if (meta === null || meta === undefined) {
    return null;
  }
  return {
    hasSource: meta.sourceUrl !== null,
    hasRule: meta.ruleCitation !== null,
    confidence: meta.confidence,
    stale: meta.stale,
    conflict: meta.conflict !== null,
    derived: meta.derived !== undefined,
  };
}

/** The proof a track gives every value it holds: its own source, rule and basis. */
function trackProof(track: FilingTrack): Proof {
  return {
    hasSource: track.sourceUrl !== null,
    hasRule: track.ruleCitation !== null,
    confidence: track.confidence,
    stale: false,
    conflict: false,
    derived: track.basis === 'computed',
  };
}

type Check = {
  readonly status: CellStatus;
  readonly reasons: readonly string[];
  readonly quality: EvidenceQuality | null;
};

const USABLE: Check = { status: 'usable', reasons: [], quality: 'direct' };

function qualityOf(proofs: readonly (Proof | null)[]): EvidenceQuality {
  if (proofs.some((proof) => proof?.derived === true)) {
    return 'derived';
  }
  if (proofs.some((proof) => proof === null || proof.confidence === 'low')) {
    return 'default';
  }
  return 'direct';
}

/** One value against a policy: missing, unsourced, disputed or stale, in that order. */
function checkValue(
  name: string,
  value: unknown,
  proof: Proof | null,
  policy: EvidencePolicy,
): Check {
  if (value === null || value === undefined) {
    return { status: 'missing', reasons: [`${name}:missing`], quality: null };
  }
  const failures: { status: CellStatus; reason: string }[] = [];
  const unsourced =
    (policy === 'official_source' && proof?.hasSource !== true) ||
    (policy === 'official_or_rule' && proof?.hasSource !== true && proof?.hasRule !== true);
  if (unsourced) {
    failures.push({ status: 'missing', reason: `${name}:unsourced` });
  }
  if (proof?.conflict === true) {
    failures.push({ status: 'disputed', reason: `${name}:conflict` });
  }
  if (proof?.stale === true) {
    failures.push({ status: 'stale', reason: `${name}:past_target` });
  }
  const status = failures[0]?.status ?? 'usable';
  return {
    status,
    reasons: failures.map((failure) => failure.reason),
    quality: status === 'usable' || status === 'stale' ? qualityOf([proof]) : null,
  };
}

// A due cell's boundaries from worst to best, for combining the checks of one alternative.
const DUE_RANK: readonly CellStatus[] = [
  'missing',
  'blocked',
  'unlinked',
  'disputed',
  'withheld',
  'stale',
  'usable',
];
// Alternatives compete: an alternative nobody measured beats one known to be missing.
const ALTERNATIVE_RANK: readonly CellStatus[] = [
  'missing',
  'unmeasured',
  'blocked',
  'unlinked',
  'disputed',
  'withheld',
  'stale',
  'usable',
];

function worst(checks: readonly Check[]): Check {
  if (checks.length === 0) {
    return USABLE;
  }
  let status: CellStatus = 'usable';
  for (const check of checks) {
    const rank = DUE_RANK.indexOf(check.status);
    if (rank >= 0 && rank < DUE_RANK.indexOf(status)) {
      status = check.status;
    } else if (rank < 0 && status === 'usable') {
      status = check.status;
    }
  }
  const qualities = checks.map((check) => check.quality);
  const quality: EvidenceQuality | null =
    status !== 'usable' && status !== 'stale'
      ? null
      : qualities.includes('derived')
        ? 'derived'
        : qualities.includes('default')
          ? 'default'
          : 'direct';
  return { status, reasons: checks.flatMap((check) => check.reasons), quality };
}

type Outcome = { readonly alternative: string; readonly check: Check };

function best(outcomes: readonly Outcome[]): Outcome {
  let chosen = outcomes[0] as Outcome; // every evaluator passes at least one alternative
  for (const outcome of outcomes.slice(1)) {
    if (
      ALTERNATIVE_RANK.indexOf(outcome.check.status) > ALTERNATIVE_RANK.indexOf(chosen.check.status)
    ) {
      chosen = outcome;
    }
  }
  return chosen;
}

function requirementOf(id: string): Requirement {
  const found = REQUIREMENTS.find((item) => item.id === id);
  if (found === undefined) {
    throw new Error(`no requirement ${id}`);
  }
  return found;
}

function cellOf(id: string, outcomes: readonly Outcome[]): Cell {
  const requirement = requirementOf(id);
  const chosen = best(outcomes);
  const several = outcomes.length > 1;
  const reasons = [
    ...chosen.check.reasons.map((reason) => (several ? `${chosen.alternative}:${reason}` : reason)),
    ...outcomes
      .filter((outcome) => outcome !== chosen)
      .flatMap((outcome) =>
        outcome.check.reasons.map((reason) => `${outcome.alternative}:${reason}`),
      ),
  ];
  return {
    requirement: id,
    dimension: requirement.dimension,
    status: chosen.check.status,
    alternative: chosen.alternative,
    reasons,
    quality: chosen.check.quality,
  };
}

function fixed(id: string, status: CellStatus, reason: string): Cell {
  const requirement = requirementOf(id);
  return {
    requirement: id,
    dimension: requirement.dimension,
    status,
    alternative: null,
    reasons: [reason],
    quality: null,
  };
}

/** Marks a cell blocked when a requirement it depends on is not usable (stale still counts). */
function withDependencies(cells: readonly Cell[]): Cell[] {
  const byId = new Map<string, Cell>();
  const out: Cell[] = [];
  for (const cell of cells) {
    const requirement = requirementOf(cell.requirement);
    const failed = requirement.dependsOn.filter((dependency) => {
      const status = byId.get(dependency)?.status;
      return status !== undefined && status !== 'usable' && status !== 'stale';
    });
    const next: Cell =
      failed.length === 0 || cell.status === 'inapplicable'
        ? cell
        : {
            ...cell,
            status: 'blocked',
            reasons: [...failed.map((dependency) => `depends:${dependency}`), ...cell.reasons],
            quality: null,
          };
    byId.set(next.requirement, next);
    out.push(next);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// One route

/** How a route is filed, once a source states it; no field carries it yet. */
export type FilingMethod = 'in_person' | 'mail' | 'portal';

/** The office values a route reads. */
export type RouteOffice = Pick<
  OfficeDetail,
  'seats' | 'placeholder' | 'eligibility' | 'whereToFile' | 'fieldMeta'
>;

/** What a route needs beyond the office page; `null` means nobody measured it for this route. */
export type RouteExtras = {
  /** The route's ballot line (L-ballot-line); null matches only forms for every line. */
  readonly ballotLine: string | null;
  readonly forms: readonly Pick<FormView, 'kind' | 'sourceUrl' | 'ballotLine' | 'status'>[] | null;
  /** null: no source states the method. */
  readonly method: FilingMethod | null;
  readonly steps: readonly Pick<RunPlanStep, 'id' | 'formKinds' | 'note'>[] | null;
  readonly financeReports: OfficeDetail['financeReports'] | null;
};

/** One route's cells and its verdict. */
export type RouteResult = {
  readonly trackId: string;
  readonly track: FilingTrack['track'];
  /** False when the route does not apply to this election (a non-incumbent track of a retention). */
  readonly applicable: boolean;
  /** Every requirement that counts toward the route is usable. */
  readonly supported: boolean;
  readonly cells: readonly Cell[];
};

const PETITION_OR_DATES = {
  opensOn: 'run.dates',
  closesOn: 'run.dates',
  closesTime: 'run.dates',
  signatures: 'run.cost',
  petitionDue: 'run.cost',
  petitionOpens: 'run.cost',
} as const;

const CONFLICT_FIELDS = {
  opensOn: 'opens_on',
  closesOn: 'closes_on',
  closesTime: 'closes_time',
  petitionOpens: 'petition_opens',
  petitionDue: 'petition_due',
} as const;

function conflictedFields(election: ElectionView, track: FilingTrack): Set<string> {
  const fields = new Set<string>();
  for (const conflict of election.deadlineConflict ?? []) {
    if (conflict.track === track.track) {
      fields.add(conflict.field);
    }
  }
  return fields;
}

type TrackField = keyof FilingTrack['fieldMeta'];

/** A track value's proof: its own field proof, else the track's, with any deadline conflict. */
function trackFieldProof(
  track: FilingTrack,
  field: TrackField,
  conflicts: ReadonlySet<string>,
): Proof {
  const own = proofOfMeta(track.fieldMeta[field]) ?? trackProof(track);
  const conflictKey = (CONFLICT_FIELDS as Partial<Record<string, string>>)[field];
  return conflictKey !== undefined && conflicts.has(conflictKey) ? { ...own, conflict: true } : own;
}

function trackValue(
  track: FilingTrack,
  field: TrackField,
  conflicts: ReadonlySet<string>,
  policy: EvidencePolicy,
): Check {
  return checkValue(field, track[field], trackFieldProof(track, field, conflicts), policy);
}

function policy(id: string): EvidencePolicy {
  return requirementOf(id).evidence;
}

function routeCells(
  office: RouteOffice,
  election: ElectionView,
  track: FilingTrack,
  extras: RouteExtras,
): Cell[] {
  const conflicts = conflictedFields(election, track);
  const cells: Cell[] = [];

  cells.push(
    cellOf('run.seat', [
      {
        alternative: 'only',
        check: office.placeholder
          ? { status: 'missing', reasons: ['placeholder'], quality: null }
          : USABLE,
      },
    ]),
  );
  cells.push(
    cellOf('run.election', [
      {
        alternative: 'only',
        check: checkValue(
          'electionDate',
          election.electionDate,
          proofOfMeta(election.electionDateMeta),
          policy('run.election'),
        ),
      },
    ]),
  );
  cells.push(
    cellOf('run.track', [
      {
        alternative: 'only',
        check: checkValue('track', track.track, trackProof(track), policy('run.track')),
      },
    ]),
  );
  cells.push(
    cellOf('run.qualifications', [{ alternative: 'only', check: qualifications(office) }]),
  );
  cells.push(
    cellOf('run.authority', [
      {
        alternative: 'track',
        check: trackValue(track, 'whereToFile', conflicts, policy('run.authority')),
      },
      {
        alternative: 'office',
        check: checkValue(
          'whereToFile',
          office.whereToFile,
          proofOfMeta(office.fieldMeta.whereToFile),
          policy('run.authority'),
        ),
      },
    ]),
  );
  cells.push(cellOf('run.dates', [{ alternative: 'only', check: dates(track, conflicts) }]));
  cells.push(
    cellOf('run.cost', [
      // A sourced zero fee is a value; a route never borrows a fee from the office or another track.
      { alternative: 'fee', check: trackValue(track, 'feeCents', conflicts, policy('run.cost')) },
      { alternative: 'petition', check: petition(track, conflicts) },
    ]),
  );
  const authority = cells.find((cell) => cell.requirement === 'run.authority');
  cells.push(cellOf('run.documents', documents(extras, authority)));
  cells.push(cellOf('run.pre_filing', [{ alternative: 'only', check: preFiling(extras) }]));
  cells.push(postFiling(extras));
  return cells;
}

function qualifications(office: RouteOffice): Check {
  if (office.eligibility === null) {
    return { status: 'missing', reasons: ['eligibility:missing'], quality: null };
  }
  // A known empty list states no qualification beyond the general ones.
  return worst(
    office.eligibility.map((item) =>
      checkValue(
        `eligibility.${item.kind}`,
        item.value,
        {
          hasSource: item.sourceUrl !== null,
          hasRule: false,
          confidence: item.confidence,
          stale: false,
          conflict: false,
          derived: false,
        },
        policy('run.qualifications'),
      ),
    ),
  );
}

function dates(track: FilingTrack, conflicts: ReadonlySet<string>): Check {
  const checks = [
    trackValue(track, 'opensOn', conflicts, policy(PETITION_OR_DATES['opensOn'])),
    trackValue(track, 'closesOn', conflicts, policy(PETITION_OR_DATES['closesOn'])),
  ];
  // A closing hour is read only where a source states it, and then needs its zone.
  if (track.closesTime !== null) {
    checks.push(
      trackValue(track, 'closesTime', conflicts, policy(PETITION_OR_DATES['closesTime'])),
    );
    if (track.timezone === null) {
      checks.push({ status: 'missing', reasons: ['timezone:missing'], quality: null });
    }
  }
  return worst(checks);
}

function petition(track: FilingTrack, conflicts: ReadonlySet<string>): Check {
  const checks = [
    trackValue(track, 'signatures', conflicts, policy(PETITION_OR_DATES['signatures'])),
    trackValue(track, 'petitionDue', conflicts, policy(PETITION_OR_DATES['petitionDue'])),
  ];
  if (track.petitionOpens !== null) {
    checks.push(
      trackValue(track, 'petitionOpens', conflicts, policy(PETITION_OR_DATES['petitionOpens'])),
    );
  }
  return worst(checks);
}

function documents(extras: RouteExtras, authority: Cell | undefined): Outcome[] {
  const form: Check =
    extras.forms === null
      ? { status: 'unmeasured', reasons: ['forms:unmeasured'], quality: null }
      : extras.forms.some(
            (item) =>
              (item.kind === 'declaration' || item.kind === 'petition') &&
              (item.ballotLine === null || item.ballotLine === extras.ballotLine),
          )
        ? USABLE
        : { status: 'missing', reasons: ['forms:none_for_route'], quality: null };
  const authorityUsable = authority?.status === 'usable' || authority?.status === 'stale';
  const portal: Check =
    extras.method === null
      ? { status: 'missing', reasons: ['method:missing'], quality: null }
      : extras.method !== 'portal'
        ? { status: 'missing', reasons: ['method:not_portal'], quality: null }
        : authorityUsable
          ? USABLE
          : { status: 'missing', reasons: ['portal:no_address'], quality: null };
  return [
    { alternative: 'form', check: form },
    { alternative: 'portal', check: portal },
  ];
}

function preFiling(extras: RouteExtras): Check {
  if (extras.steps === null) {
    return { status: 'unmeasured', reasons: ['steps:unmeasured'], quality: null };
  }
  const unsourced = extras.steps.filter((step) => step.note !== null && step.note.sourceUrl === '');
  return unsourced.length === 0
    ? USABLE
    : {
        status: 'missing',
        reasons: unsourced.map((step) => `${step.id}:unsourced`),
        quality: null,
      };
}

function postFiling(extras: RouteExtras): Cell {
  if (extras.financeReports === null) {
    return fixed('run.post_filing', 'unmeasured', 'reports:unmeasured');
  }
  if (extras.financeReports.length === 0) {
    return fixed('run.post_filing', 'inapplicable', 'reports:none_due');
  }
  return cellOf('run.post_filing', [
    {
      alternative: 'only',
      check: worst(
        extras.financeReports.map((report) =>
          checkValue(
            'report',
            report.dueOn,
            {
              hasSource: report.sourceUrl !== '',
              hasRule: report.citation !== '',
              confidence: report.confidence,
              stale: false,
              conflict: report.calendarAgrees === false,
              derived: false,
            },
            policy('run.post_filing'),
          ),
        ),
      ),
    },
  ]);
}

/** One route: the election's track `track`, read only from that track (never another's values). */
export function evaluateRoute(
  office: RouteOffice,
  election: ElectionView,
  track: FilingTrack,
  extras: RouteExtras,
): RouteResult {
  // A retention election has no route but the incumbent's own.
  const applicable = election.kind !== 'retention' || track.track === 'incumbent';
  const cells = applicable
    ? withDependencies(routeCells(office, election, track, extras))
    : REQUIREMENTS.filter((item) => item.dimension === 'run').map((item) =>
        fixed(item.id, 'inapplicable', 'retention'),
      );
  const supported =
    applicable &&
    cells.every(
      (cell) => !requirementOf(cell.requirement).countsTowardRoute || cell.status === 'usable',
    );
  return { trackId: track.id, track: track.track, applicable, supported, cells };
}

/** One election's opportunity: its routes, counted once per kind of track. */
export type OpportunityResult = {
  readonly electionId: string;
  /** `inapplicable`: no route a newcomer can take; `no_route`: no track known; else whether one route is supported. */
  readonly status: 'inapplicable' | 'no_route' | 'supported' | 'unsupported';
  readonly routes: readonly RouteResult[];
  /** Distinct kinds of track a newcomer can take. */
  readonly applicableRoutes: number;
  /** Distinct kinds of track a newcomer can take with every requirement usable. */
  readonly supportedRoutes: number;
};

/**
 * An election as a newcomer meets it: each track evaluated alone; the incumbent's own track is
 * evaluated but never counted toward a newcomer's opportunity; mutually exclusive routes are each
 * counted once and the opportunity once.
 */
export function evaluateOpportunity(
  office: RouteOffice,
  election: ElectionView,
  extrasFor: (track: FilingTrack) => RouteExtras,
): OpportunityResult {
  const routes = election.tracks.map((track) =>
    evaluateRoute(office, election, track, extrasFor(track)),
  );
  const open = routes.filter((route) => route.applicable && route.track !== 'incumbent');
  const applicableKinds = new Set(open.map((route) => route.track));
  const supportedKinds = new Set(
    open.filter((route) => route.supported).map((route) => route.track),
  );
  const status =
    election.tracks.length === 0
      ? 'no_route'
      : applicableKinds.size === 0
        ? 'inapplicable'
        : supportedKinds.size > 0
          ? 'supported'
          : 'unsupported';
  return {
    electionId: election.id,
    status,
    routes,
    applicableRoutes: applicableKinds.size,
    supportedRoutes: supportedKinds.size,
  };
}

// ---------------------------------------------------------------------------------------------------
// One tenure and one candidacy

/** Whether a section shows for a unit, as its owning service reports it. */
export type Gate = 'shown' | 'hidden' | 'unknown';

/** The coverage gates of one tenure. */
export type TenureGates = { readonly record: Gate; readonly funding: Gate };

type Holder = OfficeDetail['officeholders'][number];

/** A pointer's cell: null behind a hidden gate is withheld, never missing (the evidence may exist). */
function pointer(id: string, value: unknown, gate: Gate): Cell {
  if (value === null) {
    switch (gate) {
      case 'hidden':
        return fixed(id, 'withheld', 'gate:hidden');
      case 'shown':
        return fixed(id, 'missing', 'pointer:missing');
      case 'unknown':
        return fixed(id, 'unmeasured', 'gate:unknown');
      default:
        return assertNever(gate);
    }
  }
  return gate === 'hidden'
    ? fixed(id, 'disputed', 'gate:hidden_with_pointer')
    : cellOf(id, [{ alternative: 'only', check: USABLE }]);
}

/** One holder's cells: occupant and term, then the record and funding pointers, each separate. */
export function evaluateTenure(holder: Holder, gates: TenureGates): Cell[] {
  const cells: Cell[] = [
    cellOf('holder.occupant', [
      {
        alternative: 'only',
        check: checkValue(
          'name',
          holder.person.name === '' ? null : holder.person.name,
          null,
          policy('holder.occupant'),
        ),
      },
    ]),
    cellOf('holder.term', [
      {
        alternative: 'only',
        check: worst([
          checkValue(
            'since',
            holder.since,
            proofOfMeta(holder.fieldMeta.since),
            policy('holder.term'),
          ),
          checkValue(
            'termEnd',
            holder.termEnd,
            proofOfMeta(holder.fieldMeta.termEnd),
            policy('holder.term'),
          ),
        ]),
      },
    ]),
    pointer('record.pointer', holder.recordPointer, gates.record),
    pointer('funding.pointer', holder.fundingPointer, gates.funding),
  ];
  return withDependencies(cells);
}

const ACTIVE_STATUSES: ReadonlySet<CandidacyView['status']> = new Set([
  'filed',
  'qualified',
  'on_ballot',
  'advanced',
]);
const ENDED_STATUSES: ReadonlySet<CandidacyView['status']> = new Set([
  'withdrawn',
  'disqualified',
  'won',
  'lost',
]);

/** One candidacy's support cells. A committee registration alone is not a candidacy. */
export function evaluateCandidacy(
  candidacy: Pick<CandidacyView, 'status' | 'sourceUrl' | 'campaignLinks'>,
  tools: Gate,
): Cell[] {
  const status: Cell = ACTIVE_STATUSES.has(candidacy.status)
    ? cellOf('support.candidacy', [
        {
          alternative: 'only',
          check: checkValue(
            'status',
            candidacy.status,
            {
              hasSource: candidacy.sourceUrl !== null,
              hasRule: false,
              confidence: 'high',
              stale: false,
              conflict: false,
              derived: false,
            },
            policy('support.candidacy'),
          ),
        },
      ])
    : ENDED_STATUSES.has(candidacy.status)
      ? fixed('support.candidacy', 'inapplicable', `status:${candidacy.status}`)
      : fixed('support.candidacy', 'unknown', `status:${candidacy.status}`);
  let action: Cell;
  if (tools === 'hidden') {
    action = fixed('support.action', 'withheld', 'tools:hidden');
  } else if (tools === 'unknown') {
    action = fixed('support.action', 'unmeasured', 'tools:unknown');
  } else if (candidacy.campaignLinks.some((link) => link.reachable === true)) {
    action = cellOf('support.action', [{ alternative: 'only', check: USABLE }]);
  } else if (candidacy.campaignLinks.some((link) => link.reachable === null)) {
    action = fixed('support.action', 'unmeasured', 'links:unchecked');
  } else {
    action = fixed(
      'support.action',
      'missing',
      candidacy.campaignLinks.length === 0 ? 'links:none' : 'links:unreachable',
    );
  }
  return withDependencies([status, action]);
}
