import { describe, expect, it } from 'vitest';
import { nameMatch } from './person-name.ts';

describe('nameMatch', () => {
  it.each([
    ['Marla Quist', 'marla quist', 'whole'],
    ['Marla Quist', 'quist marla', 'whole'],
    ['Marla J. Quist', 'marla quist', 'words'],
    ['Marla Quist', 'quist', 'words'],
    ['Marla Quistman', 'marla quist', null],
    ['Joe Quist', 'marla quist', null],
    ["Ána O'Dell-Reyes", 'ana odell reyes', 'whole'],
    ['Ana Odell Reyes', "ána o'dell-reyes", 'whole'],
    ['Ana Odell', "'", null],
    ['', 'ana', null],
  ])('%s holds "%s": %s', (name, text, match) => {
    expect(nameMatch(name, text)).toBe(match);
  });
});
