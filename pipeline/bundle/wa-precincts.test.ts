import { afterEach, describe, expect, it, vi } from 'vitest';
import * as source from '../sources/wa-precincts.ts';
import { washingtonIdentifier, washingtonLayer } from '../stages/base/wa-precincts.ts';
import { precinctInputOf } from '../stages/expand/expand-state.ts';
import { vtdCounty, vtdName20 } from '../stages/expand/precincts.ts';
import { emptyRows } from './assemble.ts';
import type { Assembled } from './assemble.ts';
import { district, geometry, office, officeRef } from './testing/rows.ts';
import { applyPrecinctRamp, isPrecinctOffice } from './merge.ts';
import { checkWashingtonMap } from './wa-precincts.ts';
import { fileURLToPath } from 'node:url';

const key = 'precinct:WA:53063:SP00003100';
const shape = district(key, {
  name: source.washingtonName('3100'),
  jurisdiction_key: 'state:WA',
  level: 'special',
});

function current(): Assembled {
  const rows = emptyRows();
  rows.districts = [shape];
  const refs = new Map<string, ReturnType<typeof officeRef>>();
  for (const party of ['democratic', 'republican']) {
    for (const county of [false, true]) {
      const unit = 'party:WA:53063:' + party;
      const slug = county ? party + '-county' : party;
      const common = {
        jurisdiction_key: unit,
        district_key: county ? 'county_approx:' + unit : key,
        seats: 1,
        partisan: true,
        office_type_id: 'party-precinct-committee',
      };
      rows.offices.push(office(slug, { ...common, title: 'Officer, Precinct 3100' }));
      refs.set(
        slug,
        officeRef(slug, {
          ...common,
          template_seats: 1,
          template_key: 'precinct-committee-officer',
          ramp: county ? 'county' : 'precinct',
        }),
      );
    }
  }
  return {
    states: [{ state: 'WA', rows, facts: [], origins: new Map(), counts: {} }],
    officeRefs: refs,
    geometry: new Map([['WA', [geometry(key)]]]),
    assets: [],
    electorContests: [],
    nationPeople: new Map(),
    givenNameAliases: [],
    powerPhrases: [],
    searchSynonyms: [],
    zipCentroids: [],
  };
}
afterEach(() => {
  vi.restoreAllMocks();
});
describe('Washington precincts', () => {
  it('requires county, state abbreviation and precinct number to agree', () => {
    const props = { County: '53063', St_Code: 'SP00003100', PrecinctNu: 3100, PrecinctNa: '3100' };
    expect(washingtonIdentifier(props)).toEqual({ county: '53063', key, label: '3100' });
    expect(washingtonIdentifier({ ...props, PrecinctNa: '  RIVER  EAST ' })?.label).toBe(
      'RIVER EAST',
    );
    for (const patch of [
      { County: '53061' },
      { County: '53062' },
      { St_Code: 'SP00003101' },
      { St_Code: 'PI00003100' },
      { PrecinctNu: 3100.1 },
      { PrecinctNa: ' ' },
    ]) {
      expect(washingtonIdentifier({ ...props, ...patch })).toBeNull();
    }
    for (const bad of [
      'tiger:vtd:53063003100',
      'precinct:WA:53063:SP3100',
      'precinct:WA:53063:SN00003100',
      'precinct:WA:53079:SP00003100',
      key + ':',
    ])
      expect(source.washingtonPrecinct(bad)).toBeNull();
    expect(vtdCounty(key)).toBe('53063');
    expect(vtdName20(shape.name)).toBe('3100');
    expect(
      precinctInputOf([shape], [{ county_geoid: '53063', actual: 1, pseudo: 0 }])?.districts,
    ).toEqual([shape]);
  });
  it('stops on archive drift or even a correct number of repeated districts', async () => {
    await expect(washingtonLayer(fileURLToPath(import.meta.url), [])).rejects.toThrow(
      'archive changed',
    );
    expect(source.completeWashington([shape])).toBe(false);
    expect(
      source.completeWashington(Array.from({ length: source.WA_MAP.count }, () => shape)),
    ).toBe(false);
    expect(() => {
      checkWashingtonMap(current(), false);
    }).toThrow('Incomplete');
  });
  it('accepts a legacy edition only before the statewide switch', () => {
    const a = current();
    const rows = a.states[0]?.rows;
    if (!rows) throw Error('fixture');
    rows.offices = [];
    rows.districts = [];
    const old = { ...a, geometry: new Map<string, never[]>() };
    expect(() => {
      checkWashingtonMap(old, false);
    }).not.toThrow();
    expect(() => {
      checkWashingtonMap(old, true);
    }).toThrow('Incomplete');
  });
  it('requires both parties, current geometry, one-member offices and one edition', () => {
    vi.spyOn(source, 'completeWashington').mockReturnValue(true);
    const a = current();
    const result = applyPrecinctRamp(a, ['WA'], { offices: 0, states: new Set<string>() }, 100);
    expect(result.assembled.states[0]?.rows.offices.filter(isPrecinctOffice)).toHaveLength(2);
    for (const id of [0, 1, 2, 3]) {
      const b = current();
      b.states[0]?.rows.offices.splice(id, 1);
      expect(() => {
        checkWashingtonMap(b, true);
      }).toThrow('Missing');
    }
    const c = current();
    const rows = c.states[0]?.rows;
    if (!rows) throw Error('fixture');
    const first = rows.offices[0];
    if (!first) throw Error('fixture');
    rows.offices[0] = { ...first, seats: 2 };
    expect(() => {
      checkWashingtonMap(c, true);
    }).toThrow('Unexpected');
    rows.offices[0] = first;
    rows.districts.push(district('tiger:vtd:53063003100'));
    expect(() => {
      checkWashingtonMap(c, true);
    }).toThrow('mixed');
    expect(() => {
      checkWashingtonMap(
        { ...a, geometry: new Map([['WA', [geometry(key, { lookup_wkb: null })]]]) },
        true,
      );
    }).toThrow('Mismatched');
  });
});
