// Grounded North Carolina municipal council term lengths and election cycles loaded from
// `data/nc-municipal-terms.yaml` (derived from official NC State Board of Elections candidate
// listings, 2020-2026, using the newest regular contest row per municipality). Applied in stage 4
// beside verified board sizes so council offices carry `term_years` before holder derivation and
// verified municipal schedules/cycles before election generation. Pure.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOfficeSchema,
  FieldMetaRowSchema,
  IsoDateSchema,
  SafeUrlSchema,
  SourceKeySchema,
} from '@citizenrun/shared';
import type { BOffice, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { parseYamlWith } from '../../lib/yaml.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';

export const NC_MUNICIPAL_SCHEDULES = [
  'nc_municipal',
  'nc_municipal_partisan',
  'nc_municipal_primary',
  'nc_municipal_runoff',
] as const;

export type NcMunicipalSchedule = (typeof NC_MUNICIPAL_SCHEDULES)[number];

export const NcMunicipalSourceSchema = z.strictObject({
  url: SafeUrlSchema,
});

export const NcMunicipalTermRowSchema = z
  .strictObject({
    unit_key: SourceKeySchema,
    office_type_id: z.literal('city-council'),
    term_years: z.int().min(1).max(15),
    source: z.int().min(0),
    election_date: IsoDateSchema,
    contest: z.string().min(1).max(300),
    schedule: z.enum(NC_MUNICIPAL_SCHEDULES).optional(),
    cycle_first: z.int().min(1973).max(2200).optional(),
    cycle_every: z.int().min(1).max(15).optional(),
    seats_up: z.int().min(1).max(100).optional(),
  })
  .refine(
    (row) =>
      (row.schedule === undefined) === (row.cycle_first === undefined) &&
      (row.cycle_first === undefined) === (row.cycle_every === undefined),
    'schedule, cycle_first, and cycle_every must either all be set or all be omitted',
  );

export const NcMunicipalTermsFileSchema = z.strictObject({
  schema_version: z.literal(1),
  sources: z.array(NcMunicipalSourceSchema).min(1),
  entries: z.array(NcMunicipalTermRowSchema),
});

export type NcMunicipalTermsFile = z.infer<typeof NcMunicipalTermsFileSchema>;

export type NcMunicipalTermEntry = {
  readonly unitKey: string;
  readonly officeTypeId: 'city-council';
  readonly termYears: number;
  readonly sourceUrl: string;
  readonly electionDate: string;
  readonly contest: string;
  readonly schedule?: NcMunicipalSchedule | undefined;
  readonly cycleFirst?: number | undefined;
  readonly cycleEvery?: number | undefined;
  readonly seatsUp?: number | undefined;
};

let cachedFile: Promise<NcMunicipalTermsFile> | null = null;

function parseNcMunicipalTermsFile(text: string, label: string): NcMunicipalTermsFile {
  const parsed = parseYamlWith(text, label, NcMunicipalTermsFileSchema);
  const seenUnits = new Set<string>();
  for (const row of parsed.entries) {
    if (parsed.sources[row.source] === undefined) {
      throw new Error(`${label}: invalid source index ${String(row.source)}`);
    }
    if (seenUnits.has(row.unit_key)) {
      throw new Error(`${label}: duplicate unit_key ${row.unit_key}`);
    }
    seenUnits.add(row.unit_key);
  }
  return parsed;
}

/** Loads and validates `data/nc-municipal-terms.yaml` once per process. */
export function loadNcMunicipalTerms(root: string = repoRoot()): Promise<NcMunicipalTermsFile> {
  if (root === repoRoot() && cachedFile !== null) {
    return cachedFile;
  }
  const filePath = join(root, 'data', 'nc-municipal-terms.yaml');
  const promise = readFile(filePath, 'utf8').then((text) =>
    parseNcMunicipalTermsFile(text, 'data/nc-municipal-terms.yaml'),
  );
  if (root === repoRoot()) {
    cachedFile = promise;
  }
  return promise;
}

/** Indexes NC municipal council term entries by jurisdiction `unit_key`. */
export function ncMunicipalTermsByUnit(
  file: NcMunicipalTermsFile,
): ReadonlyMap<string, NcMunicipalTermEntry> {
  const map = new Map<string, NcMunicipalTermEntry>();
  for (const row of file.entries) {
    const src = file.sources[row.source];
    if (src === undefined) continue;
    map.set(row.unit_key, {
      unitKey: row.unit_key,
      officeTypeId: row.office_type_id,
      termYears: row.term_years,
      sourceUrl: src.url,
      electionDate: row.election_date,
      contest: row.contest,
      ...(row.schedule !== undefined ? { schedule: row.schedule } : {}),
      ...(row.cycle_first !== undefined ? { cycleFirst: row.cycle_first } : {}),
      ...(row.cycle_every !== undefined ? { cycleEvery: row.cycle_every } : {}),
      ...(row.seats_up !== undefined ? { seatsUp: row.seats_up } : {}),
    });
  }
  return map;
}

export type ApplyNcMunicipalTermsInput = {
  readonly data: ReadonlyMap<string, NcMunicipalTermEntry>;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly checkedAt: string;
};

export type ApplyNcMunicipalTermsOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly termsApplied: number;
  readonly schedulesApplied: number;
};

/**
 * Applies grounded NC municipal council term lengths (and verified municipal schedules when an
 * office currently has none) to stage 4's `city-council` offices and office refs. Never alters
 * mayors, never overwrites an existing `term_years`, and never overwrites an existing `schedule`.
 */
export function applyNcMunicipalTerms(
  input: ApplyNcMunicipalTermsInput,
): ApplyNcMunicipalTermsOutput {
  if (input.data.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      termsApplied: 0,
      schedulesApplied: 0,
    };
  }

  let termsApplied = 0;
  const termBySlug = new Map<string, number>();
  const nextOffices: BOffice[] = [];
  for (const office of input.offices) {
    if (office.office_type_id !== 'city-council' || office.term_years !== null) {
      nextOffices.push(office);
      continue;
    }
    const entry = input.data.get(office.jurisdiction_key);
    if (entry === undefined) {
      nextOffices.push(office);
      continue;
    }
    const meta: FieldMetaRow = FieldMetaRowSchema.parse({
      source_url: entry.sourceUrl,
      quote: `${entry.contest}; term=${String(entry.termYears)}`,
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
    termBySlug.set(updated.slug, entry.termYears);
    nextOffices.push(updated);
    termsApplied += 1;
  }

  let schedulesApplied = 0;
  const nextRefs: OfficeRefRow[] = [];
  for (const ref of input.officeRefs) {
    if (ref.office_type_id !== 'city-council') {
      nextRefs.push(ref);
      continue;
    }
    const entry = input.data.get(ref.jurisdiction_key);
    const updatedTerm = termBySlug.get(ref.slug);
    const needsTerm = updatedTerm !== undefined && ref.term_years === null;
    const schedule = entry?.schedule;
    const needsSchedule = schedule !== undefined && ref.schedule === null && ref.track_set === null;
    if (!needsTerm && !needsSchedule) {
      nextRefs.push(ref);
      continue;
    }
    if (needsSchedule) {
      schedulesApplied += 1;
    }
    nextRefs.push(
      OfficeRefRowSchema.parse({
        ...ref,
        ...(needsTerm ? { term_years: updatedTerm } : {}),
        ...(needsSchedule ? { schedule, track_set: 'nc_municipal' } : {}),
      }),
    );
  }

  if (termsApplied === 0 && schedulesApplied === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      termsApplied: 0,
      schedulesApplied: 0,
    };
  }

  return {
    offices: nextOffices,
    officeRefs: nextRefs,
    termsApplied,
    schedulesApplied,
  };
}

/**
 * Builds derived cycle rows for scheduled NC municipal council refs from `data/nc-municipal-terms.yaml`.
 * When `resultCycles` already holds a certified result-derived cohort cycle that is a consistent
 * subset of a staggered board's biennial register cycle (for example a 4-year cohort in odd years
 * inside an odd-year biennial board), the register entry is omitted so `mergeCycles` keeps the
 * result-derived cohort without raising a false conflict; opposite-parity disagreements still flow
 * into `mergeCycles` as real conflicts.
 */
export function ncMunicipalDerivedCycles(input: {
  readonly data: ReadonlyMap<string, NcMunicipalTermEntry>;
  readonly refs: readonly OfficeRefRow[];
  readonly resultCycles?: ReadonlyMap<string, DerivedCycleRow>;
  readonly checkedAt: string;
}): ReadonlyMap<string, DerivedCycleRow> {
  const cycles = new Map<string, DerivedCycleRow>();
  for (const ref of input.refs) {
    if (ref.office_type_id !== 'city-council' || ref.schedule === null) {
      continue;
    }
    const entry = input.data.get(ref.jurisdiction_key);
    if (entry === undefined || entry.cycleFirst === undefined || entry.cycleEvery === undefined) {
      continue;
    }
    const existingResult = input.resultCycles?.get(ref.slug);
    if (
      existingResult !== undefined &&
      existingResult.every !== entry.cycleEvery &&
      existingResult.every % entry.cycleEvery === 0 &&
      (existingResult.first - entry.cycleFirst) % entry.cycleEvery === 0
    ) {
      continue;
    }
    cycles.set(ref.slug, {
      first: entry.cycleFirst,
      every: entry.cycleEvery,
      citation: {
        citation: `NC State Board of Elections candidate list, ${entry.electionDate}`,
        sourceUrl: entry.sourceUrl,
        quote: `${entry.contest}; election_dt=${entry.electionDate}; term=${String(entry.termYears)}`,
        validFrom: entry.electionDate,
        validTo: null,
      },
      result_key: null,
      checked_at: input.checkedAt,
      basis: 'page',
      ...(entry.seatsUp !== undefined ? { seats_up: entry.seatsUp } : {}),
    });
  }
  return cycles;
}
