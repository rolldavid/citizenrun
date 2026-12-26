import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { emptyRows } from './assemble.ts';
import type { Assembled } from './assemble.ts';
import { district, geometry, office, officeRef } from './testing/rows.ts';
import { applyPrecinctRamp, isPrecinctOffice } from './merge.ts';
import * as source from '../sources/or-precincts.ts';
import { multnomahLayer, laneLayer, marionLayer } from '../stages/base/or-precincts.ts';
import { dissolvePrecincts } from '../stages/base/geometry.ts';
import { precinctInputOf } from '../stages/expand/expand-state.ts';
import { countyVtds } from '../stages/expand/precincts.ts';
import { multnomahQuota, oregonQuota } from '../stages/expand/or-precincts.ts';
import type { EntryTarget } from '../stages/expand/offices.ts';
import { PartyCommitteeSchema } from '../templates/schema.ts';
import { repoRoot } from '../stages/shared/repo.ts';

const { prefix } = source.MULTNOMAH;
const codes = source.multnomahCodes;
const prec = (code: string) =>
  district(prefix + code, {
    jurisdiction_key: 'state:OR',
    level: 'special',
    name: source.multnomahTitle(code),
  });
const previous = { offices: 0, states: new Set<string>() };
function county(published = true): Assembled {
  const rows = emptyRows();
  const refs = new Map<string, ReturnType<typeof officeRef>>();
  rows.districts = codes.map(prec);
  for (const party of ['democratic', 'republican']) {
    const unit = 'party:OR:41051:' + party;
    const add = (code: string | null) => {
      const slug = party + '-' + (code ?? 'county');
      const districtKey = code ? prefix + code : 'county_approx:' + unit;
      const count = code ? source.multnomahCount(code) : null;
      const common = { jurisdiction_key: unit, district_key: districtKey, seats: count ?? 1 };
      rows.offices.push(
        office(slug, {
          ...common,
          placeholder: count === null,
          office_type_id: 'party-precinct-committee',
        }),
      );
      refs.set(
        slug,
        officeRef(slug, {
          ...common,
          template_seats: count,
          ramp: published ? (code ? 'precinct' : 'county') : undefined,
        }),
      );
    };
    add(null);
    if (published) for (const code of codes) add(code);
  }
  return {
    states: [{ state: 'OR', rows, facts: [], origins: new Map(), counts: {} }],
    officeRefs: refs,
    geometry: new Map([['OR', codes.map((c) => geometry(prefix + c))]]),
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
describe('Oregon county precinct cutover', () => {
  it('dissolves repeated split names by precinct without discarding disconnected islands', async () => {
    const piece = (code: string, x: number) => ({
      type: 'Feature',
      properties: { Precinct: code, Split: 'A' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x, 0],
            [x + 1, 0],
            [x + 1, 1],
            [x, 1],
            [x, 0],
          ],
        ],
      },
    });
    const result = await dissolvePrecincts({
      type: 'FeatureCollection',
      features: [piece('2801', 0), piece('2801', 2), piece('2802', 4)],
    });
    expect(result.invalid).toEqual([]);
    expect(result.features).toHaveLength(2);
    expect(result.features.find((f) => f.geoid === '2801')?.coords).toHaveLength(2);
  });
  it('pins the exact county map and refuses an unreviewed version or changed geometry', async () => {
    await expect(multnomahLayer(Buffer.from('{}'), [])).rejects.toThrow(/requires review/);
    expect(source.completeMultnomah(codes.map(prec))).toBe(false);
    expect(() => applyPrecinctRamp(county(), ['OR'], previous)).toThrow(/geography/);
    const map = precinctInputOf(
      [prec('2801'), prec('9999')],
      [{ county_geoid: '41051', actual: 1, pseudo: 0 }],
    );
    expect(countyVtds('OR', '41051', map?.districts ?? [])).toEqual([prec('2801')]);
    expect(countyVtds('OR', '41053', map?.districts ?? [])).toHaveLength(0);
  });
  it('keeps the Lane map and ballot limits distinct from the same codes in other counties', async () => {
    const { LANE, laneCodes, laneCount } = source;
    expect(laneCodes).toHaveLength(66);
    expect(laneCodes.reduce((n, code) => n + (laneCount(code) ?? 0), 0)).toBe(1118);
    expect(laneCount('4900')).toBe(15);
    expect(laneCount('0701')).toBeNull();
    expect(source.laneCode(source.MULTNOMAH.prefix + '701')).toBeNull();
    expect(source.oregonPrecinct(LANE.prefix + '701')?.map.county).toBe('41039');
    expect(source.oregonPrecinct(LANE.prefix + '7010')).toBeNull();
    expect(source.completeOregonCounty('41039', laneCodes.map(prec))).toBe(false);
    await expect(laneLayer(Buffer.from('{}'), [])).rejects.toThrow(/requires review/);
  });
  it('withholds an unexpanded Marion map and refuses changed or lost geometry after admission', async () => {
    await expect(marionLayer(Buffer.from('{}'), [])).rejects.toThrow(
      /Marion precinct map requires review/,
    );
    vi.spyOn(source, 'completeMultnomah').mockImplementation((d) => d.length === 110);
    const input = county();
    const key = source.MARION.prefix + '310';
    input.states[0]?.rows.districts.push(
      district(key, {
        jurisdiction_key: 'state:OR',
        name: source.marionTitle('310'),
        level: 'special',
      }),
    );
    const admitted = { offices: 220, states: new Set(['OR']), oregonCounties: new Set(['41051']) };
    const kept = applyPrecinctRamp(input, ['OR'], admitted).assembled;
    expect(kept.states[0]?.rows.districts.some((d) => d.source_key === key)).toBe(false);
    expect(() =>
      applyPrecinctRamp(county(), ['OR'], {
        ...admitted,
        oregonCounties: new Set(['41051', '41047']),
      }),
    ).toThrow(/geography/);
  });
  it('keeps Lane behind the county fallback until S04 finishes and never drops a published county', () => {
    vi.spyOn(source, 'completeMultnomah').mockImplementation((d) => d.length === 110);
    const input = county();
    const laneKey = source.LANE.prefix + '701';
    input.states[0]?.rows.districts.push(
      district(laneKey, {
        jurisdiction_key: 'state:OR',
        name: source.laneTitle('701'),
        level: 'special',
      }),
    );
    const admitted = { offices: 220, states: new Set(['OR']), oregonCounties: new Set(['41051']) };
    const kept = applyPrecinctRamp(input, ['OR'], admitted).assembled;
    expect(kept.states[0]?.rows.districts.some((d) => d.source_key === laneKey)).toBe(false);
    const previousBoth = { ...admitted, oregonCounties: new Set(['41051', '41039']) };
    expect(() => applyPrecinctRamp(county(), ['OR'], previousBoth)).toThrow(/geography/);
  });
  it('does not drop the county form on a first S01-only build or revert after publication', () => {
    const before = county(false);
    const result = applyPrecinctRamp(before, ['OR'], previous).assembled;
    expect(result.geometry.get('OR')).toEqual([]);
    expect(result.states[0]?.rows.districts).toHaveLength(0);
    expect(result.states[0]?.rows.offices).toHaveLength(2);
    expect(() =>
      applyPrecinctRamp(before, ['OR'], { states: new Set(['OR']), offices: 220 }),
    ).toThrow();
  });
  it('checks both parties, every seat and all 110 lookup rows before applying the cap', () => {
    vi.spyOn(source, 'completeMultnomah').mockImplementation((d) => d.length === 110);
    const input = county();
    const held = applyPrecinctRamp(input, ['OR'], previous, 219).assembled;
    expect(held.geometry.get('OR')).toHaveLength(0);
    expect(held.states[0]?.rows.offices).toHaveLength(2);
    const kept = applyPrecinctRamp(input, ['OR'], previous, 220).assembled;
    expect(kept.geometry.get('OR')).toHaveLength(110);
    expect(kept.states[0]?.rows.offices.filter(isPrecinctOffice)).toHaveLength(220);
    expect(kept.states[0]?.rows.offices.filter((o) => o.placeholder)).toHaveLength(6);
    const missing = county();
    missing.states[0]?.rows.offices.pop();
    expect(() => applyPrecinctRamp(missing, ['OR'], previous)).toThrow(/Incomplete Oregon/);
    const changed = county();
    const one = changed.states[0]?.rows.offices.find(isPrecinctOffice);
    if (!one) throw Error('missing fixture');
    one.seats++;
    expect(() => applyPrecinctRamp(changed, ['OR'], previous)).toThrow(/Unexpected Oregon/);
    expect(() => applyPrecinctRamp({ ...input, geometry: new Map() }, ['OR'], previous)).toThrow(
      /geography/,
    );
  });
  it('applies the county calculation only to this primary, leaving three later precincts unresolved', () => {
    const template = parse(
      readFileSync(join(repoRoot(), 'data/templates/or/party.yaml'), 'utf8'),
    ) as { party_committee: unknown };
    const [raw] = PartyCommitteeSchema.parse(template.party_committee).offices;
    if (!raw) throw Error('missing entry');
    const entry = { ...raw, per_precinct: true as const };
    const target: EntryTarget = {
      jurisdictionKey: 'party:OR:41051:democratic',
      jurisdictionName: 'Multnomah County Democratic Party',
      jurisdictionKind: 'party',
      countyGeoid: '41051',
      placeGeoid: null,
      ownDistrictKey: prefix + '2801',
      population: null,
      exactViaKeys: [prefix + '2801'],
      statewide: false,
      party: {
        key: 'democratic',
        selection: 'primary_ballot',
        meta: {
          confidence: 'low',
          quote: null,
          checked_at: source.MULTNOMAH.checkedAt,
          source_url: null,
        },
      },
    };
    const marionTarget = {
      ...target,
      jurisdictionKey: 'party:OR:41047:democratic',
      jurisdictionName: 'Marion County Democratic Party',
      countyGeoid: '41047',
      ownDistrictKey: source.MARION.prefix + '310',
      exactViaKeys: [source.MARION.prefix + '310'],
    };
    const marionSeat = oregonQuota(entry, marionTarget)?.seats;
    expect(marionSeat?.seats).toBe(22);
    expect(marionSeat?.meta.source_url).toBe(source.MARION.allocation);
    expect(
      oregonQuota(entry, { ...marionTarget, ownDistrictKey: source.MARION.prefix + '716' }),
    ).toBeNull();
    expect(() => oregonQuota(entry, { ...marionTarget, countyGeoid: '41039' })).toThrow();
    const laneTarget = {
      ...target,
      jurisdictionKey: 'party:OR:41039:democratic',
      jurisdictionName: 'Lane County Democratic Party',
      countyGeoid: '41039',
      ownDistrictKey: source.LANE.prefix + '701',
      exactViaKeys: [source.LANE.prefix + '701'],
    };
    const seat = oregonQuota(entry, laneTarget)?.seats;
    expect(seat?.seats).toBe(8);
    expect(seat?.meta.source_url).toBe(source.LANE.allocation);
    expect(seat?.meta.quote).toBe('Precinct Committee Person - Democrat - 701 (DEM) (Vote for 8)');
    expect(() => oregonQuota(entry, { ...laneTarget, countyGeoid: '41051' })).toThrow();
    expect(() =>
      oregonQuota(entry, { ...laneTarget, jurisdictionKey: target.jurisdictionKey }),
    ).toThrow();
    expect(multnomahQuota(entry, target)?.seats.seats).toBe(34);
    expect(multnomahQuota(entry, { ...target, ownDistrictKey: prefix + '4106' })).toBeNull();
    expect(codes.reduce((n, c) => n + (source.multnomahCount(c) ?? 0), 0)).toBe(2316);
    expect(() => multnomahQuota(entry, { ...target, countyGeoid: '41053' })).toThrow();
    expect(() =>
      multnomahQuota({ ...entry, per_precinct: { name_pattern: 'Other' } }, target),
    ).toThrow();
  });
});
