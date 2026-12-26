import { describe, expect, it } from 'vitest';
import { officeSectionOf, officeSectionPath } from './section-address.ts';

describe('the address of a section of an office page', () => {
  it('is the office with the section in its query, and reads back', () => {
    const path = officeSectionPath('county-treasurer-wren', 'results');
    expect(path).toBe('/office/county-treasurer-wren?section=results');
    const { searchParams } = new URL(path, 'https://app.example.test');
    expect(officeSectionOf(searchParams.get('section'))).toBe('results');
  });

  it('names no section for a word it does not know', () => {
    expect(officeSectionOf('money')).toBeNull();
    expect(officeSectionOf('')).toBeNull();
    expect(officeSectionOf(null)).toBeNull();
  });
});
