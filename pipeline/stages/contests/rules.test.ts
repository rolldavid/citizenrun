import { readFileSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { DataFileError, parseYamlWith } from '../../lib/yaml.ts';
import {
  LocalContestRuleSchema,
  LocalContestRulesSchema,
  compileOfficePattern,
  loadLocalContestRules,
} from './rules.ts';
import type { LocalContestRule } from './rules.ts';

/** The repository's rules as the file holds them, read when the cases are collected. */
const FILE_RULES = parseYamlWith(
  readFileSync(join(dataDir(), 'local-contests.yaml'), 'utf8'),
  'data/local-contests.yaml',
  LocalContestRulesSchema,
);
const RULE_STATES = [
  ...new Set(FILE_RULES.filter((r) => r.source === 'medsl').map((r) => r.state)),
];

/** A valid fixture rule; each case changes one field. */
const RULE = {
  state: 'ZZ',
  source: 'medsl',
  office_pattern: '^CITY OF (?<unit>.+) COUNCIL$',
  office_type_id: 'city-council',
  unit_kind: 'city',
  unit_from: 'unit',
  strip_words: ['city'],
  district_from: 'district',
  title: 'Council',
} as const;

function issues(rule: Record<string, unknown>): string[] {
  const result = LocalContestRuleSchema.safeParse(rule);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

/** The problems loadLocalContestRules reports for a rules file written over a copy of the data folder. */
async function loadProblems(text: string): Promise<readonly string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'local-contests-'));
  try {
    await copyFile(join(dataDir(), 'office-types.yaml'), join(dir, 'office-types.yaml'));
    await writeFile(join(dir, 'local-contests.yaml'), text);
    await loadLocalContestRules(dir);
    return [];
  } catch (error) {
    if (error instanceof DataFileError) return error.problems;
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('data/local-contests.yaml', () => {
  it("the repository's rules parse", async () => {
    const rules = await loadLocalContestRules();
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(compileOfficePattern(rule.office_pattern)).not.toBeNull();
    }
  });

  it.each(RULE_STATES)('no rule of %s matches a STATE office string', async (state) => {
    const map = parseYamlWith(
      await readFile(join(dataDir(), 'medsl-office-map.yaml'), 'utf8'),
      'data/medsl-office-map.yaml',
      z.array(z.looseObject({ state: z.string(), office: z.string(), office_type_id: z.string() })),
    );
    const levels = new Map(
      parseYamlWith(
        await readFile(join(dataDir(), 'office-types.yaml'), 'utf8'),
        'data/office-types.yaml',
        z.array(z.looseObject({ id: z.string(), level: z.string() })),
      ).map((row) => [row.id, row.level] as const),
    );
    // Every state's federal and state office strings, not only the rule's own: a state's file may
    // carry any of them. A county or local string is mapped for its own state only (the results
    // stage reads the map by state), so a rule may not match its own state's and may match another's.
    const strings = [
      ...new Set(
        map
          .filter(
            (row) =>
              row.state === state ||
              ['federal', 'state'].includes(levels.get(row.office_type_id) ?? ''),
          )
          .map((row) => row.office),
      ),
    ];
    expect(strings).toContain('STATE HOUSE');
    const rules = FILE_RULES.filter((r) => r.state === state && r.source === 'medsl');
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      const pattern = compileOfficePattern(rule.office_pattern);
      for (const office of strings) {
        expect(pattern?.test(office), `${rule.office_pattern} ${office}`).toBe(false);
      }
    }
  });
});

describe('LocalContestRuleSchema', () => {
  it('accepts a rule naming its groups', () => {
    expect(issues(RULE)).toEqual([]);
    expect(issues({ ...RULE, unit_from: 'jurisdiction_name', district_from: 'none' })).toEqual([]);
    expect(issues({ ...RULE, unit_key: 'census:123456' })).toEqual([]);
  });

  it('an unanchored pattern is refused', () => {
    expect(issues({ ...RULE, office_pattern: 'CITY OF (?<unit>.+) COUNCIL$' })).toEqual([
      'office_pattern: not anchored with ^ and $',
    ]);
    expect(issues({ ...RULE, office_pattern: '^CITY OF (?<unit>.+) COUNCIL' })).toEqual([
      'office_pattern: not anchored with ^ and $',
    ]);
    // An escaped dollar sign is a literal, not an anchor.
    expect(issues({ ...RULE, office_pattern: '^CITY OF (?<unit>.+) COUNCIL\\$' })).toEqual([
      'office_pattern: not anchored with ^ and $',
    ]);
  });

  it('a pattern that does not compile is refused', () => {
    expect(issues({ ...RULE, office_pattern: '^CITY OF (?<unit>.+ COUNCIL$' })).toEqual([
      'office_pattern: does not compile',
    ]);
  });

  it('a unit_from group missing from the pattern is refused', () => {
    expect(issues({ ...RULE, unit_from: 'city' })).toEqual([
      'unit_from: names no group of the pattern',
    ]);
    expect(issues({ ...RULE, district_from: 'seat' })).toEqual([
      'district_from: names no group of the pattern',
    ]);
  });

  it('a county code places a county only', () => {
    expect(issues({ ...RULE, unit_from: 'county' })).toEqual([
      'unit_from: the county code names a county unit only',
    ]);
    expect(issues({ ...RULE, unit_from: 'county', unit_kind: 'county' })).toEqual([]);
  });

  it('a unit key is a Census unit', () => {
    expect(issues({ ...RULE, unit_key: 'state:ZZ' })).toHaveLength(1);
  });

  it('an unknown field is refused', () => {
    expect(issues({ ...RULE, magnitude: 3 })).toHaveLength(1);
  });

  it('match_title is true or false', () => {
    expect(issues({ ...RULE, match_title: true })).toEqual([]);
    expect(issues({ ...RULE, match_title: false })).toEqual([]);
    expect(issues({ ...RULE, match_title: 'yes' })).toHaveLength(1);
  });
});

describe('loadLocalContestRules', () => {
  const line = (rule: Partial<Record<keyof LocalContestRule, unknown>>): string =>
    `- ${JSON.stringify({ ...RULE, ...rule })}\n`;

  it('an unknown office type is refused', async () => {
    expect(await loadProblems(line({ office_type_id: 'fixture-board' }))).toEqual([
      'data/local-contests.yaml: [0].office_type_id: not an office type of data/office-types.yaml',
    ]);
  });

  it('a valid file loads', async () => {
    expect(await loadProblems(line({}))).toEqual([]);
  });

  it('a schema problem names the rule and its line', async () => {
    const problems = await loadProblems(
      `${line({})}${line({ office_pattern: '^CITY OF (?<unit>.+) COUNCIL' })}`,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^data\/local-contests\.yaml: \[1\]\.office_pattern \(line 2\)/);
  });
});
