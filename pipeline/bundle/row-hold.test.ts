import { BOfficeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import { personalDataCheck } from './checks.ts';
import {
  ROW_HOLD_MAX_COUNT,
  ROW_HOLD_MAX_RATIO,
  exceedsRowHoldThreshold,
  holdInvalidStateRows,
  settleDropped,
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
