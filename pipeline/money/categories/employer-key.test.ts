import { beforeAll, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { employerKey, normaliseText, occupationKey } from './employer-key.ts';

let files: CategoryFiles;

beforeAll(async () => {
  files = await loadCategoryFiles();
});

describe('the employer key', () => {
  it('legal forms and THE are dropped', () => {
    expect(employerKey('The Fixture Employer 1 Co., Inc.', files)).toBe('FIXTURE EMPLOYER 1');
    expect(employerKey('FIXTURE EMPLOYER 2, L.L.C.', files)).toBe('FIXTURE EMPLOYER 2 L L C');
    expect(employerKey('Fixture Employer 3 LLC', files)).toBe('FIXTURE EMPLOYER 3');
    // A legal form or THE elsewhere in the name stays: only a leading THE and trailing forms go.
    expect(employerKey('PA Fixture Employer 4', files)).toBe('PA FIXTURE EMPLOYER 4');
    expect(employerKey('Fixture The Employer 5', files)).toBe('FIXTURE THE EMPLOYER 5');
    expect(employerKey('Inc.', files)).toBeNull();
  });

  it('INFORMATION REQUESTED is uninformative', () => {
    expect(employerKey('Information Requested', files)).toBeNull();
    expect(employerKey('information requested per best efforts', files)).toBeNull();
    expect(employerKey('Self-Employed', files)).toBeNull();
    expect(employerKey('N/A', files)).toBeNull();
    expect(employerKey('  ', files)).toBeNull();
    expect(employerKey(null, files)).toBeNull();
    expect(occupationKey('INFORMATION REQUESTED', files)).toBeNull();
    expect(occupationKey('Fixture Occupation 1', files)).toBe('FIXTURE OCCUPATION 1');
  });

  it('accents fold', () => {
    expect(normaliseText('Café Résumé Ñandú')).toBe('CAFE RESUME NANDU');
    expect(employerKey('Fixture Émployer 6', files)).toBe('FIXTURE EMPLOYER 6');
  });

  it('& reads AND', () => {
    expect(normaliseText('Fixture & Employer')).toBe('FIXTURE AND EMPLOYER');
    expect(normaliseText('A&B')).toBe('A AND B');
  });

  it('punctuation reads as a space and spaces collapse', () => {
    expect(normaliseText("  fixture--employer's   7/8 ")).toBe('FIXTURE EMPLOYER S 7 8');
  });
});
