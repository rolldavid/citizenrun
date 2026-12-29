// Verifies that every `census:<pid>|<templateKey>` key in state cycle-data tables names a real
// template entry key in that state's templates so typos (such as `city-law-director` vs
// `city-director-of-law`) can never silently drop election years.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  IL_MUNI_FIRST_YEAR,
  IL_VERIFIED_ELECTED_CLERK_TREASURER,
} from '@citizenrun/rules/states/il/cycle-data';
import {
  IN_COUNTY_OFFICER_FIRST_YEAR,
  IN_TRIAL_JUDGE_FIRST_YEAR,
} from '@citizenrun/rules/states/in/cycle-data';
import {
  OH_CITY_OFFICER_FIRST_YEAR,
  OH_COMMON_PLEAS_CYCLE_YEARS,
} from '@citizenrun/rules/states/oh/cycle-data';
import { PA_COUNTY_FIRST_YEAR, PA_MUNI_FIRST_YEAR } from '@citizenrun/rules/states/pa/cycle-data';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../lib/yaml.ts';
import { repoRoot } from '../stages/shared/repo.ts';

function templateKeysOf(stateCode: string): ReadonlySet<string> {
  const dir = join(repoRoot(), 'data', 'templates');
  const folder = join(dir, stateCode);
  const files = statSync(folder, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(folder)
        .filter((f) => f.endsWith('.yaml'))
        .map((f) => join(folder, f))
    : [join(dir, `${stateCode}.yaml`)];

  const keys = new Set<string>();
  for (const file of files) {
    const doc = parseYaml(readFileSync(file, 'utf8'), file) as Record<string, unknown>;
    const collect = (list: unknown) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (
          typeof item === 'object' &&
          item !== null &&
          typeof (item as { key?: unknown }).key === 'string'
        ) {
          keys.add((item as { key: string }).key);
        }
      }
    };
    collect(doc['statewide']);
    for (const group of (doc['government_types'] as
      readonly Record<string, unknown>[] | undefined) ?? []) {
      collect(group['offices']);
    }
    for (const block of (doc['special_districts'] as
      readonly Record<string, unknown>[] | undefined) ?? []) {
      collect(block['offices']);
    }
    const party = doc['party_committee'] as Record<string, unknown> | undefined;
    collect(party?.['offices']);
  }
  return keys;
}

describe('state cycle-data template keys', () => {
  const tables: readonly {
    readonly state: string;
    readonly name: string;
    readonly keys: Iterable<string>;
  }[] = [
    { state: 'oh', name: 'OH_CITY_OFFICER_FIRST_YEAR', keys: OH_CITY_OFFICER_FIRST_YEAR.keys() },
    { state: 'oh', name: 'OH_COMMON_PLEAS_CYCLE_YEARS', keys: OH_COMMON_PLEAS_CYCLE_YEARS.keys() },
    { state: 'il', name: 'IL_MUNI_FIRST_YEAR', keys: IL_MUNI_FIRST_YEAR.keys() },
    {
      state: 'il',
      name: 'IL_VERIFIED_ELECTED_CLERK_TREASURER',
      keys: IL_VERIFIED_ELECTED_CLERK_TREASURER,
    },
    {
      state: 'in',
      name: 'IN_COUNTY_OFFICER_FIRST_YEAR',
      keys: IN_COUNTY_OFFICER_FIRST_YEAR.keys(),
    },
    { state: 'in', name: 'IN_TRIAL_JUDGE_FIRST_YEAR', keys: IN_TRIAL_JUDGE_FIRST_YEAR.keys() },
    { state: 'pa', name: 'PA_MUNI_FIRST_YEAR', keys: PA_MUNI_FIRST_YEAR.keys() },
    { state: 'pa', name: 'PA_COUNTY_FIRST_YEAR', keys: PA_COUNTY_FIRST_YEAR.keys() },
  ];

  for (const table of tables) {
    it(`${table.name} uses only template keys defined in ${table.state.toUpperCase()}`, () => {
      const valid = templateKeysOf(table.state);
      const invalid: string[] = [];
      for (const mapKey of table.keys) {
        const sep = mapKey.indexOf('|');
        if (sep === -1) continue;
        const templateKey = mapKey.slice(sep + 1);
        if (!valid.has(templateKey)) {
          invalid.push(mapKey);
        }
      }
      expect(invalid).toEqual([]);
    });
  }
});
