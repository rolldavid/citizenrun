import { BOfficeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import { personalDataCheck } from './checks.ts';
import { soundAcceptedRows } from './fallback.ts';
import {
  ROW_HOLD_MAX_COUNT,
  ROW_HOLD_MAX_RATIO,
  exceedsRowHoldThreshold,
  filterValidBundleRows,
  holdInvalidStateRows,
  settleDropped,
  settleScopes,
  withoutOffices,
} from './row-hold.ts';
import {
  alias,
  district,
  election,
  holder,
  jurisdiction,
  office,
  payYear,
  person,
  proof,
  power,
  track,
} from './testing/rows.ts';

function rowsWith(extra: Partial<AssembledRows>): AssembledRows {
  return { ...emptyRows(), ...extra };
}

describe('row-level holdback', () => {
  it('restores the valid pre-merge row when a merged office violates its schema', () => {
    const pre = office('zz-board', {
      placeholder: false,
      seats: 1,
      seats_known: false,
    });
    const broken = { ...pre, seats: 3 };
    const result = holdInvalidStateRows(
      'ZZ',
      rowsWith({ offices: [broken, office('zz-other')] }),
      rowsWith({ offices: [pre, office('zz-other')] }),
    );
    expect(result.exceededFiles).toEqual([]);
    expect(result.heldRows).toHaveLength(1);
    expect(result.heldRows[0]).toMatchObject({
      file: 'offices',
      state: 'ZZ',
      source_key: 'zz-board',
    });
    expect(result.rows.offices).toHaveLength(2);
    expect(result.rows.offices.find((o) => o.source_key === 'zz-board')?.seats).toBe(1);
    expect(BOfficeSchema.safeParse(result.rows.offices[0]).success).toBe(true);
  });

  it('omits an unrecoverable invalid office and cascades its dependent elections and tracks', () => {
    const broken = { ...office('zz-broken'), seats: 0 };
    const good = office('zz-good');
    const badElection = election('zz-broken', '2026-11-03');
    const goodElection = election('zz-good', '2026-11-03');
    const badTrack = track(badElection.source_key);
    const goodTrack = track(goodElection.source_key);
    const input = rowsWith({
      jurisdictions: [jurisdiction('census:990001')],
      offices: [broken, good],
      elections: [badElection, goodElection],
      filing_tracks: [badTrack, goodTrack],
    });
    const result = holdInvalidStateRows('ZZ', input, input);
    expect(result.exceededFiles).toEqual([]);
    expect(result.heldRows).toHaveLength(1);
    expect(result.rows.offices.map((o) => o.source_key)).toEqual(['zz-good']);
    expect(result.rows.elections.map((e) => e.source_key)).toEqual([goodElection.source_key]);
    expect(result.rows.filing_tracks.map((t) => t.source_key)).toEqual([goodTrack.source_key]);
  });

  it('flags exceededFiles only when held rows exceed both 20 rows and 0.5%', () => {
    expect(ROW_HOLD_MAX_COUNT).toBe(20);
    expect(ROW_HOLD_MAX_RATIO).toBe(0.005);
    expect(exceedsRowHoldThreshold(20, 100)).toBe(false);
    expect(exceedsRowHoldThreshold(21, 5000)).toBe(false);
    expect(exceedsRowHoldThreshold(21, 4000)).toBe(true);

    const badOffices = Array.from({ length: 21 }, (_, i) => ({
      ...office(`zz-bad-${String(i)}`),
      seats: 0,
    }));
    const goodOffices = Array.from({ length: 100 }, (_, i) => office(`zz-good-${String(i)}`));
    const input = rowsWith({ offices: [...badOffices, ...goodOffices] });
    const result = holdInvalidStateRows('ZZ', input, input);
    expect(result.heldRows).toHaveLength(21);
    expect(result.exceededFiles).toEqual(['offices']);
  });

  it('leaves out a person whose name holds an address, with the holder, alias and memberships', () => {
    const [bad, good] = ['fixture:bad', 'fixture:good'];
    const committee = {
      source_key: 'fixture-committee',
      state: 'ZZ',
      chamber: 'upper' as const,
      name: 'Fixture Committee',
      parent_key: null,
      website: null,
      source_url: null,
    };
    const member = (key: string) => ({
      source_key: `${committee.source_key}|${key}`,
      committee_key: committee.source_key,
      person_key: key,
      role: 'Member',
    });
    const input = rowsWith({
      offices: [office('zz-board')],
      people: [person(bad, { name: 'Fixture 123 Main Street' }), person(good)],
      person_aliases: [alias(bad, 'Fixture Alias'), alias(good, 'Fixture Alias')],
      officeholders: [holder('zz-board', bad), holder('zz-board', good)],
      legislative_committees: [committee],
      committee_memberships: [member(bad), member(good)],
    });
    const { rows, heldRows, cuts } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.people.map((row) => row.source_key)).toEqual([good]);
    expect(rows.person_aliases.map((row) => row.person_key)).toEqual([good]);
    expect(rows.officeholders.map((row) => row.person_key)).toEqual([good]);
    expect(rows.committee_memberships?.map((row) => row.person_key)).toEqual([good]);
    expect(heldRows).toEqual([
      { file: 'people', state: 'ZZ', source_key: bad, rule: 'personal_data' },
    ]);
    expect(Object.fromEntries(cuts)).toEqual({ 'people row with personal data': 1 });
  });

  it('follows a row whose own key looks personal, and names no such key', () => {
    const slug = 'zz-919-555-0100';
    const held = election(slug, '2026-11-03');
    const input = rowsWith({
      offices: [{ ...office(slug), seats: 0 }],
      elections: [held],
      filing_tracks: [track(held.source_key)],
    });
    const { rows, heldRows } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.offices).toEqual([]);
    expect(rows.elections).toEqual([]);
    expect(rows.filing_tracks).toEqual([]);
    expect(JSON.stringify(heldRows)).not.toContain('555-0100');
  });

  it('leaves out a row with a hit beside its quote', () => {
    const row = holder('zz-board', 'fixture:one', {
      seat_label: 'Seat of 919-555-0100',
      field_meta: { person: proof({ quote: 'Write to PO Box 12' }) },
    });
    const input = rowsWith({
      offices: [office('zz-board')],
      people: [person('fixture:one')],
      officeholders: [row],
    });
    expect(holdInvalidStateRows('ZZ', input, input).rows.officeholders).toEqual([]);
  });

  it('scans the row from before the merge as well', () => {
    const clean = person('fixture:one');
    const bad = person('fixture:one', { name: 'Fixture PO Box 12' });
    const restored = holdInvalidStateRows(
      'ZZ',
      rowsWith({ people: [bad] }),
      rowsWith({ people: [clean] }),
    );
    expect(restored.rows.people).toMatchObject([clean]);
    const both = holdInvalidStateRows(
      'ZZ',
      rowsWith({ people: [bad] }),
      rowsWith({ people: [{ ...bad, name: 'Fixture 919-555-0100' }] }),
    );
    expect(both.rows.people).toEqual([]);
  });

  it('drops a quote with a hit whole and keeps the row, with its value and its source', () => {
    const quote = 'Fixture Person, call 919-555-0100';
    const holding = holder('zz-board', 'fixture:one', {
      since: '2025-01-06',
      field_meta: { since: proof({ quote }) },
    });
    const input = rowsWith({
      offices: [office('zz-board')],
      people: [person('fixture:one')],
      officeholders: [holding],
    });
    const { rows, heldRows, cuts } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.officeholders).toEqual([
      { ...holding, field_meta: { since: proof({ quote: null, confidence: 'low' }) } },
    ]);
    expect(heldRows).toEqual([]);
    expect(Object.fromEntries(cuts)).toEqual({ 'officeholders quote with personal data': 1 });
    expect(personalDataCheck(rows).passed).toBe(true);
  });

  it('leaves out a pay year whose quote has a hit, with no part of the quote', () => {
    for (const quote of [
      // Only the number is a hit: the name and the house before it are one to a reader.
      'Town Clerk Jane Fixture, 1234 Old Mill Creek Ranch House Road, 919-555-0100, salary $50,000',
      'Call 919-555-0100: clerk salary $50,000',
      '919-555-0100',
    ]) {
      const input = rowsWith({
        offices: [office('zz-board')],
        office_pay_years: [{ ...payYear('zz-board'), quote }],
      });
      const { rows, heldRows, cuts } = holdInvalidStateRows('ZZ', input, rowsWith({}));
      expect(rows.office_pay_years, quote).toEqual([]);
      expect(Object.fromEntries(cuts)).toEqual({ 'office_pay_years row with personal data': 1 });
      expect(heldRows.map((row) => [row.file, row.rule])).toEqual([
        ['office_pay_years', 'personal_data'],
      ]);
    }
  });

  it('takes a photo or a website with a hit from a person, and keeps the person and the seat', () => {
    const photo = {
      asset: `../../assets/photos/${'a'.repeat(64)}.jpg`,
      width: 100,
      height: 100,
      source_url: 'https://example.test/p/9195550100',
      author: 'Fixture Author',
      license: 'CC0-1.0' as const,
      license_url: 'https://example.test/license',
      credit_text: 'Fixture Author, 123 Main Street',
      modified: false,
      retrieved_at: '2026-11-20T00:00:00.000Z',
    };
    const plain = person('fixture:one');
    const seat = holder('zz-board', 'fixture:one');
    const input = rowsWith({
      offices: [office('zz-board')],
      people: [{ ...plain, photo, website: 'https://example.test/?to=fixture@example.test' }],
      officeholders: [seat],
    });
    const { rows, heldRows, cuts } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.people).toMatchObject([{ ...plain, photo: null, website: null }]);
    expect(rows.officeholders).toEqual([seat]);
    expect(heldRows).toEqual([]);
    expect(Object.fromEntries(cuts)).toEqual({
      'people photo with personal data': 1,
      'people website with personal data': 1,
    });
  });

  it('clears what named a dropped unit, committee or district', () => {
    const child = jurisdiction('census:2', { parent_key: 'census:1' });
    const old = jurisdiction('census:3', {
      ended_on: '2025-01-01',
      successor_key: 'census:1',
      field_meta: { ended_on: proof(), successor_key: proof() },
    });
    const input = rowsWith({
      jurisdictions: [{ ...jurisdiction('census:1'), name: '' }, child, old],
      districts: [district('zz:gone', { jurisdiction_key: 'census:1' }), district('zz:kept')],
      district_fallbacks: [
        {
          source_key: 'zz:kept|zz:gone',
          district_key: 'zz:kept',
          via_district_key: 'zz:gone',
        },
      ],
    });
    const { rows } = holdInvalidStateRows('ZZ', input, input);
    expect(rows.jurisdictions).toEqual([
      { ...child, parent_key: null },
      { ...old, successor_key: null, field_meta: { ended_on: proof() } },
    ]);
    expect(rows.districts.map((row) => row.source_key)).toEqual(['zz:kept']);
    expect(rows.district_fallbacks).toEqual([]);
  });

  it('follows a row left out into the other states and the nation, unless it is still in one', () => {
    const unit = 'census:1';
    const far = election('zz-far', '2027-11-02');
    const state = rowsWith({
      jurisdictions: [{ ...jurisdiction(unit), name: '' }],
      people: [person('fixture:gone', { name: 'PO Box 12' }), person('fixture:here', { name: '' })],
    });
    const nation = rowsWith({
      offices: [office('zz-far', { jurisdiction_key: unit }), office('zz-near')],
      elections: [far],
      people: [person('fixture:here')],
      officeholders: [
        holder('zz-near', 'fixture:gone'),
        holder('zz-near', 'fixture:here'),
        holder('zz-far', 'fixture:here'),
      ],
    });
    // A row of a third scope that names only what fell with the second.
    const third = rowsWith({ filing_tracks: [track(far.source_key)] });
    const held = holdInvalidStateRows('ZZ', state, state);
    const [, second, last] = settleDropped([held.rows, nation, third], [held.dropped]);
    expect(second?.offices.map((row) => row.source_key)).toEqual(['zz-near']);
    expect(second?.elections).toEqual([]);
    expect(second?.officeholders.map((row) => row.source_key)).toEqual([
      holder('zz-near', 'fixture:here').source_key,
    ]);
    expect(last?.filing_tracks).toEqual([]);
  });
});

const NO_DAY = '2027-02-31';
const ended = { ended_on: NO_DAY, field_meta: { ended_on: proof() } };

/** `count` offices of a unit, each with one election, and 5 offices of the state. */
function unitWithOffices(unit: string, count: number, extra: Partial<AssembledRows> = {}) {
  const own = Array.from({ length: count }, (_, at) =>
    office(`zz-unit-${String(at)}`, { jurisdiction_key: unit }),
  );
  const others = Array.from({ length: 5 }, (_, at) => office(`zz-state-${String(at)}`));
  return rowsWith({
    offices: [...own, ...others],
    elections: [...own, ...others].map((row) => election(row.source_key, '2027-11-02')),
    ...extra,
  });
}

/** The scope as the writer holds it: its rows before, after and what was left out. */
function heldScope(state: string, before: AssembledRows) {
  return { state, before, ...holdInvalidStateRows(state, before, before) };
}

describe('the rows that go with a row left out', () => {
  const unit = 'census:990001';

  it('count toward the limit of each file as rows left out do', () => {
    const bad = { ...jurisdiction(unit), ...ended };
    const over = heldScope('ZZ', unitWithOffices(unit, 21, { jurisdictions: [bad] }));
    expect(over.exceededFiles).toEqual([]);
    // The other state has no part in it.
    const innocent = heldScope('ZY', rowsWith({ people: [person('fixture:in-zy')] }));
    expect(settleScopes([innocent, over]).failures).toEqual([
      { state: 'ZZ', reason: 'rows_held_exceeded:elections:ZZ' },
      { state: 'ZZ', reason: 'rows_held_exceeded:offices:ZZ' },
    ]);
    const within = settleScopes([
      heldScope('ZZ', unitWithOffices(unit, 20, { jurisdictions: [bad] })),
    ]);
    expect(within.failures).toEqual([]);
    expect(within.rows[0]?.offices).toHaveLength(5);
    expect(Object.fromEntries(within.cuts)).toEqual({
      'offices row gone with another': 20,
      'elections row gone with another': 20,
    });
  });

  it('count when they stand in another scope, against the scope that left the row out', () => {
    const gone = 'fixture:gone';
    const state = heldScope('ZZ', rowsWith({ people: [person(gone, { name: 'PO Box 12' })] }));
    const aliases = Array.from({ length: 21 }, (_, at) => alias(gone, `Fixture ${String(at)}`));
    const other = heldScope('ZY', rowsWith({ people: [person('fixture:in-zy')] }));
    const nation = heldScope('US', rowsWith({ person_aliases: aliases }));
    const { failures, rows, cuts } = settleScopes([state, other, nation]);
    expect(failures).toEqual([{ state: 'ZZ', reason: 'rows_held_exceeded:person_aliases:US' }]);
    // The rows of the scopes that stand are as they were: the failed one gets its older rows.
    expect(rows[2]?.person_aliases).toHaveLength(21);
    expect(cuts.size).toBe(0);
  });

  it('count against the scopes that took them when it is more than one, and against no other', () => {
    const gone = ['fixture:gone-a', 'fixture:gone-b'];
    const [first, second] = gone.map((key, at) =>
      heldScope(`Z${String(at)}`, rowsWith({ people: [person(key, { name: 'PO Box 12' })] })),
    );
    // Each of the two takes 11 of the nation's rows, and neither more than the limit.
    const aliases = gone.flatMap((key) =>
      Array.from({ length: 11 }, (_, at) => alias(key, `Fixture ${String(at)}`)),
    );
    const nation = heldScope('US', rowsWith({ person_aliases: aliases }));
    const sound = heldScope('ZY', rowsWith({ people: [person('fixture:in-zy')] }));
    // This one left a person out of whom the nation says nothing.
    const other = heldScope(
      'ZX',
      rowsWith({ people: [person('fixture:in-zx', { name: 'PO Box 14' })] }),
    );
    if (first === undefined || second === undefined) expect.fail('no two scopes');
    const reason = 'rows_held_exceeded:person_aliases:US';
    expect(settleScopes([sound, first, other, second, nation]).failures).toEqual([
      { state: 'Z0', reason },
      { state: 'Z1', reason },
    ]);
  });

  it('are counted for filing tracks with the election that lost one', () => {
    const own = election('zz-board', '2027-11-02');
    const tracks = [
      track(own.source_key, { source_key: `${own.source_key}|a`, closes_on: NO_DAY }),
      track(own.source_key, { source_key: `${own.source_key}|b` }),
      track(own.source_key, { source_key: `${own.source_key}|c` }),
    ];
    const settled = settleScopes([
      heldScope(
        'ZZ',
        rowsWith({ offices: [office('zz-board')], elections: [own], filing_tracks: tracks }),
      ),
    ]);
    expect(settled.rows[0]?.filing_tracks).toEqual([]);
    expect(Object.fromEntries(settled.cuts)).toEqual({ 'filing_tracks row gone with another': 2 });
  });
});

describe('the unit of a state or the nation, and its own district', () => {
  it('fails its scope when it is left out, however few rows go with it', () => {
    for (const [state, kind, key, districtKey] of [
      ['ZZ', 'state', 'state:ZZ', 'tiger:state:99'],
      ['US', 'nation', 'nation:US', 'nation:US'],
    ] as const) {
      const whole = jurisdiction(key, { kind, name: 'Fixture', state });
      const own = district(districtKey, { jurisdiction_key: key });
      const reason = `own_unit_left_out:${state}`;
      expect(
        settleScopes([
          heldScope(state, rowsWith({ jurisdictions: [{ ...whole, ...ended }], districts: [own] })),
        ]).failures,
      ).toEqual([{ state, reason }]);
      expect(
        settleScopes([
          heldScope(state, rowsWith({ jurisdictions: [whole], districts: [{ ...own, name: '' }] })),
        ]).failures,
      ).toEqual([{ state, reason }]);
    }
    // Any other district goes by the limit.
    const ward = district('tiger:sldl:99001', { jurisdiction_key: 'state:ZZ', name: '' });
    expect(settleScopes([heldScope('ZZ', rowsWith({ districts: [ward] }))]).failures).toEqual([]);
  });
});

describe('a unit with a wrong value', () => {
  const unit = jurisdiction('census:990001');
  const kept = (extra: Record<string, unknown>) => {
    const input = rowsWith({ jurisdictions: [{ ...unit, ...extra }] });
    const { rows, heldRows, cuts } = holdInvalidStateRows('ZZ', input, input);
    return { row: rows.jurisdictions[0], heldRows, cuts: Object.fromEntries(cuts) };
  };

  it('stays without the value where an empty one says only that it is not known', () => {
    for (const [wrong, without] of [
      [{ population: -1 }, { population: null }],
      [{ website: 'http://example.test/' }, { website: null }],
      [
        { budget_cents: 5, budget_year: 12 },
        { budget_cents: null, budget_year: null },
      ],
      [
        { label_lng: 400, label_lat: 10 },
        { label_lng: null, label_lat: null },
      ],
      [{ county_gov_site: 'https://example.test/' }, { county_gov_site: null }],
      [{ government_employees_fte: 5 }, { government_employees_fte: null }],
      [
        { population: 5, field_meta: { population: { ...proof(), quote: '' } } },
        { population: null, field_meta: {} },
      ],
    ] as const) {
      const { row, heldRows, cuts } = kept(wrong);
      expect(row, JSON.stringify(wrong)).toEqual({ ...unit, ...without });
      expect(heldRows).toEqual([]);
      expect(cuts).toEqual({ 'jurisdictions wrong value': 1 });
    }
  });

  it('stays without a successor that a rule over two values refuses', () => {
    const closed = { ended_on: '2025-01-31', field_meta: { ended_on: proof() } };
    const next = { successor_key: 'census:990002' };
    const both = { field_meta: { ended_on: proof(), successor_key: proof() } };
    for (const [wrong, without] of [
      // No proof, the unit itself, and a unit that is live.
      [{ ...closed, ...next }, closed],
      [{ ...closed, ...both, successor_key: unit.source_key }, closed],
      [{ ...next, field_meta: { successor_key: proof() } }, {}],
      [{ ...closed, field_meta: both.field_meta }, closed],
      // Another wrong value costs a sound successor nothing.
      [{ ...closed, ...next, ...both, government_employees_fte: 5 }, null],
    ] as const) {
      const expected =
        without === null
          ? { ...unit, ...closed, ...next, ...both, government_employees_fte: null }
          : { ...unit, ...without, successor_key: null };
      const { row, cuts } = kept(wrong);
      expect({ ...row, successor_key: row?.successor_key ?? null }, JSON.stringify(wrong)).toEqual(
        expected,
      );
      expect(cuts).toEqual({ 'jurisdictions wrong value': 1 });
    }
  });

  it('goes where an empty value would say something else', () => {
    for (const wrong of [
      { ended_on: NO_DAY, field_meta: { ended_on: proof() } },
      { ended_on: '2025-01-31' },
      { ended_on: 'January 2025', field_meta: { ended_on: proof() } },
      { timezone: '' },
      { census_active: 'yes' },
      { name: '' },
    ]) {
      expect(kept(wrong).row, JSON.stringify(wrong)).toBeUndefined();
    }
  });

  it('takes its sound row from before the merge first', () => {
    const before = rowsWith({ jurisdictions: [{ ...unit, population: 900 }] });
    const input = rowsWith({ jurisdictions: [{ ...unit, population: -1 }] });
    expect(holdInvalidStateRows('ZZ', input, before).rows).toEqual(before);
  });
});

describe('the values taken out of rows that stay', () => {
  const secret = 'https://example.test/call/919-555-0100';
  const units = (count: number, extra: (at: number) => Record<string, unknown>) =>
    Array.from({ length: count }, (_, at) => ({
      ...jurisdiction(`census:99${String(at).padStart(4, '0')}`),
      ...extra(at),
    }));
  /** One office and its holders, each with `extra`, their people with `own`. */
  const seated = (
    count: number,
    extra: Record<string, unknown>,
    own: Record<string, unknown> = {},
  ) => {
    const keys = Array.from(
      { length: count },
      (_, at) => `fixture:p${String(at).padStart(2, '0')}`,
    );
    return rowsWith({
      offices: [office('zz-a')],
      people: keys.map((key) => ({ ...person(key), ...own })),
      officeholders: keys.map((key) => ({ ...holder('zz-a', key), ...extra })),
    });
  };

  it('are named by row and rule, with no value', () => {
    const input = {
      ...seated(1, { since: NO_DAY }, { website: secret }),
      jurisdictions: units(2, (at) =>
        at === 0 ? { website: 'http://919-555-0100.example.test', population: -1 } : {},
      ),
    };
    const { clearedRows, heldRows } = holdInvalidStateRows('ZZ', input, input);
    expect(heldRows).toEqual([]);
    expect(clearedRows).toEqual([
      {
        file: 'jurisdictions',
        state: 'ZZ',
        source_key: 'census:990000',
        rule: expect.stringMatching(/^without population, website: \S/) as string,
      },
      {
        file: 'people',
        state: 'ZZ',
        source_key: 'fixture:p00',
        rule: 'website with personal data',
      },
      {
        file: 'officeholders',
        state: 'ZZ',
        source_key: input.officeholders[0]?.source_key,
        rule: 'day that does not exist',
      },
    ]);
    expect(JSON.stringify(clearedRows)).not.toContain('919');
  });

  it('count toward the limit of the file, with the rows that are gone', () => {
    const failures = (rows: AssembledRows) => settleScopes([heldScope('ZZ', rows)]).failures;
    const exceeded = (file: string) => [{ state: 'ZZ', reason: `rows_held_exceeded:${file}:ZZ` }];
    const ofUnits = (count: number, extra: (at: number) => Record<string, unknown>) =>
      failures(rowsWith({ jurisdictions: units(count, extra) }));
    const website = 'http://example.test';
    expect(ofUnits(21, () => ({ website }))).toEqual(exceeded('jurisdictions'));
    expect(ofUnits(20, () => ({ website }))).toEqual([]);
    expect(ofUnits(21, (at) => (at < 10 ? ended : { population: -1 }))).toEqual(
      exceeded('jurisdictions'),
    );
    expect(failures(seated(21, {}, { website: secret }))).toEqual(exceeded('people'));
    expect(failures(seated(20, {}, { website: secret }))).toEqual([]);
    expect(failures(seated(21, { since: NO_DAY }))).toEqual(exceeded('officeholders'));
    expect(failures(seated(20, { since: NO_DAY }))).toEqual([]);
    // A proof that loses its quote takes no value with it.
    const quoted = { field_meta: { person: { ...proof(), quote: 'Call 919-555-0100' } } };
    const { cuts } = heldScope('ZZ', seated(21, quoted));
    expect(Object.fromEntries(cuts)).toEqual({ 'officeholders quote with personal data': 21 });
    expect(failures(seated(21, quoted))).toEqual([]);
  });

  it('fail nothing in the last good edition, for which there is no older one', () => {
    const accepted = rowsWith({
      jurisdictions: units(21, () => ({ website: 'http://example.test' })),
    });
    const read = soundAcceptedRows(
      accepted,
      new Set(['ZZ']),
      rowsWith({}),
      '2026-11-26',
      () => new Set(),
    );
    expect(read.failures).toEqual([]);
    expect(read.clearedRows).toHaveLength(21);
    expect(read.rows.jurisdictions.map((row) => row.website)).toEqual(Array(21).fill(null));
  });

  it('count once in a row that goes with another', () => {
    const bad = { ...jurisdiction('census:990001'), ...ended };
    const input = unitWithOffices(bad.source_key, 15, { jurisdictions: [bad] });
    const people = [person('fixture:a')];
    const officeholders = input.offices.map((row) => ({
      ...holder(row.source_key, 'fixture:a'),
      since: NO_DAY,
    }));
    const { failures, rows } = settleScopes([heldScope('ZZ', { ...input, people, officeholders })]);
    expect(rows[0]?.officeholders).toHaveLength(5);
    expect(failures).toEqual([]);
  });
});

describe('a person two states have a row of', () => {
  const key = 'fixture:shared';
  const seats = [holder('zz-near', key), holder('zy-near', key)];
  const scopes = (first: string, second: string) => {
    const shared = new Set([key]);
    return [
      ['ZZ', 'zz-near', first],
      ['ZY', 'zy-near', second],
    ].map(([state = '', slug = '', name = '']) => {
      const before = rowsWith({
        offices: [office(slug)],
        people: [person(key, { name })],
        officeholders: seats.filter((row) => row.office_key === slug),
      });
      return { state, before, ...holdInvalidStateRows(state, before, before, [], { shared }) };
    });
  };

  it('keeps both seats by the sound row of the other state, with one row of the person', () => {
    const { rows, failures } = settleScopes(scopes('PO Box 12', 'Fixture Shared'));
    expect(failures).toEqual([]);
    expect(rows.flatMap((row) => row.people.map((each) => each.name))).toEqual(['Fixture Shared']);
    expect(rows.flatMap((row) => row.officeholders)).toEqual(seats);
  });

  it('loses both when neither row is sound', () => {
    const { rows } = settleScopes(scopes('PO Box 12', 'PO Box 13'));
    expect(rows.flatMap((row) => [...row.people, ...row.officeholders])).toEqual([]);
  });
});

describe('accepted-edition row recovery and filterValidBundleRows', () => {
  it('restores a valid row from the last accepted edition when pre-merge is also invalid, while refusing expired holders', () => {
    const broken = { ...office('zz-city-council'), seats: 0 };
    const acceptedOffice = office('zz-city-council', { seats: 5 });
    const expiredHolder = holder('zz-city-council', 'person:old', {
      term_end: '2026-11-30',
    });
    const brokenHolder = { ...expiredHolder, person_key: '' };

    const result = holdInvalidStateRows(
      'ZZ',
      rowsWith({ offices: [broken], officeholders: [brokenHolder] }),
      rowsWith({ offices: [broken], officeholders: [brokenHolder] }),
      [],
      {
        acceptedRows: rowsWith({ offices: [acceptedOffice], officeholders: [expiredHolder] }),
        today: '2026-12-26',
      },
    );
    // Accepted office is restored so the loader never retires an existing office.
    expect(result.rows.offices).toHaveLength(1);
    expect(result.rows.offices[0]?.seats).toBe(5);
    // Expired accepted holder is NOT brought back.
    expect(result.rows.officeholders).toEqual([]);
    expect(result.heldRows.map((h) => h.file)).toEqual(['offices', 'officeholders']);
  });

  it('holds back a single invalid row in filterValidBundleRows and keeps accepted fallback when clean', () => {
    const bad = { ...office('zz-bad'), seats: 0 };
    const good = office('zz-good');
    const acceptedBad = office('zz-bad', { seats: 3 });

    const withAccepted = filterValidBundleRows('offices', [bad, good], BOfficeSchema, {
      state: 'ZZ',
      accepted: [acceptedBad],
    });
    expect(withAccepted.heldRows).toHaveLength(1);
    expect(withAccepted.heldRows[0]?.source_key).toBe('zz-bad');
    expect(withAccepted.rows.map((o) => [o.source_key, o.seats])).toEqual([
      ['zz-bad', 3],
      ['zz-good', 1],
    ]);

    const withoutAccepted = filterValidBundleRows('offices', [bad, good], BOfficeSchema, {
      state: 'ZZ',
    });
    expect(withoutAccepted.heldRows).toHaveLength(1);
    expect(withoutAccepted.rows.map((o) => o.source_key)).toEqual(['zz-good']);
  });
});

describe('an office left out for its slug', () => {
  it('leaves an office out with every row that depends on it and keeps its people', () => {
    const rowsOf = (slug: string) => {
      const vote = election(slug, '2026-11-03');
      return {
        offices: [office(slug)],
        office_powers: [power(slug, 'budget')],
        office_pay_years: [payYear(slug)],
        elections: [vote],
        filing_tracks: [track(vote.source_key)],
        officeholders: [holder(slug, 'bioguide:Z000001')],
      };
    };
    const [out, kept] = [rowsOf('zz-out'), rowsOf('zz-kept')];
    const people = [person('bioguide:Z000001')];
    const all = rowsWith({
      people,
      offices: [...out.offices, ...kept.offices],
      office_powers: [...out.office_powers, ...kept.office_powers],
      office_pay_years: [...out.office_pay_years, ...kept.office_pay_years],
      elections: [...out.elections, ...kept.elections],
      filing_tracks: [...out.filing_tracks, ...kept.filing_tracks],
      officeholders: [...out.officeholders, ...kept.officeholders],
    });
    expect(withoutOffices(all, new Set(['zz-out']))).toEqual(rowsWith({ people, ...kept }));
    expect(all.offices).toHaveLength(2);
  });
});
