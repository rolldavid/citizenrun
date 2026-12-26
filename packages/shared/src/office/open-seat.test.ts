import { describe, expect, it } from 'vitest';
import type { ElectionView } from '../schemas/civic.ts';
import { OPEN_SEAT_CASES } from '../testing/open-seat-cases.ts';
import { choicesOf, holdsSeatUpNext, openSeatCertainty, openSeatOf } from './open-seat.ts';
import type { OpenSeatHolder, OpenSeatOffice } from './open-seat.ts';

const TODAY = '2027-03-05';
const SINGLE: OpenSeatOffice = {
  seats: 1,
  seatsKnown: true,
  bodySize: null,
  vacantSeatsUpNext: null,
  endedOn: null,
  lastChoice: null,
  termsBegan: null,
  nextChoice: null,
  leftOn: null,
  termYears: null,
  termLimitTerms: null,
};
const BODY: OpenSeatOffice = { ...SINGLE, bodySize: 5 };
const HOLDER: OpenSeatHolder = {
  until: null,
  termEndedOn: null,
  since: null,
  termEnd: null,
  wonLastChoice: false,
  seatUpNext: null,
  termLimited: null,
  termCounted: false,
  notRunning: null,
};
const TERM_END = '2028-12-31';
const LIMITED: OpenSeatHolder = { ...HOLDER, termEnd: TERM_END, termLimited: true };
const LEAVING: OpenSeatHolder = { ...HOLDER, termEnd: TERM_END, notRunning: true };
/** A seat that fell empty in the term the last vote filled. */
const VACANT: OpenSeatOffice = {
  ...BODY,
  vacantSeatsUpNext: 1,
  lastChoice: '2026-11-03',
  termsBegan: '2027-01-04',
  leftOn: '2027-02-01',
};

describe('openSeatOf', () => {
  it('names a vacancy first, then the term limit, then a holder who is not running', () => {
    expect(openSeatOf(VACANT, [{ ...LIMITED, seatUpNext: true, wonLastChoice: true }], TODAY)).toBe(
      'vacant',
    );
    expect(openSeatOf(SINGLE, [{ ...LIMITED, notRunning: true }], TODAY)).toBe('term_limited');
    expect(openSeatOf(SINGLE, [LEAVING], TODAY)).toBe('not_running');
  });

  it('is null where nothing is known to open the seat', () => {
    expect(openSeatOf(SINGLE, [], TODAY)).toBeNull();
    expect(openSeatOf({ ...VACANT, vacantSeatsUpNext: 0 }, [HOLDER], TODAY)).toBeNull();
    expect(openSeatOf(SINGLE, [{ ...LIMITED, termLimited: false }], TODAY)).toBeNull();
  });

  it('is certain for a vacancy a source states, and likely for what is counted or missing', () => {
    expect(openSeatCertainty('vacant')).toBe('certain');
    expect(openSeatCertainty('term_limited')).toBe('likely');
    expect(openSeatCertainty('not_running')).toBe('likely');
  });

  it('takes the word of a source on a term limit, however long the holder has served', () => {
    const office = { ...SINGLE, termYears: 2, termLimitTerms: 4 };
    const holder = { ...LIMITED, since: '2011-01-03' };
    expect(openSeatOf(office, [holder], TODAY)).toBe('term_limited');
    const counted = { ...holder, termCounted: true };
    expect(openSeatOf(office, [counted], TODAY)).toBeNull();
    // What else is known of them still opens the seat.
    expect(openSeatOf(office, [{ ...counted, notRunning: true }], TODAY)).toBe('not_running');
  });

  it('a government that ended has no open seat, from its last day on', () => {
    expect(openSeatOf({ ...VACANT, endedOn: TODAY }, [], TODAY)).toBeNull();
    expect(openSeatOf({ ...VACANT, endedOn: '2027-03-06' }, [], TODAY)).toBe('vacant');
  });
});

describe('a vote that chose who follows', () => {
  const LAST = '2026-11-03';
  const VOTED: OpenSeatOffice = { ...SINGLE, lastChoice: LAST, termsBegan: '2027-01-04' };
  const reason = (office: Partial<OpenSeatOffice>, holder: Partial<OpenSeatHolder>) =>
    openSeatOf({ ...VOTED, ...office }, [{ ...LIMITED, termEnd: null, ...holder }], TODAY);

  it('ends what a holder who sat through it says of the seat, however long ago it was', () => {
    for (const lastChoice of [LAST, '2024-11-05', '2020-11-03']) {
      expect(reason({ lastChoice }, { since: '2019-01-08' })).toBeNull();
      expect(reason({ lastChoice }, { since: '2019-01-08', notRunning: true })).toBeNull();
      // The day they took the seat is not known, so nobody knows whom the vote chose.
      expect(reason({ lastChoice }, { since: null })).toBeNull();
    }
    expect(reason({}, { since: LAST })).toBeNull();
  });

  it('leaves the word of a holder it returned, and of one who came after it', () => {
    expect(reason({}, { since: '2019-01-08', wonLastChoice: true })).toBe('term_limited');
    expect(reason({}, { since: '2027-02-01' })).toBe('term_limited');
    // Someone who came at the turnover, or before it, may hold the seat the vote filled or the rest
    // of the term before.
    expect(reason({}, { since: '2026-11-04' })).toBeNull();
    // A vote that is not on file may have been held.
    expect(reason({ lastChoice: null }, { since: '2019-01-08' })).toBeNull();
  });

  it("goes by the end of the holder's term where it is known", () => {
    const sat = { since: '2019-01-08', wonLastChoice: false };
    const next = (day: string) => ({ nextChoice: { day, special: false } });
    // The next vote is before the term ends, so it is the one that fills the seat.
    expect(reason(next('2028-11-07'), { ...sat, termEnd: '2028-12-01' })).toBe('term_limited');
    expect(reason(next('2028-11-07'), { ...sat, termEnd: '2028-11-07' })).toBe('term_limited');
    // The term ends before it: the last vote filled the seat, whatever a result says of another.
    expect(reason(next('2028-11-07'), { ...sat, termEnd: '2027-04-01' })).toBeNull();
    expect(
      reason(next('2028-11-07'), { ...sat, termEnd: '2027-04-01', wonLastChoice: true }),
    ).toBeNull();
    // A roster nobody read again: the term it states is over.
    expect(reason(next('2027-03-20'), { ...sat, termEnd: TODAY })).toBeNull();
    expect(reason({ lastChoice: null }, { ...sat, termEnd: TODAY })).toBeNull();
    // No later vote is on file: only where none was held is the seat known to wait for one.
    expect(reason({}, { ...sat, termEnd: '2028-12-01' })).toBeNull();
    expect(reason({ lastChoice: null }, { ...sat, termEnd: '2028-12-01' })).toBe('term_limited');
  });

  it('fills a vacancy, unless the seat fell empty after it or a special election is to come', () => {
    const vacancy = (office: Partial<OpenSeatOffice>) =>
      openSeatOf({ ...VOTED, bodySize: 5, vacantSeatsUpNext: 1, ...office }, [], TODAY);
    expect(vacancy({})).toBeNull();
    expect(vacancy({ leftOn: LAST })).toBeNull();
    expect(vacancy({ leftOn: '2026-11-04' })).toBeNull();
    expect(vacancy({ leftOn: '2027-02-01' })).toBe('vacant');
    expect(vacancy({ lastChoice: null })).toBeNull();
    expect(vacancy({ lastChoice: null, leftOn: '2027-02-01' })).toBeNull();
    expect(vacancy({ nextChoice: { day: '2027-05-04', special: true } })).toBe('vacant');
    expect(vacancy({ nextChoice: { day: '2028-11-07', special: false } })).toBeNull();
  });
});

describe('case by case', () => {
  it.each(OPEN_SEAT_CASES)('$name', ({ today, votes, vacant, leftOn, holder, reason }) => {
    const choices = choicesOf(
      votes.map((vote) => ({ ...vote, electsOutright: null })),
      today,
    );
    const office: OpenSeatOffice = {
      ...(vacant ? BODY : SINGLE),
      ...choices,
      vacantSeatsUpNext: vacant ? 1 : null,
      leftOn: leftOn ?? null,
      ...holder?.counted,
    };
    const holders = holder
      ? [
          {
            ...HOLDER,
            since: holder.since,
            termEnd: holder.termEnd,
            wonLastChoice: holder.won === true,
            termCounted: holder.counted !== undefined,
            [holder.says]: true,
          },
        ]
      : [];
    expect(openSeatOf(office, holders, today)).toBe(reason);
  });
});

describe('choicesOf', () => {
  it('takes the votes that put someone in the office, the day of one still to come', () => {
    const vote = (electionDate: string, kind: ElectionView['kind'], electsOutright = false) => ({
      electionDate,
      kind,
      electsOutright,
    });
    expect(choicesOf([], TODAY)).toEqual({ lastChoice: null, termsBegan: null, nextChoice: null });
    expect(
      choicesOf(
        [
          vote('2024-11-05', 'general'),
          vote('2026-11-03', 'general'),
          vote('2026-12-01', 'primary'),
          vote('2026-12-02', 'retention'),
          vote('2026-12-03', 'primary_runoff'),
          vote('2027-04-01', 'primary'),
          vote('2028-11-07', 'general'),
          vote(TODAY, 'special'),
        ],
        TODAY,
      ),
    ).toEqual({
      lastChoice: '2026-11-03',
      termsBegan: null,
      nextChoice: { day: TODAY, special: true },
    });
    expect(
      choicesOf([vote('2026-12-01', 'primary', true), vote('2027-04-01', 'primary', true)], TODAY),
    ).toEqual({
      lastChoice: '2026-12-01',
      termsBegan: null,
      nextChoice: { day: '2027-04-01', special: false },
    });
    expect(choicesOf([vote('2026-12-05', 'general_runoff')], TODAY).lastChoice).toBe('2026-12-05');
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
