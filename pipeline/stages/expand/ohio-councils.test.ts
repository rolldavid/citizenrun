import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { beforeAll, describe, expect, it } from 'vitest';
import { assignSlugs } from '../../lib/slug.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { deadlinesState } from '../deadlines/deadlines-state.ts';
import { repoRoot } from '../shared/repo.ts';
import { buildElections } from './elections.ts';
import { unitOffices } from './offices.ts';
import type { ExpandUnit } from './units.ts';

const state = 'OH';
const today = '2026-12-20';
const now = new Date('2026-12-20T12:00:00.000Z');
const context = { state, today, now, rules: rulesFor(state), newestRetrievedOn: null };
let current: StateTemplate;
let previous: StateTemplate;
beforeAll(async () => {
  const file = join(repoRoot(), 'data', 'templates', 'oh');
  current = StateTemplateSchema.parse(parseYaml(await readTemplateFile(file), file));
  previous = {
    ...current,
    government_types: current.government_types.map((group) => ({
      ...group,
      offices: group.offices.filter((e) => !/^(?:hilliard|reynoldsburg)-council-/.test(e.key)),
    })),
  };
});
function city(key: string, name: string, placeGeoid: string, population: number): ExpandUnit {
  const ownDistrictKey = 'tiger:place:' + placeGeoid;
  return {
    key,
    name,
    placeGeoid,
    ownDistrictKey,
    exactViaKeys: [ownDistrictKey],
    population,
    countyGeoid: '39049',
    unitTypeCode: 2,
    kind: 'city',
    timezone: 'America/New_York',
    censusActive: true,
    functionName: null,
    schoolLevel: null,
  };
}
const hilliard = city('census:209051', 'Hilliard city', '3935476', 30000);
const reynoldsburg = city('census:172406', 'Reynoldsburg city', '3966390', 42000);

function expand(unit: ExpandUnit, template: StateTemplate) {
  return unitOffices(unit, template, {
    ...context,
    out: { schema_version: 1, state, template, grounded: {}, checked_at: now.toISOString() },
    districtKeys: new Set(),
    relevanceDefaults: new Map(),
    unionPopulations: new Map(),
  }).drafts;
}

describe('Ohio charter council expansion', () => {
  it('keeps surviving identities, slugs and filing joins across the two reviewed cities', () => {
    const units = [hilliard, reynoldsburg];
    const before = units.flatMap((unit) => expand(unit, previous));
    const after = units.flatMap((unit) => expand(unit, current));
    const registry = new Map(before.map((r, i) => [r.identity, 'oh-original-' + String(i)]));
    const assigned = assignSlugs(
      registry,
      after.map((r) => ({ identity: r.identity, base: 'oh-fresh' })),
    );
    expect(before).toHaveLength(25);
    expect(after).toHaveLength(15);
    expect(assigned.registry).toEqual(registry);
    expect(assigned.assigned.size).toBe(after.length);
    expect(
      before
        .filter((r) => !assigned.assigned.has(r.identity))
        .map((r) => r.ref.template_key)
        .sort(),
    ).toEqual([
      ...Array<string>(6).fill('city-council-6-wards'),
      ...Array<string>(3).fill('city-council-7-wards'),
      'city-council-president',
    ]);
    const refs = after.map((r) => ({
      ...r.ref,
      slug: assigned.assigned.get(r.identity) ?? 'missing',
    }));
    const { elections, contestsBySlug } = buildElections({
      ...context,
      refs: refs.map((ref) => ({ ref, statewide: false })),
      heldCycles: new Map(),
    });
    const result = deadlinesState({ ...context, refs, elections, placeholders: new Set() });
    const councils = refs.filter((r) => r.template_key?.includes('council'));
    expect(councils).toHaveLength(7);
    for (const ref of councils) {
      expect(ref.term_years).toBe(4);
      expect(ref.partisan).toBe(true);
      expect(ref.slug).toBe(registry.get(ref.identity));
      const generals = contestsBySlug
        .get(ref.slug)
        ?.filter((c) => c.kind === 'general')
        .map((c) => [c.date, c.seatsUp]);
      if (ref.jurisdiction_key === hilliard.key) {
        expect(ref.seats).toBe(7);
        expect(generals).toEqual([
          ['2027-11-02', 3],
          ['2029-11-06', 4],
        ]);
      } else if (ref.template_key === 'reynoldsburg-council-at-large') {
        expect(generals).toEqual([['2029-11-06', 3]]);
      } else expect(generals).toEqual([['2027-11-02', 1]]);
    }
    const fees = result.tracks.filter((t) => t.fee_cents === 4500);
    expect(fees.filter((t) => t.track === 'party_primary')).toHaveLength(12);
    expect(fees.filter((t) => t.track === 'independent' && t.signatures === null)).toHaveLength(6);
    expect(result.facts.filter((f) => f.field === 'filing_fee_cents')).toHaveLength(6);
    expect(result.counts.rule_implausible).toBe(0);
  });
  it('requires the exact municipal and geographic identifiers and leaves other cities alone', () => {
    for (const unit of [
      { ...hilliard, key: 'census:999999' },
      { ...reynoldsburg, ownDistrictKey: hilliard.ownDistrictKey },
      { ...reynoldsburg, name: 'Another city' },
    ]) {
      expect(expand(unit, current)).toEqual(expand(unit, previous));
    }
  });

  it('expands all twelve corrected Ohio city council shapes with verified ward, at-large, and president counts', () => {
    const cases: readonly {
      readonly key: string;
      readonly name: string;
      readonly placeGeoid: string;
      readonly population: number;
      readonly wards: number;
      readonly atLarge: number;
      readonly hasPresident: boolean;
    }[] = [
      {
        key: 'census:194856',
        name: 'Ashtabula city',
        placeGeoid: '3902638',
        population: 17_775,
        wards: 5,
        atLarge: 2,
        hasPresident: false,
      },
      {
        key: 'census:132483',
        name: 'Brunswick city',
        placeGeoid: '3909680',
        population: 35_166,
        wards: 4,
        atLarge: 3,
        hasPresident: false,
      },
      {
        key: 'census:172600',
        name: 'Chillicothe city',
        placeGeoid: '3914184',
        population: 21_769,
        wards: 6,
        atLarge: 3,
        hasPresident: true,
      },
      {
        key: 'census:110765',
        name: 'Heath city',
        placeGeoid: '3934748',
        population: 10_822,
        wards: 3,
        atLarge: 4,
        hasPresident: false,
      },
      {
        key: 'census:132431',
        name: 'Lancaster city',
        placeGeoid: '3941720',
        population: 41_671,
        wards: 6,
        atLarge: 4,
        hasPresident: true,
      },
      {
        key: 'census:110801',
        name: 'Mansfield city',
        placeGeoid: '3947138',
        population: 47_593,
        wards: 6,
        atLarge: 2,
        hasPresident: true,
      },
      {
        key: 'census:132482',
        name: 'Medina city',
        placeGeoid: '3948790',
        population: 25_757,
        wards: 4,
        atLarge: 2,
        hasPresident: true,
      },
      {
        key: 'census:172535',
        name: 'Piqua city',
        placeGeoid: '3962848',
        population: 20_940,
        wards: 5,
        atLarge: 0,
        hasPresident: false,
      },
      {
        key: 'census:172605',
        name: 'Portsmouth city',
        placeGeoid: '3964304',
        population: 17_489,
        wards: 6,
        atLarge: 0,
        hasPresident: false,
      },
      {
        key: 'census:132467',
        name: 'Steubenville city',
        placeGeoid: '3974608',
        population: 18_029,
        wards: 6,
        atLarge: 1,
        hasPresident: false,
      },
      {
        key: 'census:205118',
        name: 'Urbana city',
        placeGeoid: '3979072',
        population: 11_211,
        wards: 4,
        atLarge: 2,
        hasPresident: true,
      },
      {
        key: 'census:132501',
        name: 'Zanesville city',
        placeGeoid: '3988084',
        population: 24_916,
        wards: 6,
        atLarge: 3,
        hasPresident: true,
      },
    ];

    for (const c of cases) {
      const drafts = expand(city(c.key, c.name, c.placeGeoid, c.population), current);
      const council = drafts.filter((d) => d.office.office_type_id === 'city-council');
      const wards = council.filter((d) => d.office.title.includes(', Ward '));
      const atLargeSeats = council
        .filter((d) => d.office.title.endsWith(', At Large'))
        .reduce((sum, d) => sum + d.office.seats, 0);
      const hasPresident = drafts.some((d) => d.office.title.endsWith(' President of Council'));
      expect(wards, `${c.name} wards`).toHaveLength(c.wards);
      expect(atLargeSeats, `${c.name} at-large`).toBe(c.atLarge);
      expect(hasPresident, `${c.name} president`).toBe(c.hasPresident);
    }
  });
});
