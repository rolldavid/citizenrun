// Nationwide partisan-by-law statutory classification table (`data/partisan-by-law.yaml`) and
// dated jurisdiction override resolver. Pure, strict Zod validation, zero network I/O.
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOfficeSchema,
  IsoDateSchema,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import type { BJurisdiction, BOffice, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from './paths.ts';
import { parseYamlWith } from './yaml.ts';

export const PARTISAN_BY_LAW_FILE = 'partisan-by-law.yaml';

export const PARTISAN_LAW_MARKS = [
  'yes',
  'no',
  'choice',
  'local_choice',
  'no_default_local_choice',
  'yes_local_may_differ',
] as const;
export const PartisanLawMarkSchema = z.enum(PARTISAN_LAW_MARKS);
export type PartisanLawMark = z.infer<typeof PartisanLawMarkSchema>;

export const PARTISAN_LAW_LEVELS = [
  'federal',
  'statewide',
  'legislature',
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
  'party',
] as const;
export const PartisanLawLevelSchema = z.enum(PARTISAN_LAW_LEVELS);
export type PartisanLawLevel = z.infer<typeof PartisanLawLevelSchema>;

export const PartisanLawRuleSchema = z.strictObject({
  state: StateCodeSchema,
  level: PartisanLawLevelSchema,
  unit_class: z.string().min(1).max(120),
  office_type: z.string().min(1).max(80),
  mark: PartisanLawMarkSchema,
  effective_from: IsoDateSchema.nullable(),
  prior_mark: PartisanLawMarkSchema.nullable(),
  citation: text(300).nullable(),
  source_url: SafeUrlSchema.nullable(),
  quote: text(2000).nullable(),
  note: text(500).nullable(),
});
export type PartisanLawRule = z.infer<typeof PartisanLawRuleSchema>;

export const PartisanLawOverrideSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
    state: StateCodeSchema,
    office_types: z.array(z.string().min(1).max(80)).min(1),
    jurisdiction_pattern: z.string().min(1).max(400).optional(),
    office_key_pattern: z.string().min(1).max(400).optional(),
    mark: PartisanLawMarkSchema,
    effective_from: IsoDateSchema.nullable(),
    prior_mark: PartisanLawMarkSchema.nullable(),
    citation: text(300).nullable(),
    source_url: SafeUrlSchema.nullable(),
    quote: text(2000).nullable(),
    note: text(500).nullable(),
  })
  .superRefine((entry, ctx) => {
    for (const field of ['jurisdiction_pattern', 'office_key_pattern'] as const) {
      const pat = entry[field];
      if (pat === undefined) continue;
      try {
        new RegExp(pat, 'u');
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `invalid regular expression in ${field}`,
        });
      }
    }
  });
export type PartisanLawOverride = z.infer<typeof PartisanLawOverrideSchema>;

export const PartisanByLawFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    rules: z.array(PartisanLawRuleSchema),
    overrides: z.array(PartisanLawOverrideSchema),
  })
  .superRefine((file, ctx) => {
    const seenRules = new Set<string>();
    file.rules.forEach((rule, index) => {
      const key = `${rule.state}|${rule.level}|${rule.unit_class}|${rule.office_type}`;
      if (seenRules.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index],
          message: `duplicate partisan-by-law rule key: ${key}`,
        });
      }
      seenRules.add(key);
    });
    const seenOverrides = new Set<string>();
    file.overrides.forEach((ov, index) => {
      if (seenOverrides.has(ov.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['overrides', index, 'id'],
          message: `duplicate partisan-by-law override id: ${ov.id}`,
        });
      }
      seenOverrides.add(ov.id);
    });
  });
export type PartisanByLawFile = z.infer<typeof PartisanByLawFileSchema>;

let cachedFile: PartisanByLawFile | null = null;

const EMPTY_PARTISAN_BY_LAW: PartisanByLawFile = Object.freeze({
  schema_version: 1,
  rules: [],
  overrides: [],
});

/** Loads and validates `data/partisan-by-law.yaml` asynchronously (accepts data dir or file path). */
export async function loadPartisanByLaw(dirOrFile = dataDir()): Promise<PartisanByLawFile> {
  const filePath = dirOrFile.endsWith('.yaml') ? dirOrFile : join(dirOrFile, PARTISAN_BY_LAW_FILE);
  const defaultPath = join(dataDir(), PARTISAN_BY_LAW_FILE);
  if (filePath === defaultPath && cachedFile !== null) {
    return cachedFile;
  }
  if (!existsSync(filePath)) {
    return EMPTY_PARTISAN_BY_LAW;
  }
  const raw = await readFile(filePath, 'utf8');
  const parsed = parseYamlWith(raw, filePath, PartisanByLawFileSchema);
  if (filePath === defaultPath) {
    cachedFile = parsed;
  }
  return parsed;
}

/** Loads and validates `data/partisan-by-law.yaml` synchronously (accepts data dir or file path). */
export function loadPartisanByLawSync(dirOrFile = dataDir()): PartisanByLawFile {
  const filePath = dirOrFile.endsWith('.yaml') ? dirOrFile : join(dirOrFile, PARTISAN_BY_LAW_FILE);
  const defaultPath = join(dataDir(), PARTISAN_BY_LAW_FILE);
  if (filePath === defaultPath && cachedFile !== null) {
    return cachedFile;
  }
  if (!existsSync(filePath)) {
    return EMPTY_PARTISAN_BY_LAW;
  }
  const raw = readFileSync(filePath, 'utf8');
  const parsed = parseYamlWith(raw, filePath, PartisanByLawFileSchema);
  if (filePath === defaultPath) {
    cachedFile = parsed;
  }
  return parsed;
}

/** Evaluates a dated statutory mark on a given calendar date (`YYYY-MM-DD`). */
export function effectiveMarkOnDate(
  mark: PartisanLawMark,
  effectiveFrom: string | null,
  priorMark: PartisanLawMark | null,
  asOfDate: string,
): PartisanLawMark | null {
  if (effectiveFrom !== null && asOfDate < effectiveFrom) {
    return priorMark;
  }
  return mark;
}

/**
 * Converts a statutory partisan mark into a boolean office flag (`true` = partisan or candidate
 * choice on ballot, `false` = nonpartisan by law, `null` = local choice or unknown).
 */
export function markToPartisanBoolean(mark: PartisanLawMark | null): boolean | null {
  switch (mark) {
    case 'yes':
    case 'choice':
    case 'yes_local_may_differ':
      return true;
    case 'no':
    case 'no_default_local_choice':
      return false;
    case 'local_choice':
    case null:
      return null;
  }
}

export type PartisanResolutionQuery = {
  readonly state: string;
  readonly officeType: string;
  readonly level?: PartisanLawLevel | null;
  readonly unitClass?: string | null;
  readonly jurisdictionName?: string | null;
  readonly officeKey?: string | null;
  readonly templateKey?: string | null;
  readonly asOfDate: string;
  readonly templatePartisan?: boolean | null;
};

export type PartisanResolution = {
  readonly mark: PartisanLawMark | null;
  readonly partisan: boolean | null;
  readonly isChoice: boolean;
  readonly source: 'override' | 'template' | 'group_rule' | 'none';
  readonly overrideId: string | null;
  readonly effectiveFrom: string | null;
  readonly priorMark: PartisanLawMark | null;
  readonly citation: string | null;
  readonly sourceUrl: string | null;
  readonly quote: string | null;
  readonly note: string | null;
};

type CompiledOverride = {
  readonly override: PartisanLawOverride;
  readonly officeTypeSet: ReadonlySet<string>;
  readonly jurisdictionRe: RegExp | null;
  readonly officeKeyRe: RegExp | null;
};

export type PartisanByLawIndex = {
  readonly byState: ReadonlyMap<string, readonly PartisanLawRule[]>;
  readonly overridesByState: ReadonlyMap<string, readonly CompiledOverride[]>;
};

const indexCache = new WeakMap<PartisanByLawFile, PartisanByLawIndex>();

/** Builds a fast per-state index over `PartisanByLawFile` rules and compiled regex overrides. */
export function indexPartisanByLaw(file: PartisanByLawFile): PartisanByLawIndex {
  const existing = indexCache.get(file);
  if (existing !== undefined) return existing;

  const byState = new Map<string, PartisanLawRule[]>();
  for (const rule of file.rules) {
    const list = byState.get(rule.state) ?? [];
    list.push(rule);
    byState.set(rule.state, list);
  }

  const overridesByState = new Map<string, CompiledOverride[]>();
  for (const override of file.overrides) {
    const list = overridesByState.get(override.state) ?? [];
    list.push({
      override,
      officeTypeSet: new Set(override.office_types),
      jurisdictionRe:
        override.jurisdiction_pattern === undefined
          ? null
          : new RegExp(override.jurisdiction_pattern, 'iu'),
      officeKeyRe:
        override.office_key_pattern === undefined
          ? null
          : new RegExp(override.office_key_pattern, 'iu'),
    });
    overridesByState.set(override.state, list);
  }

  const built: PartisanByLawIndex = { byState, overridesByState };
  indexCache.set(file, built);
  return built;
}

function matchesOfficeKeyPattern(
  re: RegExp,
  templateKey: string | null | undefined,
  officeKey: string | null | undefined,
): boolean {
  if (templateKey !== undefined && templateKey !== null && re.test(templateKey)) {
    return true;
  }
  if (officeKey !== undefined && officeKey !== null) {
    if (re.test(officeKey)) return true;
    const slashIdx = officeKey.lastIndexOf('/');
    const tail = slashIdx >= 0 ? officeKey.slice(slashIdx + 1) : officeKey;
    if (re.test(tail)) return true;
    // Slug form: `<st>-<jurisdiction>-<template-key>` -> test suffix matches too.
    const dashParts = officeKey.split('-');
    for (let i = 1; i < dashParts.length; i += 1) {
      if (re.test(dashParts.slice(i).join('-'))) return true;
    }
  }
  return false;
}

/**
 * Resolves whether an office is partisan by law on `query.asOfDate`:
 * 1. Dated/jurisdiction-specific statutory overrides in `data/partisan-by-law.yaml`.
 * 2. Explicit template `partisan` (`true` or `false`) when no override applies.
 * 3. Group statutory rule in `data/partisan-by-law.yaml`.
 */
export function resolvePartisanByLaw(
  fileOrIndex: PartisanByLawFile | PartisanByLawIndex,
  query: PartisanResolutionQuery,
): PartisanResolution {
  const index = 'byState' in fileOrIndex ? fileOrIndex : indexPartisanByLaw(fileOrIndex);
  const state = query.state.toUpperCase();

  for (const compiled of index.overridesByState.get(state) ?? []) {
    if (!compiled.officeTypeSet.has(query.officeType)) continue;
    if (compiled.jurisdictionRe !== null) {
      const jName = query.jurisdictionName?.trim() ?? '';
      if (jName === '' || !compiled.jurisdictionRe.test(jName)) continue;
    }
    if (compiled.officeKeyRe !== null) {
      if (!matchesOfficeKeyPattern(compiled.officeKeyRe, query.templateKey, query.officeKey)) {
        continue;
      }
    }
    const ov = compiled.override;
    const mark = effectiveMarkOnDate(ov.mark, ov.effective_from, ov.prior_mark, query.asOfDate);
    return {
      mark,
      partisan: markToPartisanBoolean(mark),
      isChoice: mark === 'choice',
      source: 'override',
      overrideId: ov.id,
      effectiveFrom: ov.effective_from,
      priorMark: ov.prior_mark,
      citation: ov.citation,
      sourceUrl: ov.source_url,
      quote: ov.quote,
      note: ov.note,
    };
  }

  if (query.templatePartisan === true || query.templatePartisan === false) {
    return {
      mark: query.templatePartisan ? 'yes' : 'no',
      partisan: query.templatePartisan,
      isChoice: false,
      source: 'template',
      overrideId: null,
      effectiveFrom: null,
      priorMark: null,
      citation: null,
      sourceUrl: null,
      quote: null,
      note: null,
    };
  }

  const stateRules = index.byState.get(state) ?? [];
  const matchingOfficeType = stateRules.filter((r) => r.office_type === query.officeType);
  let chosen: PartisanLawRule | undefined;
  if (query.level !== undefined && query.level !== null) {
    const sameLevel = matchingOfficeType.filter((r) => r.level === query.level);
    if (query.unitClass !== undefined && query.unitClass !== null) {
      chosen = sameLevel.find((r) => r.unit_class === query.unitClass);
    }
    if (chosen === undefined && sameLevel.length === 1) {
      chosen = sameLevel[0];
    } else if (chosen === undefined && sameLevel.length > 1) {
      const distinctMarks = new Set(sameLevel.map((r) => r.mark));
      if (distinctMarks.size === 1) chosen = sameLevel[0];
    }
  }
  if (chosen === undefined && matchingOfficeType.length === 1) {
    chosen = matchingOfficeType[0];
  } else if (chosen === undefined && matchingOfficeType.length > 1) {
    const distinctMarks = new Set(matchingOfficeType.map((r) => r.mark));
    if (distinctMarks.size === 1) chosen = matchingOfficeType[0];
  }

  if (chosen !== undefined) {
    const mark = effectiveMarkOnDate(
      chosen.mark,
      chosen.effective_from,
      chosen.prior_mark,
      query.asOfDate,
    );
    return {
      mark,
      partisan: markToPartisanBoolean(mark),
      isChoice: mark === 'choice',
      source: 'group_rule',
      overrideId: null,
      effectiveFrom: chosen.effective_from,
      priorMark: chosen.prior_mark,
      citation: chosen.citation,
      sourceUrl: chosen.source_url,
      quote: chosen.quote,
      note: chosen.note,
    };
  }

  return {
    mark: null,
    partisan: null,
    isChoice: false,
    source: 'none',
    overrideId: null,
    effectiveFrom: null,
    priorMark: null,
    citation: null,
    sourceUrl: null,
    quote: null,
    note: null,
  };
}

/** Maps a jurisdiction kind to the `PartisanLawLevel` used in `data/partisan-by-law.yaml`. */
export function jurisdictionKindToLawLevel(
  kind: string | null | undefined,
): PartisanLawLevel | null {
  switch (kind) {
    case 'county':
    case 'city':
    case 'township':
    case 'school_district':
    case 'special_district':
    case 'party':
      return kind;
    case 'state':
      return 'statewide';
    case 'federal':
      return 'federal';
    case null:
    case undefined:
      return null;
    default:
      return null;
  }
}

/**
 * Applies `data/partisan-by-law.yaml` to expanded offices during stage 4, filling previously
 * unmarked offices whose statutory law gives a definite boolean mark (`yes`, `no`, `choice`,
 * `no_default_local_choice`) while leaving `local_choice` offices unmarked until local charter or
 * ballot evidence confirms them.
 */
export function applyPartisanByLawToOffices(input: {
  readonly offices: readonly BOffice[];
  readonly jurisdictions: readonly Pick<BJurisdiction, 'source_key' | 'name' | 'kind'>[];
  readonly templateKeysBySlug?: ReadonlyMap<string, string>;
  readonly state: string;
  readonly today: string;
  readonly checkedAt: string;
  readonly file: PartisanByLawFile;
}): { readonly offices: readonly BOffice[]; readonly filled: number; readonly overridden: number } {
  const index = indexPartisanByLaw(input.file);
  const jurisdictionByKey = new Map(input.jurisdictions.map((j) => [j.source_key, j]));
  let filled = 0;
  let overridden = 0;
  const next: BOffice[] = [];

  for (const office of input.offices) {
    const unit = jurisdictionByKey.get(office.jurisdiction_key);
    const resolution = resolvePartisanByLaw(index, {
      state: input.state,
      officeType: office.office_type_id,
      level: jurisdictionKindToLawLevel(unit?.kind),
      jurisdictionName: unit?.name ?? null,
      officeKey: office.slug,
      templateKey: input.templateKeysBySlug?.get(office.slug) ?? null,
      asOfDate: input.today,
      templatePartisan: office.partisan,
    });

    if (
      resolution.source === 'template' ||
      resolution.source === 'none' ||
      resolution.partisan === null ||
      resolution.partisan === office.partisan
    ) {
      next.push(office);
      continue;
    }

    const meta: FieldMetaRow = {
      source_url: resolution.sourceUrl,
      quote: resolution.quote,
      confidence: 'low',
      checked_at: input.checkedAt,
      ...(resolution.citation !== null ? { rule_citation: resolution.citation } : {}),
    };
    const updated = BOfficeSchema.parse({
      ...office,
      partisan: resolution.partisan,
      field_meta: {
        ...office.field_meta,
        partisan: meta,
      },
    });
    if (office.partisan === null) {
      filled += 1;
    } else {
      overridden += 1;
    }
    next.push(updated);
  }

  return { offices: next, filled, overridden };
}
