import { describe, expect, it } from 'vitest';
import { STATE_CODES } from '../constants/geo.ts';
import { TURNOUT_TABLE } from './turnout.ts';
import { VOTES_MODEL_CODES, VOTES_MODEL_FEATURES } from './votes-model.ts';

describe('votes model constants', () => {
  it('the five inputs in order', () => {
    expect(VOTES_MODEL_FEATURES).toEqual([
      'office_type',
      'state',
      'turnout_class',
      'log10_electorate',
      'contested_last',
    ]);
  });

  it('office type codes are the office type ids in byte order', () => {
    const codes = VOTES_MODEL_CODES.office_type;
    expect(codes).toHaveLength(48);
    expect(codes).toEqual([...codes].sort());
    expect(new Set(codes).size).toBe(codes.length);
    for (const id of codes) {
      expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('state codes are the 56 codes in byte order', () => {
    const codes = VOTES_MODEL_CODES.state;
    expect(codes).toEqual([...STATE_CODES].sort());
    expect(codes).toHaveLength(56);
    expect(codes.indexOf('AK')).toBeLessThan(codes.indexOf('AL'));
    for (const code of ['DC', 'PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(codes).toContain(code);
    }
    // The constant itself keeps its own order.
    expect(STATE_CODES.indexOf('AL')).toBeLessThan(STATE_CODES.indexOf('AK'));
  });

  it('turnout classes in union order', () => {
    expect(VOTES_MODEL_CODES.turnout_class).toEqual(Object.keys(TURNOUT_TABLE));
    expect(VOTES_MODEL_CODES.turnout_class).toHaveLength(9);
  });
});
