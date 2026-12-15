import { describe, expect, it } from 'vitest';
import { groundedOutput } from '../../../__fixtures__/s04/zz-template-output.ts';
import { unitOffices } from '../../../stages/expand/offices.ts';
import type { OfficeContext } from '../../../stages/expand/offices.ts';
import type { ExpandUnit } from '../../../stages/expand/units.ts';
import type { OfficeEntry, StateTemplate } from '../../../templates/schema.ts';
import {
  ZZ,
  electedCounty,
  entryLike,
  fixtureTemplate,
  fixtureExpandUnit,
} from './__fixtures__/zz-discovery.fixtures.ts';
import { traceUnit } from './trace.ts';

function context(template: StateTemplate): OfficeContext {
  return {
    out: groundedOutput(template),
    rules: null,
    state: ZZ,
    today: '2026-12-01',
    now: new Date('2026-12-01T00:00:00.000Z'),
    relevanceDefaults: new Map(),
    newestRetrievedOn: null,
    districtKeys: new Set(),
    unionPopulations: new Map(),
  };
}

/** The trace's outcome and office count agree with the expansion's own for the unit. */
function expectSameAsExpansion(unit: ExpandUnit, template: StateTemplate): void {
  const trace = traceUnit(ZZ, unit, template);
  const made = unitOffices(unit, template, context(template));
  expect(trace.outcome).toBe(made.outcome);
  expect(trace.offices).toBe(made.drafts.length);
  const seats = made.drafts.reduce((sum, draft) => sum + draft.office.seats, 0);
  expect(trace.byOfficeType.reduce((sum, item) => sum + item.seats, 0)).toBe(seats);
  const types = [...new Set(made.drafts.map((draft) => draft.office.office_type_id))].sort();
  expect(trace.byOfficeType.map((item) => item.officeType)).toEqual(types);
}

function wards(labelPattern: string, count: number): OfficeEntry['seats'] {
  return {
    arrangement: 'by_district',
    count: null,
    district_count: {
      value: count,
      source_url: 'https://example.test/zz/code',
      quote: 'Fixture text.',
      citation: 'ZZ Fixture Code 2',
    },
    label_pattern: labelPattern,
  };
}

/** A county type with commissioner entries capped and floored by population. */
async function cappedTemplate(): Promise<StateTemplate> {
  return fixtureTemplate((t) => {
    t.government_types[0] = electedCounty(t, [
      entryLike(t, {
        key: 'commission-small',
        applies_to: { name_pattern: null, population_min: null, population_max: 9_999 },
      }),
      entryLike(t, {
        key: 'commission-large',
        applies_to: { name_pattern: null, population_min: 10_000, population_max: 400_000 },
      }),
      entryLike(t, {
        key: 'commission-named',
        office_type: 'county-executive',
        applies_to: { name_pattern: '^Fixture Home', population_min: null, population_max: null },
      }),
    ]);
  });
}

describe('traceUnit', () => {
  it('agrees with the expansion on every fixture unit', async () => {
    const plain = await fixtureTemplate();
    const capped = await cappedTemplate();
    const units: ExpandUnit[] = [
      fixtureExpandUnit({ key: 'census:990001' }),
      fixtureExpandUnit({
        key: 'census:990002',
        kind: 'city',
        unitTypeCode: 2,
        placeGeoid: '9900100',
      }),
      fixtureExpandUnit({ key: 'census:990003', kind: 'township', unitTypeCode: 3 }),
      fixtureExpandUnit({ key: 'census:990004', unitTypeCode: 9 }),
      fixtureExpandUnit({ key: 'census:990005', censusActive: false }),
      fixtureExpandUnit({
        key: 'census:990006',
        kind: 'special_district',
        unitTypeCode: null,
        functionName: '24 - Fire protection',
      }),
      fixtureExpandUnit({
        key: 'census:990007',
        kind: 'special_district',
        unitTypeCode: null,
        functionName: '91 - Water supply utility',
        name: 'Fixture Water District',
      }),
      fixtureExpandUnit({ key: 'census:990008', kind: 'school_district', unitTypeCode: null }),
    ];
    for (const unit of units) {
      expectSameAsExpansion(unit, plain);
    }
    for (const population of [null, 9_999, 10_000, 400_000, 400_001]) {
      expectSameAsExpansion(fixtureExpandUnit({ key: 'census:990010', population }), capped);
      expectSameAsExpansion(
        fixtureExpandUnit({ key: 'census:990011', population, name: 'Fixture Home County' }),
        capped,
      );
    }
  });

  it('an at-large pool is one office of all its seats; districts are one office each', async () => {
    const t = await fixtureTemplate();
    const county = traceUnit(ZZ, fixtureExpandUnit({ key: 'census:990001' }), t);
    expect(county.outcome).toBe('offices');
    const commission = county.byOfficeType.find((item) => item.officeType === 'county-commission');
    expect(commission).toMatchObject({
      offices: 1,
      seats: 5,
      seatsStated: true,
      bases: ['at_large'],
    });
    const city = traceUnit(
      ZZ,
      fixtureExpandUnit({ key: 'census:990002', kind: 'city', unitTypeCode: 2 }),
      t,
    );
    expect(city.byOfficeType).toEqual([
      {
        officeType: 'city-council',
        offices: 3,
        seats: 3,
        seatsStated: true,
        bases: ['by_district'],
        entries: ['city-council'],
      },
    ]);
  });

  it('an appointed body gives no office and carries its provision', async () => {
    const t = await fixtureTemplate();
    const trace = traceUnit(
      ZZ,
      fixtureExpandUnit({ key: 'census:990003', kind: 'township', unitTypeCode: 3 }),
      t,
    );
    expect(trace.outcome).toBe('not_elected');
    expect(trace.offices).toBe(0);
    expect(trace.owner).toMatchObject({
      key: 'township',
      elected: false,
      provision: 'ZZ Fixture Code 11',
    });
  });

  it('a statewide redirect gives no office and no placeholder', async () => {
    const t = await fixtureTemplate((tt) => {
      const water = tt.special_districts[1];
      if (water !== undefined) {
        water.elected = { ...water.elected, value: true };
        water.statewide_seats = ['governor'];
      }
    });
    const unit = fixtureExpandUnit({
      key: 'census:990007',
      kind: 'special_district',
      unitTypeCode: null,
      functionName: '91 - Water supply utility',
      name: 'Fixture Water District',
    });
    const trace = traceUnit(ZZ, unit, t);
    expect(trace.outcome).toBe('statewide_seats');
    expect(trace.owner?.statewideSeats).toEqual(['governor']);
    expectSameAsExpansion(unit, t);
  });

  it('population selectors are excluded below, at and above the cutoff, and when unknown', async () => {
    const t = await cappedTemplate();
    const reasons = (population: number | null) =>
      traceUnit(ZZ, fixtureExpandUnit({ key: 'census:990010', population }), t).selectors.map(
        (s) => [s.key, s.excludedBy],
      );
    expect(reasons(9_999)).toEqual([
      ['commission-small', null],
      ['commission-large', 'population_min'],
      ['commission-named', 'name_pattern'],
    ]);
    expect(reasons(10_000)).toEqual([
      ['commission-small', 'population_max'],
      ['commission-large', null],
      ['commission-named', 'name_pattern'],
    ]);
    expect(reasons(400_001)).toEqual([
      ['commission-small', 'population_max'],
      ['commission-large', 'population_max'],
      ['commission-named', 'name_pattern'],
    ]);
    expect(reasons(null)).toEqual([
      ['commission-small', 'population_unknown'],
      ['commission-large', 'population_unknown'],
      ['commission-named', 'name_pattern'],
    ]);
    const above = traceUnit(
      ZZ,
      fixtureExpandUnit({ key: 'census:990010', population: 400_001 }),
      t,
    );
    expect(above.outcome).toBe('placeholder');
  });

  it('two entries giving the same seats collide; a served placeholder entry does not', async () => {
    const t = await fixtureTemplate((tt) => {
      tt.government_types[0] = electedCounty(tt, [
        entryLike(tt, { key: 'commission-a' }),
        entryLike(tt, { key: 'commission-b' }),
        entryLike(tt, { key: 'commission-set-locally', placeholder: true }),
        entryLike(tt, { key: 'commission-chair', title: '{jurisdiction} Commission Chair' }),
        entryLike(tt, { key: 'commission-wards', seats: wards('Ward {n}', 3) }),
        entryLike(tt, { key: 'commission-wards-again', seats: wards('Ward {n}', 2) }),
        entryLike(tt, { key: 'commission-zones', seats: wards('Zone {letter}', 2) }),
      ]);
    });
    const unit = fixtureExpandUnit({ key: 'census:990001' });
    const trace = traceUnit(ZZ, unit, t);
    expect(trace.collisions).toEqual([
      {
        officeType: 'county-commission',
        basis: 'at_large',
        entries: ['commission-a', 'commission-b'],
      },
      {
        officeType: 'county-commission',
        basis: 'by_district',
        entries: ['commission-wards', 'commission-wards-again'],
      },
    ]);
    expect(trace.selectors.find((s) => s.key === 'commission-set-locally')?.servedBy).toBe(
      'commission-a',
    );
    expectSameAsExpansion(unit, t);
  });

  it('an entry pattern that does not compile is the trace outcome, never an exception', async () => {
    const t = await fixtureTemplate((tt) => {
      tt.government_types[0] = electedCounty(tt, [
        entryLike(tt, {
          applies_to: { name_pattern: '(unclosed', population_min: null, population_max: null },
        }),
      ]);
    });
    const trace = traceUnit(ZZ, fixtureExpandUnit({ key: 'census:990001' }), t);
    expect(trace.outcome).toBe('pattern_error');
    expect(trace.errorPath).toBe('government_types.0.offices.0.applies_to.name_pattern');
  });
});
