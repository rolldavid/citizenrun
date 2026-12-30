import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import type { ElectionView, OfficeDetail } from '../schemas/civic.ts';
import {
  candidatesExpected,
  closingDayNotKnown,
  comingVoteLine,
  comingVotesOf,
  raceVoteOf,
  whereToVoteUrl,
} from './coming-votes.ts';
import { nextVoteOf } from './next-vote.ts';

const TODAY = '2027-03-05';
const META: NonNullable<ElectionView['electionDateMeta']> = {
  sourceUrl: 'https://elections.example.test/calendar',
  quote: 'The election is held on that day.',
  confidence: 'high',
  checkedAt: '2027-02-01T12:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-02-01',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};
const WORKED_OUT = {
  ...META,
  quote: null,
  confidence: 'low' as const,
  derived: { rule: 'result_cycle' as const, inputCount: 1 },
};

const vote = (
  electionDate: string,
  kind: ElectionView['kind'],
  values: Partial<Pick<ElectionView, 'electionDateMeta' | 'candidatesCount'>> = {},
) => ({ electionDate, kind, electionDateMeta: META, candidatesCount: 0, ...values });

const t = englishT();
const lines = (elections: Parameters<typeof comingVotesOf>[0], endedOn: string | null = null) =>
  comingVotesOf(elections, TODAY, endedOn).map((each) => comingVoteLine(each, t, 'en', 'medium'));

describe('comingVotesOf', () => {
  it('is every vote from today on, the soonest first, each day and kind once', () => {
    expect(
      lines([
        vote('2027-11-02', 'general'),
        vote('2027-05-04', 'primary'),
        vote('2027-05-04', 'primary'),
        vote('2027-03-04', 'special'),
        vote(TODAY, 'special'),
      ]),
    ).toEqual([
      'Special election, Mar 5, 2027',
      'Primary, May 4, 2027',
      'General election, Nov 2, 2027',
    ]);
    expect(comingVotesOf([], TODAY)).toEqual([]);
  });

  it('names a vote to keep the holder as one, and puts it after a race of the same day', () => {
    expect(lines([vote('2027-05-04', 'retention'), vote('2027-11-02', 'general')])).toEqual([
      'Retention vote, May 4, 2027',
      'General election, Nov 2, 2027',
    ]);
    expect(lines([vote('2027-11-02', 'retention'), vote('2027-11-02', 'general')])[0]).toBe(
      'General election, Nov 2, 2027',
    );
  });

  it('says a day that was worked out as expected, never as a fact', () => {
    expect(lines([vote('2027-11-02', 'general', { electionDateMeta: WORKED_OUT })])).toEqual([
      'General election, expected Nov 2, 2027',
    ]);
  });

  it('says a runoff nobody is in yet as one that may not be held', () => {
    const runoff = vote('2027-06-15', 'primary_runoff');
    expect(lines([runoff])).toEqual(['Primary runoff if one is needed, Jun 15, 2027']);
    // One party's runoff is certain: the day is held.
    expect(lines([runoff, vote('2027-06-15', 'primary_runoff', { candidatesCount: 2 })])).toEqual([
      'Primary runoff, Jun 15, 2027',
    ]);
    expect(lines([vote('2027-12-01', 'general_runoff')])).toEqual([
      'Runoff if one is needed, Dec 1, 2027',
    ]);
  });

  it('leaves out a day with no source, and a vote after the last day of the government', () => {
    expect(lines([vote('2027-05-04', 'retention', { electionDateMeta: null })])).toEqual([]);
    expect(lines([vote('2027-11-02', 'retention')], '2027-06-30')).toEqual([]);
  });

  it('starts with the next vote wherever a race comes first', () => {
    const elections = [
      vote('2027-05-04', 'special'),
      vote('2027-05-04', 'primary'),
      vote('2027-11-02', 'retention'),
    ];
    expect(comingVotesOf(elections, TODAY)[0]?.election).toBe(nextVoteOf(elections, TODAY));
  });
});

describe('whereToVoteUrl', () => {
  const URL = 'https://elections.example.test/where';
  const now = new Date('2027-03-05T17:00:00.000Z');
  const on = (...days: string[]) =>
    whereToVoteUrl(
      URL,
      days.map((electionDate) => ({ election: { electionDate } })),
      null,
      now,
    );

  it('is the page from 120 days before the next vote on, the day of the vote included', () => {
    expect(on(TODAY)).toBe(URL);
    expect(on('2027-07-03')).toBe(URL);
    expect(on('2027-07-04')).toBeNull();
    expect(on('2027-07-04', '2027-11-02')).toBeNull();
  });

  it('is none without a coming vote, and none where no page is known', () => {
    expect(on()).toBeNull();
    expect(whereToVoteUrl(null, [{ election: { electionDate: TODAY } }], null, now)).toBeNull();
  });
});

describe('closingDayNotKnown', () => {
  const NOW = new Date('2027-03-05T17:00:00.000Z');
  type Office = Parameters<typeof closingDayNotKnown>[0];
  const said = (over: Partial<Office> = {}, kind: ElectionView['kind'] = 'general') =>
    closingDayNotKnown(
      {
        filingStatus: 'dates_not_known',
        filingOpens: null,
        filingDeadline: null,
        nextElection: { id: 'vote', electionDate: '2027-11-02', kind, party: null },
        partySelection: null,
        retiredAt: null,
        jurisdiction: { timezone: 'America/New_York' },
        ...over,
      },
      NOW,
    );

  it('is said where people file for the next vote and no closing day is on file', () => {
    expect(said()).toBe(true);
    expect(said({}, 'primary')).toBe(true);
    expect(said({ filingStatus: 'closed' })).toBe(false);
    expect(
      said({ filingDeadline: { date: '2027-08-01', time: null, timezone: 'America/New_York' } }),
    ).toBe(false);
  });

  it('is not said where nobody files, nor of an office that is gone', () => {
    for (const kind of ['retention', 'general_runoff', 'primary_runoff'] as const) {
      expect(said({}, kind), kind).toBe(false);
    }
    expect(said({ nextElection: null, filingStatus: 'no_election' })).toBe(false);
    expect(said({ endedOn: '2027-01-01' })).toBe(false);
    expect(said({ retiredAt: '2027-01-01T00:00:00.000Z' })).toBe(false);
  });
});

describe('candidatesExpected', () => {
  const NOW = new Date('2027-03-05T17:00:00.000Z');
  const office = (over: Partial<Parameters<typeof candidatesExpected>[0]> = {}) =>
    ({
      filingStatus: 'no_election',
      upcomingElections: [],
      retiredAt: null,
      jurisdiction: { timezone: 'America/New_York' },
      ...over,
    }) as unknown as Parameters<typeof candidatesExpected>[0];
  const coming = (kind: ElectionView['kind']) =>
    [vote('2027-05-04', kind)] as unknown as ElectionView[];

  it('only while filing is open or a vote between people is coming', () => {
    expect(candidatesExpected(office(), NOW)).toBe(false);
    expect(candidatesExpected(office({ filingStatus: 'open' }), NOW)).toBe(true);
    expect(candidatesExpected(office({ upcomingElections: coming('general') }), NOW)).toBe(true);
    expect(candidatesExpected(office({ upcomingElections: coming('retention') }), NOW)).toBe(false);
  });

  it('not while the last ballot stands and only its runoff is to come', () => {
    const ballot = { lastBallot: {} as OfficeDetail['lastBallot'] };
    for (const kind of ['general_runoff', 'primary_runoff'] as const) {
      const runoff = { upcomingElections: coming(kind) };
      expect(candidatesExpected(office({ ...ballot, ...runoff }), NOW), kind).toBe(false);
      expect(candidatesExpected(office({ ...runoff, lastBallot: null }), NOW), kind).toBe(true);
      const later = [...runoff.upcomingElections, ...coming('general')];
      expect(candidatesExpected(office({ ...ballot, upcomingElections: later }), NOW)).toBe(true);
      const open = { ...ballot, ...runoff, filingStatus: 'open' as const };
      expect(candidatesExpected(office(open), NOW)).toBe(true);
    }
  });

  it('never of an office that is gone', () => {
    const open = { filingStatus: 'open' as const };
    expect(candidatesExpected(office({ ...open, endedOn: '2027-01-01' }), NOW)).toBe(false);
    expect(
      candidatesExpected(office({ ...open, retiredAt: '2027-01-01T00:00:00.000Z' }), NOW),
    ).toBe(false);
  });
});

describe('raceVoteOf', () => {
  const of = (
    elections: ReturnType<typeof vote>[],
    filed: ReturnType<typeof vote>,
  ): (string | null)[] => {
    const race = raceVoteOf(comingVotesOf(elections, TODAY), filed);
    return [race.vote, race.before].map((each) => each?.election.electionDate ?? null);
  };
  const april = vote('2027-04-06', 'general');
  const primary = vote('2028-03-07', 'primary');
  const runoff = vote('2028-05-02', 'primary_runoff');
  const general = vote('2028-11-07', 'general');

  it('is the first vote of the race that is filed for, its primary before its own day', () => {
    expect(of([general], general)).toEqual(['2028-11-07', null]);
    expect(of([primary, runoff, general], general)).toEqual(['2028-03-07', null]);
    expect(of([primary, runoff, general], primary)).toEqual(['2028-03-07', null]);
  });

  it('is never a vote that settles another race first, which stands before it', () => {
    expect(of([april, primary, general], general)).toEqual(['2028-03-07', '2027-04-06']);
    expect(of([april, primary, general], primary)).toEqual(['2028-03-07', '2027-04-06']);
    const other = vote('2027-03-16', 'primary');
    expect(of([other, april, general], general)).toEqual(['2028-11-07', '2027-03-16']);
    expect(of([vote('2027-04-06', 'general_runoff'), general], general)).toEqual([
      '2028-11-07',
      '2027-04-06',
    ]);
  });

  it('is none where the day of the race that is filed for is not known', () => {
    expect(of([], general)).toEqual([null, null]);
    expect(of([april], general)).toEqual([null, '2027-04-06']);
    expect(of([april], vote('2027-03-30', 'special'))).toEqual([null, null]);
  });
});
