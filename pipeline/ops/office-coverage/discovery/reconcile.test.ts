import { describe, expect, it } from 'vitest';
import type { StateTemplate } from '../../../templates/schema.ts';
import {
  AS_OF,
  ZZ,
  contestRow,
  expectedRow,
  fixtureTemplate,
  fixtureUnit,
} from './__fixtures__/zz-discovery.fixtures.ts';
import { reconcile } from './reconcile.ts';
import type { ReconcileInput, Reconciliation } from './reconcile.ts';
import type { ContestEvidence, ExpectedSeat, UnitLine } from './schema.ts';

const COUNTY = 'census:990001';
const CITY = 'census:990002';
const TOWNSHIP = 'census:990003';
const WATER = 'census:990007';

const county = fixtureUnit({ key: COUNTY, name: 'Fixture One County' });
const city = fixtureUnit({ key: CITY, kind: 'city', unitTypeCode: 2, name: 'Fixture City' });
const township = fixtureUnit({
  key: TOWNSHIP,
  kind: 'township',
  unitTypeCode: 3,
  name: 'Fixture Township',
});

async function run(
  fields: Partial<Omit<ReconcileInput, 'templates'>> & { templates?: Map<string, StateTemplate> },
): Promise<Reconciliation> {
  return reconcile({
    asOf: AS_OF,
    states: [ZZ],
    templates: fields.templates ?? new Map([[ZZ, await fixtureTemplate()]]),
    units: [],
    expected: [],
    contests: [],
    ...fields,
  });
}

/** The county's commission and sheriff as the legal authority lists them. */
function countySeats(commission: Partial<ExpectedSeat> = {}): ExpectedSeat[] {
  return [
    expectedRow({
      source_id: 'c-commission',
      unit_key: COUNTY,
      office_type: 'county-commission',
      seats: 5,
      ...commission,
    }),
    expectedRow({ source_id: 'c-sheriff', unit_key: COUNTY, office_type: 'sheriff', seats: 1 }),
  ];
}

const dispositionOf = (rec: Reconciliation, unit: string) =>
  rec.dispositions.find((row) => row.unit === unit)?.disposition;
const exceptionCodes = (rec: Reconciliation, unit?: string) =>
  rec.exceptions.filter((row) => unit === undefined || row.unit === unit).map((row) => row.code);

describe('reconcile', () => {
  it('an at-large pool of five matches one office of five seats, never five offices of one', async () => {
    const rec = await run({ units: [county], expected: countySeats() });
    expect(rec.dispositions).toEqual([
      expect.objectContaining({
        unit: COUNTY,
        disposition: 'matched',
        expectedSeats: 6,
        templateSeats: 6,
        ruleKey: 'county',
      }),
    ]);
    expect(rec.exceptions).toEqual([]);
    expect(rec.collisions).toEqual([]);
  });

  it('an at-large pool listed as districts, or with another count, is an exception for review', async () => {
    const districts = [1, 2, 3, 4, 5].map((n) =>
      expectedRow({
        source_id: `c-district-${String(n)}`,
        unit_key: COUNTY,
        office_type: 'county-commission',
        pool: `District ${String(n)}`,
        seats: 1,
      }),
    );
    const sheriff = countySeats()[1];
    const split = await run({
      units: [county],
      expected: [...districts, ...(sheriff ? [sheriff] : [])],
    });
    expect(split.exceptions).toEqual([
      expect.objectContaining({
        code: 'arrangement_mismatch',
        unit: COUNTY,
        field: 'seats',
        rule_key: 'county-commissioner',
        impact: 5,
        responsible: 'review',
        detail: 'county-commission:by_district:at_large',
      }),
    ]);
    const seven = await run({ units: [county], expected: countySeats({ seats: 7 }) });
    expect(seven.exceptions).toEqual([
      expect.objectContaining({
        code: 'seat_count_mismatch',
        rule_key: 'county-commissioner',
        impact: 2,
        detail: 'county-commission:7:5',
      }),
    ]);
    expect(dispositionOf(seven, COUNTY)).toBe('matched');
  });

  it('two lists that disagree on the count are a collision, kept apart from the exceptions', async () => {
    const rec = await run({
      units: [county],
      expected: [
        ...countySeats(),
        expectedRow({
          source_id: 'directory-1',
          list: 'administration',
          publisher: 'fixture-directory',
          unit_key: COUNTY,
          office_type: 'county-commission',
          seats: 7,
        }),
      ],
    });
    expect(rec.collisions).toEqual([
      {
        code: 'seat_count_disagreement',
        state: ZZ,
        unit: COUNTY,
        rule_key: 'county-commissioner',
        office_type: 'county-commission',
        sides: ['authority:5', 'administration:7'],
      },
    ]);
    expect(rec.exceptions).toEqual([]);
    expect(rec.dispositions[0]).toMatchObject({ publishers: 2, singleSource: false });
  });

  it('appointed positions agree with an appointed body and collide with an elected one', async () => {
    const appointed = expectedRow({
      source_id: 't-board',
      unit_key: TOWNSHIP,
      unit_kind: 'township',
      office_type: 'township-board',
      seats: 3,
      selection: 'appointed',
    });
    const agree = await run({ units: [township], expected: [appointed] });
    expect(dispositionOf(agree, TOWNSHIP)).toBe('not_elected');
    expect(agree.collisions).toEqual([]);
    expect(agree.exceptions).toEqual([]);

    const elected = await run({
      units: [township],
      expected: [{ ...appointed, selection: 'elected' }],
    });
    expect(dispositionOf(elected, TOWNSHIP)).toBe('not_elected');
    expect(elected.collisions).toEqual([
      expect.objectContaining({
        code: 'selection_conflict',
        unit: TOWNSHIP,
        rule_key: 'township',
        sides: ['template:not_elected', 'authority:elected'],
      }),
    ]);

    const commission = await run({
      units: [county],
      expected: countySeats({ selection: 'appointed' }),
    });
    expect(commission.collisions).toEqual([
      expect.objectContaining({
        code: 'selection_conflict',
        office_type: 'county-commission',
        sides: ['template:elected', 'authority:appointed'],
      }),
    ]);
  });

  it('a seat whose election was cancelled or left off the ballot keeps its seat', async () => {
    const contests: ContestEvidence[] = [
      contestRow({
        source_id: 'canvass-2025',
        unit_key: COUNTY,
        office_type: 'county-commission',
        status: 'cancelled_uncontested',
      }),
      contestRow({ source_id: 'canvass-2025-s', unit_key: COUNTY, office_type: 'sheriff' }),
    ];
    const rec = await run({ units: [county], expected: countySeats(), contests });
    expect(rec.dispositions[0]).toMatchObject({
      disposition: 'matched',
      absentFromBallot: ['county-commission'],
      templateSeats: 6,
    });
    expect(rec.exceptions).toEqual([]);
  });

  it('a contest no list expects and no template places is an unmatched contest', async () => {
    const rec = await run({
      units: [county],
      expected: countySeats(),
      contests: [
        contestRow({ source_id: 'canvass-c1', unit_key: COUNTY, office_type: 'coroner' }),
        contestRow({
          source_id: 'canvass-c2',
          unit_key: COUNTY,
          office_type: 'coroner',
          year: 2021,
        }),
        contestRow({ source_id: 'canvass-x', unit_key: null, office_type: 'coroner' }),
      ],
    });
    expect(rec.exceptions.map((row) => [row.code, row.unit, row.impact, row.responsible])).toEqual([
      ['unmatched_contest', COUNTY, 2, 'source_reader'],
      ['unresolved_identity', 'unresolved:fixture-canvass:canvass-x', 1, 'review'],
    ]);
  });

  it('a state with no template is a missing template, never a place without elections', async () => {
    const other = fixtureUnit({ key: 'census:980001', state: 'ZY' });
    const rec = await run({
      states: [ZZ, 'ZY', 'ZX'],
      units: [county, other],
      expected: [
        ...countySeats(),
        expectedRow({
          source_id: 'zy-commission',
          state: 'ZY',
          unit_key: 'census:980001',
          office_type: 'county-commission',
          seats: 3,
        }),
      ],
    });
    expect(dispositionOf(rec, 'census:980001')).toBe('missing_template');
    expect(rec.exceptions).toEqual([
      expect.objectContaining({
        code: 'missing_template',
        state: 'ZX',
        unit: null,
        impact: 0,
        responsible: 'template_authoring',
      }),
      expect.objectContaining({ code: 'missing_template', state: 'ZY', unit: null, impact: 1 }),
    ]);
    expect(rec.unmeasured).toEqual([
      { state: 'ZX', kind: '*', size_band: '*', reason: 'no_template_and_no_units', units: 0 },
    ]);
    expect(rec.traces.map((trace) => trace.unitKey)).toEqual([COUNTY]);
  });

  it('a statewide redirect places the seats statewide, with no placeholder and no exception', async () => {
    const template = await fixtureTemplate((t) => {
      const water = t.special_districts[1];
      if (water !== undefined) {
        water.elected = { ...water.elected, value: true };
        water.statewide_seats = ['governor'];
      }
    });
    const water = fixtureUnit({
      key: WATER,
      kind: 'special_district',
      unitTypeCode: null,
      functionName: '91 - Water supply utility',
      name: 'Fixture Water District',
    });
    const rec = await run({
      templates: new Map([[ZZ, template]]),
      units: [water],
      expected: [
        expectedRow({
          source_id: 'w-board',
          unit_key: WATER,
          unit_kind: 'special_district',
          seats: 5,
          electorate: 'restricted',
        }),
      ],
    });
    expect(rec.dispositions).toEqual([
      expect.objectContaining({
        unit: WATER,
        disposition: 'statewide_redirect',
        ruleKey: 'water-district',
      }),
    ]);
    expect(rec.exceptions.filter((row) => row.unit === WATER)).toEqual([]);
  });

  it('a district split moves the seats to its successors from its date, by vintage', async () => {
    const before = '2024-06-30';
    const on = '2024-07-01';
    const predecessor = fixtureUnit({ key: 'census:990020', name: 'Fixture Old County' });
    const east = fixtureUnit({ key: 'census:990021', name: 'Fixture East County' });
    const expected = [
      expectedRow({
        source_id: 'old-commission',
        unit_key: 'census:990020',
        office_type: 'county-commission',
        seats: 5,
        effective_to: before,
        change: { kind: 'split', on, successors: ['census:990021', 'census:990022'] },
      }),
      ...['census:990021', 'census:990022'].map((key) =>
        expectedRow({
          source_id: `${key}-commission`,
          unit_key: key,
          office_type: 'county-commission',
          seats: 5,
          effective_from: on,
        }),
      ),
    ];
    const after = await run({ units: [predecessor, east], expected });
    expect(after.dispositions.map((row) => [row.unit, row.disposition, row.successors])).toEqual([
      ['census:990020', 'split', ['census:990021', 'census:990022']],
      ['census:990021', 'matched', []],
      ['census:990022', 'no_unit', []],
    ]);
    expect(after.exceptions.map((row) => [row.code, row.unit, row.responsible])).toEqual([
      ['no_unit', 'census:990022', 'boundary'],
      ['office_unconfirmed', 'census:990021', 'review'],
      ['stale_unit', 'census:990020', 'boundary'],
      ['successor_missing', 'census:990022', 'boundary'],
    ]);

    const earlier = await run({ asOf: '2023-01-01', units: [predecessor, east], expected });
    expect(earlier.dispositions.map((row) => [row.unit, row.disposition])).toEqual([
      ['census:990020', 'matched'],
      ['census:990021', 'future'],
      ['census:990022', 'future'],
    ]);
  });

  it('a consolidated unit hands its seats to the consolidated government, counted once', async () => {
    const consolidated = fixtureUnit({ key: 'census:990031', name: 'Fixture Metro County' });
    const rec = await run({
      units: [consolidated],
      expected: [
        expectedRow({
          source_id: 'old-city',
          unit_key: 'census:990030',
          unit_kind: 'city',
          office_type: 'city-council',
          seats: 3,
          change: { kind: 'consolidated', on: '2020-01-01', successors: ['census:990031'] },
        }),
        expectedRow({
          source_id: 'metro-commission',
          unit_key: 'census:990031',
          office_type: 'county-commission',
          seats: 5,
        }),
      ],
    });
    expect(rec.dispositions.map((row) => [row.unit, row.disposition])).toEqual([
      ['census:990030', 'consolidated'],
      ['census:990031', 'matched'],
    ]);
    expect(exceptionCodes(rec)).toEqual(['office_unconfirmed']);
  });

  it('identity is never guessed: unresolved rows and a row crosswalked twice stay visible', async () => {
    const rec = await run({
      units: [county, city],
      expected: [
        expectedRow({ source_id: 'unknown-body', unit_name: 'Fixture Unnamed Board', seats: 3 }),
        expectedRow({ source_id: 'twice', unit_key: COUNTY, office_type: 'sheriff', seats: 1 }),
        expectedRow({
          source_id: 'twice',
          unit_key: CITY,
          unit_kind: 'city',
          office_type: 'city-council',
          seats: 3,
        }),
      ],
    });
    expect(dispositionOf(rec, 'unresolved:fixture-code:unknown-body')).toBe('unresolved');
    expect(rec.collisions).toEqual([
      expect.objectContaining({
        code: 'identity_collision',
        sides: [`fixture-code:twice:${COUNTY}`, `fixture-code:twice:${CITY}`],
      }),
    ]);
    expect(rec.dispositions.find((row) => row.unit === COUNTY)).toMatchObject({
      publishers: 1,
      singleSource: true,
    });
  });

  it('a mirror of one publisher in two lists is still one source', async () => {
    const rows = countySeats();
    const mirrored = rows.map((row) => ({
      ...row,
      list: 'practice' as const,
      source_id: `m-${row.source_id}`,
    }));
    const rec = await run({ units: [county], expected: [...rows, ...mirrored] });
    expect(rec.dispositions[0]).toMatchObject({
      lists: ['authority', 'practice'],
      publishers: 1,
      singleSource: true,
    });
  });

  it('every expected unit has a disposition, units no list names are unlisted, and empty strata are unmeasured', async () => {
    const small = fixtureUnit({
      key: 'census:990040',
      population: 400,
      name: 'Fixture Small County',
    });
    const unknown = fixtureUnit({
      key: 'census:990041',
      population: null,
      name: 'Fixture Quiet County',
    });
    const rec = await run({
      units: [county, city, township, small, unknown],
      expected: [
        ...countySeats(),
        expectedRow({ source_id: 'unknown-body', unit_name: 'Fixture Unnamed Board' }),
        expectedRow({ source_id: 'gone', unit_key: 'census:990050', effective_to: '2019-12-31' }),
      ],
    });
    const expectedUnits = new Set([
      COUNTY,
      'unresolved:fixture-code:unknown-body',
      'census:990050',
    ]);
    for (const unit of expectedUnits) {
      expect(rec.dispositions.some((row) => row.unit === unit)).toBe(true);
    }
    expect(dispositionOf(rec, 'census:990050')).toBe('historical');
    expect(
      rec.dispositions.filter((row) => row.disposition === 'unlisted').map((row) => row.unit),
    ).toEqual([CITY, TOWNSHIP, 'census:990040', 'census:990041']);
    expect(rec.unmeasured).toEqual([
      { state: ZZ, kind: 'city', size_band: '1k-10k', reason: 'no_evidence', units: 1 },
      { state: ZZ, kind: 'county', size_band: 'lt1k', reason: 'no_evidence', units: 1 },
      { state: ZZ, kind: 'county', size_band: 'unknown', reason: 'no_evidence', units: 1 },
      { state: ZZ, kind: 'township', size_band: '1k-10k', reason: 'no_evidence', units: 1 },
    ]);
  });

  it('template collisions and selectors no unit reaches come out of the reconciliation', async () => {
    const template = await fixtureTemplate((t) => {
      const county = t.government_types[0];
      if (county !== undefined) {
        t.government_types.push({ ...structuredClone(county), key: 'county-again' });
      }
    });
    const rec = await run({ templates: new Map([[ZZ, template]]), units: [county] });
    expect(rec.collisions).toEqual([
      expect.objectContaining({
        code: 'duplicate_selector',
        rule_key: 'county-again',
        sides: ['government_types.3', 'government_types.0'],
      }),
    ]);
    expect(rec.exceptions.map((row) => [row.code, row.rule_key])).toEqual([
      ['unused_selector', 'county-again'],
    ]);
  });

  it('a stage map names who takes each exception; inputs are left as they were', async () => {
    const units: UnitLine[] = [county];
    const expected = countySeats({ seats: 7 });
    const frozen = structuredClone({ units, expected });
    const rec = await run({
      units,
      expected,
      stageMap: { review: 'fixture-review-lane' },
    });
    expect(rec.exceptions.map((row) => [row.code, row.stage])).toEqual([
      ['seat_count_mismatch', 'fixture-review-lane'],
    ]);
    expect({ units, expected }).toEqual(frozen);
    const again = await run({ units, expected, stageMap: { review: 'fixture-review-lane' } });
    expect(again).toEqual(rec);
  });
});
