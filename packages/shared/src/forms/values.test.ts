import { describe, expect, it } from 'vitest';
import { codePointLength, normaliseOption } from './values.ts';

describe('normaliseOption', () => {
  it('folds case, width and outer spaces', () => {
    expect(normaliseOption('  ＤＥＭ ')).toBe('dem');
    expect(normaliseOption('Democratic')).toBe(normaliseOption('democratic'));
    expect(normaliseOption('dem ocratic')).not.toBe(normaliseOption('democratic'));
  });
});

describe('codePointLength', () => {
  it('counts code points, not code units', () => {
    expect(codePointLength('Nguyễn')).toBe(6);
    expect(codePointLength('😀')).toBe(1);
    expect('😀'.length).toBe(2);
    expect(codePointLength('')).toBe(0);
  });
});
