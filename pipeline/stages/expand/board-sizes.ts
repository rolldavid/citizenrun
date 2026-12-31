// Verified per-unit board sizes and obsolete-blank removals loaded from
// `data/verified-board-sizes.yaml` and any supplementary YAML rule files under
// `data/board-size-rules/`. Graduates matching `placeholder: true` or `seat_count_known: false`
// governing-body offices into exact modeled seats (preserving slug and identity), allows
// explicitly marked whole-body rows (`replaces_default: true`) to replace default template sizes
// once effective, guards against double-counting an elected mayor, and removes verified appointed,
// board-chosen, or duplicate blanks. Pure.
import { existsSync, readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { StateRules } from '@citizenrun/rules';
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
import { citedConfidence } from '../../templates/output.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import type { OfficeEntry, StaggerGroup } from '../../templates/schema.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';
import { resolveLocalNextVote } from './local-cycle-next-votes.ts';

export const VerifiedBoardSourceSchema = z.strictObject({
  url: SafeUrlSchema,
  quote: z.string().min(1).max(2000).nullable().optional(),
});

export const VerifiedBoardStaggerGroupSchema = z.strictObject({
  group: z
    .string()
    .regex(/^[A-Z]$/)
    .optional(),
  seats: z.int().min(1).max(200),
  every: z.int().min(1).max(12),
  first: z.int().min(1990).max(2100),
});

export const VerifiedBoardSizeRowSchema = z
  .strictObject({
    state: StateCodeSchema,
    unit_key: SourceKeySchema,
    office_type_id: RefIdSchema,
    template_key: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .optional(),
    seats: z.int().min(1).max(200),
    body_size: z.int().min(1).max(200).optional(),
    basis: z.enum([
      'statute_fixed',
      'statute_strong_default',
      'charter_or_official_record',
      'official_source',
      'census_1992',
    ]),
    source: z.int().min(0).optional(),
    source_url: SafeUrlSchema.optional(),
    quote: z.string().min(1).max(2000).nullable().optional(),
    seat_plan_source: z.int().min(0).optional(),
    seat_plan_source_url: SafeUrlSchema.optional(),
    seat_plan_quote: z.string().min(1).max(2000).nullable().optional(),
    derived_from: z.string().min(1).max(2000).optional(),
    arrangement: z.enum(['at_large', 'district', 'mixed']).optional(),
    grade: z.enum(['A', 'B']).optional(),
    as_of: z.int().min(1900).max(2100).optional(),
    includes_mayor: z.boolean().optional(),
    mayor_in_number: z.boolean().optional(),
    adjust_for_elected_mayor: z.boolean().optional(),
    replaces_default: z.boolean().optional(),
    groups: z.array(VerifiedBoardStaggerGroupSchema).min(1).max(6).optional(),
    schedule: z
      .string()
      .regex(/^[a-z0-9_]+$/)
      .optional(),
    track_set: z
      .string()
      .regex(/^[a-z0-9_]+$/)
      .optional(),
    term: z.number().positive().max(15).optional(),
    term_years: z.number().positive().max(15).optional(),
    effective_from: IsoDateSchema.optional(),
  })
  .superRefine((row, ctx) => {
    if (row.source === undefined && row.source_url === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: 'row must specify either source (index) or source_url',
      });
    }
    if (row.source !== undefined && row.source_url !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['source_url'],
        message: 'row must not specify both source and source_url',
      });
    }
    if (row.seat_plan_source !== undefined && row.seat_plan_source_url !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['seat_plan_source_url'],
        message: 'row must not specify both seat_plan_source and seat_plan_source_url',
      });
    }
    if (row.term !== undefined && row.term_years !== undefined && row.term !== row.term_years) {
      ctx.addIssue({
        code: 'custom',
        path: ['term_years'],
        message: 'term and term_years must agree when both are provided',
      });
    }
    if (row.groups !== undefined) {
      const total = row.groups.reduce((sum, g) => sum + g.seats, 0);
      if (total !== row.seats) {
        ctx.addIssue({
          code: 'custom',
          path: ['groups'],
          message: `groups seats sum (${String(total)}) must equal board size (${String(row.seats)})`,
        });
      }
      const usedLabels = new Set<string>();
      for (let i = 0; i < row.groups.length; i += 1) {
        const label = row.groups[i]?.group;
        if (label !== undefined) {
          if (usedLabels.has(label)) {
            ctx.addIssue({
              code: 'custom',
              path: ['groups', i, 'group'],
              message: `duplicate stagger group label ${label}`,
            });
          }
          usedLabels.add(label);
        }
      }
    }
  });

export const VerifiedBoardRemovalRowSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  template_key: RefIdSchema.optional(),
  reason: z.enum([
    'appointed_not_elected',
    'duplicate_county_board',
    'chosen_by_the_board',
    'landowners_or_members',
    'office_not_elected',
    'unverified_electorate',
  ]),
  proof_strength: z.enum(['law_or_register', 'kind_summary']).optional(),
  citation: z.string().min(1).max(500).optional(),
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

export type VerifiedBoardSizeRowInput = z.infer<typeof VerifiedBoardSizeRowSchema>;
export type VerifiedBoardSizeRow = Omit<VerifiedBoardSizeRowInput, 'source'> & {
  readonly source: number;
};

export type VerifiedBoardSizesFileInput =
  | {
      readonly schema_version: 1;
      readonly sources: readonly z.infer<typeof VerifiedBoardSourceSchema>[];
      readonly sizes: readonly VerifiedBoardSizeRowInput[];
      readonly removals: readonly z.infer<typeof VerifiedBoardRemovalRowSchema>[];
    }
  | VerifiedBoardSizesFile;

export type VerifiedBoardSizesFile = {
  readonly schema_version: 1;
  readonly sources: readonly z.infer<typeof VerifiedBoardSourceSchema>[];
  readonly sizes: readonly VerifiedBoardSizeRow[];
  readonly removals: readonly z.infer<typeof VerifiedBoardRemovalRowSchema>[];
};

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
  readonly seatPlanSourceUrl?: string | undefined;
  readonly seatPlanQuote?: string | null | undefined;
  readonly derivedFrom?: string | undefined;
  readonly arrangement?: 'at_large' | 'district' | 'mixed' | undefined;
  readonly grade?: 'A' | 'B' | undefined;
  readonly asOf?: number | undefined;
  readonly includesMayor?: boolean | undefined;
  readonly mayorInNumber?: boolean | undefined;
  readonly adjustForElectedMayor?: boolean | undefined;
  readonly replacesDefault?: boolean | undefined;
  readonly groups?: readonly StaggerGroup[] | undefined;
  readonly schedule?: string | undefined;
  readonly trackSet?: string | undefined;
  readonly termYears?: number | undefined;
  readonly effectiveFrom?: string | undefined;
};

export type VerifiedBoardRemovalEntry = {
  readonly state: string;
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly templateKey?: string | undefined;
  readonly reason:
    | 'appointed_not_elected'
    | 'duplicate_county_board'
    | 'chosen_by_the_board'
    | 'landowners_or_members'
    | 'office_not_elected'
    | 'unverified_electorate';
  readonly proofStrength?: 'law_or_register' | 'kind_summary' | undefined;
  readonly citation?: string | undefined;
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
let cachedRepoOfficeTypeIds: ReadonlySet<string> | null = null;

const OfficeTypeIdRowsSchema = z.array(z.looseObject({ id: RefIdSchema }));

/** Loads the canonical office-type ids from `<root>/data/office-types.yaml` (falling back to repo root when a scratch test dir omits it). */
export function loadValidOfficeTypeIdsSync(root: string = repoRoot()): ReadonlySet<string> {
  const defaultRoot = repoRoot();
  const targetPath = join(root, 'data', 'office-types.yaml');
  if (root === defaultRoot || !existsSync(targetPath)) {
    if (cachedRepoOfficeTypeIds === null) {
      const repoPath = join(defaultRoot, 'data', 'office-types.yaml');
      const rows = parseYamlWith(
        readFileSync(repoPath, 'utf8'),
        'data/office-types.yaml',
        OfficeTypeIdRowsSchema,
      );
      cachedRepoOfficeTypeIds = new Set(rows.map((row) => row.id));
    }
    return cachedRepoOfficeTypeIds;
  }
  const rows = parseYamlWith(
    readFileSync(targetPath, 'utf8'),
    'data/office-types.yaml',
    OfficeTypeIdRowsSchema,
  );
  return new Set(rows.map((row) => row.id));
}

function assertKnownOfficeType(
  officeTypeId: string,
  validOfficeTypeIds: ReadonlySet<string>,
  label: string,
  section: 'sizes' | 'removals',
  state: string,
  unitKey: string,
): void {
  if (!validOfficeTypeIds.has(officeTypeId)) {
    throw new Error(
      `${label}: unknown office_type_id "${officeTypeId}" in ${section} for ${state} ${unitKey} (not in data/office-types.yaml)`,
    );
  }
}

function normalizeStaggerGroups(
  groups: readonly z.infer<typeof VerifiedBoardStaggerGroupSchema>[],
): readonly StaggerGroup[] {
  const used = new Set<string>();
  for (const group of groups) {
    if (group.group !== undefined) {
      used.add(group.group);
    }
  }
  let nextCode = 65; // 'A'
  const allocate = (): string => {
    while (used.has(String.fromCharCode(nextCode))) {
      nextCode += 1;
    }
    const label = String.fromCharCode(nextCode);
    used.add(label);
    nextCode += 1;
    return label;
  };
  return groups.map((group) => ({
    group: group.group ?? allocate(),
    seats: group.seats,
    every: group.every,
    first: group.first,
  }));
}

function groupsSeatSum(groups: readonly StaggerGroup[]): number {
  return groups.reduce((sum, group) => sum + group.seats, 0);
}

function sourceEntryKey(url: string, quote: string | null | undefined): string {
  return `${url}\0${quote ?? ''}`;
}

function resolveOrRegisterSource(
  sources: z.infer<typeof VerifiedBoardSourceSchema>[],
  sourceIndexByExact: Map<string, number>,
  sourceIndexByUrl: Map<string, number>,
  url: string,
  quote: string | null | undefined,
): number {
  if (quote !== undefined) {
    const exactKey = sourceEntryKey(url, quote);
    const exactIdx = sourceIndexByExact.get(exactKey);
    if (exactIdx !== undefined) return exactIdx;
  } else {
    const urlIdx = sourceIndexByUrl.get(url);
    if (urlIdx !== undefined) return urlIdx;
  }
  const idx = sources.length;
  const entry: z.infer<typeof VerifiedBoardSourceSchema> =
    quote === undefined ? { url } : { url, quote };
  sources.push(entry);
  sourceIndexByExact.set(sourceEntryKey(url, quote), idx);
  if (!sourceIndexByUrl.has(url)) {
    sourceIndexByUrl.set(url, idx);
  }
  return idx;
}

function normalizeVerifiedBoardSizesFile(
  parsed: VerifiedBoardSizesFileInput,
  label: string,
  validOfficeTypeIds: ReadonlySet<string> = loadValidOfficeTypeIdsSync(),
): VerifiedBoardSizesFile {
  const sources = [...parsed.sources];
  const sourceIndexByExact = new Map<string, number>();
  const sourceIndexByUrl = new Map<string, number>();
  for (let i = 0; i < sources.length; i += 1) {
    const src = sources[i];
    if (src === undefined) continue;
    sourceIndexByExact.set(sourceEntryKey(src.url, src.quote), i);
    if (!sourceIndexByUrl.has(src.url)) {
      sourceIndexByUrl.set(src.url, i);
    }
  }

  const seen = new Set<string>();
  const sizes: VerifiedBoardSizeRow[] = [];
  for (const row of parsed.sizes) {
    assertKnownOfficeType(
      row.office_type_id,
      validOfficeTypeIds,
      label,
      'sizes',
      row.state,
      row.unit_key,
    );
    let resolvedSource: number;
    if (row.source !== undefined) {
      if (sources[row.source] === undefined) {
        throw new Error(`${label}: invalid source index ${String(row.source)}`);
      }
      resolvedSource = row.source;
    } else if (row.source_url !== undefined) {
      resolvedSource = resolveOrRegisterSource(
        sources,
        sourceIndexByExact,
        sourceIndexByUrl,
        row.source_url,
        row.quote,
      );
    } else {
      throw new Error(`${label}: row missing both source and source_url`);
    }

    let resolvedPlanSource: number | undefined;
    if (row.seat_plan_source !== undefined) {
      if (sources[row.seat_plan_source] === undefined) {
        throw new Error(`${label}: invalid seat_plan_source index ${String(row.seat_plan_source)}`);
      }
      resolvedPlanSource = row.seat_plan_source;
    } else if (row.seat_plan_source_url !== undefined) {
      resolvedPlanSource = resolveOrRegisterSource(
        sources,
        sourceIndexByExact,
        sourceIndexByUrl,
        row.seat_plan_source_url,
        row.seat_plan_quote,
      );
    }

    const key = `${row.state}|${row.unit_key}|${row.office_type_id}|${row.template_key ?? ''}`;
    if (seen.has(key)) {
      throw new Error(`${label}: duplicate size row ${key}`);
    }
    seen.add(key);

    sizes.push({
      ...row,
      source: resolvedSource,
      ...(resolvedPlanSource !== undefined ? { seat_plan_source: resolvedPlanSource } : {}),
    });
  }

  for (const row of parsed.removals) {
    assertKnownOfficeType(
      row.office_type_id,
      validOfficeTypeIds,
      label,
      'removals',
      row.state,
      row.unit_key,
    );
  }

  return {
    schema_version: 1,
    sources,
    sizes,
    removals: parsed.removals,
  };
}

function parseVerifiedBoardSizesFile(
  text: string,
  label: string,
  validOfficeTypeIds: ReadonlySet<string> = loadValidOfficeTypeIdsSync(),
): VerifiedBoardSizesFile {
  const parsed = parseYamlWith(text, label, VerifiedBoardSizesFileSchema);
  return normalizeVerifiedBoardSizesFile(parsed, label, validOfficeTypeIds);
}

/**
 * Merges supplementary board-size rule files onto a base file. Earlier files (the base file first,
 * then rule files in sorted filename order) take precedence for duplicate `(state, unit_key,
 * office_type_id)` size entries; a supplementary entry with matching `seats` may fill in missing
 * seat-plan fields (`groups`, `schedule`, `track_set`, `term`/`term_years`).
 * Entries marked `replaces_default` or `adjust_for_elected_mayor` replace earlier rows that lack
 * those flags. Both numeric `source` indices and direct `source_url` references are resolved
 * cleanly without shifting proof links across merges.
 */
export function mergeVerifiedBoardSizesFiles(
  baseInput: VerifiedBoardSizesFileInput,
  supplementInputs: readonly VerifiedBoardSizesFileInput[],
  validOfficeTypeIds: ReadonlySet<string> = loadValidOfficeTypeIdsSync(),
): VerifiedBoardSizesFile {
  const base = normalizeVerifiedBoardSizesFile(
    baseInput,
    'verified-board-sizes',
    validOfficeTypeIds,
  );
  if (supplementInputs.length === 0) {
    return base;
  }
  const supplements = supplementInputs.map((file, idx) =>
    normalizeVerifiedBoardSizesFile(
      file,
      `verified-board-sizes:supplement[${String(idx)}]`,
      validOfficeTypeIds,
    ),
  );
  const sources = [...base.sources];
  const sourceIndex = new Map<string, number>();
  for (let i = 0; i < sources.length; i += 1) {
    const src = sources[i];
    if (src !== undefined) {
      sourceIndex.set(sourceEntryKey(src.url, src.quote), i);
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
      const key = sourceEntryKey(src.url, src.quote);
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
      const mappedPlanSource =
        row.seat_plan_source === undefined ? undefined : remap[row.seat_plan_source];
      if (row.seat_plan_source !== undefined && mappedPlanSource === undefined) {
        throw new Error(
          `verified-board-sizes: invalid supplementary seat_plan_source index ${String(row.seat_plan_source)}`,
        );
      }
      const existingIdx = sizeIndexByKey.get(key);
      if (existingIdx !== undefined) {
        const existing = sizes[existingIdx];
        if (existing !== undefined) {
          if (
            (row.replaces_default === true || row.adjust_for_elected_mayor === true) &&
            existing.replaces_default !== true &&
            existing.adjust_for_elected_mayor !== true
          ) {
            sizes[existingIdx] = {
              ...row,
              source: mapped,
              ...(mappedPlanSource !== undefined ? { seat_plan_source: mappedPlanSource } : {}),
            };
          } else if (existing.seats === row.seats) {
            const nextGroups = existing.groups ?? row.groups;
            const nextSchedule = existing.schedule ?? row.schedule;
            const nextTrackSet = existing.track_set ?? row.track_set;
            const existingTerm = existing.term_years ?? existing.term;
            const rowTerm = row.term_years ?? row.term;
            const enriched =
              (existing.groups === undefined && nextGroups !== undefined) ||
              (existing.schedule === undefined && nextSchedule !== undefined) ||
              (existing.track_set === undefined && nextTrackSet !== undefined) ||
              (existingTerm === undefined && rowTerm !== undefined);
            if (enriched) {
              const planSource = mappedPlanSource ?? mapped;
              sizes[existingIdx] = {
                ...existing,
                ...(nextGroups !== undefined ? { groups: nextGroups } : {}),
                ...(nextSchedule !== undefined ? { schedule: nextSchedule } : {}),
                ...(nextTrackSet !== undefined ? { track_set: nextTrackSet } : {}),
                ...(existingTerm === undefined && rowTerm !== undefined
                  ? { term_years: rowTerm }
                  : {}),
                ...(existing.seat_plan_source === undefined && planSource !== existing.source
                  ? { seat_plan_source: planSource }
                  : {}),
              };
            }
          }
        }
        continue;
      }
      sizeIndexByKey.set(key, sizes.length);
      sizes.push({
        ...row,
        source: mapped,
        ...(mappedPlanSource !== undefined ? { seat_plan_source: mappedPlanSource } : {}),
      });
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

async function loadRuleFiles(
  root: string,
  validOfficeTypeIds: ReadonlySet<string>,
): Promise<VerifiedBoardSizesFile[]> {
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
    files.push(
      parseVerifiedBoardSizesFile(text, `data/board-size-rules/${name}`, validOfficeTypeIds),
    );
  }
  return files;
}

/** Loads and validates `data/verified-board-sizes.yaml` plus `data/board-size-rules/*.yaml` once per process. */
export function loadVerifiedBoardSizes(root: string = repoRoot()): Promise<VerifiedBoardSizesFile> {
  if (root === repoRoot() && cachedFile !== null) {
    return cachedFile;
  }
  const validOfficeTypeIds = loadValidOfficeTypeIdsSync(root);
  const filePath = join(root, 'data', 'verified-board-sizes.yaml');
  const promise = Promise.all([
    readFile(filePath, 'utf8'),
    loadRuleFiles(root, validOfficeTypeIds),
  ]).then(([text, supplements]) => {
    const base = parseVerifiedBoardSizesFile(
      text,
      'data/verified-board-sizes.yaml',
      validOfficeTypeIds,
    );
    return mergeVerifiedBoardSizesFiles(base, supplements, validOfficeTypeIds);
  });
  if (root === repoRoot()) {
    cachedFile = promise;
  }
  return promise;
}

/** Builds per-state lookup maps keyed by `${unit_key}|${office_type_id}` (and by `template_key` when set). */
export function verifiedBoardSizesForState(
  fileInput: VerifiedBoardSizesFileInput,
  state: string,
): StateVerifiedBoardSizes {
  const file = normalizeVerifiedBoardSizesFile(fileInput, 'verified-board-sizes');
  const sizes = new Map<string, VerifiedBoardSizeEntry>();
  const sizesByTemplateKey = new Map<string, VerifiedBoardSizeEntry>();
  for (const row of file.sizes) {
    if (row.state !== state) continue;
    const src = file.sources[row.source];
    if (src === undefined) continue;
    const planSrc =
      row.seat_plan_source === undefined ? undefined : file.sources[row.seat_plan_source];
    const termYears = row.term_years ?? row.term;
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
      ...(planSrc !== undefined
        ? { seatPlanSourceUrl: planSrc.url, seatPlanQuote: planSrc.quote ?? null }
        : {}),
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
      ...(row.groups !== undefined ? { groups: normalizeStaggerGroups(row.groups) } : {}),
      ...(row.schedule !== undefined ? { schedule: row.schedule } : {}),
      ...(row.track_set !== undefined ? { trackSet: row.track_set } : {}),
      ...(termYears !== undefined ? { termYears } : {}),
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
      ...(row.proof_strength !== undefined ? { proofStrength: row.proof_strength } : {}),
      ...(row.citation !== undefined ? { citation: row.citation } : {}),
      sourceUrl: row.source_url,
      ...(row.effective_from !== undefined ? { effectiveFrom: row.effective_from } : {}),
      ...(row.remove_sized !== undefined ? { removeSized: row.remove_sized } : {}),
    });
  }
  return { sizes, sizesByTemplateKey, removals };
}

const STATE_NAME_TO_CODE: Readonly<Record<string, string>> = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  newhampshire: 'NH',
  newjersey: 'NJ',
  newmexico: 'NM',
  newyork: 'NY',
  northcarolina: 'NC',
  northdakota: 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  rhodeisland: 'RI',
  southcarolina: 'SC',
  southdakota: 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  westvirginia: 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
  dc: 'DC',
};

const VALID_STATE_CODES: ReadonlySet<string> = new Set(Object.values(STATE_NAME_TO_CODE));

const NATIONAL_BOARD_SIZE_HOST_SUFFIXES: readonly string[] = [
  'census.gov',
  'ed.gov',
  'fac.gov',
  'govinfo.gov',
  'congress.gov',
  'usa.gov',
  'naco.org',
  'osf.io',
  'arcgis.com',
  'amazonaws.com',
  'storage.googleapis.com',
  'drive.google.com',
  'sites.google.com',
  'website-files.com',
  'revize.com',
  'municode.com',
  'ecode360.com',
  'amlegal.com',
  'legistar.com',
  'codepublishing.com',
];

function isNationalBoardSizeHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return NATIONAL_BOARD_SIZE_HOST_SUFFIXES.some(
    (suffix) => lower === suffix || lower.endsWith(`.${suffix}`),
  );
}

/**
 * Infers the US state code of a board-size proof URL from authoritative domain labels
 * (`*.<st>.gov`, `*.<st>.us`, `*.<statename>.gov`, `*-<st>.gov`) or a single-state host map built
 * from `data/sources.yaml`. Returns `'US'` for national/federal hosts and `null` when a local
 * `.com`/`.org`/`.gov` domain carries no unambiguous state indicator.
 */
export function inferBoardSizeSourceState(
  url: string,
  singleStateHostMap?: ReadonlyMap<string, string>,
): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (isNationalBoardSizeHost(host)) return 'US';

  const tldCode = /(?:^|\.)(?:state\.)?([a-z]{2})\.(?:gov|us)$/u.exec(host);
  if (tldCode?.[1] !== undefined) {
    const code = tldCode[1].toUpperCase();
    if (VALID_STATE_CODES.has(code)) return code;
  }

  const stateNameGov = /(?:^|\.)([a-z]+)\.gov$/u.exec(host);
  if (stateNameGov?.[1] !== undefined) {
    const code = STATE_NAME_TO_CODE[stateNameGov[1]];
    if (code !== undefined) return code;
  }

  const hyphenCodeGov = /-([a-z]{2})\.gov$/u.exec(host);
  if (hyphenCodeGov?.[1] !== undefined) {
    const code = hyphenCodeGov[1].toUpperCase();
    if (VALID_STATE_CODES.has(code)) return code;
  }

  const fromRegistry = singleStateHostMap?.get(host);
  if (fromRegistry !== undefined) {
    return fromRegistry;
  }

  return null;
}

export type BoardSizeSourceStateMismatch = {
  readonly kind: 'domain_state_mismatch' | 'shared_non_national_url';
  readonly state: string;
  readonly sourceState: string;
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly field: 'source' | 'seat_plan_source';
  readonly url: string;
};

/**
 * Checks every size row in a verified-board-sizes dataset to verify that the row's state and its
 * cited proof source agree (or the source is national/federal), and that no non-national exact URL
 * is cited across multiple states (which catches index-shift corruption across branch merges).
 */
export function findBoardSizeSourceStateMismatches(
  fileInput: VerifiedBoardSizesFileInput,
  singleStateHostMap?: ReadonlyMap<string, string>,
): readonly BoardSizeSourceStateMismatch[] {
  const file = normalizeVerifiedBoardSizesFile(fileInput, 'verified-board-sizes');
  const mismatches: BoardSizeSourceStateMismatch[] = [];
  const statesByExactUrl = new Map<string, Set<string>>();
  const firstRowByExactUrl = new Map<
    string,
    {
      readonly state: string;
      readonly unitKey: string;
      readonly officeTypeId: string;
      readonly field: 'source' | 'seat_plan_source';
    }
  >();

  for (const row of file.sizes) {
    const checks: readonly (readonly ['source' | 'seat_plan_source', number | undefined])[] = [
      ['source', row.source],
      ['seat_plan_source', row.seat_plan_source],
    ];
    for (const [field, idx] of checks) {
      if (idx === undefined) continue;
      const src = file.sources[idx];
      if (src === undefined) continue;
      const inferred = inferBoardSizeSourceState(src.url, singleStateHostMap);
      if (inferred !== null && inferred !== 'US' && inferred !== row.state) {
        mismatches.push({
          kind: 'domain_state_mismatch',
          state: row.state,
          sourceState: inferred,
          unitKey: row.unit_key,
          officeTypeId: row.office_type_id,
          field,
          url: src.url,
        });
      }
      if (inferred !== 'US') {
        const set = statesByExactUrl.get(src.url) ?? new Set<string>();
        set.add(row.state);
        statesByExactUrl.set(src.url, set);
        if (!firstRowByExactUrl.has(src.url)) {
          firstRowByExactUrl.set(src.url, {
            state: row.state,
            unitKey: row.unit_key,
            officeTypeId: row.office_type_id,
            field,
          });
        }
      }
    }
  }

  for (const [url, states] of statesByExactUrl) {
    if (states.size <= 1) continue;
    const sorted = [...states].sort();
    const first = firstRowByExactUrl.get(url);
    if (first === undefined) continue;
    mismatches.push({
      kind: 'shared_non_national_url',
      state: first.state,
      sourceState: sorted.join(','),
      unitKey: first.unitKey,
      officeTypeId: first.officeTypeId,
      field: first.field,
      url,
    });
  }

  return mismatches;
}

/** Template seat-arrangement vocabulary (`at_large` / `by_district` / `mixed`). */
export type TemplateArrangement = 'at_large' | 'by_district' | 'mixed';
/** Verified board-size file arrangement vocabulary (`at_large` / `district` / `mixed`). */
export type VerifiedBoardArrangement = 'at_large' | 'district' | 'mixed';

/** Note attached to by-district seats that currently stand on the whole body lacking a GIS line. */
export const BY_DISTRICT_NO_LINE_NOTE = 'Elected by district, the line is not known yet';

/**
 * True when an Oklahoma municipal city-council entry may use wards solely as candidate residency
 * districts while all voters of the municipality elect the council at large.
 */
export function isOklahomaMunicipalResidencyWard(input: {
  readonly state: string;
  readonly officeTypeId: string;
  readonly unitKey?: string | undefined;
  readonly wholeUnitVoters?: ReadonlySet<string> | undefined;
}): boolean {
  if (input.state !== 'OK' || input.officeTypeId !== 'city-council') {
    return false;
  }
  if (input.wholeUnitVoters === undefined || input.unitKey === undefined) {
    return false;
  }
  return input.wholeUnitVoters.has(`${input.unitKey}|${input.officeTypeId}`);
}

/**
 * Bridges `data/verified-board-sizes.yaml`'s arrangement vocabulary (`at_large` / `district` /
 * `mixed`) into the template vocabulary (`at_large` / `by_district` / `mixed`), respecting the
 * Oklahoma municipal residency-ward caveat (when an Oklahoma city council's wards govern residency
 * only and all city voters elect the seat, the electorate arrangement resolves to `at_large`).
 */
export function normalizeBoardArrangement(
  arrangement: VerifiedBoardArrangement | undefined,
  opts: {
    readonly state?: string | undefined;
    readonly officeTypeId?: string | undefined;
    readonly unitKey?: string | undefined;
    readonly wholeUnitVoters?: ReadonlySet<string> | undefined;
  } = {},
): TemplateArrangement | null {
  if (arrangement === undefined) return null;
  if (
    (arrangement === 'district' || arrangement === 'mixed') &&
    opts.state !== undefined &&
    opts.officeTypeId !== undefined &&
    isOklahomaMunicipalResidencyWard({
      state: opts.state,
      officeTypeId: opts.officeTypeId,
      unitKey: opts.unitKey,
      wholeUnitVoters: opts.wholeUnitVoters,
    })
  ) {
    return 'at_large';
  }
  return arrangement === 'district' ? 'by_district' : arrangement;
}

/** True when a district key represents an explicit sub-district / ward GIS boundary line. */
export function hasSubDistrictGisLine(districtKey: string): boolean {
  return (
    districtKey.startsWith('ward:') ||
    districtKey.startsWith('tiger:cd:') ||
    districtKey.startsWith('tiger:sldu:') ||
    districtKey.startsWith('tiger:sldl:') ||
    districtKey.startsWith('vtd:')
  );
}

/** A board marked `by_district` (or `mixed`) that lacks a GIS sub-district line and needs line search. */
export interface BoundarySearchBoard {
  readonly state: string;
  readonly unitKey: string;
  readonly officeSlug: string;
  readonly officeTypeId: string;
  readonly seats: number;
  readonly arrangement: 'by_district' | 'mixed';
  readonly note: string;
  /** True for Oklahoma municipal councils whose wards should be checked for residency-only voting. */
  readonly oklahomaResidencyWardCaveat: boolean;
}

/** Four-way district-line coverage breakdown whose four counts always sum to `totalSeats`. */
export interface DistrictLineCoverageBreakdown {
  readonly totalSeats: number;
  readonly seatsWithLine: number;
  readonly provenAtLarge: number;
  readonly byDistrictWithoutLine: number;
  readonly arrangementUnknown: number;
  readonly boundarySearchBoards: readonly BoundarySearchBoard[];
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
  /**
   * Office slugs, `${unit_key}|${office_type_id}`, or `${unit_key}|${office_type_id}|${template_key}`
   * keys proven elected by an official election result, county roster, audit, or confirmed 2027
   * ballot. Any non-duplicate removal targeting one of these keys is skipped so live election proof
   * always takes precedence over a static removal list.
   */
  readonly confirmedElectedOffices?: ReadonlySet<string> | undefined;
  /** State template output used to restore cited `term_years` when graduating placeholder offices. */
  readonly template?: TemplateOutput | undefined;
  /** Optional `${unitGeoid}|${officeType}` or `${jurisdictionKey}|${officeType}` pairs elected by the whole unit. */
  readonly wholeUnitVoters?: ReadonlySet<string> | undefined;
};

export type ApplyVerifiedBoardSizesOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
  readonly removedSlugs: ReadonlySet<string>;
  readonly updatedSlugs: ReadonlySet<string>;
  readonly sized: number;
  readonly planned: number;
  readonly removed: number;
  readonly skippedMayorOverlap: number;
  readonly skippedBoardChosenMayor: number;
  readonly skippedConfirmedElected: number;
  readonly skippedInvalid: number;
  /** Offices whose verified `arrangement` was bridged into template vocabulary on `OfficeRefRow`. */
  readonly arrangementWired: number;
  /** Boards marked `by_district` or `mixed` currently lacking a sub-district GIS line. */
  readonly byDistrictBoundarySearch: readonly BoundarySearchBoard[];
};

type RefPatch = {
  readonly seats?: number;
  readonly body_size?: number | null;
  readonly preserveSeatCountKnown?: boolean;
  readonly electedInPart?: true;
  readonly stagger?: readonly StaggerGroup[];
  readonly schedule?: string;
  readonly track_set?: string;
  readonly term_years?: number;
  readonly seat_arrangement?: TemplateArrangement;
  readonly needs_boundary_search?: boolean;
  readonly district_line_note?: string;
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

function safeFieldMetaFromEntry(
  sourceUrl: string,
  quote: string | null,
  checkedAt: string,
): FieldMetaRow | null {
  const parsed = FieldMetaRowSchema.safeParse({
    source_url: sourceUrl,
    quote,
    confidence: quote === null ? 'low' : 'medium',
    checked_at: checkedAt,
  });
  return parsed.success ? parsed.data : null;
}

type TemplateTermInfo = {
  readonly termYears: number;
  readonly meta: FieldMetaRow;
};

function indexTemplateTerms(
  template: TemplateOutput | undefined,
  checkedAt: string,
): ReadonlyMap<string, TemplateTermInfo> {
  const byKey = new Map<string, TemplateTermInfo>();
  if (template === undefined) return byKey;
  const register = (entry: OfficeEntry, path: string): void => {
    if (entry.term_years === null || byKey.has(entry.key)) return;
    const at = `${path}.term_years`;
    byKey.set(entry.key, {
      termYears: entry.term_years.value,
      meta: FieldMetaRowSchema.parse({
        source_url: entry.term_years.source_url,
        quote: entry.term_years.quote,
        rule_citation: entry.term_years.citation,
        confidence: citedConfidence(template, at),
        checked_at: template.grounded[at]?.checked_at ?? checkedAt,
      }),
    });
  };
  template.template.government_types.forEach((group, i) => {
    group.offices.forEach((entry, j) => {
      register(entry, `government_types.${String(i)}.offices.${String(j)}`);
    });
  });
  template.template.special_districts.forEach((block, i) => {
    block.offices.forEach((entry, j) => {
      register(entry, `special_districts.${String(i)}.offices.${String(j)}`);
    });
  });
  template.template.statewide.forEach((entry, i) => {
    register(entry, `statewide.${String(i)}`);
  });
  template.template.party_committee.offices.forEach((entry, i) => {
    register(entry, `party_committee.offices.${String(i)}`);
  });
  return byKey;
}

/**
 * Applies verified board sizes, seat-plan overrides (`groups`, `schedule`, `track_set`,
 * `term`/`term_years`), and blank removals onto stage 4's offices, office refs, and powers:
 * - removes `placeholder: true` or `seat_count_known: false` blanks listed in `data.removals`,
 *   refusing any `chosen_by_the_board` mayor removal when an official election result or explicit
 *   override names a mayor contest for the unit;
 * - graduates `placeholder: true` or `seat_count_known: false` offices listed in `data.sizes` to
 *   `placeholder: false` with exact `seats` and `body_size` and cited proof, plus any seat-plan
 *   `groups`, `schedule`, `track_set`, and `term_years`;
 * - refuses to apply a `city-council` size with `includesMayor: true` when the unit already has
 *   a non-removed `mayor` office, preventing double-counting;
 * - subtracts 1 (minimum 1) when `mayorInNumber: true` and the unit already has a non-removed
 *   `mayor` office, keeping `seats` unchanged when no separate mayor office exists;
 * - adjusts an already-sized `city-council` down by one seat when `adjustForElectedMayor: true`
 *   matches a unit with a non-removed `mayor` office, or replaces a default template size when
 *   `replacesDefault: true`;
 * - attaches seat-plan `groups` (as `ref.stagger`), `schedule`, `track_set`, and `term_years` onto
 *   an already-sized single office when its seat count matches the verified row's effective size,
 *   without altering its existing `seats` or `body_size`;
 * - holds already-sized offices whose size differs unless `adjustForElectedMayor` or
 *   `replacesDefault` explicitly permits replacing the size.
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
      updatedSlugs: new Set<string>(),
      sized: 0,
      planned: 0,
      removed: 0,
      skippedMayorOverlap: 0,
      skippedBoardChosenMayor: 0,
      skippedConfirmedElected: 0,
      skippedInvalid: 0,
      arrangementWired: 0,
      byDistrictBoundarySearch: [],
    };
  }

  const today = input.today ?? input.checkedAt.slice(0, 10);
  const isEffective = (effectiveFrom: string | undefined): boolean =>
    effectiveFrom === undefined || today >= effectiveFrom;
  const isConfirmedElected = (
    office: BOffice,
    templateKey: string | null,
    removal: VerifiedBoardRemovalEntry,
  ): boolean => {
    const confirmed = input.confirmedElectedOffices;
    if (confirmed === undefined || confirmed.size === 0) return false;
    if (removal.reason === 'duplicate_county_board') return false;
    const baseKey = `${office.jurisdiction_key}|${office.office_type_id}`;
    return (
      confirmed.has(office.slug) ||
      confirmed.has(baseKey) ||
      (templateKey !== null && confirmed.has(`${baseKey}|${templateKey}`))
    );
  };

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
  const templateTermsByKey = indexTemplateTerms(input.template, input.checkedAt);
  const inheritedTermFor = (
    office: BOffice,
    templateKey: string | null,
    explicitTermYears: number | undefined,
  ): { readonly termYears: number; readonly meta: FieldMetaRow | null } | null => {
    if (explicitTermYears !== undefined || office.term_years !== null) return null;
    if (templateKey !== null) {
      const fromTemplate = templateTermsByKey.get(templateKey);
      if (fromTemplate !== undefined) {
        return { termYears: fromTemplate.termYears, meta: fromTemplate.meta };
      }
    }
    const fromRef = refBySlug.get(office.slug)?.term_years ?? null;
    return fromRef !== null ? { termYears: fromRef, meta: null } : null;
  };
  const removedSlugs = new Set<string>();
  const updatedSlugs = new Set<string>();
  const refPatchBySlug = new Map<string, RefPatch>();
  const clearStaggerSlugs = new Set<string>();
  const nextOffices: BOffice[] = [];
  const officesByUnitType = new Map<string, number>();
  for (const office of input.offices) {
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    officesByUnitType.set(key, (officesByUnitType.get(key) ?? 0) + 1);
  }
  let sized = 0;
  let planned = 0;
  let skippedMayorOverlap = 0;
  let skippedBoardChosenMayor = 0;
  let skippedConfirmedElected = 0;
  let skippedInvalid = 0;
  let arrangementWired = 0;
  const byDistrictBoundarySearch: BoundarySearchBoard[] = [];

  const buildArrangementPatch = (
    entry: VerifiedBoardSizeEntry,
    office: BOffice,
    effectiveSeats: number,
  ): Pick<RefPatch, 'seat_arrangement' | 'needs_boundary_search' | 'district_line_note'> => {
    const bridged = normalizeBoardArrangement(entry.arrangement, {
      state: entry.state,
      officeTypeId: office.office_type_id,
      unitKey: office.jurisdiction_key,
      wholeUnitVoters: input.wholeUnitVoters,
    });
    if (bridged === null) return {};
    arrangementWired += 1;
    const needsSearch =
      (bridged === 'by_district' || bridged === 'mixed') &&
      !hasSubDistrictGisLine(office.district_key);
    if (needsSearch) {
      byDistrictBoundarySearch.push({
        state: entry.state,
        unitKey: office.jurisdiction_key,
        officeSlug: office.slug,
        officeTypeId: office.office_type_id,
        seats: effectiveSeats,
        arrangement: bridged,
        note: BY_DISTRICT_NO_LINE_NOTE,
        oklahomaResidencyWardCaveat:
          entry.state === 'OK' && office.office_type_id === 'city-council',
      });
    }
    return {
      seat_arrangement: bridged,
      ...(needsSearch
        ? { needs_boundary_search: true, district_line_note: BY_DISTRICT_NO_LINE_NOTE }
        : {}),
    };
  };

  for (const office of input.offices) {
    const unsized =
      office.placeholder || office.seats_known === false || office.seat_count_known === false;
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    const officeRef = refBySlug.get(office.slug);
    const templateKey = officeRef?.template_key ?? null;
    const targetedRemoval =
      templateKey !== null ? input.data.removals.get(`${key}|${templateKey}`) : undefined;
    if (
      targetedRemoval !== undefined &&
      isEffective(targetedRemoval.effectiveFrom) &&
      (targetedRemoval.reason === 'appointed_not_elected' ||
        targetedRemoval.reason === 'office_not_elected' ||
        targetedRemoval.reason === 'landowners_or_members' ||
        targetedRemoval.reason === 'unverified_electorate')
    ) {
      if (isConfirmedElected(office, templateKey, targetedRemoval)) {
        skippedConfirmedElected += 1;
        nextOffices.push(office);
        continue;
      }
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
      if (isConfirmedElected(office, templateKey, removal)) {
        skippedConfirmedElected += 1;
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
    if (templateEntry !== undefined && (unsized || templateEntry.replacesDefault === true)) {
      const hasElectedMayor = unitsWithElectedMayor.has(office.jurisdiction_key);
      if (
        templateEntry.includesMayor === true &&
        office.office_type_id === 'city-council' &&
        hasElectedMayor
      ) {
        skippedMayorOverlap += 1;
        nextOffices.push(office);
        continue;
      }
      const shouldReplaceDefault =
        !unsized &&
        templateEntry.replacesDefault === true &&
        (office.seats !== templateEntry.seats ||
          (templateEntry.bodySize !== undefined && office.body_size !== templateEntry.bodySize));
      const targetSeats = shouldReplaceDefault
        ? templateEntry.seats
        : effectiveVerifiedBoardSize(templateEntry, hasElectedMayor);
      const targetBodySize = targetSeats === null ? null : (templateEntry.bodySize ?? targetSeats);
      if (
        !unsized &&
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
        targetSeats !== null &&
        targetBodySize !== null &&
        checkSeats({
          seats: targetSeats,
          body_size: targetBodySize,
          seats_up_next: effectiveSeatsUpNext,
        }) === null
      ) {
        const meta = safeFieldMetaFromEntry(
          templateEntry.sourceUrl,
          templateEntry.quote,
          input.checkedAt,
        );
        if (meta === null) {
          skippedInvalid += 1;
          nextOffices.push(office);
          continue;
        }
        const templatePlanMeta =
          templateEntry.termYears !== undefined
            ? safeFieldMetaFromEntry(
                templateEntry.seatPlanSourceUrl ?? templateEntry.sourceUrl,
                templateEntry.seatPlanSourceUrl !== undefined
                  ? (templateEntry.seatPlanQuote ?? null)
                  : templateEntry.quote,
                input.checkedAt,
              )
            : null;
        const inherited = inheritedTermFor(office, templateKey, templateEntry.termYears);
        const resolvedTermYears = templateEntry.termYears ?? inherited?.termYears;
        const resolvedTermMeta = templatePlanMeta ?? inherited?.meta ?? null;
        const rest = { ...office };
        delete rest.seats_known;
        delete rest.seat_count_known;
        const nextFieldMeta: Record<string, FieldMetaRow> = {
          ...office.field_meta,
          seats: meta,
          body_size: meta,
          ...(resolvedTermMeta !== null ? { term_years: resolvedTermMeta } : {}),
        };
        if (staggerInvalidated) {
          delete nextFieldMeta.seats_up_next;
          clearStaggerSlugs.add(office.slug);
        }
        const parsedTemplate = BOfficeSchema.safeParse({
          ...rest,
          placeholder: false,
          seats: targetSeats,
          body_size: targetBodySize,
          ...(staggerInvalidated ? { seats_up_next: null } : {}),
          ...(resolvedTermYears !== undefined ? { term_years: resolvedTermYears } : {}),
          field_meta: nextFieldMeta,
        });
        if (!parsedTemplate.success) {
          skippedInvalid += 1;
          nextOffices.push(office);
          continue;
        }
        const next = parsedTemplate.data;
        refPatchBySlug.set(next.slug, {
          seats: next.seats,
          body_size: next.body_size,
          preserveSeatCountKnown: true,
          ...(staggerInvalidated ? { electedInPart: true as const } : {}),
          ...(resolvedTermYears !== undefined ? { term_years: resolvedTermYears } : {}),
          ...buildArrangementPatch(templateEntry, next, next.seats),
        });
        updatedSlugs.add(next.slug);
        nextOffices.push(next);
        sized += 1;
        continue;
      }
    }
    const rawEntry = input.data.sizes.get(key);
    const entry =
      rawEntry !== undefined && isEffective(rawEntry.effectiveFrom) ? rawEntry : undefined;
    if (entry === undefined) {
      nextOffices.push(office);
      continue;
    }
    const isSingleOffice = (officesByUnitType.get(key) ?? 0) === 1;
    const hasElectedMayor = unitsWithElectedMayor.has(office.jurisdiction_key);
    const singleUnsized = unsized && isSingleOffice;
    const isWholeBodyOffice =
      isSingleOffice &&
      !office.district_key.startsWith('ward:') &&
      !office.district_key.startsWith('parent_fallback:') &&
      (office.body_size === null || office.body_size === office.seats);
    const shouldAdjustForElectedMayor =
      !unsized &&
      isSingleOffice &&
      entry.adjustForElectedMayor === true &&
      office.office_type_id === 'city-council' &&
      hasElectedMayor &&
      office.seats === entry.seats + 1;
    const shouldReplaceDefault =
      !unsized &&
      isWholeBodyOffice &&
      entry.replacesDefault === true &&
      (office.seats !== entry.seats ||
        (entry.bodySize !== undefined && office.body_size !== entry.bodySize));
    const shouldSize = singleUnsized || shouldAdjustForElectedMayor || shouldReplaceDefault;

    if (
      (singleUnsized || shouldReplaceDefault) &&
      entry.includesMayor === true &&
      office.office_type_id === 'city-council' &&
      hasElectedMayor
    ) {
      skippedMayorOverlap += 1;
      nextOffices.push(office);
      continue;
    }

    const targetSeats =
      shouldAdjustForElectedMayor || shouldReplaceDefault
        ? entry.seats
        : effectiveVerifiedBoardSize(entry, hasElectedMayor);

    const hasSeatPlan =
      entry.groups !== undefined ||
      entry.schedule !== undefined ||
      entry.trackSet !== undefined ||
      entry.termYears !== undefined;

    const planMeta =
      entry.termYears !== undefined
        ? safeFieldMetaFromEntry(
            entry.seatPlanSourceUrl ?? entry.sourceUrl,
            entry.seatPlanSourceUrl !== undefined ? (entry.seatPlanQuote ?? null) : entry.quote,
            input.checkedAt,
          )
        : null;
    if (entry.termYears !== undefined && planMeta === null) {
      skippedInvalid += 1;
      nextOffices.push(office);
      continue;
    }

    if (shouldSize && targetSeats !== null) {
      const targetBodySize = entry.bodySize ?? targetSeats;
      const appliedGroups =
        entry.groups !== undefined && groupsSeatSum(entry.groups) === targetSeats
          ? entry.groups
          : undefined;
      const staggerInvalidated =
        shouldReplaceDefault &&
        office.seats !== targetSeats &&
        appliedGroups === undefined &&
        (officeRef?.stagger.length ?? 0) > 0;
      const nextSeatsUpNext =
        office.seats_up_next !== null &&
        (office.seats_up_next > targetSeats || appliedGroups !== undefined || staggerInvalidated)
          ? null
          : office.seats_up_next;
      if (
        checkSeats({
          seats: targetSeats,
          body_size: targetBodySize,
          seats_up_next: nextSeatsUpNext,
        }) === null
      ) {
        const sizeMeta = safeFieldMetaFromEntry(entry.sourceUrl, entry.quote, input.checkedAt);
        if (sizeMeta === null) {
          skippedInvalid += 1;
          nextOffices.push(office);
          continue;
        }
        const inherited = inheritedTermFor(office, templateKey, entry.termYears);
        const resolvedTermYears = entry.termYears ?? inherited?.termYears;
        const resolvedTermMeta = planMeta ?? inherited?.meta ?? null;
        const rest = { ...office };
        delete rest.seats_known;
        delete rest.seat_count_known;
        const fieldMeta: Record<string, FieldMetaRow> = {
          ...office.field_meta,
          seats: sizeMeta,
          body_size: sizeMeta,
          ...(resolvedTermMeta !== null ? { term_years: resolvedTermMeta } : {}),
        };
        if (staggerInvalidated) {
          delete fieldMeta.seats_up_next;
          clearStaggerSlugs.add(office.slug);
        }
        const parsed = BOfficeSchema.safeParse({
          ...rest,
          placeholder: false,
          seats: targetSeats,
          body_size: targetBodySize,
          seats_up_next: nextSeatsUpNext,
          ...(resolvedTermYears !== undefined ? { term_years: resolvedTermYears } : {}),
          field_meta: fieldMeta,
        });
        if (!parsed.success) {
          skippedInvalid += 1;
          nextOffices.push(office);
          continue;
        }
        const next = parsed.data;
        const appliedPlan =
          appliedGroups !== undefined ||
          entry.schedule !== undefined ||
          entry.trackSet !== undefined ||
          entry.termYears !== undefined;
        refPatchBySlug.set(next.slug, {
          seats: next.seats,
          body_size: next.body_size,
          preserveSeatCountKnown: appliedGroups === undefined,
          ...(staggerInvalidated ? { electedInPart: true as const } : {}),
          ...(appliedGroups !== undefined ? { stagger: appliedGroups } : {}),
          ...(entry.schedule !== undefined ? { schedule: entry.schedule } : {}),
          ...(entry.trackSet !== undefined ? { track_set: entry.trackSet } : {}),
          ...(resolvedTermYears !== undefined ? { term_years: resolvedTermYears } : {}),
          ...buildArrangementPatch(entry, next, next.seats),
        });
        updatedSlugs.add(next.slug);
        nextOffices.push(next);
        sized += 1;
        if (appliedPlan) {
          planned += 1;
        }
        continue;
      }
    } else if (
      !shouldSize &&
      !unsized &&
      isSingleOffice &&
      hasSeatPlan &&
      targetSeats !== null &&
      office.seats === targetSeats
    ) {
      const appliedGroups =
        entry.groups !== undefined && groupsSeatSum(entry.groups) === office.seats
          ? entry.groups
          : undefined;
      const appliedPlan =
        appliedGroups !== undefined ||
        entry.schedule !== undefined ||
        entry.trackSet !== undefined ||
        entry.termYears !== undefined;
      if (appliedPlan) {
        const nextSeatsUpNext = appliedGroups !== undefined ? null : office.seats_up_next;
        const fieldMeta: Record<string, FieldMetaRow> =
          planMeta !== null ? { ...office.field_meta, term_years: planMeta } : office.field_meta;
        let next = office;
        if (entry.termYears !== undefined || nextSeatsUpNext !== office.seats_up_next) {
          const parsedPlan = BOfficeSchema.safeParse({
            ...office,
            seats_up_next: nextSeatsUpNext,
            ...(entry.termYears !== undefined ? { term_years: entry.termYears } : {}),
            field_meta: fieldMeta,
          });
          if (!parsedPlan.success) {
            skippedInvalid += 1;
            nextOffices.push(office);
            continue;
          }
          next = parsedPlan.data;
        }
        refPatchBySlug.set(next.slug, {
          ...(appliedGroups !== undefined ? { stagger: appliedGroups } : {}),
          ...(entry.schedule !== undefined ? { schedule: entry.schedule } : {}),
          ...(entry.trackSet !== undefined ? { track_set: entry.trackSet } : {}),
          ...(entry.termYears !== undefined ? { term_years: entry.termYears } : {}),
          ...buildArrangementPatch(entry, next, next.seats),
        });
        updatedSlugs.add(next.slug);
        nextOffices.push(next);
        planned += 1;
        continue;
      }
    }
    if (entry.arrangement !== undefined && !refPatchBySlug.has(office.slug)) {
      const arrangementPatch = buildArrangementPatch(entry, office, office.seats);
      if (arrangementPatch.seat_arrangement !== undefined) {
        refPatchBySlug.set(office.slug, arrangementPatch);
      }
    }
    nextOffices.push(office);
  }

  if (sized === 0 && planned === 0 && removedSlugs.size === 0 && arrangementWired === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      officePowers: input.officePowers,
      removedSlugs,
      updatedSlugs,
      sized: 0,
      planned: 0,
      removed: 0,
      skippedMayorOverlap,
      skippedBoardChosenMayor,
      skippedConfirmedElected,
      skippedInvalid,
      arrangementWired: 0,
      byDistrictBoundarySearch: [],
    };
  }

  const nextRefs: OfficeRefRow[] = [];
  for (const ref of input.officeRefs) {
    if (removedSlugs.has(ref.slug)) continue;
    const patch = refPatchBySlug.get(ref.slug);
    if (patch === undefined) {
      nextRefs.push(ref);
      continue;
    }
    const restRef = { ...ref };
    if (patch.preserveSeatCountKnown === false) {
      delete restRef.seat_count_known;
    }
    const parsedRef = OfficeRefRowSchema.safeParse({
      ...restRef,
      ...(patch.seats !== undefined ? { seats: patch.seats } : {}),
      ...(patch.body_size !== undefined ? { body_size: patch.body_size } : {}),
      ...(patch.electedInPart === true ? { elected_in_part: true as const } : {}),
      ...(patch.stagger !== undefined
        ? { stagger: [...patch.stagger] }
        : clearStaggerSlugs.has(ref.slug)
          ? { stagger: [] }
          : {}),
      ...(patch.schedule !== undefined ? { schedule: patch.schedule } : {}),
      ...(patch.track_set !== undefined ? { track_set: patch.track_set } : {}),
      ...(patch.term_years !== undefined ? { term_years: patch.term_years } : {}),
      ...(patch.seat_arrangement !== undefined ? { seat_arrangement: patch.seat_arrangement } : {}),
      ...(patch.needs_boundary_search !== undefined
        ? { needs_boundary_search: patch.needs_boundary_search }
        : {}),
      ...(patch.district_line_note !== undefined
        ? { district_line_note: patch.district_line_note }
        : {}),
      ...(ref.template_seats !== null && patch.seats !== undefined
        ? { template_seats: patch.seats }
        : {}),
    });
    if (!parsedRef.success) {
      skippedInvalid += 1;
      nextRefs.push(ref);
      continue;
    }
    nextRefs.push(parsedRef.data);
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
    updatedSlugs,
    sized,
    planned,
    removed: removedSlugs.size,
    skippedMayorOverlap,
    skippedBoardChosenMayor,
    skippedConfirmedElected,
    skippedInvalid,
    arrangementWired,
    byDistrictBoundarySearch,
  };
}

/**
 * Preserves statutory next-vote dates when `applyVerifiedBoardSizes` graduates a multi-seat
 * placeholder or unsized board and inherits or applies a `term_years` longer than its schedule's
 * regular election interval without explicit per-seat stagger groups.
 *
 * Only updates refs in `updatedSlugs` where `seats > 1`, `stagger.length === 0`,
 * `elected_in_part !== true`, `resolveLocalNextVote` returned a date before graduation and `null`
 * after, and setting `elected_in_part: true` restores a statutory next vote date (keeping
 * `seatsUp: null` without fabricating seat counts). Single-seat offices, non-staggered boards that
 * already retain a next vote date, and broken schedules are left untouched so
 * `findLostNextVotesAfterBoardSizes` continues to fail loudly on genuine regressions.
 */
export function preserveStaggeredNextVoteAfterBoardSizes(input: {
  readonly state: string;
  readonly rules: StateRules;
  readonly today: string;
  readonly beforeRefs: readonly OfficeRefRow[];
  readonly afterRefs: readonly OfficeRefRow[];
  readonly updatedSlugs: ReadonlySet<string>;
}): {
  readonly officeRefs: readonly OfficeRefRow[];
  readonly preservedSlugs: ReadonlySet<string>;
} {
  if (input.updatedSlugs.size === 0) {
    return { officeRefs: input.afterRefs, preservedSlugs: new Set<string>() };
  }
  const beforeBySlug = new Map(input.beforeRefs.map((ref) => [ref.slug, ref]));
  const preservedSlugs = new Set<string>();
  const nextRefs: OfficeRefRow[] = [];
  for (const afterRef of input.afterRefs) {
    if (
      !input.updatedSlugs.has(afterRef.slug) ||
      afterRef.seats <= 1 ||
      afterRef.stagger.length > 0 ||
      afterRef.elected_in_part === true
    ) {
      nextRefs.push(afterRef);
      continue;
    }
    const beforeRef = beforeBySlug.get(afterRef.slug);
    if (beforeRef === undefined) {
      nextRefs.push(afterRef);
      continue;
    }
    const beforeVote = resolveLocalNextVote({
      ref: beforeRef,
      state: input.state,
      rules: input.rules,
      today: input.today,
    }).nextVoteDate;
    if (beforeVote === null) {
      nextRefs.push(afterRef);
      continue;
    }
    const afterVote = resolveLocalNextVote({
      ref: afterRef,
      state: input.state,
      rules: input.rules,
      today: input.today,
    }).nextVoteDate;
    if (afterVote !== null) {
      nextRefs.push(afterRef);
      continue;
    }
    const parsed = OfficeRefRowSchema.safeParse({
      ...afterRef,
      elected_in_part: true as const,
    });
    if (!parsed.success) {
      nextRefs.push(afterRef);
      continue;
    }
    const restoredVote = resolveLocalNextVote({
      ref: parsed.data,
      state: input.state,
      rules: input.rules,
      today: input.today,
    }).nextVoteDate;
    if (restoredVote === null) {
      nextRefs.push(afterRef);
      continue;
    }
    preservedSlugs.add(afterRef.slug);
    nextRefs.push(parsed.data);
  }
  return {
    officeRefs: preservedSlugs.size === 0 ? input.afterRefs : nextRefs,
    preservedSlugs,
  };
}

/**
 * Computes the four-way district-line coverage breakdown across a state's offices:
 * - `seatsWithLine`: seats backed by a sub-district GIS line or exact single-seat whole-unit line
 * - `provenAtLarge`: multi-seat boards proven `at_large` on an exact whole-unit boundary
 * - `byDistrictWithoutLine`: seats marked `by_district` / `mixed` (or `parent_fallback`) lacking a GIS line
 * - `arrangementUnknown`: remaining seats whose electorate line or arrangement is not known yet
 *
 * The four counts always sum strictly to `totalSeats`.
 */
export function computeDistrictLineCoverage(input: {
  readonly state: string;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly districtQualityByKey?: ReadonlyMap<
    string,
    'exact' | 'parent_fallback' | 'county_approx'
  >;
  readonly wholeUnitVoters?: ReadonlySet<string>;
}): DistrictLineCoverageBreakdown {
  const refBySlug = new Map(input.officeRefs.map((ref) => [ref.slug, ref]));
  let totalSeats = 0;
  let seatsWithLine = 0;
  let provenAtLarge = 0;
  let byDistrictWithoutLine = 0;
  let arrangementUnknown = 0;
  const boundarySearchBoards: BoundarySearchBoard[] = [];

  for (const office of input.offices) {
    const seats = office.seats;
    totalSeats += seats;
    const ref = refBySlug.get(office.slug);
    const quality = input.districtQualityByKey?.get(office.district_key);
    const isSubLine = hasSubDistrictGisLine(office.district_key);
    const isParentFallback = office.district_key.startsWith('parent_fallback:');
    const isApprox =
      office.district_key.startsWith('county_approx:') || quality === 'county_approx';
    const isWholeUnitExact =
      !isParentFallback && !isApprox && (quality === undefined || quality === 'exact');
    const wholeUnitOverride =
      input.wholeUnitVoters?.has(`${office.jurisdiction_key}|${office.office_type_id}`) ?? false;

    const arrangement = ref?.seat_arrangement;
    const needsBoundarySearch =
      ref?.needs_boundary_search === true ||
      ((arrangement === 'by_district' || arrangement === 'mixed') &&
        !isSubLine &&
        !wholeUnitOverride) ||
      (isParentFallback && !wholeUnitOverride);

    if (isSubLine) {
      seatsWithLine += seats;
      continue;
    }

    if (needsBoundarySearch) {
      byDistrictWithoutLine += seats;
      boundarySearchBoards.push({
        state: input.state,
        unitKey: office.jurisdiction_key,
        officeSlug: office.slug,
        officeTypeId: office.office_type_id,
        seats,
        arrangement: arrangement === 'mixed' ? 'mixed' : 'by_district',
        note: ref?.district_line_note ?? BY_DISTRICT_NO_LINE_NOTE,
        oklahomaResidencyWardCaveat:
          input.state === 'OK' && office.office_type_id === 'city-council',
      });
      continue;
    }

    if ((arrangement === 'at_large' || wholeUnitOverride) && isWholeUnitExact) {
      provenAtLarge += seats;
      continue;
    }

    const singleSeatWholeUnit =
      seats === 1 &&
      (office.body_size === null || office.body_size === 1) &&
      office.seat_count_known !== false &&
      office.seats_known !== false &&
      !office.placeholder;
    if (singleSeatWholeUnit && isWholeUnitExact) {
      seatsWithLine += seats;
      continue;
    }

    arrangementUnknown += seats;
  }

  return {
    totalSeats,
    seatsWithLine,
    provenAtLarge,
    byDistrictWithoutLine,
    arrangementUnknown,
    boundarySearchBoards,
  };
}
