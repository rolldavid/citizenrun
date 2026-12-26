import { describe, expect, it } from 'vitest';
import { holdsSeatUpNext, openSeatOf } from './open-seat.ts';
import type { OpenSeatHolder, OpenSeatOffice } from './open-seat.ts';

const TODAY = '2027-03-05';
const SINGLE: OpenSeatOffice = {
  seats: 1,
  seatsKnown: true,
  bodySize: null,
  vacantSeatsUpNext: null,
  endedOn: null,
};
const BODY: OpenSeatOffice = { ...SINGLE, bodySize: 5 };
const HOLDER: OpenSeatHolder = {
  until: null,
  termEndedOn: null,
  seatUpNext: null,
  termLimited: null,
  notRunning: null,
};
const LIMITED: OpenSeatHolder = { ...HOLDER, termLimited: true };
const LEAVING: OpenSeatHolder = { ...HOLDER, notRunning: true };

describe('openSeatOf', () => {
  it('names a vacancy first, then the term limit, then a holder who is not running', () => {
    expect(openSeatOf({ ...BODY, vacantSeatsUpNext: 1 }, [LIMITED], TODAY)).toBe('vacant');
    expect(openSeatOf(SINGLE, [{ ...LIMITED, notRunning: true }], TODAY)).toBe('term_limited');
    expect(openSeatOf(SINGLE, [LEAVING], TODAY)).toBe('not_running');
  });

  it('is null where nothing is known to open the seat', () => {
    expect(openSeatOf(SINGLE, [], TODAY)).toBeNull();
    expect(openSeatOf({ ...SINGLE, vacantSeatsUpNext: 0 }, [HOLDER], TODAY)).toBeNull();
    expect(openSeatOf(SINGLE, [{ ...HOLDER, termLimited: false }], TODAY)).toBeNull();
  });

  it('a government that ended has no open seat, from its last day on', () => {
    const vacant = { ...BODY, vacantSeatsUpNext: 1 };
    expect(openSeatOf({ ...vacant, endedOn: TODAY }, [], TODAY)).toBeNull();
    expect(openSeatOf({ ...vacant, endedOn: '2027-03-06' }, [], TODAY)).toBe('vacant');
  });
});

describe('holdsSeatUpNext', () => {
  it('the one seat of an office, else a seat marked as up next', () => {
    expect(holdsSeatUpNext(SINGLE, LIMITED, TODAY)).toBe(true);
    expect(holdsSeatUpNext({ ...SINGLE, bodySize: 1 }, LIMITED, TODAY)).toBe(true);
    expect(holdsSeatUpNext(BODY, LIMITED, TODAY)).toBe(false);
    expect(holdsSeatUpNext(BODY, { ...LIMITED, seatUpNext: true }, TODAY)).toBe(true);
    // A number of seats nobody stated is no single seat.
    expect(holdsSeatUpNext({ ...SINGLE, seatsKnown: false }, LIMITED, TODAY)).toBe(false);
  });

  it('only a holder who is in office and in their term, its last day included', () => {
    expect(holdsSeatUpNext(SINGLE, { ...LIMITED, until: '2026-12-31' }, TODAY)).toBe(false);
    expect(holdsSeatUpNext(SINGLE, { ...LIMITED, termEndedOn: TODAY }, TODAY)).toBe(true);
    expect(holdsSeatUpNext(SINGLE, { ...LIMITED, termEndedOn: '2027-03-04' }, TODAY)).toBe(false);
  });
});
