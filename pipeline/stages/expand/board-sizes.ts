// Verified per-unit board sizes and obsolete-blank removals loaded from
// `data/verified-board-sizes.yaml` and any supplementary YAML rule files under
// `data/board-size-rules/`. Graduates matching `placeholder: true` or `seat_count_known: false`
// governing-body offices into exact modeled seats (preserving slug and identity), allows
// explicitly marked whole-body rows (`replaces_default: true`) to replace default template sizes
// once effective, guards against double-counting an elected mayor, and removes verified appointed,
// board-chosen, or duplicate blanks. Pure.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOfficeSchema,
  FieldMetaRowSchema,
  IsoDateSchema,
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
  template_key: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .optional(),
  seats: z.int().min(1).max(100),
  body_size: z.int().min(1).max(100).optional(),
  basis: z.enum([
    'statute_fixed',
    'statute_strong_default',
    'charter_or_official_record',
    'official_source',
    'census_1992',
  ]),
  source: z.int().min(0),
  derived_from: z.string().min(1).max(2000).optional(),
  arrangement: z.enum(['at_large', 'district', 'mixed']).optional(),
  grade: z.enum(['A', 'B']).optional(),
  as_of: z.int().min(1900).max(2100).optional(),
  includes_mayor: z.boolean().optional(),
  mayor_in_number: z.boolean().optional(),
  adjust_for_elected_mayor: z.boolean().optional(),
  replaces_default: z.boolean().optional(),
  effective_from: IsoDateSchema.optional(),
});

export const VerifiedBoardRemovalRowSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  template_key: RefIdSchema.optional(),
  reason: z.enum(['appointed_not_elected', 'duplicate_county_board', 'chosen_by_the_board']),
  source_url: SafeUrlSchema,
  effective_from: IsoDateSchema.optional(),
  remove_sized: z.boolean().optional(),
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
  readonly templateKey?: string | undefined;
  readonly seats: number;
  readonly bodySize?: number | undefined;
  readonly basis: z.infer<typeof VerifiedBoardSizeRowSchema>['basis'];
  readonly sourceUrl: string;
  readonly quote: string | null;
  readonly derivedFrom?: string | undefined;
  readonly arrangement?: 'at_large' | 'district' | 'mixed' | undefined;
  readonly grade?: 'A' | 'B' | undefined;
  readonly asOf?: number | undefined;
  readonly includesMayor?: boolean | undefined;
  readonly mayorInNumber?: boolean | undefined;
  readonly adjustForElectedMayor?: boolean | undefined;
  readonly replacesDefault?: boolean | undefined;
  readonly effectiveFrom?: string | undefined;
};

export type VerifiedBoardRemovalEntry = {
  readonly state: string;
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly templateKey?: string | undefined;
  readonly reason: 'appointed_not_elected' | 'duplicate_county_board' | 'chosen_by_the_board';
  readonly sourceUrl: string;
  readonly effectiveFrom?: string | undefined;
  readonly removeSized?: boolean | undefined;
};

export type StateVerifiedBoardSizes = {
  readonly sizes: ReadonlyMap<string, VerifiedBoardSizeEntry>;
  /** Exact per-unit template-key overrides keyed by `${unit_key}|${office_type_id}|${template_key}`. */
  readonly sizesByTemplateKey?: ReadonlyMap<string, VerifiedBoardSizeEntry> | undefined;
  readonly removals: ReadonlyMap<string, VerifiedBoardRemovalEntry>;
};

let cachedFile: Promise<VerifiedBoardSizesFile> | null = null;

function parseVerifiedBoardSizesFile(text: string, label: string): VerifiedBoardSizesFile {
  const parsed = parseYamlWith(text, label, VerifiedBoardSizesFileSchema);
  const seen = new Set<string>();
  for (const row of parsed.sizes) {
    if (parsed.sources[row.source] === undefined) {
      throw new Error(`${label}: invalid source index ${String(row.source)}`);
    }
    const key = `${row.state}|${row.unit_key}|${row.office_type_id}|${row.template_key ?? ''}`;
    if (seen.has(key)) {
      throw new Error(`${label}: duplicate size row ${key}`);
    }
    seen.add(key);
  }
  return parsed;
}

/**
 * Merges supplementary board-size rule files onto a base file. Earlier files (the base file first,
 * then rule files in sorted filename order) take precedence for duplicate `(state, unit_key,
 * office_type_id)` entries, except when a supplementary row explicitly marks `replaces_default` or
 * `adjust_for_elected_mayor` and the earlier row does not — in that case the existing row is
 * updated in place rather than silently skipped.
 */
export function mergeVerifiedBoardSizesFiles(
  base: VerifiedBoardSizesFile,
  supplements: readonly VerifiedBoardSizesFile[],
): VerifiedBoardSizesFile {
  if (supplements.length === 0) {
    return base;
  }
  const sources = [...base.sources];
  const sourceIndex = new Map<string, number>();
  for (let i = 0; i < sources.length; i += 1) {
    const src = sources[i];
    if (src !== undefined) {
      sourceIndex.set(`${src.url}\0${src.quote ?? ''}`, i);
    }
  }
  const sizes = [...base.sizes];
  const sizeIndexByKey = new Map<string, number>();
  for (let i = 0; i < sizes.length; i += 1) {
    const row = sizes[i];
    if (row !== undefined) {
      sizeIndexByKey.set(
        `${row.state}|${row.unit_key}|${row.office_type_id}|${row.template_key ?? ''}`,
        i,
      );
    }
  }
  const removals = [...base.removals];
  const seenRemovals = new Set(
    removals.map(
      (row) => `${row.state}|${row.unit_key}|${row.office_type_id}|${row.template_key ?? ''}`,
    ),
  );

  for (const file of supplements) {
    const remap: number[] = [];
    for (const src of file.sources) {
      const key = `${src.url}\0${src.quote ?? ''}`;
      let idx = sourceIndex.get(key);
      if (idx === undefined) {
        idx = sources.length;
        sources.push(src);
        sourceIndex.set(key, idx);
      }
      remap.push(idx);
    }
    for (const row of file.sizes) {
      const key = `${row.state}|${row.unit_key}|${row.office_type_id}|${row.template_key ?? ''}`;
      const mapped = remap[row.source];
      if (mapped === undefined) {
        throw new Error(
          `verified-board-sizes: invalid supplementary source index ${String(row.source)}`,
        );
      }
      const existingIdx = sizeIndexByKey.get(key);
      if (existingIdx !== undefined) {
        const existing = sizes[existingIdx];
        const canUpgradeInPlace =
          existing !== undefined &&
          (row.replaces_default === true || row.adjust_for_elected_mayor === true) &&
          existing.replaces_default !== true &&
          existing.adjust_for_elected_mayor !== true;
        if (canUpgradeInPlace) {
          sizes[existingIdx] = { ...row, source: mapped };
        }
        continue;
      }
      sizeIndexByKey.set(key, sizes.length);
      sizes.push({ ...row, source: mapped });
    }
    for (const row of file.removals) {
      const key = `${row.state}|${row.unit_key}|${row.office_type_id}|${row.template_key ?? ''}`;
      if (seenRemovals.has(key)) continue;
      seenRemovals.add(key);
      removals.push(row);
    }
  }

  return { schema_version: 1, sources, sizes, removals };
}

async function loadRuleFiles(root: string): Promise<VerifiedBoardSizesFile[]> {
  const dir = join(root, 'data', 'board-size-rules');
  let entries: string[];
  try {
    entries = (await readdir(dir))
      .filter((name) => name.endsWith('.yaml') || name.endsWith('.yml'))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const files: VerifiedBoardSizesFile[] = [];
  for (const name of entries) {
    const text = await readFile(join(dir, name), 'utf8');
    files.push(parseVerifiedBoardSizesFile(text, `data/board-size-rules/${name}`));
  }
  return files;
}

/** Loads and validates `data/verified-board-sizes.yaml` plus `data/board-size-rules/*.yaml` once per process. */
export function loadVerifiedBoardSizes(root: string = repoRoot()): Promise<VerifiedBoardSizesFile> {
  if (root === repoRoot() && cachedFile !== null) {
    return cachedFile;
  }
  const filePath = join(root, 'data', 'verified-board-sizes.yaml');
  const promise = Promise.all([readFile(filePath, 'utf8'), loadRuleFiles(root)]).then(
    ([text, supplements]) => {
      const base = parseVerifiedBoardSizesFile(text, 'data/verified-board-sizes.yaml');
      return mergeVerifiedBoardSizesFiles(base, supplements);
    },
  );
  if (root === repoRoot()) {
    cachedFile = promise;
  }
  return promise;
}

/** Builds per-state lookup maps keyed by `${unit_key}|${office_type_id}` (and by `template_key` when set). */
export function verifiedBoardSizesForState(
  file: VerifiedBoardSizesFile,
  state: string,
): StateVerifiedBoardSizes {
  const sizes = new Map<string, VerifiedBoardSizeEntry>();
  const sizesByTemplateKey = new Map<string, VerifiedBoardSizeEntry>();
  for (const row of file.sizes) {
    if (row.state !== state) continue;
    const src = file.sources[row.source];
    if (src === undefined) continue;
    const entry: VerifiedBoardSizeEntry = {
      state: row.state,
      unitKey: row.unit_key,
      officeTypeId: row.office_type_id,
      ...(row.template_key !== undefined ? { templateKey: row.template_key } : {}),
      seats: row.seats,
      ...(row.body_size !== undefined ? { bodySize: row.body_size } : {}),
      basis: row.basis,
      sourceUrl: src.url,
      quote: src.quote ?? null,
      ...(row.derived_from !== undefined ? { derivedFrom: row.derived_from } : {}),
      ...(row.arrangement !== undefined ? { arrangement: row.arrangement } : {}),
      ...(row.grade !== undefined ? { grade: row.grade } : {}),
      ...(row.as_of !== undefined ? { asOf: row.as_of } : {}),
      ...(row.includes_mayor !== undefined ? { includesMayor: row.includes_mayor } : {}),
      ...(row.mayor_in_number !== undefined ? { mayorInNumber: row.mayor_in_number } : {}),
      ...(row.adjust_for_elected_mayor !== undefined
        ? { adjustForElectedMayor: row.adjust_for_elected_mayor }
        : {}),
      ...(row.replaces_default !== undefined ? { replacesDefault: row.replaces_default } : {}),
      ...(row.effective_from !== undefined ? { effectiveFrom: row.effective_from } : {}),
    };
    if (row.template_key !== undefined) {
      const templateKey = `${row.unit_key}|${row.office_type_id}|${row.template_key}`;
      sizesByTemplateKey.set(templateKey, entry);
      sizes.set(templateKey, entry);
    } else {
      sizes.set(`${row.unit_key}|${row.office_type_id}`, entry);
    }
  }
  const removals = new Map<string, VerifiedBoardRemovalEntry>();
  for (const row of file.removals) {
    if (row.state !== state) continue;
    const removalKey =
      row.template_key !== undefined
        ? `${row.unit_key}|${row.office_type_id}|${row.template_key}`
        : `${row.unit_key}|${row.office_type_id}`;
    removals.set(removalKey, {
      state: row.state,
      unitKey: row.unit_key,
      officeTypeId: row.office_type_id,
      ...(row.template_key !== undefined ? { templateKey: row.template_key } : {}),
      reason: row.reason,
      sourceUrl: row.source_url,
      ...(row.effective_from !== undefined ? { effectiveFrom: row.effective_from } : {}),
      ...(row.remove_sized !== undefined ? { removeSized: row.remove_sized } : {}),
    });
  }
  return { sizes, sizesByTemplateKey, removals };
}

export type ApplyVerifiedBoardSizesInput = {
  readonly data: StateVerifiedBoardSizes;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
  readonly checkedAt: string;
  /** ISO date (`YYYY-MM-DD`) used to enforce `effective_from` guards; defaults to `checkedAt.slice(0, 10)`. */
  readonly today?: string | undefined;
  /** Units where an official election result or explicit override names a mayor contest. */
  readonly electedMayorUnits?: ReadonlySet<string> | undefined;
};

export type ApplyVerifiedBoardSizesOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
  readonly removedSlugs: ReadonlySet<string>;
  readonly sized: number;
  readonly removed: number;
  readonly skippedMayorOverlap: number;
  readonly skippedBoardChosenMayor: number;
};

/**
 * Effective council seat count for a verified board-size entry:
 * - returns null when `includesMayor: true` and the unit has an elected mayor (refused to prevent
 *   double-counting);
 * - subtracts 1 (minimum 1) when `mayorInNumber: true` and the unit has an elected mayor;
 * - otherwise returns `entry.seats` unchanged.
 */
export function effectiveVerifiedBoardSize(
  entry: VerifiedBoardSizeEntry,
  hasElectedMayor: boolean,
): number | null {
  if (entry.officeTypeId === 'city-council' && hasElectedMayor) {
    if (entry.includesMayor === true) return null;
    if (entry.mayorInNumber === true) return Math.max(1, entry.seats - 1);
  }
  return entry.seats;
}

function isRefusedBoardChosenMayorRemoval(
  office: BOffice,
  removal: VerifiedBoardRemovalEntry | undefined,
  electedMayorUnits: ReadonlySet<string> | undefined,
): boolean {
  return (
    removal !== undefined &&
    removal.reason === 'chosen_by_the_board' &&
    office.office_type_id === 'mayor' &&
    (electedMayorUnits?.has(office.jurisdiction_key) ?? false)
  );
}

/**
 * Applies verified board sizes and blank removals onto stage 4's offices, office refs, and powers:
 * - removes `placeholder: true` or `seat_count_known: false` blanks listed in `data.removals`,
 *   refusing any `chosen_by_the_board` mayor removal when an official election result or explicit
 *   override names a mayor contest for the unit;
 * - graduates `placeholder: true` or `seat_count_known: false` offices listed in `data.sizes` to
 *   `placeholder: false` with exact `seats` and `body_size` and cited proof;
 * - refuses to apply a `city-council` size with `includesMayor: true` when the unit already has
 *   a non-removed `mayor` office, preventing double-counting;
 * - subtracts 1 (minimum 1) when `mayorInNumber: true` and the unit already has a non-removed
 *   `mayor` office, keeping `seats` unchanged when no separate mayor office exists;
 * - adjusts an already-sized `city-council` down by one seat only when an explicit
 *   `adjustForElectedMayor: true` rule matches a unit with a non-removed `mayor` office;
 * - never otherwise alters an already-sized non-placeholder office.
 */
export function applyVerifiedBoardSizes(
  input: ApplyVerifiedBoardSizesInput,
): ApplyVerifiedBoardSizesOutput {
  const templateSizeCount = input.data.sizesByTemplateKey?.size ?? 0;
  if (input.data.sizes.size === 0 && templateSizeCount === 0 && input.data.removals.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      officePowers: input.officePowers,
      removedSlugs: new Set<string>(),
      sized: 0,
      removed: 0,
      skippedMayorOverlap: 0,
      skippedBoardChosenMayor: 0,
    };
  }

  const today = input.today ?? input.checkedAt.slice(0, 10);
  const isEffective = (effectiveFrom: string | undefined): boolean =>
    effectiveFrom === undefined || today >= effectiveFrom;

  const unitsWithElectedMayor = new Set<string>();
  for (const office of input.offices) {
    if (office.office_type_id !== 'mayor') continue;
    const unsized =
      office.placeholder || office.seats_known === false || office.seat_count_known === false;
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    const removal = input.data.removals.get(key);
    if (
      unsized &&
      removal !== undefined &&
      isEffective(removal.effectiveFrom) &&
      !isRefusedBoardChosenMayorRemoval(office, removal, input.electedMayorUnits)
    ) {
      continue;
    }
    unitsWithElectedMayor.add(office.jurisdiction_key);
  }

  const refBySlug = new Map<string, OfficeRefRow>(input.officeRefs.map((ref) => [ref.slug, ref]));
  const removedSlugs = new Set<string>();
  const updatedBySlug = new Map<string, BOffice>();
  const clearStaggerSlugs = new Set<string>();
  const nextOffices: BOffice[] = [];
  const officesByUnitType = new Map<string, number>();
  for (const office of input.offices) {
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    officesByUnitType.set(key, (officesByUnitType.get(key) ?? 0) + 1);
  }
  let sized = 0;
  let skippedMayorOverlap = 0;
  let skippedBoardChosenMayor = 0;

  for (const office of input.offices) {
    const unsized =
      office.placeholder || office.seats_known === false || office.seat_count_known === false;
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    const officeRef = refBySlug.get(office.slug);
    const templateKey = officeRef?.template_key ?? null;
    const targetedRemoval =
      templateKey !== null ? input.data.removals.get(`${key}|${templateKey}`) : undefined;
    if (targetedRemoval !== undefined && targetedRemoval.reason === 'appointed_not_elected') {
      removedSlugs.add(office.slug);
      continue;
    }
    const removal = input.data.removals.get(key);
    if (
      (unsized || removal?.removeSized === true) &&
      removal !== undefined &&
      isEffective(removal.effectiveFrom)
    ) {
      if (isRefusedBoardChosenMayorRemoval(office, removal, input.electedMayorUnits)) {
        skippedBoardChosenMayor += 1;
        nextOffices.push(office);
        continue;
      }
      removedSlugs.add(office.slug);
      continue;
    }
    const rawTemplateEntry =
      templateKey !== null
        ? input.data.sizesByTemplateKey?.get(`${key}|${templateKey}`)
        : undefined;
    const templateEntry =
      rawTemplateEntry !== undefined && isEffective(rawTemplateEntry.effectiveFrom)
        ? rawTemplateEntry
        : undefined;
    const targetTemplateBodySize = templateEntry?.bodySize ?? templateEntry?.seats;
    if (
      templateEntry !== undefined &&
      targetTemplateBodySize !== undefined &&
      checkSeats({
        seats: templateEntry.seats,
        body_size: targetTemplateBodySize,
        seats_up_next: office.seats_up_next,
      }) === null
    ) {
      const meta: FieldMetaRow = FieldMetaRowSchema.parse({
        source_url: templateEntry.sourceUrl,
        quote: templateEntry.quote,
        confidence: templateEntry.quote === null ? 'low' : 'medium',
        checked_at: input.checkedAt,
      });
      const rest = { ...office };
      delete rest.seats_known;
      delete rest.seat_count_known;
      const next = BOfficeSchema.parse({
        ...rest,
        placeholder: false,
        seats: templateEntry.seats,
        body_size: targetTemplateBodySize,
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
    const rawEntry = input.data.sizes.get(key);
    const entry =
      rawEntry !== undefined && isEffective(rawEntry.effectiveFrom) ? rawEntry : undefined;
    const singleOfficeOfType = (officesByUnitType.get(key) ?? 0) === 1;
    const singleUnsized = unsized && singleOfficeOfType;
    const isWholeBodyOffice =
      singleOfficeOfType &&
      !office.district_key.startsWith('ward:') &&
      !office.district_key.startsWith('parent_fallback:') &&
      (office.body_size === null || office.body_size === office.seats);
    const shouldReplaceDefault =
      !unsized &&
      entry !== undefined &&
      entry.replacesDefault === true &&
      isWholeBodyOffice &&
      (office.seats !== entry.seats ||
        (entry.bodySize !== undefined && office.body_size !== entry.bodySize));
    const shouldAdjustForElectedMayor =
      !unsized &&
      entry !== undefined &&
      entry.adjustForElectedMayor === true &&
      office.office_type_id === 'city-council' &&
      unitsWithElectedMayor.has(office.jurisdiction_key) &&
      office.seats === entry.seats + 1;
    if (singleUnsized || shouldAdjustForElectedMayor || shouldReplaceDefault) {
      const hasElectedMayor = unitsWithElectedMayor.has(office.jurisdiction_key);
      if (
        (singleUnsized || shouldReplaceDefault) &&
        entry !== undefined &&
        entry.includesMayor === true &&
        office.office_type_id === 'city-council' &&
        hasElectedMayor
      ) {
        skippedMayorOverlap += 1;
        nextOffices.push(office);
        continue;
      }
      const targetSeats =
        entry === undefined
          ? null
          : shouldAdjustForElectedMayor || shouldReplaceDefault
            ? entry.seats
            : effectiveVerifiedBoardSize(entry, hasElectedMayor);
      const targetBodySize = targetSeats === null ? null : (entry?.bodySize ?? targetSeats);
      if (
        shouldReplaceDefault &&
        !shouldAdjustForElectedMayor &&
        targetSeats !== null &&
        office.seats === targetSeats &&
        office.body_size === targetBodySize
      ) {
        nextOffices.push(office);
        continue;
      }
      const staggerInvalidated =
        shouldReplaceDefault &&
        office.seats !== targetSeats &&
        (officeRef?.stagger.length ?? 0) > 0;
      const effectiveSeatsUpNext = staggerInvalidated ? null : office.seats_up_next;
      if (
        entry !== undefined &&
        targetSeats !== null &&
        targetBodySize !== null &&
        checkSeats({
          seats: targetSeats,
          body_size: targetBodySize,
          seats_up_next: effectiveSeatsUpNext,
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
        const nextFieldMeta: Record<string, FieldMetaRow> = {
          ...office.field_meta,
          seats: meta,
          body_size: meta,
        };
        if (staggerInvalidated) {
          delete nextFieldMeta.seats_up_next;
          clearStaggerSlugs.add(office.slug);
        }
        const next = BOfficeSchema.parse({
          ...rest,
          placeholder: false,
          seats: targetSeats,
          body_size: targetBodySize,
          ...(staggerInvalidated ? { seats_up_next: null } : {}),
          field_meta: nextFieldMeta,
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
      skippedMayorOverlap,
      skippedBoardChosenMayor,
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
        ...(ref.template_seats !== null ? { template_seats: updated.seats } : {}),
        ...(clearStaggerSlugs.has(ref.slug) ? { stagger: [] } : {}),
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
    skippedMayorOverlap,
    skippedBoardChosenMayor,
  };
}
