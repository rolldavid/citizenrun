// Matching a unit to the template's government types and special-district blocks (PIPE-expand
// step 1), the template's regular expressions, compiled case-insensitively, and the trace of every
// classifier considered beside the first match.
import type { StateTemplate } from '../../templates/schema.ts';
import type { ExpandUnit } from './units.ts';

export type UnitMatch =
  | { readonly kind: 'government_type'; readonly index: number }
  | { readonly kind: 'special_district'; readonly index: number }
  | { readonly kind: 'none' };

/** A template regular expression that does not compile; names its path, never the pattern. */
export class TemplatePatternError extends Error {
  override readonly name = 'TemplatePatternError';
  readonly path: string | null;

  constructor(path: string | null) {
    super(
      path === null
        ? 'a template pattern does not compile'
        : `the template pattern at ${path} does not compile`,
    );
    this.path = path;
  }
}

const compiled = new Map<string, RegExp | null>();

function compile(pattern: string): RegExp | null {
  if (!compiled.has(pattern)) {
    let re: RegExp | null;
    try {
      re = new RegExp(pattern, 'iu');
    } catch {
      re = null;
    }
    compiled.set(pattern, re);
  }
  return compiled.get(pattern) ?? null;
}

/** True when `pattern`, case-insensitive, matches `text`; throws TemplatePatternError when it does not compile. */
export function patternMatches(pattern: string, text: string, path: string | null = null): boolean {
  const re = compile(pattern);
  if (re === null) {
    throw new TemplatePatternError(path);
  }
  return re.test(text);
}

/** The paths of every pattern of the template that does not compile, in file order. */
export function templatePatternErrors(template: StateTemplate): readonly string[] {
  const bad: string[] = [];
  const entryPattern = (path: string, pattern: string | null | undefined) => {
    if (pattern !== null && pattern !== undefined && compile(pattern) === null) {
      bad.push(`${path}.applies_to.name_pattern`);
    }
  };
  template.government_types.forEach((type, i) => {
    if (type.name_pattern !== undefined && compile(type.name_pattern) === null) {
      bad.push(`government_types.${String(i)}.name_pattern`);
    }
    type.offices.forEach((entry, j) => {
      const officePath = `government_types.${String(i)}.offices.${String(j)}`;
      entryPattern(officePath, entry.applies_to?.name_pattern);
      const perPrecinct = entry.per_precinct;
      if (
        perPrecinct !== undefined &&
        perPrecinct !== true &&
        compile(perPrecinct.name_pattern) === null
      ) {
        bad.push(`${officePath}.per_precinct.name_pattern`);
      }
    });
  });
  template.special_districts.forEach((block, i) => {
    block.classifier.name_patterns.forEach((pattern, j) => {
      if (compile(pattern) === null) {
        bad.push(`special_districts.${String(i)}.classifier.name_patterns.${String(j)}`);
      }
    });
    block.offices.forEach((entry, j) => {
      entryPattern(
        `special_districts.${String(i)}.offices.${String(j)}`,
        entry.applies_to?.name_pattern,
      );
    });
  });
  template.statewide.forEach((entry, i) => {
    entryPattern(`statewide.${String(i)}`, entry.applies_to?.name_pattern);
  });
  template.party_committee.offices.forEach((entry, j) => {
    entryPattern(`party_committee.offices.${String(j)}`, entry.applies_to?.name_pattern);
    const perPrecinct = entry.per_precinct;
    if (
      perPrecinct !== undefined &&
      perPrecinct !== true &&
      compile(perPrecinct.name_pattern) === null
    ) {
      bad.push(`party_committee.offices.${String(j)}.per_precinct.name_pattern`);
    }
  });
  return bad;
}

export function texasWaterBlock(unit: ExpandUnit, template: StateTemplate, index: number) {
  const match = unit.txWater;
  return (
    template.state === 'TX' &&
    unit.kind === 'special_district' &&
    unit.censusActive === true &&
    match !== undefined &&
    match.index === index &&
    match.unit === unit.key &&
    match.county === unit.countyGeoid &&
    match.district === unit.ownDistrictKey &&
    match.name === unit.name &&
    template.special_districts[index]?.key === 'municipal-utility-district'
  );
}

/**
 * A county, city, township or school district matches the first government type of its kind whose
 * `unit_type_codes` (null: any) and `school_levels` (null: any) hold the unit's; a special district
 * matches the first block whose function names hold the unit's and, when it has name patterns, one
 * of them matches the unit's name. Throws TemplatePatternError for a pattern that does not compile.
 */
export function matchUnit(unit: ExpandUnit, template: StateTemplate): UnitMatch {
  if (unit.kind === 'special_district') {
    const index = template.special_districts.findIndex((block, i) => {
      if (block.classifier.extra_unit_keys?.includes(unit.key) === true) {
        return true;
      }
      if (
        unit.functionName === null ||
        !block.classifier.function_names.includes(unit.functionName)
      ) {
        return false;
      }
      const unitKeys = block.classifier.unit_keys;
      if (unitKeys !== undefined && !unitKeys.includes(unit.key)) {
        return false;
      }
      const patterns = block.classifier.name_patterns;
      return (
        texasWaterBlock(unit, template, i) ||
        patterns.length === 0 ||
        patterns.some((pattern, j) =>
          patternMatches(
            pattern,
            unit.name,
            `special_districts.${String(i)}.classifier.name_patterns.${String(j)}`,
          ),
        )
      );
    });
    return index === -1 ? { kind: 'none' } : { kind: 'special_district', index };
  }
  const index = template.government_types.findIndex(
    (type, i) =>
      type.kind === unit.kind &&
      (type.unit_type_codes === null ||
        (unit.unitTypeCode !== null && type.unit_type_codes.includes(unit.unitTypeCode))) &&
      (type.school_levels === null ||
        (unit.schoolLevel !== null && type.school_levels.includes(unit.schoolLevel))) &&
      (type.name_pattern === undefined ||
        patternMatches(type.name_pattern, unit.name, `government_types.${String(i)}.name_pattern`)),
  );
  return index === -1 ? { kind: 'none' } : { kind: 'government_type', index };
}

/** Why a classifier did not take a unit; null when it matched. */
export type ClassifierExclusion =
  | 'kind'
  | 'unit_type_code'
  | 'school_level'
  | 'function_name'
  | 'unit_key'
  | 'name_pattern'
  | 'pattern_error';

/** One government type or special-district block considered for a unit. */
export type ClassifierTrace = {
  readonly kind: 'government_type' | 'special_district';
  readonly index: number;
  readonly key: string;
  /** `government_types.<i>` or `special_districts.<i>`. */
  readonly path: string;
  readonly matched: boolean;
  readonly excludedBy: ClassifierExclusion | null;
  /** The pattern path that did not compile, for `pattern_error`. */
  readonly errorPath: string | null;
};

/**
 * Every classifier `matchUnit` could consider for a unit, beside the one it chooses. `chosen` is
 * exactly `matchUnit`'s answer, or null where `matchUnit` throws for a pattern that does not
 * compile (`errorPath` names it). `shadowed` lists the classifiers that also match but come after
 * the chosen one, so they never place this unit.
 */
export type UnitMatchTrace = {
  readonly chosen: UnitMatch | null;
  readonly errorPath: string | null;
  readonly considered: readonly ClassifierTrace[];
  readonly matchCount: number;
  readonly shadowed: readonly ClassifierTrace[];
};

/** The block's name test in `matchUnit`'s order: the first pattern that matches, else the first that does not compile. */
function blockNameTest(
  patterns: readonly string[],
  name: string,
  blockPath: string,
): { readonly matched: boolean; readonly errorPath: string | null } {
  if (patterns.length === 0) {
    return { matched: true, errorPath: null };
  }
  for (const [j, pattern] of patterns.entries()) {
    const re = compile(pattern);
    if (re === null) {
      return { matched: false, errorPath: `${blockPath}.classifier.name_patterns.${String(j)}` };
    }
    if (re.test(name)) {
      return { matched: true, errorPath: null };
    }
  }
  return { matched: false, errorPath: null };
}

/**
 * The match trace of one unit: each classifier of its family with the reason it was passed over.
 * Reads the template only; it never changes what `matchUnit` returns.
 */
export function traceUnitMatch(unit: ExpandUnit, template: StateTemplate): UnitMatchTrace {
  const considered: ClassifierTrace[] = [];
  if (unit.kind === 'special_district') {
    template.special_districts.forEach((block, i) => {
      const path = `special_districts.${String(i)}`;
      const base = { kind: 'special_district' as const, index: i, key: block.key, path };
      if (block.classifier.extra_unit_keys?.includes(unit.key) === true) {
        considered.push({ ...base, matched: true, excludedBy: null, errorPath: null });
        return;
      }
      if (
        unit.functionName === null ||
        !block.classifier.function_names.includes(unit.functionName)
      ) {
        considered.push({ ...base, matched: false, excludedBy: 'function_name', errorPath: null });
        return;
      }
      const unitKeys = block.classifier.unit_keys;
      if (unitKeys !== undefined && !unitKeys.includes(unit.key)) {
        considered.push({ ...base, matched: false, excludedBy: 'unit_key', errorPath: null });
        return;
      }
      const test = texasWaterBlock(unit, template, i)
        ? { matched: true, errorPath: null }
        : blockNameTest(block.classifier.name_patterns, unit.name, path);
      considered.push({
        ...base,
        matched: test.matched,
        excludedBy: test.matched
          ? null
          : test.errorPath === null
            ? 'name_pattern'
            : 'pattern_error',
        errorPath: test.errorPath,
      });
    });
  } else {
    template.government_types.forEach((type, i) => {
      const path = `government_types.${String(i)}`;
      let excludedBy: ClassifierExclusion | null = null;
      let errorPath: string | null = null;
      if (type.kind !== unit.kind) {
        excludedBy = 'kind';
      } else if (
        type.unit_type_codes !== null &&
        (unit.unitTypeCode === null || !type.unit_type_codes.includes(unit.unitTypeCode))
      ) {
        excludedBy = 'unit_type_code';
      } else if (
        type.school_levels !== null &&
        (unit.schoolLevel === null || !type.school_levels.includes(unit.schoolLevel))
      ) {
        excludedBy = 'school_level';
      } else if (type.name_pattern !== undefined) {
        const re = compile(type.name_pattern);
        if (re === null) {
          excludedBy = 'pattern_error';
          errorPath = `${path}.name_pattern`;
        } else if (!re.test(unit.name)) {
          excludedBy = 'name_pattern';
        }
      }
      considered.push({
        kind: 'government_type',
        index: i,
        key: type.key,
        path,
        matched: excludedBy === null,
        excludedBy,
        errorPath,
      });
    });
  }
  const firstStop = considered.findIndex(
    (item) => item.matched || item.excludedBy === 'pattern_error',
  );
  const stop = firstStop === -1 ? undefined : considered[firstStop];
  const matched = considered.filter((item) => item.matched);
  if (stop !== undefined && !stop.matched) {
    return {
      chosen: null,
      errorPath: stop.errorPath,
      considered,
      matchCount: matched.length,
      shadowed: matched,
    };
  }
  const chosen: UnitMatch =
    stop === undefined ? { kind: 'none' } : { kind: stop.kind, index: stop.index };
  return {
    chosen,
    errorPath: null,
    considered,
    matchCount: matched.length,
    shadowed: matched.filter((item) => item !== stop),
  };
}
