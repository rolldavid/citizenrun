import { describe, expect, it } from 'vitest';
import { UNNAMED_SEAT_REASONS } from '../constants/unnamed-seats.ts';
import type { UnnamedSeatReason } from '../constants/unnamed-seats.ts';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import type { OfficeDetail } from '../schemas/civic.ts';
import { formatPartDay, unnamedSeatLines } from './unnamed-seats.ts';

type Answer = NonNullable<OfficeDetail['unnamedSeats']>[number];
const t = englishT();

function answer(reason: UnnamedSeatReason, change: Partial<Answer> = {}): Answer {
  return {
    seatLabel: null,
    seats: 1,
    reason,
    asOf: '2024-11-05',
    since: null,
    otherOffice: null,
    sourceUrl: 'https://www.wrencounty.example/notice',
    sourceWithheld: false,
    publisher: null,
    quote: 'A fixture sentence.',
    confidence: 'high',
    checkedAt: '2026-12-20T09:00:00.000Z',
    ...change,
  };
}

const lines = (
  seats: number,
  unnamedSeats: OfficeDetail['unnamedSeats'] | undefined,
  seatsKnown = true,
) =>
  unnamedSeatLines(
    { seats, seatsKnown, ...(unnamedSeats === undefined ? {} : { unnamedSeats }) },
    t,
    'en',
  ).map(({ text }) => text);

describe('why a seat has no name', () => {
  it('has one plain line for every reason', () => {
    const said = UNNAMED_SEAT_REASONS.map((reason) => lines(1, [answer(reason)])[0]);
    expect(said).toEqual([
      'Vacant as of Nov 5, 2024',
      'No name was printed on the ballot, as of Nov 5, 2024',
      'The last holder moved to another office, as of Nov 5, 2024',
      'The official list of Nov 5, 2024 names no one',
      'The result of Nov 5, 2024 does not name the winner',
      'The election ended in a tie, as of Nov 5, 2024',
      'Comes with another office',
      'Not elected by voters',
      'This body is not active',
      'Another government does this job',
      'The state does this job',
      'Chosen by landowners, not by all voters',
    ]);
  });

  it('says since when, and names the other office', () => {
    const since = '2026-03';
    expect(lines(1, [answer('vacant', { since, asOf: '2026-06-01' })])).toEqual([
      'Vacant since Mar 2026, as of Jun 1, 2026',
    ]);
    expect(lines(1, [answer('vacant', { since, asOf: since })])).toEqual(['Vacant since Mar 2026']);
    const otherOffice = { slug: 'zz-mayor', title: 'Mayor, Wren' };
    expect(lines(1, [answer('held_by_other_office', { otherOffice })])).toEqual([
      'Comes with another office: Mayor, Wren',
    ]);
  });

  it('says which seats it is about where that is not all of them, one line for each reason and day', () => {
    expect(
      lines(7, [
        answer('vacant', { seatLabel: 'Ward 2' }),
        answer('vacant', { seatLabel: 'Ward 5' }),
        answer('vacant', { seatLabel: 'Ward 6', asOf: '2025' }),
        answer('too_few_filed', { seats: 2 }),
      ]),
    ).toEqual([
      'Ward 2, Ward 5: Vacant as of Nov 5, 2024',
      'Ward 6: Vacant as of 2025',
      '2 seats: The ballot had fewer names than seats, as of Nov 5, 2024',
    ]);
    expect(lines(5, [answer('chosen_by_landowners', { seats: 5 })])).toEqual([
      'Chosen by landowners, not by all voters',
    ]);
    expect(lines(1, [answer('vacant')], false)).toEqual(['1 seat: Vacant as of Nov 5, 2024']);
  });

  it('names three seats at the most, and says the number of more', () => {
    const wards = ['Ward 1', 'Ward 2', 'Ward 3', 'Ward 4'];
    const of = (count: number) =>
      wards.slice(0, count).map((seatLabel) => answer('body_inactive', { seatLabel }));
    expect(lines(9, of(3))).toEqual(['Ward 1, Ward 2, Ward 3: This body is not active']);
    expect(lines(9, of(4))).toEqual(['4 seats: This body is not active']);
  });

  it('says nothing without an answer, of an older server or for a reason of a later one', () => {
    expect(lines(1, null)).toEqual([]);
    expect(lines(1, undefined)).toEqual([]);
    expect(lines(1, [answer('on_leave' as UnnamedSeatReason)])).toEqual([]);
  });
});

it('a day is said as exactly as it is known', () => {
  expect(formatPartDay('2025', 'en', 'full')).toBe('2025');
  expect(formatPartDay('2025-10', 'en', 'full')).toBe('October 2025');
  expect(formatPartDay('2025-10-20', 'en', 'full')).toBe('October 20, 2025');
});
