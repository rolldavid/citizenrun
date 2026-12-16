import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles, EmployerEntry } from '../../lib/data-files-categories.ts';
import { ORGANISATION_CODES, compilePattern, organisationRule, ruleCategory } from './rules.ts';

let committed: CategoryFiles;

beforeAll(async () => {
  committed = await loadCategoryFiles();
});

const BASIS = {
  url: 'https://www.example.org/about',
  quote: 'A fixture page that states the line of business',
  read_on: '2026-12-15',
};

/** The committed files with the fixture employer entries in place of the committed table. */
function withEmployers(employers: EmployerEntry[]): CategoryFiles {
  return { ...committed, employers: { employers } };
}

describe('ruleCategory', () => {
  it('RETIRED in the employer field gives st-retired', () => {
    expect(
      ruleCategory({ employer: 'Retired', occupation: 'Fixture Occupation 1' }, committed),
    ).toEqual({
      code: 'st-retired',
      ruleId: 'st-retired',
    });
    expect(ruleCategory({ employer: null, occupation: 'retired' }, committed)?.code).toBe(
      'st-retired',
    );
    expect(ruleCategory({ employer: 'Not employed', occupation: null }, committed)?.code).toBe(
      'st-not-employed',
    );
  });

  it('an exact employer beats a pattern', () => {
    const files = withEmployers([
      {
        key: 'emp:fixture-employer-1',
        spellings: ['FIXTURE EMPLOYER 1 HOSPITAL'],
        code: 'naics-52',
        basis: BASIS,
        parent: null,
        parent_basis: null,
      },
    ]);
    expect(
      ruleCategory({ employer: 'Fixture Employer 1 Hospital, Inc.', occupation: null }, files),
    ).toEqual({
      code: 'naics-52',
      ruleId: 'emp:fixture-employer-1',
    });
    expect(
      ruleCategory({ employer: 'Fixture Employer 2 Hospital', occupation: null }, files),
    ).toEqual({
      code: 'naics-622',
      ruleId: 'e-hospital',
    });
  });

  it("a child without a code takes its parent's", () => {
    const files = withEmployers([
      {
        key: 'emp:fixture-parent',
        spellings: ['FIXTURE EMPLOYER 1'],
        code: 'naics-524',
        basis: BASIS,
        parent: null,
        parent_basis: null,
      },
      {
        key: 'emp:fixture-child',
        spellings: ['FIXTURE EMPLOYER 2'],
        code: null,
        basis: null,
        parent: 'emp:fixture-parent',
        parent_basis: BASIS,
      },
    ]);
    expect(ruleCategory({ employer: 'Fixture Employer 2', occupation: null }, files)).toEqual({
      code: 'naics-524',
      ruleId: 'emp:fixture-child',
    });
  });

  it('a self-employed attorney is classified by occupation', () => {
    expect(ruleCategory({ employer: 'Self-Employed', occupation: 'Attorney' }, committed)).toEqual({
      code: 'naics-5411',
      ruleId: 'o-attorney',
    });
    expect(ruleCategory({ employer: null, occupation: 'Registered Nurse' }, committed)?.code).toBe(
      'naics-62',
    );
  });

  it('an informative employer that no rule names leaves the occupation unread', () => {
    expect(
      ruleCategory({ employer: 'Fixture Employer 3', occupation: 'Attorney' }, committed),
    ).toBeNull();
  });

  it('a pattern matches whole words only, in file order', () => {
    expect(
      ruleCategory({ employer: 'Fixture Employer 4 Law Offices', occupation: null }, committed)
        ?.code,
    ).toBe('naics-5411');
    expect(
      ruleCategory({ employer: 'Fixture Hospitality Group', occupation: null }, committed),
    ).toBeNull();
    // e-hospital comes before e-university in the file.
    expect(
      ruleCategory({ employer: 'Fixture University Hospital', occupation: null }, committed)?.code,
    ).toBe('naics-622');
    expect(ruleCategory({ employer: null, occupation: 'Software Engineer' }, committed)?.code).toBe(
      'naics-51',
    );
    expect(ruleCategory({ employer: null, occupation: 'Engineer' }, committed)?.code).toBe(
      'naics-54',
    );
  });

  it('nothing is decided from empty fields', () => {
    expect(ruleCategory({ employer: null, occupation: null }, committed)).toBeNull();
    expect(
      ruleCategory({ employer: 'Information Requested', occupation: '' }, committed),
    ).toBeNull();
  });

  it('every pattern runs within 5 ms on 10,000 characters', () => {
    const fill = (unit: string): string =>
      unit.repeat(Math.ceil(10_000 / unit.length)).slice(0, 10_000);
    const inputs = [fill('A'), fill('LAW '), fill('INSURANCE AGEN'), fill('SCHOOL '), fill('RN ')];
    const rules = [...committed.rules.employer_rules, ...committed.rules.occupation_rules];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      const re = compilePattern(rule.pattern);
      for (const input of inputs) {
        expect(input.length).toBe(10_000);
        // The fastest of five runs, so a busy machine does not fail a linear pattern.
        let best = Number.POSITIVE_INFINITY;
        for (let run = 0; run < 5; run += 1) {
          const started = performance.now();
          re.test(input);
          best = Math.min(best, performance.now() - started);
        }
        expect(best).toBeLessThan(5);
      }
    }
  });
});

describe('organisationRule', () => {
  const org = (over: Partial<Parameters<typeof organisationRule>[0]>) =>
    organisationRule({
      committeeType: null,
      designation: null,
      orgType: null,
      hasConnectedOrg: false,
      ...over,
    });

  it('filed type X gives ig-party and orgType L gives ig-labor', () => {
    expect(org({ committeeType: 'X' })?.code).toBe('ig-party');
    expect(org({ committeeType: 'Y', designation: 'U' })?.code).toBe('ig-party');
    expect(
      org({ committeeType: 'Q', designation: 'B', orgType: 'L', hasConnectedOrg: true })?.code,
    ).toBe('ig-labor');
    expect(org({ committeeType: 'Q', orgType: 'T', hasConnectedOrg: true })?.code).toBe(
      'ig-business-assoc',
    );
  });

  it('candidate, leadership and nonconnected committees follow their filed codes', () => {
    expect(org({ committeeType: 'H', designation: 'P' })?.code).toBe('ig-candidate');
    expect(org({ committeeType: 'N', designation: 'A' })?.code).toBe('ig-candidate');
    expect(org({ committeeType: 'Q', designation: 'D' })?.code).toBe('ig-leadership-pac');
    expect(org({ committeeType: 'O', designation: 'U' })?.code).toBe('ig-nonconnected');
    expect(org({ committeeType: 'W', designation: 'U' })?.code).toBe('ig-nonconnected');
  });

  it('a corporate SSF gets no filed-code category', () => {
    expect(
      org({ committeeType: 'Q', designation: 'B', orgType: 'C', hasConnectedOrg: true }),
    ).toBeNull();
    expect(
      org({ committeeType: 'Q', designation: 'U', orgType: 'M', hasConnectedOrg: true }),
    ).toBeNull();
    expect(org({ committeeType: 'Q', designation: 'J', hasConnectedOrg: true })).toBeNull();
    expect(org({})).toBeNull();
  });

  it('every code the filed codes decide is an interest group of the scheme', () => {
    const kinds = new Map(committed.scheme.categories.map((c) => [c.code, c.kind]));
    for (const code of ORGANISATION_CODES) {
      expect(kinds.get(code)).toBe('interest_group');
    }
  });
});

describe('the issue fence (R4)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const IMPORT =
    /(?:^|\n)\s*(?:import|export)\b[^;]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return entry.name.endsWith('.ts') ? [path] : [];
    });
  }

  it('no file under pipeline/money/categories imports records, rubric or issues', () => {
    const files = sourceFiles(here);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(IMPORT)) {
        const specifier = match[1] ?? match[2] ?? '';
        expect(specifier, file).not.toMatch(
          /(^|\/)records(\/|$)|rubric|issues|@citizenrun\/shared\/record/,
        );
      }
      if (!file.endsWith('.test.ts')) {
        expect(text, file).not.toMatch(/data\/rubric|issues\.yaml|ISSUE_IDS/);
      }
    }
  });
});
