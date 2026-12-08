import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseYamlWith } from '../lib/yaml.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import {
  COUNTY_UNION_OFFICE_TYPES,
  FAMILY_OFFICE_TYPES,
  FRAGMENT_KEYS,
  FRAGMENT_ORDER,
  NO_FAMILY_OFFICE_TYPES,
  SCHEDULE_PREFIX,
  STATEWIDE_ENTRY_OFFICE_TYPES_BY_STATE,
  TEMPLATE_FAMILIES,
  familyOfOfficeType,
} from './families.ts';
import { TEMPLATE_KEYS } from './fragments.ts';

async function officeTypeIds(): Promise<readonly string[]> {
  const text = await readFile(join(repoRoot(), 'data', 'office-types.yaml'), 'utf8');
  return parseYamlWith(
    text,
    'data/office-types.yaml',
    z.array(z.looseObject({ id: z.string() })),
  ).map((row) => row.id);
}

describe('template families', () => {
  it('every office type has one family or none', async () => {
    const ids = await officeTypeIds();
    expect(ids.length).toBeGreaterThan(40);
    for (const id of ids) {
      const families = TEMPLATE_FAMILIES.filter((family) =>
        FAMILY_OFFICE_TYPES[family].includes(id),
      );
      const none = NO_FAMILY_OFFICE_TYPES.includes(id) ? 1 : 0;
      expect(families.length + none, id).toBe(1);
    }
  });

  it('no office type is in two families', () => {
    const all = TEMPLATE_FAMILIES.flatMap((family) => FAMILY_OFFICE_TYPES[family]);
    expect(new Set(all).size).toBe(all.length);
    expect(all.some((id) => NO_FAMILY_OFFICE_TYPES.includes(id))).toBe(false);
  });

  it('names the family of an office type', () => {
    expect(familyOfOfficeType('sheriff')).toBe('counties');
    expect(familyOfOfficeType('pension-board')).toBe('statewide');
    expect(familyOfOfficeType('trial-judge')).toBe('courts');
    expect(familyOfOfficeType('coop-board')).toBe('special-districts');
    expect(familyOfOfficeType('us-house')).toBeNull();
  });

  it('elected superintendents and university regents are schools entries', async () => {
    const ids = await officeTypeIds();
    for (const id of ['school-superintendent', 'university-regent']) {
      expect(ids, id).toContain(id);
      expect(FAMILY_OFFICE_TYPES.schools, id).toContain(id);
      expect(familyOfOfficeType(id), id).toBe('schools');
    }
  });

  it('justices of the peace are courts entries', async () => {
    expect(await officeTypeIds()).toContain('justice-of-the-peace');
    expect(FAMILY_OFFICE_TYPES.courts).toContain('justice-of-the-peace');
    expect(familyOfOfficeType('justice-of-the-peace')).toBe('courts');
  });

  it('the courts give district attorneys and public defenders on county unions only', async () => {
    const ids = await officeTypeIds();
    expect(COUNTY_UNION_OFFICE_TYPES.courts).toEqual(['district-attorney', 'county-row-other']);
    for (const id of COUNTY_UNION_OFFICE_TYPES.courts ?? []) {
      expect(ids, id).toContain(id);
      // Each stays in its own family: the county-union table never moves a type.
      expect(familyOfOfficeType(id), id).toBe('counties');
      expect(FAMILY_OFFICE_TYPES.courts, id).not.toContain(id);
    }
  });

  it('the counties give their own county offices on county unions', async () => {
    const ids = await officeTypeIds();
    // Massachusetts' sheriffs, registers, clerks of courts and district attorneys (D-997 item 1).
    expect(COUNTY_UNION_OFFICE_TYPES.counties).toEqual([
      'sheriff',
      'district-attorney',
      'county-row-other',
    ]);
    for (const id of COUNTY_UNION_OFFICE_TYPES.counties ?? []) {
      expect(ids, id).toContain(id);
      expect(familyOfOfficeType(id), id).toBe('counties');
    }
    expect(FRAGMENT_KEYS.counties).toContain('statewide');
    // Only the two families have the table; the families stay disjoint.
    expect(Object.keys(COUNTY_UNION_OFFICE_TYPES).sort()).toEqual(['counties', 'courts']);
  });

  it("the District of Columbia's statewide family gives its Mayor", async () => {
    const ids = await officeTypeIds();
    expect(STATEWIDE_ENTRY_OFFICE_TYPES_BY_STATE).toEqual({ DC: ['mayor'] });
    for (const types of Object.values(STATEWIDE_ENTRY_OFFICE_TYPES_BY_STATE)) {
      for (const id of types) {
        expect(ids, id).toContain(id);
        // The type stays in its own family; only the state's statewide fragment may give it.
        expect(familyOfOfficeType(id), id).not.toBe('statewide');
      }
    }
  });

  it('every template key is carried by some fragment', () => {
    const carried = new Set([
      'schema_version',
      'state',
      ...FRAGMENT_ORDER.flatMap((id) => FRAGMENT_KEYS[id]),
    ]);
    expect([...TEMPLATE_KEYS].sort()).toEqual([...carried].sort());
  });

  it('object and scalar keys have exactly one carrier', () => {
    for (const key of [
      'name',
      'rules_module',
      'notes',
      'county_pay',
      'federal',
      'party_committee',
    ] as const) {
      expect(
        FRAGMENT_ORDER.filter((id) => FRAGMENT_KEYS[id].includes(key)),
        key,
      ).toHaveLength(1);
    }
  });

  it('keeps the family order and the id prefixes', () => {
    expect(FRAGMENT_ORDER).toEqual([
      'state',
      'statewide',
      'counties',
      'municipal',
      'schools',
      'special-districts',
      'courts',
      'party',
    ]);
    expect(SCHEDULE_PREFIX).toEqual({
      statewide: '',
      counties: 'county_',
      municipal: 'muni_',
      schools: 'school_',
      'special-districts': 'district_',
      courts: 'court_',
      party: 'party_',
    });
  });
});
