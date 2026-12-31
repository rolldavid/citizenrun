// Verifies that every name-pattern rule in a state's template matches at least one active
// jurisdiction of its state, catching stale or mismatched jurisdiction names before expansion.
import type { BDistrict, BJurisdiction } from '@citizenrun/shared';
import type { StateTemplate } from './schema.ts';

export type NameRuleUnit = Pick<BJurisdiction, 'kind' | 'name'> & {
  readonly source_key?: string;
  readonly census_active?: boolean | null;
};

export type NameRuleCountyDistrict = Pick<BDistrict, 'source_key' | 'name'>;

export type UnmatchedNameRule = {
  /** Schema path of the rule (e.g. `government_types.1.offices.0.applies_to.name_pattern`). */
  readonly path: string;
  /** The regular expression (or joined classifier patterns) that matched no unit of its scope. */
  readonly pattern: string;
  /** The jurisdiction kind (or `party`) the rule was tested against. */
  readonly scope: string;
};

export type NameRuleCheckResult = {
  /** Total name rules checked against the state's units. */
  readonly checked: number;
  /** Name rules that matched zero active units of their scope. */
  readonly unmatched: readonly UnmatchedNameRule[];
};

const COUNTY_PREFIX = 'tiger:county:';

function compile(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'iu');
  } catch {
    return null;
  }
}

function partyLabel(party: string): string {
  return party
    .split('_')
    .filter((word) => word !== '')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

/**
 * Checks every `name_pattern` / `name_patterns` rule of `template` against the state's active
 * stage 1 jurisdictions (and `tiger:county:` districts, when provided, for party committee rules).
 * Returns the count of rules checked and every rule that matched zero units of its scope.
 */
export function checkTemplateNameRules(
  template: StateTemplate,
  units: readonly NameRuleUnit[],
  countyDistricts: readonly NameRuleCountyDistrict[] = [],
): NameRuleCheckResult {
  const namesByKind = new Map<string, string[]>();
  for (const unit of units) {
    if (unit.census_active === false) {
      continue;
    }
    const list = namesByKind.get(unit.kind) ?? [];
    list.push(unit.name);
    namesByKind.set(unit.kind, list);
  }

  let checked = 0;
  const unmatched: UnmatchedNameRule[] = [];

  const testPattern = (
    path: string,
    pattern: string,
    scope: string,
    candidates: readonly string[],
  ): readonly string[] => {
    checked += 1;
    const re = compile(pattern);
    if (re === null) {
      unmatched.push({ path, pattern, scope });
      return [];
    }
    const matched = candidates.filter((name) => re.test(name));
    if (matched.length === 0) {
      unmatched.push({ path, pattern, scope });
    }
    return matched;
  };

  template.government_types.forEach((type, i) => {
    const kindUnits = namesByKind.get(type.kind) ?? [];
    const scopedUnits =
      type.name_pattern === undefined
        ? kindUnits
        : testPattern(
            `government_types.${String(i)}.name_pattern`,
            type.name_pattern,
            type.kind,
            kindUnits,
          );
    type.offices.forEach((entry, j) => {
      const pattern = entry.applies_to?.name_pattern ?? null;
      if (pattern !== null) {
        testPattern(
          `government_types.${String(i)}.offices.${String(j)}.applies_to.name_pattern`,
          pattern,
          type.kind,
          scopedUnits,
        );
      }
      const perPrecinct = entry.per_precinct;
      if (perPrecinct !== undefined && perPrecinct !== true) {
        testPattern(
          `government_types.${String(i)}.offices.${String(j)}.per_precinct.name_pattern`,
          perPrecinct.name_pattern,
          type.kind,
          scopedUnits,
        );
      }
    });
  });

  const specialUnits = namesByKind.get('special_district') ?? [];
  template.special_districts.forEach((block, i) => {
    const patterns = block.classifier.name_patterns;
    let blockUnits: readonly string[] = specialUnits;
    if (patterns.length > 0) {
      checked += 1;
      const compiled = patterns
        .map((pattern) => compile(pattern))
        .filter((re): re is RegExp => re !== null);
      const matched = specialUnits.filter((name) => compiled.some((re) => re.test(name)));
      if (matched.length === 0) {
        unmatched.push({
          path: `special_districts.${String(i)}.classifier.name_patterns`,
          pattern: patterns.join(' | '),
          scope: 'special_district',
        });
      }
      blockUnits = (block.classifier.extra_unit_keys?.length ?? 0) > 0 ? specialUnits : matched;
    }
    block.offices.forEach((entry, j) => {
      const pattern = entry.applies_to?.name_pattern ?? null;
      if (pattern !== null) {
        testPattern(
          `special_districts.${String(i)}.offices.${String(j)}.applies_to.name_pattern`,
          pattern,
          'special_district',
          blockUnits,
        );
      }
    });
  });

  const stateUnits = namesByKind.get('state') ?? [];
  template.statewide.forEach((entry, i) => {
    const pattern = entry.applies_to?.name_pattern ?? null;
    if (pattern !== null) {
      testPattern(`statewide.${String(i)}.applies_to.name_pattern`, pattern, 'state', stateUnits);
    }
  });

  const districtCounties = countyDistricts
    .filter((district) => district.source_key.startsWith(COUNTY_PREFIX))
    .map((district) => district.name);
  const countyNames =
    districtCounties.length > 0 ? districtCounties : (namesByKind.get('county') ?? []);
  const partyNames = countyNames.flatMap((county) =>
    template.party_committee.parties.map((party) => `${county} ${partyLabel(party)} Party`),
  );
  template.party_committee.offices.forEach((entry, j) => {
    const pattern = entry.applies_to?.name_pattern ?? null;
    if (pattern !== null) {
      testPattern(
        `party_committee.offices.${String(j)}.applies_to.name_pattern`,
        pattern,
        'party',
        partyNames,
      );
    }
    const perPrecinct = entry.per_precinct;
    if (perPrecinct !== undefined && perPrecinct !== true) {
      testPattern(
        `party_committee.offices.${String(j)}.per_precinct.name_pattern`,
        perPrecinct.name_pattern,
        'party',
        partyNames,
      );
    }
  });

  return { checked, unmatched };
}
