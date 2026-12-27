import { describe, expect, it } from 'vitest';
import { lastDayOf, startsAfter } from '../freshness/part-day.ts';
import { FieldMetaMapSchema, HolderMetaMapSchema } from './common.ts';
import { withoutWrongItems } from './left-out-items.ts';
import { personalHits } from './personal-scan.ts';
import { BUnnamedSeatSchema, UNNAMED_SEATS_MAX } from './unnamed-seats.ts';

// B-offices `unnamed_seats` and the list day of B-officeholders. Every place and word is invented.

const SEAT = {
  seat_label: null,
  seats: 1,
  reason: 'vacant',
  as_of: '2026-12-01',
  since: null,
  other_office_key: null,
  source_url: 'https://www.wrencounty.example/minutes/2026-12-01',
  quote: 'The Division 3 seat remains vacant.',
  confidence: 'high',
  checked_at: '2026-12-20T09:00:00.000Z',
};

describe('a day a source states in part', () => {
  it('lasts to the end of what it names', () => {
    expect(lastDayOf('2025')).toBe('2025-12-31');
    expect(lastDayOf('2024-02')).toBe('2024-02-29');
    expect(lastDayOf('2025-10-20')).toBe('2025-10-20');
    for (const none of ['', '25', '2025-13', '2025-00', '2025-02-30', '2025-10-20T00:00:00Z']) {
      expect(lastDayOf(none)).toBeNull();
    }
  });

  it('is after a day only when all of it is', () => {
    expect(startsAfter('2026', '2026-01-01')).toBe(false);
    expect(startsAfter('2026-12', '2026-12-20T09:00:00.000Z')).toBe(false);
    expect(startsAfter('2026-12-21', '2026-12-20T09:00:00.000Z')).toBe(true);
  });
});

describe('BUnnamedSeatSchema', () => {
  it('takes an answer with its proof', () => {
    expect(BUnnamedSeatSchema.safeParse(SEAT).success).toBe(true);
    const law = { ...SEAT, reason: 'chosen_by_landowners', as_of: null, seats: 5 };
    expect(BUnnamedSeatSchema.safeParse(law).success).toBe(true);
    expect(BUnnamedSeatSchema.safeParse({ ...SEAT, quote: null }).success).toBe(true);
    const withheld = { ...SEAT, source_url: null, publisher: 'wrencounty.example' };
    expect(BUnnamedSeatSchema.safeParse(withheld).success).toBe(true);
    expect(BUnnamedSeatSchema.safeParse({ ...withheld, publisher: null }).success).toBe(true);
  });

  it.each([
    ['no quote', { quote: '' }],
    ['a site beside its address', { publisher: 'wrencounty.example' }],
    ['an address as a site', { source_url: null, publisher: 'https://wrencounty.example' }],
    ['no day for a vacancy', { as_of: null }],
    ['a label for two seats', { seat_label: 'Ward 2', seats: 2 }],
    ['a day after it was read', { as_of: '2026-12-21' }],
    ['another office where the reason has none', { other_office_key: 'zz-clerk' }],
    ['no other office where the reason is about one', { reason: 'moved_to_other_office' }],
    ['a key of its own', { holder: 'Fixture Person' }],
  ])('refuses %s', (_name, change) => {
    expect(BUnnamedSeatSchema.safeParse({ ...SEAT, ...change }).success).toBe(false);
  });
});

describe('withoutWrongItems', () => {
  const seats = (items: unknown) => {
    const { row, leftOut } = withoutWrongItems('offices', { key: 'zz-a', unnamed_seats: items });
    return { kept: row.unnamed_seats, leftOut };
  };

  it('leaves out the answer that is wrong and keeps the others and the office', () => {
    const second = { ...SEAT, seat_label: 'Ward 2' };
    expect(
      seats([
        SEAT,
        { ...SEAT, quote: '' },
        { ...SEAT, reason: 'on_leave' },
        { ...SEAT, quote: 'Write to clerk@wrencounty.example about the seat.' },
        { ...SEAT, source_url: null },
        second,
        { ...SEAT, seat_label: 'WARD TWO' },
      ]),
    ).toEqual({
      kept: [SEAT, second],
      leftOut: { not_valid: 2, unknown_reason: 1, personal_data: 1, repeated: 1 },
    });
    expect(seats('soon')).toEqual({ kept: null, leftOut: { not_valid: 1 } });
    expect(seats([{ ...SEAT, reason: 'on_leave' }]).kept).toBeNull();
    const many = Array.from({ length: UNNAMED_SEATS_MAX + 2 }, () => SEAT);
    expect(seats(many).kept).toHaveLength(UNNAMED_SEATS_MAX);
    expect(seats(many).leftOut).toEqual({ no_room: 2 });
  });

  it('leaves a row without the field as it is', () => {
    const row = { key: 'zz-a' };
    expect(withoutWrongItems('offices', row).row).toBe(row);
    expect(withoutWrongItems('people', { unnamed_seats: 'x' }).leftOut).toEqual({});
  });

  const PROOF = {
    source_url: 'https://www.wrencounty.example/officials',
    quote: 'Fixture Person, Clerk',
    confidence: 'high',
    checked_at: '2026-12-20T09:00:00.000Z',
  };
  const day = (stated_on: unknown, stated_by: unknown) => ({ ...PROOF, stated_on, stated_by });

  it('takes the day of a list for the name alone, and the name without a wrong day', () => {
    const good = { person: day('2025-10', 'printed'), since: PROOF };
    expect(withoutWrongItems('officeholders', { field_meta: good }).row.field_meta).toBe(good);
    expect(HolderMetaMapSchema.safeParse(good).success).toBe(true);
    for (const wrong of [
      { person: day('2025-13', 'printed') },
      { person: day('2025-10', undefined) },
      { person: day('2027', 'file') },
      { person: day('2025-10', 'guessed') },
      { person: PROOF, since: day('2025-10', 'printed') },
    ]) {
      const { row, leftOut } = withoutWrongItems('officeholders', { field_meta: wrong });
      expect(leftOut).toEqual({ list_day: 1 });
      expect(HolderMetaMapSchema.safeParse(row.field_meta).success).toBe(true);
      expect(JSON.stringify(row)).not.toContain('stated_');
    }
  });

  it('no other field of any row has the day of a list', () => {
    expect(FieldMetaMapSchema.safeParse({ title: day('2025-10', 'printed') }).success).toBe(false);
    expect(HolderMetaMapSchema.safeParse({ since: day('2025-10', 'file') }).success).toBe(false);
  });
});

it('the answers of an office are scanned for personal data, and nothing else of it', () => {
  const row = {
    where_to_file: 'Call 555-010-0199',
    unnamed_seats: [{ ...SEAT, quote: 'Call 555-010-0199' }],
  };
  expect(personalHits('offices', row).length).toBeGreaterThan(0);
  expect(personalHits('offices', { ...row, unnamed_seats: [SEAT] })).toEqual([]);
});
