// Verified per-unit local term lengths and municipal election schedules loaded from
// `data/term-lengths/<st>.yaml`. Applied in stage 4 beside verified board sizes (before derived
// cycles and before stage 10 builds office holders) so verified term years land on both the
// office row and its office reference without overwriting template- or charter-populated terms.
// Pure.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOfficeSchema,
  FieldMetaRowSchema,
  IsoDateSchema,
  RefIdSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
  kebab,
} from '@citizenrun/shared';
import type { BOffice, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { parseYamlWith } from '../../lib/yaml.ts';
import { DerivedCycleRowSchema, OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';
import { seatKeyOf } from './local-cycles.ts';

const STATE_RE = /^[A-Z]{2}$/u;

export const VerifiedTermSourceSchema = z.strictObject({
  url: SafeUrlSchema,
  year: z.int().min(1900).max(2100),
});

export const VerifiedTermLengthRowSchema = z
  .strictObject({
    unit_key: SourceKeySchema,
    office_type_id: RefIdSchema,
    seat_label: z.string().min(1).max(120).optional(),
    term_years: z.int().min(1).max(15),
    source: z.int().min(0),
    quote: z.string().min(1).max(2000),
    as_of: z.int().min(1900).max(2100),
    staggered: z.boolean().optional(),
    schedule: z
      .string()
      .regex(/^[a-z0-9_]+$/u)
      .optional(),
    track_set: z
      .string()
      .regex(/^[a-z0-9_]+$/u)
      .optional(),
    cycle_first: z.int().min(1789).max(2200).optional(),
    cycle_every: z.int().min(1).max(15).optional(),
    valid_from: IsoDateSchema.optional(),
  })
  .refine(
    (row) =>
      row.schedule === undefined ||
      (row.track_set !== undefined &&
        row.cycle_first !== undefined &&
        row.cycle_every !== undefined &&
        row.valid_from !== undefined),
    'a row with a schedule must also provide track_set, cycle_first, cycle_every, and valid_from',
  );

export const VerifiedTermLengthsFileSchema = z.strictObject({
  schema_version: z.literal(1),
  state: StateCodeSchema,
  sources: z.array(VerifiedTermSourceSchema).min(1),
  terms: z.array(VerifiedTermLengthRowSchema),
});

export type VerifiedTermLengthsFile = z.infer<typeof VerifiedTermLengthsFileSchema>;

export type VerifiedTermLengthEntry = {
  readonly state: string;
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly seatLabel: string | null;
  readonly termYears: number;
  readonly sourceUrl: string;
  readonly sourceYear: number;
  readonly quote: string;
  readonly asOf: number;
  readonly staggered: boolean;
  readonly schedule?: string | undefined;
  readonly trackSet?: string | undefined;
  readonly cycleFirst?: number | undefined;
  readonly cycleEvery?: number | undefined;
  readonly validFrom?: string | undefined;
};

export type StateVerifiedTermLengths = {
  readonly bySeat: ReadonlyMap<string, VerifiedTermLengthEntry>;
  readonly byUnitType: ReadonlyMap<string, VerifiedTermLengthEntry>;
};

const EMPTY_STATE_TERMS: StateVerifiedTermLengths = Object.freeze({
  bySeat: new Map<string, VerifiedTermLengthEntry>(),
  byUnitType: new Map<string, VerifiedTermLengthEntry>(),
});

const cachedFiles = new Map<string, Promise<StateVerifiedTermLengths>>();

/** Path to a state's verified term lengths file: `data/term-lengths/<st>.yaml`. */
export function verifiedTermLengthsPath(state: string, root: string = repoRoot()): string {
  if (!STATE_RE.test(state)) {
    throw new RangeError('not a valid state code');
  }
  return join(root, 'data', 'term-lengths', `${state.toLowerCase()}.yaml`);
}

/** Parses and validates a verified term lengths YAML file into lookup maps. */
export function parseVerifiedTermLengthsFile(
  text: string,
  state: string,
  label: string,
): StateVerifiedTermLengths {
  const parsed = parseYamlWith(text, label, VerifiedTermLengthsFileSchema);
  if (parsed.state !== state) {
    throw new Error(`${label}: state ${parsed.state} does not match ${state}`);
  }
  const bySeat = new Map<string, VerifiedTermLengthEntry>();
  const byUnitType = new Map<string, VerifiedTermLengthEntry>();
  for (const row of parsed.terms) {
    const src = parsed.sources[row.source];
    if (src === undefined) {
      throw new Error(`${label}: invalid source index ${String(row.source)}`);
    }
    const seatLabel = row.seat_label === undefined ? null : kebab(row.seat_label);
    const entry: VerifiedTermLengthEntry = {
      state: parsed.state,
      unitKey: row.unit_key,
      officeTypeId: row.office_type_id,
      seatLabel,
      termYears: row.term_years,
      sourceUrl: src.url,
      sourceYear: src.year,
      quote: row.quote,
      asOf: row.as_of,
      staggered:
        row.staggered ?? (row.cycle_every !== undefined && row.cycle_every < row.term_years),
      ...(row.schedule !== undefined ? { schedule: row.schedule } : {}),
      ...(row.track_set !== undefined ? { trackSet: row.track_set } : {}),
      ...(row.cycle_first !== undefined ? { cycleFirst: row.cycle_first } : {}),
      ...(row.cycle_every !== undefined ? { cycleEvery: row.cycle_every } : {}),
      ...(row.valid_from !== undefined ? { validFrom: row.valid_from } : {}),
    };
    if (seatLabel !== null) {
      const key = `${row.unit_key}|${row.office_type_id}|${seatLabel}`;
      if (bySeat.has(key)) {
        throw new Error(`${label}: duplicate seat entry ${key}`);
      }
      bySeat.set(key, entry);
    } else {
      const key = `${row.unit_key}|${row.office_type_id}`;
      if (byUnitType.has(key)) {
        throw new Error(`${label}: duplicate unit/type entry ${key}`);
      }
      byUnitType.set(key, entry);
    }
  }
  return { bySeat, byUnitType };
}

/** Loads and validates `data/term-lengths/<st>.yaml` once per process; returns empty when absent. */
export function loadVerifiedTermLengths(
  state: string,
  root: string = repoRoot(),
): Promise<StateVerifiedTermLengths> {
  const defaultRoot = root === repoRoot();
  if (defaultRoot) {
    const cached = cachedFiles.get(state);
    if (cached !== undefined) {
      return cached;
    }
  }
  const filePath = verifiedTermLengthsPath(state, root);
  const label = `data/term-lengths/${state.toLowerCase()}.yaml`;
  const promise = readFile(filePath, 'utf8').then(
    (text) => parseVerifiedTermLengthsFile(text, state, label),
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return EMPTY_STATE_TERMS;
      }
      throw error;
    },
  );
  if (defaultRoot) {
    cachedFiles.set(state, promise);
  }
  return promise;
}

export type ApplyVerifiedTermLengthsInput = {
  readonly data: StateVerifiedTermLengths;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly checkedAt: string;
};

export type ApplyVerifiedTermLengthsOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly termed: number;
  readonly scheduled: number;
};

/** Resolves the verified term entry for an office: seat-specific override first, then body-level. */
function lookupTermEntry(
  data: StateVerifiedTermLengths,
  office: BOffice,
  ref: OfficeRefRow | undefined,
  unitTypeCount: number,
): VerifiedTermLengthEntry | undefined {
  const seatKey = ref === undefined ? null : seatKeyOf(ref);
  if (seatKey !== null) {
    const exact = data.bySeat.get(`${office.jurisdiction_key}|${office.office_type_id}|${seatKey}`);
    if (exact !== undefined) {
      return exact;
    }
  } else if (unitTypeCount > 1) {
    const atLarge = data.bySeat.get(`${office.jurisdiction_key}|${office.office_type_id}|at-large`);
    if (atLarge !== undefined) {
      return atLarge;
    }
  }
  return data.byUnitType.get(`${office.jurisdiction_key}|${office.office_type_id}`);
}

function candidateListCycle(
  entry: VerifiedTermLengthEntry,
  checkedAt: string,
): DerivedCycleRow | null {
  if (
    entry.cycleFirst === undefined ||
    entry.cycleEvery === undefined ||
    entry.validFrom === undefined
  ) {
    return null;
  }
  return DerivedCycleRowSchema.parse({
    first: entry.cycleFirst,
    every: entry.cycleEvery,
    citation: {
      citation: `State candidate listing (${String(entry.sourceYear)})`,
      sourceUrl: entry.sourceUrl,
      quote: entry.quote,
      validFrom: entry.validFrom,
      validTo: null,
    },
    result_key: null,
    checked_at: checkedAt,
    basis: 'page',
  });
}

/**
 * Applies verified term lengths and municipal council election schedules onto stage 4's offices
 * and office refs:
 * - fills `term_years` and cited `field_meta.term_years` only when `office.term_years === null`,
 *   never overwriting template- or charter-populated terms;
 * - mirrors `term_years` onto the matching `OfficeRefRow` and marks `elected_in_part: true` on
 *   staggered multi-seat whole-board references without explicit stagger groups;
 * - attaches verified municipal council and mayor schedules and fallback cycles onto
 *   non-placeholder unscheduled `city-council` and `mayor` references (never onto
 *   already-scheduled offices).
 */
export function applyVerifiedTermLengths(
  input: ApplyVerifiedTermLengthsInput,
): ApplyVerifiedTermLengthsOutput {
  if (input.data.bySeat.size === 0 && input.data.byUnitType.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      termed: 0,
      scheduled: 0,
    };
  }

  const refBySlug = new Map(input.officeRefs.map((ref) => [ref.slug, ref]));
  const countByUnitType = new Map<string, number>();
  for (const office of input.offices) {
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    countByUnitType.set(key, (countByUnitType.get(key) ?? 0) + 1);
  }

  const nextOffices: BOffice[] = [];
  const officeUpdates = new Map<
    string,
    {
      readonly termYears: number | null;
      readonly entry: VerifiedTermLengthEntry;
      readonly office: BOffice;
      readonly isWholeBoard: boolean;
    }
  >();
  let termed = 0;

  for (const office of input.offices) {
    const ref = refBySlug.get(office.slug);
    const unitTypeCount =
      countByUnitType.get(`${office.jurisdiction_key}|${office.office_type_id}`) ?? 1;
    const entry = lookupTermEntry(input.data, office, ref, unitTypeCount);
    if (entry === undefined) {
      nextOffices.push(office);
      continue;
    }
    const isWholeBoard = (ref === undefined ? null : seatKeyOf(ref)) === null;
    if (office.term_years === null) {
      const meta: FieldMetaRow = FieldMetaRowSchema.parse({
        source_url: entry.sourceUrl,
        quote: entry.quote,
        confidence: 'medium',
        checked_at: input.checkedAt,
      });
      const updated = BOfficeSchema.parse({
        ...office,
        term_years: entry.termYears,
        field_meta: {
          ...office.field_meta,
          term_years: meta,
        },
      });
      nextOffices.push(updated);
      officeUpdates.set(office.slug, {
        termYears: entry.termYears,
        entry,
        office: updated,
        isWholeBoard,
      });
      termed += 1;
    } else {
      nextOffices.push(office);
      officeUpdates.set(office.slug, {
        termYears: null,
        entry,
        office,
        isWholeBoard,
      });
    }
  }

  if (officeUpdates.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      termed: 0,
      scheduled: 0,
    };
  }

  let scheduled = 0;
  const nextRefs: OfficeRefRow[] = [];
  for (const ref of input.officeRefs) {
    const update = officeUpdates.get(ref.slug);
    if (update === undefined) {
      nextRefs.push(ref);
      continue;
    }
    const { entry, office, isWholeBoard } = update;
    let changed = false;
    let termYears = ref.term_years;
    if (update.termYears !== null && ref.term_years === null) {
      termYears = update.termYears;
      changed = true;
    }
    let electedInPart = ref.elected_in_part;
    if (
      entry.staggered &&
      ref.stagger.length === 0 &&
      ref.seats > 1 &&
      isWholeBoard &&
      electedInPart !== true
    ) {
      electedInPart = true;
      changed = true;
    }
    let schedule = ref.schedule;
    let trackSet = ref.track_set;
    let derivedCycle = ref.derived_cycle;
    const canScheduleMunicipal =
      (office.office_type_id === 'city-council' || office.office_type_id === 'mayor') &&
      !office.placeholder &&
      ref.schedule === null &&
      (isWholeBoard || entry.seatLabel !== null);
    if (canScheduleMunicipal && entry.schedule !== undefined && entry.trackSet !== undefined) {
      const cycle = candidateListCycle(entry, input.checkedAt);
      if (cycle !== null) {
        schedule = entry.schedule;
        trackSet = entry.trackSet;
        derivedCycle = derivedCycle ?? cycle;
        scheduled += 1;
        changed = true;
      }
    }
    if (!changed) {
      nextRefs.push(ref);
      continue;
    }
    nextRefs.push(
      OfficeRefRowSchema.parse({
        ...ref,
        term_years: termYears,
        schedule,
        track_set: trackSet,
        ...(electedInPart === true ? { elected_in_part: true } : {}),
        ...(derivedCycle !== undefined ? { derived_cycle: derivedCycle } : {}),
      }),
    );
  }

  return {
    offices: termed > 0 ? nextOffices : input.offices,
    officeRefs: nextRefs,
    termed,
    scheduled,
  };
}
