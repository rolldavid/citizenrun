import { describe, expect, it } from 'vitest';
import { beginsOfficeWord, isTitleText } from './title-words.ts';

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

describe('beginsOfficeWord', () => {
  const OFFICES = ['Clerk Veldane County', 'Council, Ward 1 Orquist town'];
  const SYNONYMS = new Map([['teacher', ['school', 'housing court']]]);

  it.each([
    'veldane c',
    'veldane cou',
    'veldane county sher',
    'veldane tow',
    'orquist mayor',
    // The name of a state.
    'veldane mich',
    'veldane kentuck',
    // A word of the synonyms, in either place.
    'veldane sch',
    'orquist hou',
    'orquist teac',
    // No office is found by a question word.
    'will cou',
  ])('"%s" asks for an office', (text) => {
    expect(beginsOfficeWord(text, OFFICES, SYNONYMS)).toBe(true);
  });

  it.each([
    'veldane cox',
    'veldane counts',
    'veldane michae',
    'marla mich',
    'marla cou',
    'veldane orquist cou',
    'cou',
    '',
  ])('"%s" does not', (text) => {
    expect(beginsOfficeWord(text, OFFICES, SYNONYMS)).toBe(false);
  });

  it('needs an office', () => {
    expect(beginsOfficeWord('will cou', [], SYNONYMS)).toBe(false);
  });
});
