import { describe, expect, it } from 'vitest';
import {
  candidacyTimeline,
  filingDay,
  shownStatusDay,
  statedFiledOn,
  statusDay,
  statusDayKnown,
} from './status-day.ts';

const READ = '2026-12-20'; // The day the loader read the list.
const FILED = '2026-08-03'; // The day the list states for the filing.

describe('statusDayKnown', () => {
  it('knows the election day of a win and a loss, wherever the entry stands', () => {
    expect(statusDayKnown({ status: 'won', on: '2026-11-03' }, 0, null)).toBe(true);
    expect(statusDayKnown({ status: 'lost', on: '2026-11-03' }, 2, FILED)).toBe(true);
  });

  it('knows the day the list states for a filing and for a registration', () => {
    expect(statusDayKnown({ status: 'filed', on: FILED }, 0, FILED)).toBe(true);
    expect(statusDayKnown({ status: 'committee_registered', on: FILED }, 0, FILED)).toBe(true);
  });

  it('knows no day the list does not state', () => {
    expect(statusDayKnown({ status: 'filed', on: READ }, 0, null)).toBe(false);
    expect(statusDayKnown({ status: 'filed', on: READ }, 0, FILED)).toBe(false);
  });

  it('never takes the day of the filing for the day of another status', () => {
    for (const status of [
      'qualified',
      'on_ballot',
      'advanced',
      'withdrawn',
      'disqualified',
    ] as const) {
      expect(statusDayKnown({ status, on: FILED }, 0, FILED), status).toBe(false);
    }
  });

  it('knows no day of a later change, even one read on the day of the filing', () => {
    expect(statusDayKnown({ status: 'filed', on: FILED }, 1, FILED)).toBe(false);
    expect(statusDayKnown({ status: 'qualified', on: READ }, 1, FILED)).toBe(false);
  });
});

describe('shownStatusDay', () => {
  it('shows a day exactly where the answer says it is known', () => {
    expect(shownStatusDay({ status: 'filed', on: FILED, dayKnown: true })).toBe(FILED);
    expect(shownStatusDay({ status: 'filed', on: READ, dayKnown: false })).toBeNull();
    expect(shownStatusDay({ status: 'won', on: READ, dayKnown: false })).toBeNull();
  });

  it('shows only the day of a win or a loss from an answer that does not say', () => {
    expect(shownStatusDay({ status: 'won', on: '2026-11-03' })).toBe('2026-11-03');
    expect(shownStatusDay({ status: 'lost', on: '2026-11-03' })).toBe('2026-11-03');
    expect(shownStatusDay({ status: 'filed', on: FILED })).toBeNull();
    expect(shownStatusDay({ status: 'qualified', on: READ })).toBeNull();
  });
});

describe('filingDay', () => {
  it('is the stated day of the filing, null where none is stated', () => {
    expect(filingDay({ filedOn: FILED, statusHistory: [{ status: 'filed' }] })).toBe(FILED);
    expect(filingDay({ filedOn: FILED, statusHistory: [{ status: 'qualified' }] })).toBe(FILED);
    expect(filingDay({ filedOn: FILED, statusHistory: [] })).toBe(FILED);
    expect(filingDay({ filedOn: null, statusHistory: [{ status: 'filed' }] })).toBeNull();
  });

  it('is never the day a campaign committee was registered', () => {
    expect(
      filingDay({
        filedOn: FILED,
        statusHistory: [{ status: 'committee_registered' }, { status: 'filed' }],
      }),
    ).toBeNull();
    // The status says it too, where no history came with it.
    expect(
      filingDay({ status: 'committee_registered', filedOn: FILED, statusHistory: [] }),
    ).toBeNull();
    expect(
      candidacyTimeline({ status: 'committee_registered', filedOn: FILED, statusHistory: [] })
        .filed,
    ).toBeNull();
  });
});

describe('statusDay', () => {
  it('is the day of the filing for a candidacy that is filed', () => {
    const history = [{ status: 'filed', on: READ, dayKnown: false }] as const;
    expect(statusDay({ status: 'filed', filedOn: FILED, statusHistory: history })).toBe(FILED);
    expect(statusDay({ status: 'filed', filedOn: null, statusHistory: history })).toBeNull();
  });

  it('is the known day of the last entry with the status, never the day of the filing', () => {
    const history = [
      { status: 'filed', on: FILED, dayKnown: true },
      { status: 'qualified', on: READ, dayKnown: false },
      { status: 'won', on: '2026-11-03', dayKnown: true },
    ] as const;
    const of = (status: 'qualified' | 'won' | 'lost'): string | null =>
      statusDay({ status, filedOn: FILED, statusHistory: history });
    expect(of('won')).toBe('2026-11-03');
    expect(of('qualified')).toBeNull();
    expect(of('lost')).toBeNull();
  });

  it('takes the last entry by its place, whatever days the entries carry', () => {
    const history = [
      { status: 'withdrawn', on: READ, dayKnown: true },
      { status: 'withdrawn', on: FILED, dayKnown: true },
    ] as const;
    expect(statusDay({ status: 'withdrawn', filedOn: null, statusHistory: history })).toBe(FILED);
  });
});

describe('statedFiledOn', () => {
  const of = (source: string, first: 'withdrawn' | 'filed' | 'committee_registered') =>
    statedFiledOn({ source, filedOn: FILED, statusHistory: [{ status: first }] });

  it('takes no registration of a campaign for the filing of one that withdrew', () => {
    expect(of('wa-finance', 'withdrawn')).toBeNull();
  });

  it('keeps the day a candidate list states for a filing since withdrawn', () => {
    expect(of('la-sos', 'withdrawn')).toBe(FILED);
  });

  it('leaves the day of a registration, which its own status tells apart', () => {
    expect(of('wa-finance', 'committee_registered')).toBe(FILED);
    expect(statedFiledOn({ source: 'wa-finance', filedOn: FILED, statusHistory: [] })).toBe(FILED);
  });
});

describe('candidacyTimeline', () => {
  type Entry = Parameters<typeof candidacyTimeline>[0]['statusHistory'][number];
  const of = (filedOn: string | null, statusHistory: readonly Entry[]) =>
    candidacyTimeline({ filedOn, statusHistory });
  const onBallot = { status: 'on_ballot', on: FILED, dayKnown: false } as const;

  it('gives the day of the filing on its own where no status shows it', () => {
    expect(of(FILED, [onBallot])).toEqual({
      filed: FILED,
      steps: [{ status: 'on_ballot', day: null }],
    });
    expect(of(FILED, [])).toEqual({ filed: FILED, steps: [] });
  });

  it('gives it once where the filing is a status of its own', () => {
    const filed = { status: 'filed', on: FILED, dayKnown: true } as const;
    expect(of(FILED, [filed, onBallot])).toEqual({
      filed: null,
      steps: [
        { status: 'filed', day: FILED },
        { status: 'on_ballot', day: null },
      ],
    });
    // The status was read later than the day its list states, or the answer does not say.
    for (const entry of [
      { status: 'filed', on: READ, dayKnown: false },
      { status: 'filed', on: FILED },
    ] as const) {
      expect(of(FILED, [entry])).toEqual({ filed: null, steps: [{ status: 'filed', day: FILED }] });
    }
  });

  it('gives it to neither of two filings it cannot tell apart', () => {
    const again = { status: 'filed', on: READ, dayKnown: false } as const;
    const withdrawn = { status: 'withdrawn', on: READ, dayKnown: false } as const;
    expect(of(FILED, [again, withdrawn, again])).toEqual({
      filed: FILED,
      steps: [
        { status: 'filed', day: null },
        { status: 'withdrawn', day: null },
        { status: 'filed', day: null },
      ],
    });
  });

  it('gives none where no list states one, nor for a registered committee', () => {
    expect(of(null, [onBallot]).filed).toBeNull();
    expect(
      of(FILED, [{ status: 'committee_registered', on: FILED, dayKnown: true }, onBallot]).filed,
    ).toBeNull();
  });
});
