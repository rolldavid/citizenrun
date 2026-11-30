import { describe, expect, it } from 'vitest';
import { pluralCategory } from './plural-category.ts';

describe('pluralCategory', () => {
  it('gives English its two categories', () => {
    expect(pluralCategory(1, 'en')).toBe('one');
    expect(pluralCategory(0, 'en')).toBe('other');
    expect(pluralCategory(2, 'en')).toBe('other');
    expect(pluralCategory(38, 'en')).toBe('other');
  });
});
