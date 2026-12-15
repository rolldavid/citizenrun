import { beforeAll, describe, expect, it } from 'vitest';
import {
  DonorCategoriesFileSchema,
  DonorCategoryRulesFileSchema,
  MAX_SUBSECTORS,
  NAICS_SECTORS,
  categoryFileProblems,
  loadCategoryFiles,
  naicsWithin,
} from './data-files-categories.ts';
import type { CategoryFiles, EmployerEntry } from './data-files-categories.ts';
import { loadSources } from './data-files.ts';
import type { SourceEntry } from './data-files.ts';

let committed: CategoryFiles;
let sources: readonly SourceEntry[];

beforeAll(async () => {
  committed = await loadCategoryFiles();
  sources = await loadSources();
});

/** A writable copy of the committed files. */
function copy(): {
  -readonly [K in keyof CategoryFiles]: CategoryFiles[K];
} {
  return structuredClone(committed);
}

const BASIS = {
  url: 'https://www.example.org/about',
  quote: 'A fixture page that states the line of business',
  read_on: '2026-12-15',
};

function employer(over: Partial<EmployerEntry> & Pick<EmployerEntry, 'key'>): EmployerEntry {
  return {
    spellings: ['FIXTURE EMPLOYER 1'],
    code: 'naics-52',
    basis: BASIS,
    parent: null,
    parent_basis: null,
    ...over,
  };
}

describe('the donor category files', () => {
  it('the committed files parse and agree with each other', () => {
    expect(categoryFileProblems(committed, sources)).toEqual([]);
    const codes = committed.scheme.categories.map((c) => c.code);
    for (const sector of NAICS_SECTORS) {
      expect(codes).toContain(`naics-${sector}`);
    }
    const subsectors = codes.filter(
      (code) => code.startsWith('naics-') && !NAICS_SECTORS.includes(code.slice(6)),
    );
    expect(subsectors.length).toBeLessThanOrEqual(MAX_SUBSECTORS);
    const sorts = committed.scheme.categories.map((c) => c.sort);
    expect(sorts.every((sort, i) => i === 0 || sort - (sorts[i - 1] ?? 0) === 10)).toBe(true);
    expect(committed.committees).toEqual({ reviewed_on: null, decisions: [] });
  });

  it('every committed name is its quoted title in sentence case', () => {
    for (const category of committed.scheme.categories.filter((c) => c.kind === 'industry')) {
      expect(category.name.toLowerCase()).toBe(category.basis.quote.toLowerCase());
      expect(category.name[0]).toBe(category.name[0]?.toUpperCase());
    }
  });

  it('an unknown code in a rule fails', () => {
    const files = copy();
    const rule = files.rules.employer_rules[0];
    if (rule === undefined) throw new Error('no employer rule');
    files.rules.employer_rules[0] = { ...rule, code: 'naics-99' };
    expect(categoryFileProblems(files, sources)).toContainEqual(
      expect.stringMatching(/employer_rules\.e-law\.code: not a code of the scheme/),
    );
  });

  it('a status code in a pattern rule fails', () => {
    const files = copy();
    const rule = files.rules.occupation_rules[0];
    if (rule === undefined) throw new Error('no occupation rule');
    files.rules.occupation_rules[0] = { ...rule, code: 'st-retired' };
    expect(categoryFileProblems(files, sources)).toContainEqual(
      expect.stringMatching(/a status is decided by status_rules only/),
    );
  });

  it('a rule basis outside its category fails', () => {
    const files = copy();
    const rule = files.rules.employer_rules[0];
    if (rule === undefined) throw new Error('no employer rule');
    if (!('naics' in rule.basis)) throw new Error('the first employer rule rests on NAICS');
    files.rules.employer_rules[0] = { ...rule, basis: { ...rule.basis, naics: '622110' } };
    expect(categoryFileProblems(files, sources)).toContainEqual(
      expect.stringMatching(/basis\.naics: not inside the rule's category/),
    );
  });

  it('a status code in committee decisions fails', () => {
    const files = copy();
    files.committees = {
      reviewed_on: '2026-12-15',
      decisions: [
        {
          entity: 'fec:C00000000',
          code: 'st-retired',
          basis: 'name',
          quote: 'FIXTURE COMMITTEE',
          decided_on: '2026-12-15',
        },
      ],
    };
    expect(categoryFileProblems(files, sources)).toContainEqual(
      expect.stringMatching(/a committee has no status category/),
    );
  });

  it('a parent cycle fails', () => {
    const files = copy();
    files.employers = {
      employers: [
        employer({
          key: 'emp:fixture-a',
          spellings: ['FIXTURE EMPLOYER 1'],
          parent: 'emp:fixture-b',
          parent_basis: BASIS,
        }),
        employer({
          key: 'emp:fixture-b',
          spellings: ['FIXTURE EMPLOYER 2'],
          parent: 'emp:fixture-a',
          parent_basis: BASIS,
        }),
        employer({
          key: 'emp:fixture-c',
          spellings: ['FIXTURE EMPLOYER 3'],
          parent: 'emp:fixture-c',
          parent_basis: BASIS,
        }),
      ],
    };
    const problems = categoryFileProblems(files, sources);
    expect(problems.filter((p) => p.includes('a parent cycle'))).toHaveLength(3);
  });

  it('a parent two levels up fails', () => {
    const files = copy();
    files.employers = {
      employers: [
        employer({ key: 'emp:fixture-a', spellings: ['FIXTURE EMPLOYER 1'] }),
        employer({
          key: 'emp:fixture-b',
          spellings: ['FIXTURE EMPLOYER 2'],
          parent: 'emp:fixture-a',
          parent_basis: BASIS,
        }),
        employer({
          key: 'emp:fixture-c',
          spellings: ['FIXTURE EMPLOYER 3'],
          code: null,
          basis: null,
          parent: 'emp:fixture-b',
          parent_basis: BASIS,
        }),
      ],
    };
    expect(categoryFileProblems(files, sources)).toContainEqual(
      expect.stringMatching(/emp:fixture-c\.parent: a parent has no parent of its own/),
    );
  });

  it('two keys sharing a spelling fail', () => {
    const files = copy();
    files.employers = {
      employers: [
        employer({ key: 'emp:fixture-a', spellings: ['FIXTURE EMPLOYER 1'] }),
        employer({ key: 'emp:fixture-b', spellings: ['FIXTURE EMPLOYER 2', 'FIXTURE EMPLOYER 1'] }),
      ],
    };
    expect(categoryFileProblems(files, sources)).toContainEqual(
      expect.stringMatching(/emp:fixture-b\.spellings\.1: a spelling of two keys/),
    );
  });

  it('a spelling that is not in employer-key form or that looks personal fails', () => {
    const files = copy();
    files.employers = {
      employers: [
        employer({ key: 'emp:fixture-a', spellings: ['FIXTURE EMPLOYER 1 INC'] }),
        employer({ key: 'emp:fixture-b', spellings: ['THE FIXTURE EMPLOYER 2'] }),
        employer({ key: 'emp:fixture-c', spellings: ['INFORMATION REQUESTED'] }),
        employer({ key: 'emp:fixture-d', spellings: ['FIXTURE EMPLOYER 4 919 555 0100'] }),
      ],
    };
    const problems = categoryFileProblems(files, sources);
    expect(problems.filter((p) => p.includes('not an employer key'))).toHaveLength(3);
    expect(problems).toContainEqual(expect.stringMatching(/emp:fixture-d.*personal-data/));
  });

  it('scheme versions must agree', () => {
    const files = copy();
    files.rules = { ...files.rules, scheme_version: '2027-01' };
    expect(categoryFileProblems(files, sources)).toContainEqual(
      expect.stringMatching(/scheme_version: not the scheme's version/),
    );
  });

  it('a missing sector, a code of the wrong kind and an unregistered source fail', () => {
    const files = copy();
    files.scheme = {
      ...files.scheme,
      categories: files.scheme.categories
        .filter((c) => c.code !== 'naics-92')
        .map((c) =>
          c.code === 'ig-labor'
            ? { ...c, kind: 'industry' as const, basis: { ...c.basis, source: 'no-such-source' } }
            : c,
        ),
    };
    const problems = categoryFileProblems(files, sources);
    expect(problems).toContainEqual(expect.stringMatching(/sector 92 is missing/));
    expect(problems).toContainEqual(expect.stringMatching(/ig-labor\.kind: not the kind/));
    expect(problems).toContainEqual(
      expect.stringMatching(/ig-labor\.basis\.source: not a data\/sources\.yaml id/),
    );
  });

  it('the schemas are strict and refuse a pattern with a regular-expression operator', () => {
    expect(DonorCategoriesFileSchema.safeParse({ ...committed.scheme, extra: true }).success).toBe(
      false,
    );
    const rules = structuredClone(committed.rules) as { employer_rules: { pattern: string }[] };
    const first = rules.employer_rules[0];
    if (first === undefined) throw new Error('no employer rule');
    first.pattern = '(A+)+B';
    expect(DonorCategoryRulesFileSchema.safeParse(rules).success).toBe(false);
  });

  it('a NAICS code lies inside a sector range or a code prefix', () => {
    expect(naicsWithin('336111', '31-33')).toBe(true);
    expect(naicsWithin('423110', '31-33')).toBe(false);
    expect(naicsWithin('541110', '5411')).toBe(true);
    expect(naicsWithin('541330', '5411')).toBe(false);
  });
});
