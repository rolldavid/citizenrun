import { afterEach, describe, it, expect, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadPrecinctRollout } from '../lib/data-files.ts';
import * as source from '../sources/tx-precincts.ts';
import { texasLayer, texasIdentifier } from '../stages/base/tx-precincts.ts';
import { vtdCounty } from '../stages/expand/precincts.ts';
import { emptyRows, type Assembled } from './assemble.ts';
import { office, officeRef, district, geometry } from './testing/rows.ts';
import { checkTexasMap } from './tx-precincts.ts';
import { applyPrecinctRamp, isPrecinctOffice } from './merge.ts';

const key = 'precinct:TX:48001:10002';
const area = district(key, {
  name: source.texasTitle('0002'),
  jurisdiction_key: 'state:TX',
  level: 'special',
});
function fixture(): Assembled {
  const rows = emptyRows();
  rows.districts = [area];
  const refs = new Map<string, ReturnType<typeof officeRef>>();
  for (const party of ['democratic', 'republican'] as const) {
    for (let n = 1; n <= 507; n += 2) {
      const county = '48' + String(n).padStart(3, '0');
      const active = source.texasCounties.has(county);
      if (active && county !== '48001') continue;
      const unit = 'party:TX:' + county + ':' + party;
      for (const legacy of active ? [false, true] : [true]) {
        const slug = county + '-' + party + (legacy ? '-county' : '');
        const common = {
          jurisdiction_key: unit,
          district_key: legacy ? 'county_approx:' + unit : key,
          seats: 1,
          partisan: true,
          office_type_id: 'party-precinct-committee',
        };
        rows.offices.push(
          office(slug, { ...common, title: legacy ? 'Chair' : 'Chair, Precinct 0002' }),
        );
        refs.set(
          slug,
          officeRef(slug, {
            ...common,
            county_geoid: county,
            party,
            party_selection: 'primary_ballot',
            template_key: 'precinct-chair',
            template_seats: 1,
            ramp: active ? (legacy ? 'county' : 'precinct') : undefined,
          }),
        );
      }
    }
  }
  return {
    states: [{ state: 'TX', rows, facts: [], origins: new Map(), counts: {} }],
    officeRefs: refs,
    geometry: new Map([['TX', [geometry(key)]]]),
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
describe('Texas November 2026 general precincts', () => {
  it('requires both publisher identifiers, accepts alphanumeric codes, and rejects a changed archive', async () => {
    const valid = { CNTY: 1, PREC: '0002', PCTKEY: '10002' };
    expect(texasIdentifier(valid)).toEqual({ county: '48001', key, code: '0002' });
    expect(texasIdentifier({ CNTY: 397, PREC: '001A', PCTKEY: '397001A' })).toEqual({
      county: '48397',
      key: 'precinct:TX:48397:397001A',
      code: '001A',
    });
    expect(texasIdentifier({ CNTY: 461, PREC: '01-1', PCTKEY: '46101-1' })).toEqual({
      county: '48461',
      key: 'precinct:TX:48461:46101-1',
      code: '01-1',
    });
    expect(texasIdentifier({ CNTY: 439, PREC: '1001', PCTKEY: '4391001' })).toEqual({
      county: '48439',
      key: 'precinct:TX:48439:4391001',
      code: '1001',
    });
    expect(source.texasCounties.size).toBe(180);
    expect(vtdCounty(key)).toBe('48001');
    expect(vtdCounty('precinct:TX:48397:397001A')).toBe('48397');
    expect(vtdCounty('precinct:TX:48461:46101-1')).toBe('48461');
    for (const m of [
      { CNTY: 2 },
      { CNTY: '1' },
      { PREC: '2' },
      { PREC: '0000' },
      { PCTKEY: '0010002' },
      { PREC: '001a', PCTKEY: '1001a' },
      { PREC: 'ABCD', PCTKEY: '1ABCD' },
      { PREC: '-001', PCTKEY: '1-001' },
      { CNTY: 113, PCTKEY: '1130002' },
    ])
      expect(texasIdentifier({ ...valid, ...m })).toBeNull();
    expect(source.texasPrecinct('precinct:TX:48001:30002')).toBeNull();
    expect(source.completeTexas([area])).toBe(false);
    await expect(texasLayer(fileURLToPath(import.meta.url), [])).rejects.toThrow(/archive changed/);
  });
  it('holds S01 alone without admitting offices, then refuses any lost map', () => {
    const input = fixture();
    for (const s of input.states)
      s.rows.offices = s.rows.offices.filter((o) => !o.district_key.startsWith('precinct:'));
    expect(checkTexasMap(input, false)).toBe(false);
    expect(() => checkTexasMap(input, true)).toThrow(/Texas primary map/);
  });
  it('guards paired offices, fallbacks and retained counties across the cap', () => {
    vi.spyOn(source, 'completeTexas').mockImplementation((d) => d.length === 1);
    const prior = { offices: 0, states: new Set<string>() };
    expect(checkTexasMap(fixture(), false)).toBe(true);
    for (const limit of [0, 2]) {
      const out = applyPrecinctRamp(fixture(), ['TX'], prior, limit).assembled;
      const all = out.states[0]?.rows.offices ?? [];
      expect(all).toHaveLength(150);
      expect(all.filter((o) => isPrecinctOffice(o))).toHaveLength(limit);
      expect(all.filter((o) => o.jurisdiction_key.includes(':48113:'))).toHaveLength(2);
    }
    for (const slug of ['48001-democratic', '48001-republican-county', '48113-democratic-county']) {
      const input = fixture();
      for (const s of input.states) s.rows.offices = s.rows.offices.filter((o) => o.slug !== slug);
      expect(() => checkTexasMap(input, true)).toThrow(/Texas precinct chair/);
    }
    const input = fixture();
    expect(() => checkTexasMap({ ...input, geometry: new Map() }, true)).toThrow(
      /Texas primary map/,
    );
  });
  it('admits Texas from data/precinct-rollout.yaml when the 180-county map is verified', async () => {
    const order = (await loadPrecinctRollout()).map((row) => row.state);
    expect(order).toContain('TX');
    vi.spyOn(source, 'completeTexas').mockImplementation((d) => d.length === 1);
    const out = applyPrecinctRamp(fixture(), order, { offices: 0, states: new Set() }, 2);
    expect(out.ramp.admitted).toEqual(['TX']);
    expect(out.assembled.states[0]?.rows.offices.filter((o) => isPrecinctOffice(o))).toHaveLength(
      2,
    );
  });
});
