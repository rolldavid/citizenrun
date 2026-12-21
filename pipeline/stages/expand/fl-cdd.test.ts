import { BOfficeSchema, officeSlugBase } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { assignSlugs } from '../../lib/slug.ts';
import { flCddEvidence } from '../../sources/fl-cdd.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import { cddEligible, flCddPlan } from './fl-cdd.ts';
import { placeholderOffice, type UnitOffices } from './offices.ts';
import type { ExpandUnit } from './units.ts';

function placeholder(unit: ExpandUnit): UnitOffices {
  return {
    drafts: [placeholderOffice(unit)],
    fallbacks: [],
    staggerUnmapped: 0,
    outcome: 'placeholder',
  };
}
const units = flCddEvidence.map(([pid, stem]): ExpandUnit => ({
  key: 'census:' + pid,
  name: stem + ' Community Development District',
  kind: 'special_district',
  population: null,
  censusActive: true,
  timezone: null,
  unitTypeCode: null,
  functionName: null,
  schoolLevel: null,
  countyGeoid: '12086',
  placeGeoid: null,
  ownDistrictKey: 'county_approx:census:' + pid,
  exactViaKeys: ['tiger:county:12086'],
}));
const scope = { state: 'FL', stateFips: '12', today: '2026-12-21', units, knownRefs: [] };
const cleared = new Set(units.map((u) => placeholderOffice(u).identity));
const sample = (() => {
  const unit = units[0];
  if (!unit) throw Error('Missing reviewed community development district');
  return unit;
})();
const base = placeholder(sample);
describe('Miami-Dade numbered offices', () => {
  it('keeps every placeholder pending explicit preflight of the retired identity', () => {
    const project = flCddPlan(scope, new Set());
    for (const unit of units) {
      const original = placeholder(unit);
      expect(project(unit, original)).toBe(original);
    }
    expect(flCddPlan(scope, new Set([sample.key]))(sample, base)).toBe(base);
    const active = flCddPlan(scope);
    expect(units.filter((u) => active(u, placeholder(u)).outcome === 'offices')).toHaveLength(45);
    const one = flCddPlan(scope, new Set([base.drafts[0]?.identity ?? '']));
    expect(units.filter((u) => one(u, placeholder(u)).outcome === 'offices')).toEqual([sample]);
  });
  it('checks the exact partition of seats and the independent county receipt', () => {
    expect(flCddEvidence.every(cddEligible)).toBe(true);
    expect(new Set(flCddEvidence.map((r) => r[2])).size).toBe(45);
    for (const [a, b, c] of [
      ['12', '34', '34'],
      ['123', '34', '34'],
      ['123', '45', '35'],
      ['123', '45', ''],
      ['12', '335', '335'],
      ['12', '346', '346'],
    ] as const) {
      expect(
        cddEligible([
          '247407',
          'Aventura Isles',
          'aventura%20isles%20community%20development%20district.htm',
          a,
          b,
          c,
          1,
          1,
          3,
        ]),
      ).toBe(false);
    }
  });
  it('materializes full seat groups without drawing a ward or predicting a contest', () => {
    const project = flCddPlan(scope);
    const drafts = units.flatMap((unit) => project(unit, placeholder(unit)).drafts);
    const slugs = assignSlugs(
      new Map(),
      drafts.map((d) => ({
        identity: d.identity,
        base: officeSlugBase('FL', d.jurisdictionName, d.office.title),
      })),
    );
    expect(slugs.failures).toEqual([]);
    expect(slugs.assigned.size).toBe(225);
    let old = 0;
    for (const d of drafts) {
      const slug = slugs.assigned.get(d.identity);
      const o = BOfficeSchema.parse({ ...d.office, source_key: slug, slug, seats_up_next: null });
      const r = OfficeRefRowSchema.parse({ ...d.ref, slug });
      expect(o).toMatchObject({
        placeholder: false,
        seats: 1,
        body_size: 5,
        partisan: false,
        term_years: null,
        pay_annual_cents: null,
        filing_fee_cents: null,
      });
      expect(r).toMatchObject({
        schedule: null,
        track_set: null,
        identity: d.identity,
        district_key: o.district_key,
      });
      expect(o.district_key).toBe('county_approx:' + o.jurisdiction_key);
      const position = o.title.slice(-1);
      expect(o.field_meta['title']?.quote?.split(': Seats ')[1]).toContain(position);
      expect(o.field_meta['title']?.rule_citation).toContain('Qualified electors');
      expect(o.district_key).toBe(
        placeholderOffice(units.find((u) => u.key === o.jurisdiction_key) ?? sample).office
          .district_key,
      );
      if (o.field_meta['title']?.source_url?.includes('/2024/')) old++;
    }
    expect(old).toBe(109);
  });
  it('does not bypass existing records or rely on a matching name alone', () => {
    for (const change of [
      { state: 'GA' },
      { stateFips: '13' },
      { today: '2026-12-20' },
      { today: '2028-01-01' },
      { today: '2027' },
      { units: [sample, sample] },
      { units: [sample, { ...sample, key: 'census:999999' }] },
    ]) {
      expect(flCddPlan({ ...scope, ...change }, cleared)(sample, base)).toBe(base);
    }
    const known = { ...placeholderOffice(sample).ref, slug: 'existing' };
    expect(flCddPlan({ ...scope, knownRefs: [known] }, cleared)(sample, base)).toBe(base);
    for (const change of [
      { countyGeoid: '12099' },
      { censusActive: false },
      { name: sample.name + ' II' },
      { key: 'census:999999' },
      { ownDistrictKey: 'tiger:county:12086' },
    ]) {
      const unit = { ...sample, ...change },
        existing = placeholder(unit);
      expect(flCddPlan({ ...scope, units: [unit] }, cleared)(unit, existing)).toBe(existing);
    }
    const project = flCddPlan(scope);
    const live: UnitOffices = { ...base, outcome: 'offices' };
    expect(project(sample, live)).toBe(live);
    const duplicate = { ...base, drafts: [...base.drafts, ...base.drafts] };
    expect(project(sample, duplicate)).toBe(duplicate);
  });
});
