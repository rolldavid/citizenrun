import { describe, expect, it } from 'vitest';
import { STATE_CODES } from '@citizenrun/shared';
import {
  PIPELINE_STATES,
  PIPELINE_STATES_AND_TERRITORIES,
  PIPELINE_TERRITORIES,
  UnknownStateError,
  isTerritoryCode,
  stateByCode,
  stateByFips,
  stateOrTerritoryByCode,
  territoryByCode,
  territoryByFips,
} from './states.ts';

describe('the pipeline states', () => {
  it('has 51 rows ordered by FIPS', () => {
    expect(PIPELINE_STATES).toHaveLength(51);
    const fips = PIPELINE_STATES.map((row) => row.fips);
    expect(fips).toEqual([...fips].sort());
    expect(fips.every((code) => /^\d{2}$/.test(code))).toBe(true);
  });

  it('codes and FIPS are unique', () => {
    expect(new Set(PIPELINE_STATES.map((row) => row.code)).size).toBe(51);
    expect(new Set(PIPELINE_STATES.map((row) => row.fips)).size).toBe(51);
  });

  it('every code is a shared state code', () => {
    const known: ReadonlySet<string> = new Set(STATE_CODES);
    for (const row of PIPELINE_STATES) {
      expect(known.has(row.code)).toBe(true);
    }
  });

  it('holds no territory', () => {
    const codes = PIPELINE_STATES.map((row) => row.code);
    for (const territory of ['PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(codes).not.toContain(territory);
    }
  });

  it('looks states up', () => {
    expect(stateByFips('11')?.code).toBe('DC');
    expect(stateByFips('37')?.name).toBe('North Carolina');
    expect(stateByFips('72')).toBeNull();
    expect(stateByCode('WA').fips).toBe('53');
    expect(() => stateByCode('XX')).toThrow(UnknownStateError);
  });

  it('exposes the five U.S. territories separately without altering PIPELINE_STATES', () => {
    expect(PIPELINE_STATES).toHaveLength(51);
    expect(PIPELINE_TERRITORIES).toHaveLength(5);
    expect(PIPELINE_TERRITORIES.map((row) => row.code)).toEqual(['AS', 'GU', 'MP', 'PR', 'VI']);
    expect(PIPELINE_STATES_AND_TERRITORIES).toHaveLength(56);
    expect(territoryByCode('PR')).toEqual({ code: 'PR', fips: '72', name: 'Puerto Rico' });
    expect(territoryByCode('VI')?.fips).toBe('78');
    expect(territoryByFips('78')?.code).toBe('VI');
    expect(territoryByCode('WA')).toBeNull();
    expect(territoryByCode('CA')).toBeNull();
    expect(isTerritoryCode('GU')).toBe(true);
    expect(isTerritoryCode('DC')).toBe(false);
    expect(stateOrTerritoryByCode('PR').fips).toBe('72');
    expect(stateOrTerritoryByCode('WA').fips).toBe('53');
    expect(() => stateOrTerritoryByCode('XX')).toThrow(UnknownStateError);
  });
});
