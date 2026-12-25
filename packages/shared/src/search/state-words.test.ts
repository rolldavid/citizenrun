import { describe, expect, it } from 'vitest';
import { STATE_CODES } from '../constants/geo.ts';
import { common } from '../i18n/en/common.ts';
import { normalizeQuery } from './normalize.ts';
import { stateInQuery } from './state-words.ts';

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
    expect(stateInQuery(query)).toEqual({ state, rest });
  });

  it.each([
    'mayor',
    'washington',
    'tx',
    'who is in charge',
    'judge or clerk',
    'la alder',
    'me too',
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
});
