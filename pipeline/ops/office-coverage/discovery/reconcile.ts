// The seat reconciliation: the independent lists of expected seats outer-joined, by unit and
// effective date, to the government units, the templates' match traces and the contest evidence,
// in both directions. Every expected unit leaves with one disposition. What needs work becomes an
// exception row (unit, field, rule key, impact, next source, who takes it); two sources or rules
// that disagree become a collision; strata nothing measured become unmeasured cells. Nothing here
// creates, removes or changes an office: a feed change alone never retires a seat.
import type { ExpandUnit } from '../../../stages/expand/units.ts';
import type { StateTemplate } from '../../../templates/schema.ts';
import { COLLISION_CODES, auditTemplate, unusedSelectors } from './audit.ts';
import type { TemplateFinding, TemplateFindingCode } from './audit.ts';
import { NOT_VOTER_CHOSEN, VOTER_CHOSEN } from './schema.ts';
import type {
  ContestEvidence,
  EvidenceList,
  ExpectedSeat,
  ResponsibleRole,
  StageMap,
  UnitLine,
} from './schema.ts';
import { sizeBand } from './strata.ts';
import type { SizeBand } from './strata.ts';
import { traceUnit } from './trace.ts';
import type { OfficeTypeSeats, SeatBasis, UnitTrace } from './trace.ts';

export type DispositionCode =
  | 'matched'
  | 'partial'
  | 'not_elected'
  | 'statewide_redirect'
  | 'placeholder'
  | 'inactive'
  | 'pattern_error'
  | 'missing_template'
  | 'no_unit'
  | 'unresolved'
  | 'historical'
  | 'future'
  | 'split'
  | 'consolidated'
  | 'dissolved'
  | 'renamed'
  | 'unlisted';

export type Disposition = {
  readonly state: string;
  /** The unit key, or `unresolved:<publisher>:<source id>` for a row with no unit yet. */
  readonly unit: string;
  readonly name: string;
  readonly kind: string;
  readonly disposition: DispositionCode;
  readonly lists: readonly EvidenceList[];
  /** Distinct upstream publishers among the unit's rows; mirrors share one. */
  readonly publishers: number;
  readonly singleSource: boolean;
  readonly expectedSeats: number | null;
  readonly templateSeats: number | null;
  /** Office types the evidence expects whose contest was cancelled, postponed or not on the ballot. */
  readonly absentFromBallot: readonly string[];
  readonly successors: readonly string[];
  /** The template classifier that places the unit, when one does. */
  readonly ruleKey: string | null;
};

export type ExceptionCode =
  | 'missing_template'
  | 'no_unit'
  | 'unresolved_identity'
  | 'unplaced_unit'
  | 'office_missing'
  | 'seat_count_mismatch'
  | 'arrangement_mismatch'
  | 'office_unconfirmed'
  | 'unmatched_contest'
  | 'stale_unit'
  | 'successor_missing'
  | 'inactive_with_evidence'
  | 'pattern_error'
  | Exclude<TemplateFindingCode, 'duplicate_selector' | 'shadowed_selector' | 'duplicate_rule'>;

export type ExceptionRow = {
  readonly code: ExceptionCode;
  readonly state: string;
  readonly unit: string | null;
  readonly field: string;
  readonly rule_key: string | null;
  readonly impact: number;
  readonly next_source: string;
  readonly responsible: ResponsibleRole;
  /** The stage the private stage map assigns the role; null without a map. */
  readonly stage: string | null;
  readonly detail: string | null;
};

export type CollisionCode =
  | 'selection_conflict'
  | 'seat_count_disagreement'
  | 'identity_collision'
  | 'duplicate_rule'
  | 'duplicate_selector'
  | 'shadowed_selector';

export type CollisionRow = {
  readonly code: CollisionCode;
  readonly state: string;
  readonly unit: string | null;
  readonly rule_key: string | null;
  readonly office_type: string | null;
  /** What each side says, as `<side>:<value>`. */
  readonly sides: readonly string[];
};

export type UnmeasuredCell = {
  readonly state: string;
  readonly kind: string;
  readonly size_band: SizeBand | '*';
  readonly reason: 'no_evidence' | 'no_units' | 'no_template_and_no_units';
  readonly units: number;
};

export type ReconcileInput = {
  /** The day the reconciliation is taken on, YYYY-MM-DD. */
  readonly asOf: string;
  /** The states in scope; a state with no template and no units still gets its cells. */
  readonly states: readonly string[];
  readonly templates: ReadonlyMap<string, StateTemplate>;
  readonly units: readonly UnitLine[];
  readonly expected: readonly ExpectedSeat[];
  readonly contests: readonly ContestEvidence[];
  readonly stageMap?: StageMap;
};

export type Reconciliation = {
  readonly asOf: string;
  readonly traces: readonly UnitTrace[];
  readonly dispositions: readonly Disposition[];
  readonly exceptions: readonly ExceptionRow[];
  readonly collisions: readonly CollisionRow[];
  readonly unmeasured: readonly UnmeasuredCell[];
};

const NEXT_SOURCE_BY_KIND: Readonly<Record<string, string>> = {
  county: 'clerk_offices_to_be_filled',
  city: 'charter_or_municipal_code',
  township: 'township_statute_or_meeting_warrant',
  school_district: 'education_agency_directory',
  special_district: 'special_district_registry',
};

function nextSourceFor(kind: string): string {
  return NEXT_SOURCE_BY_KIND[kind] ?? 'government_directory';
}

const FINDING_ROUTE: Readonly<
  Record<
    Exclude<TemplateFindingCode, 'duplicate_selector' | 'shadowed_selector' | 'duplicate_rule'>,
    { readonly field: string; readonly next: string }
  >
> = {
  population_gap: { field: 'applies_to', next: 'authority_text_population_series' },
  redirect_unresolved: { field: 'statewide_seats', next: 'authority_text' },
  redirect_with_offices: { field: 'offices', next: 'authority_text' },
  unused_selector: { field: 'classifier', next: 'government_directory' },
  unused_rule: { field: 'applies_to', next: 'authority_text' },
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function compareRows(keys: readonly string[], a: readonly string[]): number {
  for (let i = 0; i < keys.length; i += 1) {
    const order = byteOrder(keys[i] ?? '', a[i] ?? '');
    if (order !== 0) {
      return order;
    }
  }
  return 0;
}

function sortBy<T>(rows: T[], key: (row: T) => readonly string[]): T[] {
  return rows.sort((a, b) => compareRows(key(a), key(b)));
}

function toExpandUnit(line: UnitLine): ExpandUnit {
  return {
    key: line.key,
    kind: line.kind,
    name: line.name,
    population: line.population,
    censusActive: line.censusActive,
    timezone: line.timezone,
    unitTypeCode: line.unitTypeCode,
    functionName: line.functionName,
    schoolLevel: line.schoolLevel,
    countyGeoid: line.countyGeoid,
    placeGeoid: line.placeGeoid,
    ownDistrictKey: line.ownDistrictKey,
    exactViaKeys: line.exactViaKeys,
  };
}

function isCurrent(row: ExpectedSeat, asOf: string): boolean {
  return (
    (row.effective_from === null || row.effective_from <= asOf) &&
    (row.effective_to === null || row.effective_to >= asOf)
  );
}

/** The seats one list gives an office type: per pool, the pools summed; null when any is unknown. */
function listSeats(rows: readonly ExpectedSeat[]): {
  readonly total: number | null;
  readonly disagree: boolean;
} {
  const pools = new Map<string, number | null>();
  let disagree = false;
  for (const row of rows) {
    const pool = row.pool ?? '';
    if (pools.has(pool)) {
      const seen = pools.get(pool) ?? null;
      if (seen !== null && row.seats !== null && seen !== row.seats) {
        disagree = true;
      }
      if (seen === null) {
        pools.set(pool, row.seats);
      }
    } else {
      pools.set(pool, row.seats);
    }
  }
  let total: number | null = 0;
  for (const seats of pools.values()) {
    total = total === null || seats === null ? null : total + seats;
  }
  return { total, disagree };
}

const LIST_ORDER: readonly EvidenceList[] = ['authority', 'administration', 'practice'];

/**
 * The seats the evidence expects for an office type: the legal authority's count when it states
 * one, else administration's, else practice's. Lists whose known totals differ disagree.
 */
function expectedSeats(rows: readonly ExpectedSeat[]): {
  readonly seats: number | null;
  readonly totals: readonly { readonly list: EvidenceList; readonly total: number }[];
  readonly disagree: boolean;
} {
  const totals: { list: EvidenceList; total: number }[] = [];
  let disagree = false;
  for (const list of LIST_ORDER) {
    const mine = rows.filter((row) => row.list === list);
    if (mine.length === 0) {
      continue;
    }
    const seats = listSeats(mine);
    disagree ||= seats.disagree;
    if (seats.total !== null) {
      totals.push({ list, total: seats.total });
    }
  }
  if (new Set(totals.map((item) => item.total)).size > 1) {
    disagree = true;
  }
  return { seats: totals[0]?.total ?? null, totals, disagree };
}

function expectedBases(rows: readonly ExpectedSeat[]): readonly SeatBasis[] {
  const bases = new Set<SeatBasis>();
  for (const row of rows) {
    bases.add(row.pool === null ? 'at_large' : 'by_district');
  }
  return [...bases].sort(byteOrder);
}

function sameBases(a: readonly SeatBasis[], b: readonly SeatBasis[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

/** The reconciliation of the lists, units, traces and contests of the states in scope. */
export function reconcile(input: ReconcileInput): Reconciliation {
  const scope = new Set(input.states);
  const stageOf = (role: ResponsibleRole): string | null => input.stageMap?.[role] ?? null;
  const exceptions: ExceptionRow[] = [];
  const collisions: CollisionRow[] = [];
  const dispositions: Disposition[] = [];
  const raise = (row: Omit<ExceptionRow, 'stage' | 'detail'> & { detail?: string | null }) => {
    exceptions.push({ ...row, stage: stageOf(row.responsible), detail: row.detail ?? null });
  };

  const units = input.units.filter((line) => scope.has(line.state));
  const unitByKey = new Map(units.map((line) => [line.key, line]));
  const traces: UnitTrace[] = [];
  const traceByKey = new Map<string, UnitTrace>();
  for (const line of units) {
    const template = input.templates.get(line.state);
    if (template === undefined) {
      continue;
    }
    const trace = traceUnit(line.state, toExpandUnit(line), template);
    traces.push(trace);
    traceByKey.set(line.key, trace);
  }

  // The templates read alone, and with the traces of their units.
  for (const state of [...scope].sort(byteOrder)) {
    const template = input.templates.get(state);
    if (template === undefined) {
      const count = new Set([
        ...units.filter((line) => line.state === state).map((line) => line.key),
        ...input.expected
          .filter((row) => row.state === state)
          .map((row) => row.unit_key ?? `unresolved:${row.publisher}:${row.source_id}`),
      ]).size;
      raise({
        code: 'missing_template',
        state,
        unit: null,
        field: 'template',
        rule_key: null,
        impact: count,
        next_source: 'state_election_code',
        responsible: 'template_authoring',
      });
      continue;
    }
    const findings: TemplateFinding[] = [
      ...auditTemplate(state, template),
      ...unusedSelectors(state, template, traces),
    ];
    for (const finding of findings) {
      if (COLLISION_CODES.has(finding.code)) {
        collisions.push({
          code: finding.code as CollisionCode,
          state,
          unit: null,
          rule_key: finding.ruleKey,
          office_type: finding.code === 'duplicate_rule' ? finding.detail : null,
          sides: [finding.path, ...(finding.relatedPath === null ? [] : [finding.relatedPath])],
        });
        continue;
      }
      const code = finding.code as keyof typeof FINDING_ROUTE;
      const route = FINDING_ROUTE[code];
      raise({
        code,
        state,
        unit: null,
        field: route.field,
        rule_key: finding.ruleKey,
        impact: 1,
        next_source: route.next,
        responsible: 'template_authoring',
        detail: finding.detail,
      });
    }
  }
  for (const trace of traces) {
    for (const collision of trace.collisions) {
      collisions.push({
        code: 'duplicate_rule',
        state: trace.state,
        unit: trace.unitKey,
        rule_key: collision.entries[collision.entries.length - 1] ?? null,
        office_type: collision.officeType,
        sides: collision.entries.map((key) => `${collision.basis}:${key}`),
      });
    }
  }

  const rows = input.expected.filter((row) => scope.has(row.state));

  // Identity: one source row crosswalked to two units, or one unit named as two kinds.
  const unitsOfSource = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.unit_key === null) {
      continue;
    }
    const id = `${row.publisher}:${row.source_id}`;
    const set = unitsOfSource.get(id) ?? new Set<string>();
    set.add(row.unit_key);
    unitsOfSource.set(id, set);
  }
  for (const [id, set] of unitsOfSource) {
    if (set.size > 1) {
      const first = rows.find((row) => `${row.publisher}:${row.source_id}` === id);
      collisions.push({
        code: 'identity_collision',
        state: first?.state ?? '',
        unit: null,
        rule_key: null,
        office_type: null,
        sides: [...set].sort(byteOrder).map((key) => `${id}:${key}`),
      });
    }
  }

  const byUnit = new Map<string, ExpectedSeat[]>();
  const unresolved = new Set<string>();
  for (const row of rows) {
    if (row.unit_key === null) {
      const unit = `unresolved:${row.publisher}:${row.source_id}`;
      if (!unresolved.has(unit)) {
        unresolved.add(unit);
        dispositions.push({
          state: row.state,
          unit,
          name: row.unit_name,
          kind: row.unit_kind,
          disposition: 'unresolved',
          lists: [row.list],
          publishers: 1,
          singleSource: true,
          expectedSeats: row.seats,
          templateSeats: null,
          absentFromBallot: [],
          successors: [],
          ruleKey: null,
        });
        raise({
          code: 'unresolved_identity',
          state: row.state,
          unit,
          field: 'unit',
          rule_key: null,
          impact: row.seats ?? 1,
          next_source: 'source_crosswalk',
          responsible: 'review',
        });
      }
      continue;
    }
    const list = byUnit.get(row.unit_key) ?? [];
    list.push(row);
    byUnit.set(row.unit_key, list);
  }

  const contestsByUnit = new Map<string, ContestEvidence[]>();
  for (const contest of input.contests) {
    if (!scope.has(contest.state) || contest.unit_key === null) {
      continue;
    }
    const list = contestsByUnit.get(contest.unit_key) ?? [];
    list.push(contest);
    contestsByUnit.set(contest.unit_key, list);
  }

  for (const [unitKey, unitRows] of [...byUnit.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const first = unitRows[0];
    if (first === undefined) {
      continue;
    }
    const state = first.state;
    const kinds = new Set(unitRows.map((row) => row.unit_kind).filter((kind) => kind !== 'other'));
    const states = new Set(unitRows.map((row) => row.state));
    if (kinds.size > 1 || states.size > 1) {
      collisions.push({
        code: 'identity_collision',
        state,
        unit: unitKey,
        rule_key: null,
        office_type: null,
        sides: [
          ...[...states].sort(byteOrder).map((value) => `state:${value}`),
          ...[...kinds].sort(byteOrder).map((value) => `kind:${value}`),
        ],
      });
    }
    const line = unitByKey.get(unitKey);
    const trace = traceByKey.get(unitKey);
    const kind = line?.kind ?? first.unit_kind;
    const lists = LIST_ORDER.filter((list) => unitRows.some((row) => row.list === list));
    const publishers = new Set(unitRows.map((row) => row.publisher)).size;
    const base = {
      state,
      unit: unitKey,
      name: line?.name ?? first.unit_name,
      kind,
      lists,
      publishers,
      singleSource: publishers === 1,
      ruleKey: trace?.owner?.key ?? null,
    };
    const settle = (
      disposition: DispositionCode,
      fields: Partial<
        Pick<Disposition, 'expectedSeats' | 'templateSeats' | 'absentFromBallot' | 'successors'>
      > = {},
    ) => {
      dispositions.push({
        ...base,
        disposition,
        expectedSeats: fields.expectedSeats ?? null,
        templateSeats: fields.templateSeats ?? null,
        absentFromBallot: fields.absentFromBallot ?? [],
        successors: fields.successors ?? [],
      });
    };

    // A dated split, consolidation, dissolution or rename that has taken effect moves the seats.
    const change = unitRows
      .map((row) => row.change)
      .filter((item) => item !== null && item.on <= input.asOf)
      .sort((a, b) => byteOrder(b?.on ?? '', a?.on ?? ''))[0];
    if (change !== undefined && change !== null && !change.successors.includes(unitKey)) {
      const successors = [...change.successors].sort(byteOrder);
      if (line !== undefined && line.censusActive !== false) {
        raise({
          code: 'stale_unit',
          state,
          unit: unitKey,
          field: 'unit',
          rule_key: trace?.owner?.key ?? null,
          impact: trace?.offices ?? 1,
          next_source: 'formation_or_consolidation_order',
          responsible: 'boundary',
          detail: change.kind,
        });
      }
      for (const successor of successors) {
        if (!unitByKey.has(successor)) {
          raise({
            code: 'successor_missing',
            state,
            unit: successor,
            field: 'unit',
            rule_key: null,
            impact: 1,
            next_source: 'formation_or_consolidation_order',
            responsible: 'boundary',
            detail: `${change.kind}:${unitKey}`,
          });
        }
      }
      settle(change.kind, { successors });
      continue;
    }

    const current = unitRows.filter((row) => isCurrent(row, input.asOf));
    if (current.length === 0) {
      const future = unitRows.every(
        (row) => row.effective_from !== null && row.effective_from > input.asOf,
      );
      settle(future ? 'future' : 'historical');
      continue;
    }
    const voterRows = current.filter((row) => VOTER_CHOSEN.has(row.selection));
    const typed = new Map<string, ExpectedSeat[]>();
    for (const row of current) {
      if (row.office_type !== null) {
        const list = typed.get(row.office_type) ?? [];
        list.push(row);
        typed.set(row.office_type, list);
      }
    }
    const expectedTotal = (() => {
      let total = 0;
      for (const typeRows of typed.values()) {
        const voters = typeRows.filter((row) => VOTER_CHOSEN.has(row.selection));
        if (voters.length === 0) {
          continue;
        }
        const seats = expectedSeats(voters).seats;
        if (seats === null) {
          return null;
        }
        total += seats;
      }
      return typed.size === 0 ? null : total;
    })();
    const impact = expectedTotal ?? Math.max(voterRows.length, 1);

    if (!input.templates.has(state)) {
      settle('missing_template', { expectedSeats: expectedTotal });
      continue;
    }
    if (line === undefined || trace === undefined) {
      raise({
        code: 'no_unit',
        state,
        unit: unitKey,
        field: 'unit',
        rule_key: null,
        impact,
        next_source: 'government_directory',
        responsible: 'boundary',
      });
      settle('no_unit', { expectedSeats: expectedTotal });
      continue;
    }
    const templateSeats = trace.byOfficeType.reduce((sum, item) => sum + item.seats, 0);
    switch (trace.outcome) {
      case 'pattern_error':
        raise({
          code: 'pattern_error',
          state,
          unit: unitKey,
          field: 'template',
          rule_key: trace.owner?.key ?? null,
          impact,
          next_source: 'template',
          responsible: 'template_authoring',
          detail: trace.errorPath,
        });
        settle('pattern_error', { expectedSeats: expectedTotal });
        continue;
      case 'inactive':
        if (voterRows.length > 0) {
          raise({
            code: 'inactive_with_evidence',
            state,
            unit: unitKey,
            field: 'unit',
            rule_key: null,
            impact,
            next_source: 'government_directory',
            responsible: 'review',
          });
        }
        settle('inactive', { expectedSeats: expectedTotal });
        continue;
      case 'statewide_seats':
        settle('statewide_redirect', { expectedSeats: expectedTotal });
        continue;
      case 'not_elected':
        for (const row of voterRows) {
          collisions.push({
            code: 'selection_conflict',
            state,
            unit: unitKey,
            rule_key: trace.owner?.key ?? null,
            office_type: row.office_type,
            sides: ['template:not_elected', `${row.list}:${row.selection}`],
          });
        }
        settle('not_elected', { expectedSeats: expectedTotal, templateSeats: 0 });
        continue;
      case 'placeholder':
        raise({
          code: 'unplaced_unit',
          state,
          unit: unitKey,
          field: 'offices',
          rule_key: trace.owner?.key ?? null,
          impact,
          next_source: nextSourceFor(kind),
          responsible: 'template_authoring',
        });
        settle('placeholder', { expectedSeats: expectedTotal, templateSeats: null });
        continue;
      case 'offices':
        break;
    }

    const contests = contestsByUnit.get(unitKey) ?? [];
    let missing = false;
    const absent: string[] = [];
    for (const [officeType, typeRows] of [...typed.entries()].sort(([a], [b]) => byteOrder(a, b))) {
      const voters = typeRows.filter((row) => VOTER_CHOSEN.has(row.selection));
      const others = typeRows.filter((row) => NOT_VOTER_CHOSEN.has(row.selection));
      const placed: OfficeTypeSeats | undefined = trace.byOfficeType.find(
        (item) => item.officeType === officeType,
      );
      if (voters.length > 0 && others.length > 0) {
        collisions.push({
          code: 'selection_conflict',
          state,
          unit: unitKey,
          rule_key: null,
          office_type: officeType,
          sides: [...voters, ...others]
            .map((row) => `${row.list}:${row.selection}`)
            .sort(byteOrder),
        });
      }
      if (voters.length === 0) {
        if (others.length > 0 && placed !== undefined) {
          collisions.push({
            code: 'selection_conflict',
            state,
            unit: unitKey,
            rule_key: placed.entries[0] ?? null,
            office_type: officeType,
            sides: [
              'template:elected',
              ...others.map((row) => `${row.list}:${row.selection}`).sort(byteOrder),
            ],
          });
        }
        continue;
      }
      const expected = expectedSeats(voters);
      if (expected.disagree) {
        collisions.push({
          code: 'seat_count_disagreement',
          state,
          unit: unitKey,
          rule_key: placed?.entries[0] ?? null,
          office_type: officeType,
          sides: expected.totals.map((item) => `${item.list}:${String(item.total)}`),
        });
      }
      if (placed === undefined) {
        missing = true;
        raise({
          code: 'office_missing',
          state,
          unit: unitKey,
          field: 'offices',
          rule_key: trace.owner?.key ?? null,
          impact: expected.seats ?? 1,
          next_source: nextSourceFor(kind),
          responsible: 'template_authoring',
          detail: officeType,
        });
        continue;
      }
      if (expected.seats !== null && placed.seatsStated && expected.seats !== placed.seats) {
        raise({
          code: 'seat_count_mismatch',
          state,
          unit: unitKey,
          field: 'seats',
          rule_key: placed.entries.join('+'),
          impact: Math.abs(expected.seats - placed.seats),
          next_source: 'authority_text',
          responsible: 'review',
          detail: `${officeType}:${String(expected.seats)}:${String(placed.seats)}`,
        });
      }
      const bases = expectedBases(voters);
      if (!sameBases(bases, placed.bases)) {
        raise({
          code: 'arrangement_mismatch',
          state,
          unit: unitKey,
          field: 'seats',
          rule_key: placed.entries.join('+'),
          impact: expected.seats ?? placed.seats,
          next_source: 'authority_text',
          responsible: 'review',
          detail: `${officeType}:${bases.join('+')}:${placed.bases.join('+')}`,
        });
      }
      const skipped = contests.some(
        (contest) => contest.office_type === officeType && contest.status !== 'held',
      );
      if (skipped) {
        absent.push(officeType);
      }
    }
    if (typed.size > 0) {
      for (const placed of trace.byOfficeType) {
        if (!typed.has(placed.officeType)) {
          raise({
            code: 'office_unconfirmed',
            state,
            unit: unitKey,
            field: 'offices',
            rule_key: placed.entries.join('+') || null,
            impact: placed.seats,
            next_source: 'roster_or_minutes',
            responsible: 'review',
            detail: placed.officeType,
          });
        }
      }
    }
    settle(missing ? 'partial' : 'matched', {
      expectedSeats: expectedTotal,
      templateSeats,
      absentFromBallot: absent,
    });
  }

  // Contests no list expects and no template places.
  const contestGroups = new Map<string, ContestEvidence[]>();
  for (const contest of input.contests) {
    if (!scope.has(contest.state)) {
      continue;
    }
    const id =
      contest.unit_key === null
        ? `unresolved:${contest.publisher}:${contest.source_id}`
        : `${contest.unit_key}\u0000${contest.office_type ?? ''}`;
    const list = contestGroups.get(id) ?? [];
    list.push(contest);
    contestGroups.set(id, list);
  }
  for (const group of [...contestGroups.values()]) {
    const contest = group[0];
    if (contest === undefined) {
      continue;
    }
    if (contest.unit_key === null) {
      raise({
        code: 'unresolved_identity',
        state: contest.state,
        unit: `unresolved:${contest.publisher}:${contest.source_id}`,
        field: 'contest',
        rule_key: null,
        impact: group.length,
        next_source: 'source_crosswalk',
        responsible: 'review',
        detail: contest.office_type,
      });
      continue;
    }
    const placed =
      contest.office_type !== null &&
      (traceByKey
        .get(contest.unit_key)
        ?.byOfficeType.some((item) => item.officeType === contest.office_type) ??
        false);
    const expected = (byUnit.get(contest.unit_key) ?? []).some(
      (row) => row.office_type !== null && row.office_type === contest.office_type,
    );
    if (!placed && !expected) {
      raise({
        code: 'unmatched_contest',
        state: contest.state,
        unit: contest.unit_key,
        field: 'offices',
        rule_key: traceByKey.get(contest.unit_key)?.owner?.key ?? null,
        impact: group.length,
        next_source: 'ballot_titles_and_office_aliases',
        responsible: 'source_reader',
        detail: contest.office_type,
      });
    }
  }

  // The other direction: units of the government universe no list names.
  for (const line of units) {
    if (byUnit.has(line.key)) {
      continue;
    }
    const trace = traceByKey.get(line.key);
    dispositions.push({
      state: line.state,
      unit: line.key,
      name: line.name,
      kind: line.kind,
      disposition: 'unlisted',
      lists: [],
      publishers: 0,
      singleSource: false,
      expectedSeats: null,
      templateSeats:
        trace === undefined ? null : trace.byOfficeType.reduce((s, i) => s + i.seats, 0),
      absentFromBallot: [],
      successors: [],
      ruleKey: trace?.owner?.key ?? null,
    });
  }

  // Strata nothing measured.
  const unmeasured: UnmeasuredCell[] = [];
  const cells = new Map<
    string,
    { state: string; kind: string; band: SizeBand; units: number; listed: number }
  >();
  for (const line of units) {
    const band = sizeBand(line.population);
    const id = `${line.state}|${line.kind}|${band}`;
    const cell = cells.get(id) ?? { state: line.state, kind: line.kind, band, units: 0, listed: 0 };
    cell.units += 1;
    if (byUnit.has(line.key)) {
      cell.listed += 1;
    }
    cells.set(id, cell);
  }
  for (const cell of cells.values()) {
    if (cell.listed === 0) {
      unmeasured.push({
        state: cell.state,
        kind: cell.kind,
        size_band: cell.band,
        reason: 'no_evidence',
        units: cell.units,
      });
    }
  }
  for (const state of scope) {
    if (!units.some((line) => line.state === state)) {
      unmeasured.push({
        state,
        kind: '*',
        size_band: '*',
        reason: input.templates.has(state) ? 'no_units' : 'no_template_and_no_units',
        units: 0,
      });
    }
  }

  // Every expected unit leaves with a disposition.
  const settled = new Set(dispositions.map((item) => item.unit));
  for (const row of rows) {
    const unit = row.unit_key ?? `unresolved:${row.publisher}:${row.source_id}`;
    if (!settled.has(unit)) {
      throw new Error(`the expected unit ${unit} has no disposition`);
    }
  }

  return {
    asOf: input.asOf,
    traces: sortBy(traces, (t) => [t.state, t.unitKey]),
    dispositions: sortBy(dispositions, (d) => [d.state, d.unit]),
    exceptions: sortBy(exceptions, (e) => [
      e.state,
      e.code,
      e.unit ?? '',
      e.rule_key ?? '',
      e.field,
      e.detail ?? '',
    ]),
    collisions: sortBy(collisions, (c) => [
      c.state,
      c.code,
      c.unit ?? '',
      c.rule_key ?? '',
      c.office_type ?? '',
      c.sides.join(','),
    ]),
    unmeasured: sortBy(unmeasured, (u) => [u.state, u.kind, u.size_band, u.reason]),
  };
}
