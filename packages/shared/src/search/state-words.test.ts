import { describe, expect, it } from 'vitest';
import { STATE_CODES } from '../constants/geo.ts';
import { common } from '../i18n/en/common.ts';
import { normalizeQuery } from './normalize.ts';
import { stateInQuery, stateOfPowers } from './state-words.ts';

describe('stateInQuery', () => {
  it.each([
    ['alder county sheriff north carolina', 'NC', 'alder county sheriff'],
    ['alder county sheriff nc', 'NC', 'alder county sheriff'],
    ['west virginia mayor of alder', 'WV', 'mayor of alder'],
    ['mayor of alder illinois usa', 'IL', 'mayor of alder usa'],
    ['mayor of alder il usa', 'IL', 'mayor of alder'],
    ['alder county judge tx 2026', 'TX', 'alder county judge'],
    ['mayor alder or 97000', 'OR', 'mayor alder'],
    ['alder district of columbia', 'DC', 'alder'],
    // The last name is the state; an earlier one may be a place's.
    ['washington county clerk oregon', 'OR', 'washington county clerk'],
  ])('%s names %s', (query, state, rest) => {
    expect(stateInQuery(query)).toMatchObject({ state, rest });
  });

  it.each([
    'mayor',
    'washington',
    'tx',
    'who is in charge',
    'judge or clerk',
    'la alder',
    'me too',
    // A word of English, not the code of a state.
    'affordable housing near me',
    'who can help me',
    'which district am i in',
    'voter id',
    'photo id',
  ])('%s names none', (query) => {
    expect(stateInQuery(query)).toBeNull();
  });

  it('knows every state by its code and by its name', () => {
    for (const code of STATE_CODES) {
      const name = (common.state as Readonly<Record<string, string>>)[code.toLowerCase()] ?? '';
      expect(stateInQuery(`mayor ${code.toLowerCase()}`)?.state).toBe(code);
      expect(stateInQuery(`mayor ${normalizeQuery(name) ?? ''}`)?.state).toBe(code);
    }
  });

  it('gives the name with the word before it and after it, as a place may be called', () => {
    const phrases = (query: string) => stateInQuery(query)?.phrases;
    expect(phrases('ohio county sheriff')).toEqual(['ohio county']);
    expect(phrases('mayor port washington')).toEqual(['port washington']);
    expect(phrases('mayor kansas city')).toEqual(['mayor kansas', 'kansas city']);
    expect(phrases('sheriff north carolina')).toEqual(['sheriff north carolina']);
    // Nobody calls a place by a code.
    expect(phrases('sheriff nc')).toEqual([]);
  });
});

describe('stateOfPowers', () => {
  it.each([
    ['school board ohio', 'OH', 'school board'],
    ['School taxes OH', 'OH', 'school taxes'],
    ['marijuana laws in Texas', 'TX', 'marijuana laws'],
    // A code that is also a word: beside a title, or in capitals.
    ['county clerk or', 'OR', 'county clerk'],
    ['school taxes IN', 'IN', 'school taxes'],
  ])('%s asks for the powers of %s', (raw, state, rest) => {
    expect(stateOfPowers(raw, normalizeQuery(raw) ?? '')).toMatchObject({ state, rest });
  });

  it.each([
    'voter ID',
    'school taxes in',
    'electric rates or',
    'SCHOOL TAXES IN',
    'housing near ME',
    'zoning',
  ])('%s asks for those of no state', (raw) => {
    expect(stateOfPowers(raw, normalizeQuery(raw) ?? '')).toBeNull();
  });
});
