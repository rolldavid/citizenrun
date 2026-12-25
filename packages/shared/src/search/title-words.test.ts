import { describe, expect, it } from 'vitest';
import { isTitleText } from './title-words.ts';

describe('isTitleText', () => {
  it.each([
    'school board',
    'judge of probate',
    'county clerks',
    'mayor',
    'state senator district 4',
  ])('%s may be the title of an office', (text) => {
    expect(isTitleText(text)).toBe(true);
  });

  it.each(['marijuana laws', 'schools', 'flood control district', 'who is the sheriff', 'court'])(
    '%s is none',
    (text) => {
      expect(isTitleText(text)).toBe(false);
    },
  );
});
