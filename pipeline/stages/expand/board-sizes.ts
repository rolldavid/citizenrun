// Verified per-unit board sizes and obsolete-blank removals loaded from
// `data/verified-board-sizes.yaml`. Graduates matching `placeholder: true` or
// `seat_count_known: false` governing-body offices into exact modeled seats (preserving slug and
// identity), never overrides already-sized template offices, and removes verified appointed or
// duplicate county-board blanks. Pure.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOfficeSchema,
  FieldMetaRowSchema,
  RefIdSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { BOffice, BOfficePower, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { checkSeats } from '../../lib/plausibility.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';

export const VerifiedBoardSourceSchema = z.strictObject({
  url: SafeUrlSchema,
  quote: z.string().min(1).max(2000).nullable().optional(),
});

export const VerifiedBoardSizeRowSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  seats: z.int().min(1).max(100),
  basis: z.enum([
    'statute_fixed',
    'statute_strong_default',
    'charter_or_official_record',
    'official_source',
  ]),
  source: z.int().min(0),
  derived_from: z.string().min(1).max(2000).optional(),
  arrangement: z.enum(['at_large', 'district', 'mixed']).optional(),
  grade: z.enum(['A', 'B']).optional(),
});

export const VerifiedBoardRemovalRowSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  reason: z.enum(['appointed_not_elected', 'duplicate_county_board']),
  source_url: SafeUrlSchema,
});

export const VerifiedBoardSizesFileSchema = z.strictObject({
  schema_version: z.literal(1),
  sources: z.array(VerifiedBoardSourceSchema),
  sizes: z.array(VerifiedBoardSizeRowSchema),
  removals: z.array(VerifiedBoardRemovalRowSchema),
});

export type VerifiedBoardSizesFile = z.infer<typeof VerifiedBoardSizesFileSchema>;

export type VerifiedBoardSizeEntry = {
  readonly state: string;
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly seats: number;
  readonly basis: z.infer<typeof VerifiedBoardSizeRowSchema>['basis'];
  readonly sourceUrl: string;
  readonly quote: string | null;
  readonly derivedFrom?: string | undefined;
  readonly arrangement?: 'at_large' | 'district' | 'mixed' | undefined;
  readonly grade?: 'A' | 'B' | undefined;
};

export type VerifiedBoardRemovalEntry = {
  readonly state: string;
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly reason: 'appointed_not_elected' | 'duplicate_county_board';
  readonly sourceUrl: string;
};

export type StateVerifiedBoardSizes = {
  readonly sizes: ReadonlyMap<string, VerifiedBoardSizeEntry>;
  readonly removals: ReadonlyMap<string, VerifiedBoardRemovalEntry>;
};

let cachedFile: Promise<VerifiedBoardSizesFile> | null = null;

/** Loads and validates `data/verified-board-sizes.yaml` once per process. */
export function loadVerifiedBoardSizes(root: string = repoRoot()): Promise<VerifiedBoardSizesFile> {
  if (root === repoRoot() && cachedFile !== null) {
    return cachedFile;
  }
  const filePath = join(root, 'data', 'verified-board-sizes.yaml');
  const promise = readFile(filePath, 'utf8').then((text) => {
    const parsed = parseYamlWith(
      text,
      'data/verified-board-sizes.yaml',
      VerifiedBoardSizesFileSchema,
    );
    for (const row of parsed.sizes) {
      if (parsed.sources[row.source] === undefined) {
        throw new Error(`verified-board-sizes: invalid source index ${String(row.source)}`);
      }
    }
    return parsed;
  });
  if (root === repoRoot()) {
    cachedFile = promise;
  }
  return promise;
}

/** Builds per-state lookup maps keyed by `${unit_key}|${office_type_id}`. */
export function verifiedBoardSizesForState(
  file: VerifiedBoardSizesFile,
  state: string,
): StateVerifiedBoardSizes {
  const sizes = new Map<string, VerifiedBoardSizeEntry>();
  for (const row of file.sizes) {
    if (row.state !== state) continue;
    const src = file.sources[row.source];
    if (src === undefined) continue;
    sizes.set(`${row.unit_key}|${row.office_type_id}`, {
      state: row.state,
      unitKey: row.unit_key,
      officeTypeId: row.office_type_id,
      seats: row.seats,
      basis: row.basis,
      sourceUrl: src.url,
      quote: src.quote ?? null,
      ...(row.derived_from !== undefined ? { derivedFrom: row.derived_from } : {}),
      ...(row.arrangement !== undefined ? { arrangement: row.arrangement } : {}),
      ...(row.grade !== undefined ? { grade: row.grade } : {}),
    });
  }
  const removals = new Map<string, VerifiedBoardRemovalEntry>();
  for (const row of file.removals) {
    if (row.state !== state) continue;
    removals.set(`${row.unit_key}|${row.office_type_id}`, {
      state: row.state,
      unitKey: row.unit_key,
      officeTypeId: row.office_type_id,
      reason: row.reason,
      sourceUrl: row.source_url,
    });
  }
  return { sizes, removals };
}

export type ApplyVerifiedBoardSizesInput = {
  readonly data: StateVerifiedBoardSizes;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
  readonly checkedAt: string;
};

export type ApplyVerifiedBoardSizesOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
  readonly removedSlugs: ReadonlySet<string>;
  readonly sized: number;
  readonly removed: number;
};

/**
 * Applies verified board sizes and blank removals onto stage 4's offices, office refs, and powers:
 * - removes `placeholder: true` or `seat_count_known: false` blanks listed in `data.removals`;
 * - graduates `placeholder: true` or `seat_count_known: false` offices listed in `data.sizes` to
 *   `placeholder: false` with exact `seats` and `body_size` and cited proof;
 * - never alters an already-sized non-placeholder office.
 */
export function applyVerifiedBoardSizes(
  input: ApplyVerifiedBoardSizesInput,
): ApplyVerifiedBoardSizesOutput {
  if (input.data.sizes.size === 0 && input.data.removals.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      officePowers: input.officePowers,
      removedSlugs: new Set<string>(),
      sized: 0,
      removed: 0,
    };
  }

  const removedSlugs = new Set<string>();
  const updatedBySlug = new Map<string, BOffice>();
  const nextOffices: BOffice[] = [];
  const officesByUnitType = new Map<string, number>();
  for (const office of input.offices) {
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    officesByUnitType.set(key, (officesByUnitType.get(key) ?? 0) + 1);
  }
  let sized = 0;

  for (const office of input.offices) {
    const unsized =
      office.placeholder || office.seats_known === false || office.seat_count_known === false;
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    if (unsized && input.data.removals.has(key)) {
      removedSlugs.add(office.slug);
      continue;
    }
    if (unsized && (officesByUnitType.get(key) ?? 0) === 1) {
      const entry = input.data.sizes.get(key);
      if (
        entry !== undefined &&
        checkSeats({
          seats: entry.seats,
          body_size: entry.seats,
          seats_up_next: office.seats_up_next,
        }) === null
      ) {
        const meta: FieldMetaRow = FieldMetaRowSchema.parse({
          source_url: entry.sourceUrl,
          quote: entry.quote,
          confidence: entry.quote === null ? 'low' : 'medium',
          checked_at: input.checkedAt,
        });
        const rest = { ...office };
        delete rest.seats_known;
        delete rest.seat_count_known;
        const next = BOfficeSchema.parse({
          ...rest,
          placeholder: false,
          seats: entry.seats,
          body_size: entry.seats,
          field_meta: {
            ...office.field_meta,
            seats: meta,
            body_size: meta,
          },
        });
        updatedBySlug.set(next.slug, next);
        nextOffices.push(next);
        sized += 1;
        continue;
      }
    }
    nextOffices.push(office);
  }

  if (sized === 0 && removedSlugs.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      officePowers: input.officePowers,
      removedSlugs,
      sized: 0,
      removed: 0,
    };
  }

  const nextRefs: OfficeRefRow[] = [];
  for (const ref of input.officeRefs) {
    if (removedSlugs.has(ref.slug)) continue;
    const updated = updatedBySlug.get(ref.slug);
    if (updated === undefined) {
      nextRefs.push(ref);
      continue;
    }
    const restRef = { ...ref };
    delete restRef.seat_count_known;
    nextRefs.push(
      OfficeRefRowSchema.parse({
        ...restRef,
        seats: updated.seats,
        body_size: updated.body_size,
      }),
    );
  }

  const nextPowers =
    removedSlugs.size === 0
      ? input.officePowers
      : input.officePowers.filter((power) => !removedSlugs.has(power.office_key));

  return {
    offices: nextOffices,
    officeRefs: nextRefs,
    officePowers: nextPowers,
    removedSlugs,
    sized,
    removed: removedSlugs.size,
  };
}
