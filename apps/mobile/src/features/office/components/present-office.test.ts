import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeDetail, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import {
  formatPayFigure,
  presentAbout,
  presentMembersLine,
  presentPayFact,
} from '@citizenrun/shared/pages/office-about';
import {
  formatBudgetFigure,
  presentBoard,
  presentBudget,
  presentControls,
  presentOfficialLinks,
  presentPay,
  presentVotes,
  presentWin,
} from '@citizenrun/shared/pages/office-parts';
import { candidatePartyOf } from '@citizenrun/shared/pages/office-running';
import {
  presentHeldBy,
  presentNextDate,
  presentNotices,
  presentOpenSeat,
  presentWhereToVote,
  standsAlone,
} from '@citizenrun/shared/pages/office-top';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from '@/features/office/view-models/office.types';
import { officeDepthOf } from '@/lib/view-models/depth';
import type { OfficeDepth } from '@/lib/view-models/depth.types';

import {
  presentCandidateRow,
  presentElectoral,
  presentHero,
  presentHolders,
  presentRunning,
  presentSignUpSubject,
} from './present-office';
import { presentLastBallot } from './present-office-ballot';
import { presentIncoming } from './present-office-incoming';
import { presentResultPeople } from './present-office-scores';

// The parts the presenters' index loads draw only on a page or a phone, and this project has neither.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('./office-result-people', () => ({ OfficeResultPeople: (): null => null }));
vi.mock('./office-result-year', () => ({
  OfficeResultYear: (): null => null,
  OfficeResultWords: (): null => null,
  OfficeResultSeat: (): null => null,
}));

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

const READY = dataOf(fixtures.officeReady);
const OFFICE = READY.office;
const DEPTH = dataOf(fixtures.officeDepthReady);
const UNKNOWN = dataOf(fixtures.officeAllUnknown).office;

function officeWith(over: Partial<OfficeDetail>): OfficeDetail {
  return { ...OFFICE, ...over };
}

/** The proof of a field with another source that says something else. */
const CONFLICT = [
  {
    value: 'other',
    sourceUrl: 'https://example.test/other',
    checkedAt: '2026-11-09T15:00:00.000Z',
  },
] as unknown as NonNullable<FieldMeta['conflict']>;

/** The office with the sources of one field differing on it. */
function disputed(office: OfficeDetail, field: string): OfficeDetail {
  const meta = office.fieldMeta as Record<string, FieldMeta | undefined>;
  const known = meta[field] ?? meta['termYears'];
  if (known === undefined) {
    throw new Error('the fixture has a proof');
  }
  return {
    ...office,
    fieldMeta: { ...office.fieldMeta, [field]: { ...known, conflict: CONFLICT } },
  };
}

const holdersOf = (data: OfficeReadyData, now = ctx.now, depth: OfficeDepth = data.depth) =>
  presentHolders(data.office, data.officeholders, t, { ...ctx, now }, depth, data.roles);

describe('the top of the page', () => {
  it('says what the office is and where, and nothing else', () => {
    expect(presentHero(OFFICE, t, ctx)).toMatchObject({
      title: OFFICE.title,
      lines: ['Fixture Wren County, ZZ'],
    });
    const nowhere = officeWith({ jurisdiction: { ...OFFICE.jurisdiction, name: ' ' } });
    expect(presentHero(nowhere, t, ctx).lines).toEqual([]);
  });

  it('the sign-up prompt names the office, its place and its closing day', () => {
    expect(presentSignUpSubject(OFFICE, t, ctx)).toEqual({
      kind: 'office',
      title: OFFICE.title,
      detail: 'Fixture Wren County, ZZ, closes Fri, Nov 27',
      illustration: 'county-treasurer',
    });
    // Without a date the place stands alone.
    expect(
      presentSignUpSubject(dataOf(fixtures.officeNoElection).office, t, ctx).detail,
    ).not.toContain('closes');
  });

  it('the line for an office only members vote for', () => {
    expect(presentMembersLine(OFFICE, t)).toBeNull();
    expect(presentMembersLine(dataOf(fixtures.officeMembersOnly).office, t)).toBe(
      'Only members vote in this election.',
    );
  });
});

describe('the one date to come', () => {
  it('is the day filing closes while it is open, with its hour, the vote and the days left', () => {
    expect(presentNextDate(OFFICE, t, ctx)).toMatchObject({
      label: 'Filing closes',
      daysLeft: { count: '12', words: 'days left' },
    });
    const { value, line } = presentNextDate(OFFICE, t, ctx) ?? {};
    expect(value).toContain('Nov 27');
    expect(line).toContain('5:00 pm');
    expect(line).toContain('General election, Apr 6, 2027');
  });

  it('counts nothing on the last day', () => {
    const last = { ...ctx, now: new Date('2026-11-27T17:00:00.000Z') };
    expect(presentNextDate(OFFICE, t, last)?.daysLeft).toEqual({ count: null, words: 'Last day' });
    const next = OFFICE.nextElectionDetail;
    if (next?.filingDeadline == null) throw new Error('The fixture has a deadline.');
    const untimed = officeWith({
      nextElectionDetail: { ...next, filingDeadline: { ...next.filingDeadline, time: null } },
    });
    expect(presentNextDate(untimed, t, last)?.daysLeft).toEqual({
      count: null,
      words: 'Last day, hour not known',
    });
  });

  it('is the next vote once filing has closed, and where no closing day is known', () => {
    const votes = {
      label: 'General election',
      value: 'Tuesday, April 6, 2027',
      line: null,
      daysLeft: null,
    };
    expect(presentNextDate(dataOf(fixtures.officeClosed).office, t, ctx)).toMatchObject({
      ...votes,
      line: 'Filing closed Mon, Nov 2.',
    });
    const closed = officeWith({
      nextElection: null,
      nextElectionDetail: null,
      filingDeadline: null,
      filingStatus: 'closed',
    });
    expect(presentNextDate(closed, t, ctx)).toMatchObject({ ...votes, line: 'Filing closed' });
  });

  it('says under the vote that the closing day is not on file, as the lists do', () => {
    const next = OFFICE.nextElectionDetail;
    if (next === null || OFFICE.nextElection === null) throw new Error('expected a next vote');
    const kindOf = (kind: 'general' | 'general_runoff') =>
      officeWith({
        filingStatus: 'dates_not_known',
        filingDeadline: null,
        filingOpens: null,
        nextElection: { ...OFFICE.nextElection, kind } as OfficeDetail['nextElection'],
        nextElectionDetail: {
          ...next,
          filingStatus: 'dates_not_known',
          filingDeadline: null,
          filingOpens: null,
          tracks: [],
        },
      });
    const open = kindOf('general');
    const line = 'Filing closes: date unavailable';
    expect(presentNextDate(open, t, ctx)).toMatchObject({ label: 'General election', line });
    expect(presentNextDate(kindOf('general_runoff'), t, ctx)?.line).toBeNull();
    // With no vote to say it under, it stands by itself.
    expect(presentNextDate({ ...open, upcomingElections: [] }, t, ctx)).toMatchObject({
      label: 'Filing closes',
      value: 'Date unavailable',
      line: null,
    });
  });

  it('is the first of several votes', () => {
    const [vote] = OFFICE.upcomingElections;
    if (vote === undefined) throw new Error('expected a vote');
    const several = officeWith({
      nextElectionDetail: null,
      filingStatus: 'closed',
      upcomingElections: [
        { ...vote, id: 'fixture-primary', kind: 'primary', electionDate: '2027-02-02' },
        vote,
      ],
    });
    expect(presentNextDate(several, t, ctx)).toMatchObject({
      label: 'Primary',
      value: 'Tuesday, February 2, 2027',
    });
  });

  describe('beside a vote that the filing window is not for', () => {
    const [seed] = OFFICE.upcomingElections;
    const next = OFFICE.nextElectionDetail;
    if (seed === undefined || next === null) throw new Error('expected a vote and its window');
    /** An election, with the days its filing opens and closes. */
    const on = (
      electionDate: string,
      kind: typeof seed.kind,
      window: { opens: string; closes: string; status: typeof next.filingStatus } | null,
    ) => ({
      ...next,
      id: `${kind}-${electionDate}`,
      electionDate,
      electionDateMeta: seed.electionDateMeta,
      kind,
      deadlineConflict: null,
      tracks: [],
      filingOpens: window?.opens ?? null,
      filingDeadline:
        window === null ? null : { date: window.closes, time: null, timezone: 'America/Chicago' },
      filingStatus: window?.status ?? ('dates_not_known' as const),
    });
    const drawn = (
      filed: ReturnType<typeof on>,
      upcomingElections: ReturnType<typeof on>[],
      now = '2026-12-30T17:00:00.000Z',
    ) =>
      presentNextDate(
        officeWith({
          nextElectionDetail: filed,
          nextElection: {
            id: filed.id,
            electionDate: filed.electionDate,
            kind: filed.kind,
            party: null,
          },
          filingOpens: filed.filingOpens,
          filingDeadline: filed.filingDeadline,
          filingStatus: filed.filingStatus,
          upcomingElections,
        }),
        t,
        { ...ctx, now: new Date(now) },
      );
    const closed = { opens: '2026-11-17', closes: '2026-12-14', status: 'closed' } as const;
    const later = { opens: '2028-11-13', closes: '2028-12-11', status: 'not_open_yet' } as const;

    it('is that vote, and says that its own filing has closed', () => {
      const soon = on('2027-04-06', 'general', closed);
      const after = on('2029-04-03', 'general', later);
      expect(drawn(after, [soon, after])).toMatchObject({
        label: 'General election',
        value: 'Tuesday, April 6, 2027',
        line: 'Filing closed Mon, Dec 14.',
        daysLeft: null,
      });
      // Nobody files for a runoff, so nothing is said of it.
      const runoff = on('2027-04-06', 'general_runoff', null);
      expect(drawn(after, [runoff, after])).toMatchObject({ line: null });
    });

    it('is the window with its own vote, where that window comes first', () => {
      const soon = on('2027-04-06', 'general', closed);
      const after = on('2027-11-02', 'general', {
        opens: '2026-12-01',
        closes: '2027-01-08',
        status: 'open',
      });
      expect(drawn(after, [soon, after])).toMatchObject({
        label: 'Filing closes',
        line: 'General election, Nov 2, 2027',
        daysLeft: { count: '9' },
      });
    });

    it('is the window of a later vote only with that vote, once the first is over', () => {
      const soon = on('2027-04-06', 'general', closed);
      const after = on('2029-04-03', 'general', later);
      expect(drawn(after, [soon, after], '2027-04-07T17:00:00.000Z')).toMatchObject({
        label: 'Filing opens',
        line: 'General election, Apr 3, 2029',
      });
    });

    it('names under the window the primary that comes before the general election filed for', () => {
      const window = { opens: '2026-12-01', closes: '2027-01-08', status: 'open' } as const;
      const primary = on('2027-05-04', 'primary', null);
      const general = on('2027-11-02', 'general', window);
      expect(drawn(general, [primary, general])).toMatchObject({
        label: 'Filing closes',
        line: 'Primary, May 4, 2027',
      });
    });
  });

  it('says that a day was worked out only as an expected day', () => {
    const [vote] = OFFICE.upcomingElections;
    if (vote?.electionDateMeta == null) throw new Error('expected a vote with a source');
    const office = officeWith({
      nextElectionDetail: null,
      filingStatus: 'closed',
      upcomingElections: [
        {
          ...vote,
          electionDateMeta: {
            ...vote.electionDateMeta,
            confidence: 'low',
            derived: { rule: 'result_cycle', inputCount: 1 },
          },
        },
      ],
    });
    expect(presentNextDate(office, t, ctx)?.value).toBe('Expected Tuesday, April 6, 2027');
  });

  it('says the later votes too, where a primary comes before the general election', () => {
    const [vote] = OFFICE.upcomingElections;
    if (vote === undefined) throw new Error('the fixture has a vote');
    const on = (electionDate: string, kind: typeof vote.kind) => ({
      ...vote,
      id: `${kind}-${electionDate}`,
      electionDate,
      kind,
      candidatesCount: 0,
    });
    const primary = on('2027-05-04', 'primary');
    const runoff = on('2027-06-01', 'primary_runoff');
    const general = on('2027-11-02', 'general');
    const votes = (upcomingElections: OfficeDetail['upcomingElections'], over = {}) =>
      presentVotes(officeWith({ upcomingElections, ...over }), t, ctx);
    // A runoff that may not be held is not the line's.
    expect(votes([primary, runoff, general])?.line).toBe('General election, Nov 2, 2027');
    expect(votes([primary, runoff, general])?.rows.map(({ kind }) => kind)).toEqual([
      'Primary',
      expect.stringMatching(/runoff/iu),
      'General election',
    ]);
    expect(votes([general])).toBeNull();
    expect(votes([primary, general], { retiredAt: '2026-01-01T00:00:00.000Z' })).toBeNull();
  });

  it('says that a closing day two sources differ on is unavailable, with the vote under it', () => {
    const { office } = dataOf(fixtures.officeDeadlineConflict);
    expect(presentNextDate(office, t, ctx)).toMatchObject({
      label: 'Filing closes',
      value: 'Date unavailable',
      line: expect.stringMatching(/, \w{3} \d{1,2}, 20\d\d$/u) as unknown,
      daysLeft: null,
    });
    expect(
      presentNextDate({ ...office, upcomingElections: [], nextElection: null }, t, ctx),
    ).toMatchObject({ label: 'Filing closes', value: 'Date unavailable', line: null });
  });

  it('calls a disputed filing closed only once the later day has passed, and names no day', () => {
    const { office } = dataOf(fixtures.officeDeadlineConflict);
    const at = (now: string) => presentNextDate(office, t, { ...ctx, now: new Date(now) });
    // The sources give November 27 and November 30.
    expect(at('2026-11-29T17:00:00.000Z')).toMatchObject({
      label: 'Filing closes',
      value: 'Date unavailable',
    });
    const after = at('2026-12-01T17:00:00.000Z');
    expect(after?.label).not.toBe('Filing closes');
    expect(after?.line).toBe('Filing closed');
  });

  it('keeps the day where the sources differ on the write-in deadline alone', () => {
    const { office } = dataOf(fixtures.officeDeadlineConflict);
    const { nextElectionDetail: detail } = office;
    const [own] = detail?.tracks ?? [];
    const [entry] = detail?.deadlineConflict ?? [];
    if (detail === null || own === undefined || entry === undefined) throw new Error('no dispute');
    const drawn = presentNextDate(
      {
        ...office,
        nextElectionDetail: {
          ...detail,
          tracks: [own, { ...own, track: 'write_in' }],
          deadlineConflict: [{ ...entry, track: 'write_in' }],
        },
      },
      t,
      ctx,
    );
    expect(drawn).toMatchObject({
      label: 'Filing closes',
      daysLeft: { count: '12' },
    });
    expect(drawn?.value).not.toBe('Date unavailable');
  });

  it('says who sets the day, or when in the year it falls, where that is why there is no date', () => {
    const { office } = dataOf(fixtures.officeNoDateWindow);
    expect(presentNextDate(office, t, ctx)).toMatchObject({
      label: 'Next election',
      value: 'Yearly election, usually in January or February',
      daysLeft: null,
    });
    const of = (reason: NonNullable<OfficeDetail['noDate']>['reason']) =>
      presentNextDate(
        { ...office, noDate: { reason, from: null, to: null, dates: null, filingWindows: null } },
        t,
        ctx,
      );
    expect(of('set_locally')?.value).toMatch(/^(?:The \S+ sets its own e|E)lection day/u);
    // A year nobody knows is no fact of the office.
    expect(of('year_unknown')).toBeNull();
    expect(of('part_unknown')).toBeNull();
  });

  it('is nothing where no date is known, and on an office that is no longer there', () => {
    expect(presentNextDate(UNKNOWN, t, ctx)).toBeNull();
    expect(presentNextDate(dataOf(fixtures.officeRetired).office, t, ctx)).toBeNull();
    expect(presentNextDate(dataOf(fixtures.officeEnded).office, t, ctx)).toBeNull();
  });

  it('the way to where to vote stands once a vote is near, never without one', () => {
    const wayOf = (over: Partial<OfficeDetail>) => presentWhereToVote(officeWith(over), t, ctx);
    const voterInfoUrl = 'https://example.test/fixture-where-to-vote';
    const near = OFFICE.upcomingElections.map((each) => ({ ...each, electionDate: '2027-03-15' }));
    expect(wayOf({ voterInfoUrl, upcomingElections: near })).toEqual({
      label: 'Where to vote',
      href: voterInfoUrl,
    });
    expect(wayOf({ voterInfoUrl: null, upcomingElections: near })).toBeNull();
    // April 6 is 142 days away.
    expect(wayOf({ voterInfoUrl })).toBeNull();
    expect(wayOf({ voterInfoUrl, upcomingElections: [], nextElection: null })).toBeNull();
    // An answer from before the field was sent.
    const older: Partial<OfficeDetail> = officeWith({ upcomingElections: near });
    delete older.voterInfoUrl;
    expect(presentWhereToVote(older as OfficeDetail, t, ctx)).toBeNull();
  });
});

describe('an open seat', () => {
  const said = (office: OfficeDetail, holders: OfficeReadyData['officeholders'] = []) =>
    presentOpenSeat(office, holders, t, 'en');

  it('is said only where the seat is known to be vacant', () => {
    expect(said(officeWith({ openSeat: 'vacant' }), READY.officeholders)).toMatchObject({
      title: 'Open seat',
      line: 'seat is vacant',
    });
    // A count of terms and a list without the holder prove no open seat.
    for (const openSeat of ['term_limited', 'not_running', null] as const) {
      expect(said(officeWith({ openSeat }), READY.officeholders), String(openSeat)).toBeNull();
    }
  });

  it('nobody on file is no vacancy: the page says that no holder is listed', () => {
    const nobody = { ...UNKNOWN, featuredOfficeholder: null, openSeat: null };
    expect(said(nobody)).toMatchObject({ title: 'Holder not listed', line: null });
    // Of an office that is gone nobody is looked for.
    expect(said({ ...nobody, retiredAt: '2026-01-01T00:00:00.000Z' })).toBeNull();
    expect(said({ ...nobody, endedOn: '2026-01-01' })).toBeNull();
  });

  it('gives way to a featured holder where the page lists nobody', () => {
    const featured = DEPTH.office.featuredOfficeholder;
    if (featured === null) throw new Error('the fixture has a featured holder');
    const office = { ...DEPTH.office, featuredHolderTermEndedOn: null, openSeat: null };
    expect(said(office)).toMatchObject({ title: featured.name, line: 'Current holder' });
    expect(said(office, DEPTH.officeholders)).toBeNull();
    // The term of the one on file ended by law and nobody is on file after them.
    expect(said({ ...office, featuredHolderTermEndedOn: '2027-01-04' })?.title).toBe(
      'Holder not listed',
    );
  });
});

describe('the notices', () => {
  it('are none on a listed office, with or without what we know of it', () => {
    expect(presentNotices(OFFICE, t)).toEqual([]);
    expect(presentNotices(officeWith({ placeholder: true }), t)).toEqual([]);
    expect(presentNotices(dataOf(fixtures.officeMinimal).office, t)).toEqual([]);
  });

  it('say that an office is no longer listed', () => {
    expect(presentNotices(dataOf(fixtures.officeRetired).office, t).map(({ key }) => key)).toEqual([
      'retired',
    ]);
  });

  it('say who elects a precinct seat of a party', () => {
    const data = dataOf(fixtures.officePrecinctSeat);
    expect(presentNotices(data.office, t, data.depth.partySeat).at(-1)).toMatchObject({
      kind: 'info',
      text: 'Only Democratic voters in Precinct 4-12 elect this seat.',
      testID: 'office.notice-party-seat',
    });
    expect(presentNotices(DEPTH.office, t, DEPTH.depth.partySeat)).toEqual([]);
  });
});

describe('what the office is', () => {
  it('is one sentence, the pay and the term', () => {
    const about = presentAbout(OFFICE, t, ctx);
    expect(about.description).toBe(OFFICE.powers[0]?.description);
    expect(about.filled).toBeNull();
    expect(about.facts.map((fact) => [fact.label, fact.value.text, fact.line ?? null])).toEqual([
      ['Pay', '$52,900', 'a year, plus benefits'],
      ['Term', '4 years', null],
    ]);
  });

  it('draws only what is known', () => {
    expect(presentAbout(UNKNOWN, t, ctx).facts).toEqual([]);
    expect(presentAbout(officeWith({ termYears: null }), t, ctx).facts).toHaveLength(1);
  });

  it('party seat by caucus', () => {
    expect(presentAbout(dataOf(fixtures.officePartySelection).office, t, ctx).filled).toBe(
      'Filled at a party caucus, not by filing.',
    );
  });

  it('pay figure compacts from $100,000', () => {
    expect(formatPayFigure(17_400_000, t, ctx)).toBe('$174K');
    expect(formatPayFigure(5_290_000, t, ctx)).toBe('$52,900');
    expect(formatBudgetFigure(8_400_000_000, t, ctx)).toBe('$84M');
    expect(formatBudgetFigure(99_999_900, t, ctx)).toBe('$999,999');
  });

  it('shows a daily stipend in its stated unit', () => {
    const stipend = officeWith({
      payKind: 'stipend',
      payAnnualCents: null,
      payAmountCents: 12000,
      payPeriod: 'day',
      benefits: null,
    });
    expect(presentPayFact(stipend, t, ctx)).toMatchObject({
      value: { text: '$120' },
      line: 'per day of service',
    });
  });

  it('an unpaid office says so', () => {
    expect(presentPayFact(officeWith({ payKind: 'none' }), t, ctx)).toMatchObject({
      value: { text: 'Unpaid' },
      testID: 'office.field-payAmountCents',
    });
  });

  it('the most the law allows is never the pay itself', () => {
    const data = dataOf(fixtures.officePayUpTo);
    expect(presentPayFact(data.office, t, ctx, data.depth)).toMatchObject({
      label: 'Pay',
      value: { text: '$12,000', about: false },
      qualifier: 'upTo',
      line: 'a year, the most the law allows',
    });
    // The maximum is the figure: no second row repeats it.
    expect(presentPay(data.office, t, ctx, data.depth).map(({ key }) => key)).not.toContain(
      'payMaxCents',
    );
  });

  it('nor is the least the law allows, which gives way to a known maximum', () => {
    const data = dataOf(fixtures.officePayAtLeast);
    expect(presentPayFact(data.office, t, ctx, data.depth)).toMatchObject({
      value: { text: '$30,000' },
      qualifier: 'atLeast',
      line: 'a year, the least the law allows',
      testID: 'office.field-payMinCents',
    });
    const capped = { ...data.office, payMaxCents: 6_000_000, payMaxPeriod: 'year' as const };
    expect(JSON.stringify(presentPayFact(capped, t, ctx))).not.toContain('30,000');
  });

  it('says no pay and no term that two sources differ on', () => {
    const { office } = dataOf(fixtures.officeDisputedPay);
    expect(presentPayFact(office, t, ctx)).toBeNull();
    expect(presentAbout(disputed(OFFICE, 'termYears'), t, ctx).facts.map(({ key }) => key)).toEqual(
      ['payAmountCents'],
    );
  });
});

describe('pay and time in detail', () => {
  const row = (office: OfficeDetail, key: string): string | null | undefined =>
    presentPay(office, t, ctx).find((each) => each.key === key)?.value.text;

  it('the rows of the ready office say what the top of the page does not', () => {
    const rows = presentPay(OFFICE, t, ctx);
    expect(rows.map((each) => [each.label, each.value.text])).toEqual([
      ['Hours', '20 hours a week'],
      ['Benefits', 'Health insurance and Retirement'],
      ['Fits around a job', 'Likely'],
      ['Meets', 'In the daytime'],
      ['Pay over one term', '$211,600'],
    ]);
    expect(row(officeWith({ fullTime: true }), 'hoursPerWeek')).toBe('Full-time');
  });

  it('the most the pay can rise to is the first row', () => {
    expect(presentPay(DEPTH.office, t, ctx, DEPTH.depth)[0]).toMatchObject({
      key: 'payMaxCents',
      label: 'Can rise to',
      value: { text: '$60,000 a year', about: false },
    });
  });

  it('benefits, the job beside it and when the office meets', () => {
    expect(row(officeWith({ benefits: [] }), 'benefits')).toBe('None');
    expect(row(officeWith({ benefits: null }), 'benefits')).toBeUndefined();
    expect(row(officeWith({ fitsDayJob: 'no' }), 'fitsDayJob')).toBe('No');
    expect(row(officeWith({ fitsDayJob: null }), 'fitsDayJob')).toBeUndefined();
    expect(row(officeWith({ meetingTimes: ['evenings', 'weekends'] }), 'meetingTimes')).toBe(
      'In the evenings and on weekends',
    );
    for (const meetingTimes of [null, []]) {
      expect(row(officeWith({ meetingTimes }), 'meetingTimes')).toBeUndefined();
    }
  });

  it('draws nothing nobody knows, and nothing two sources differ on', () => {
    expect(presentPay(UNKNOWN, t, ctx)).toEqual([]);
    expect(row(disputed(OFFICE, 'benefits'), 'benefits')).toBeUndefined();
    // What follows from a value goes with it.
    expect(row(disputed(OFFICE, 'termYears'), 'termPayCents')).toBeUndefined();
  });
});

describe('what it controls, its budget and its board', () => {
  it('each power by its name, how far the office decides it and what it means', () => {
    const WORDS = { 3: 'Decides this', 2: 'Shares the decision', 1: 'Indirect' } as const;
    expect(
      presentControls(OFFICE, t).map(({ title, share, description }) => [
        title,
        share,
        description,
      ]),
    ).toEqual(
      OFFICE.powers.map((power) => [power.name, WORDS[power.relevance], power.description]),
    );
    const [power] = OFFICE.powers;
    if (power === undefined) throw new Error('the fixture has a power');
    for (const relevance of [1, 2, 3] as const) {
      const [row] = presentControls(officeWith({ powers: [{ ...power, relevance }] }), t);
      expect(row?.share).toBe(WORDS[relevance]);
    }
    expect(presentControls(officeWith({ powers: [] }), t)).toEqual([]);
  });

  it('the budget with its year, where one is known and undisputed', () => {
    expect(presentBudget(OFFICE, t, ctx)).toEqual({
      label: 'Budget, 2024',
      value: { text: '$84M', about: false },
      testID: 'office.field-budget',
    });
    const none = officeWith({ budget: { cents: null, year: null, meta: null } });
    expect(presentBudget(none, t, ctx)).toBeNull();
    // Sources that differ on it, and one past its target beside them.
    expect(presentBudget(dataOf(fixtures.officeStaleFacts).office, t, ctx)).toBeNull();
  });

  it('board rows', () => {
    const rows = presentBoard(dataOf(fixtures.officeBoard).office, t);
    expect(rows?.map((each) => `${each.label}: ${String(each.value.text)}`)).toEqual([
      'Seats up next: 3 of 7 seats are up',
      'Majority: 4 make a majority',
      'Democratic: 4 members',
      'Republican: 3 members',
    ]);
    expect(rows?.map((each) => each.testID)).toEqual([
      'office.field-seatsUpNext',
      'office.field-majority',
      'office.field-party-democratic',
      'office.field-party-republican',
    ]);
    expect(presentBoard(OFFICE, t)).toBeNull();
  });
});

describe('who holds it', () => {
  it('is a name with the year, the end of the term and the party on one line', () => {
    const [row] = holdersOf(DEPTH);
    expect(row).toMatchObject({
      person: {
        name: 'Carol Wynn',
        line: 'In office since 2019 · term ends Jan 4, 2027 · Democratic',
        note: null,
        tag: null,
        action: null,
      },
      retention: null,
      leaving: null,
    });
    // The holder of a one-seat office stands at the top alone.
    expect(standsAlone(DEPTH)).toBe(true);
    expect(standsAlone(dataOf(fixtures.officeCouncil))).toBe(false);
    expect(presentHeldBy(DEPTH, t, 'en')).toBeNull();
  });

  it('a holder whose term ended is not said to hold the office today', () => {
    const [first] = DEPTH.office.officeholders;
    const [item] = DEPTH.officeholders;
    const meta = OFFICE.fieldMeta.termYears;
    if (first === undefined || item === undefined || meta === undefined) {
      throw new Error('the depth fixture has a holder');
    }
    const holder = {
      ...first,
      termEndedOn: '2027-01-04',
      fieldMeta: { ...first.fieldMeta, termEndedOn: meta },
    };
    const office = { ...DEPTH.office, officeholders: [holder] };
    // The API counts the days: a clock that runs behind it changes nothing.
    const [row] = holdersOf({
      ...DEPTH,
      office,
      officeholders: [{ ...item, holder }],
      depth: officeDepthOf(office),
    });
    expect(row?.person.line).toMatch(/^Took office 2019 · term ran to Jan 4, 2027/u);
    expect(row?.person.note).toBeNull();
  });

  it('a term end that is past is never said as ahead, by the calendar of the office', () => {
    const lineOn = (now: string, timezone: string, seatLabel: string | null = null) =>
      holdersOf(
        {
          ...DEPTH,
          office: {
            ...DEPTH.office,
            jurisdiction: { ...DEPTH.office.jurisdiction, timezone },
          },
          officeholders: DEPTH.officeholders.map((item) => ({
            ...item,
            holder: { ...item.holder, seatLabel },
          })),
        },
        new Date(now),
      )[0]?.person.line;
    const NY = 'America/New_York';
    const ahead = 'In office since 2019 · term ends Jan 4, 2027 · Democratic';
    const past = 'In office since 2019 · term ran to Jan 4, 2027 · Democratic';
    expect(lineOn('2027-01-03T17:00:00Z', NY)).toBe(ahead);
    expect(lineOn('2027-01-04T17:00:00Z', NY)).toBe(ahead);
    // 02:00 UTC on January 5 is still January 4 in New York; 06:00 UTC is not.
    expect(lineOn('2027-01-05T02:00:00Z', NY)).toBe(ahead);
    expect(lineOn('2027-01-05T06:00:00Z', NY)).toBe(past);
    expect(lineOn('2027-01-05T06:00:00Z', 'Pacific/Honolulu')).toBe(ahead);
    expect(lineOn('2027-01-05T17:00:00Z', NY, 'Seat 2')).toBe(
      'Seat 2 · In office since 2019 · term ran to Jan 4, 2027 · Democratic',
    );
  });

  it('a default term end is not stated, and nobody is said to hold the office past it', () => {
    const [item] = DEPTH.officeholders;
    const [each] = DEPTH.depth.holders;
    const sure = each?.termEndsOn.proof;
    const read = sure?.meta;
    if (item === undefined || each === undefined || !sure || !read) {
      throw new Error('the fixture has a holder with a sourced term end');
    }
    const lineOn = (
      now: string,
      meta: FieldMeta | null,
      since: string | null = '2019-01-07',
      seatLabel: string | null = null,
    ): string | undefined =>
      holdersOf(
        { ...DEPTH, officeholders: [{ ...item, holder: { ...item.holder, since, seatLabel } }] },
        new Date(now),
        {
          ...DEPTH.depth,
          holders: [
            {
              ...each,
              since: { value: since, proof: null },
              termEndsOn: { value: '2027-01-04', proof: meta === null ? null : { ...sure, meta } },
            },
          ],
        },
      )[0]?.person.line?.replace(' · Democratic', '');
    const BEFORE = '2027-01-03T17:00:00Z';
    const AFTER = '2027-01-06T17:00:00Z';
    // Read from a page without a quote, and from a page whose address is kept back: stated alike.
    const low: FieldMeta = { ...read, quote: null, confidence: 'low' };
    const withheld: FieldMeta = { ...read, sourceUrl: null, sourceWithheld: true };
    for (const meta of [read, low, withheld]) {
      expect(lineOn(BEFORE, meta)).toBe('In office since 2019 · term ends Jan 4, 2027');
      expect(lineOn(AFTER, meta)).toBe('In office since 2019 · term ran to Jan 4, 2027');
      expect(lineOn(AFTER, meta, null)).toBe('Term ran to Jan 4, 2027');
    }
    for (const meta of [null, { ...low, sourceUrl: null }]) {
      expect(lineOn(BEFORE, meta)).toBe('In office since 2019');
      expect(lineOn(BEFORE, meta, null)).toBe('Current holder');
      expect(lineOn(AFTER, meta)).toBe('Took office 2019');
      expect(lineOn(AFTER, meta, null)).toBe('Last known holder');
      expect(lineOn(BEFORE, meta, '2019-01-07', 'Seat 2')).toBe('Seat 2 · In office since 2019');
      expect(lineOn(AFTER, meta, '2019-01-07', 'Seat 2')).toBe('Seat 2');
    }
    // A date before the holder took the seat is of another term.
    expect(lineOn(BEFORE, read, '2027-01-05')).toBe('In office since 2027');
  });

  it('a name another source disputes is the last known holder, and never said to be in office', () => {
    const data = dataOf(fixtures.officeNameChecked);
    const [each, ...others] = data.depth.holders;
    if (each?.name == null) throw new Error('the fixture has the proof of a name');
    const [row] = holdersOf(data, ctx.now, {
      ...data.depth,
      holders: [{ ...each, name: { ...each.name, disputed: true } }, ...others],
    });
    expect(row?.person.line).toMatch(/^Last known holder/u);
  });

  it('a party the sources differ on, or that nobody knows, is not said; a fusion is one word', () => {
    const party = (vm: OfficeViewModel): string | null | undefined =>
      holdersOf(dataOf(vm))[0]?.person.line;
    expect(party(fixtures.officePartyConflict)).not.toMatch(/Democratic|Independent|differ/u);
    expect(party(fixtures.officeFusion)).toMatch(/ · Democratic, Working families$/u);
    const [each] = DEPTH.depth.holders;
    if (each === undefined) throw new Error('the fixture has a holder');
    const [unknown] = holdersOf(DEPTH, ctx.now, {
      ...DEPTH.depth,
      holders: [
        {
          ...each,
          party: { ...each.party, party: null, fusion: [], proof: null, sourceUrl: null },
        },
      ],
    });
    expect(unknown?.person.line).toBe('In office since 2019 · term ends Jan 4, 2027');
  });

  it('a holder who leaves says so where a source states it, never where we counted the terms', () => {
    const [item] = DEPTH.officeholders;
    const meta = OFFICE.fieldMeta.termYears;
    if (item === undefined || meta === undefined) throw new Error('the fixture has a holder');
    const said = (
      reason: 'term_limited' | 'not_running',
      over: Partial<FieldMeta> = {},
    ): string | null | undefined =>
      holdersOf({
        ...DEPTH,
        officeholders: [
          {
            ...item,
            holder: {
              ...item.holder,
              leaving: { reason, meta: { ...meta, ...over } },
            },
          },
        ],
      })[0]?.leaving;
    const derived = { rule: 'fixture', inputCount: 2 } as unknown as FieldMeta['derived'];
    expect(said('term_limited')).toBe(t('office:holder.termLimited'));
    expect(said('not_running')).toBe(t('office:holder.notRunning'));
    expect(said('term_limited', derived === undefined ? {} : { derived })).toBeNull();
    expect(said('not_running', { conflict: CONFLICT })).toBeNull();
  });

  it('a judge who faces a vote to stay says its day', () => {
    expect(holdersOf(dataOf(fixtures.officeRetention))[0]?.retention).toBe(
      'Faces a retention vote on Nov 7, 2028.',
    );
  });

  it('a winner says the first day until it has passed, and then never that they took the seat', () => {
    const { incomingWinners } = dataOf(fixtures.officeIncoming).office;
    const office = officeWith({
      incomingWinners,
      jurisdiction: { ...OFFICE.jurisdiction, timezone: 'America/New_York' },
    });
    const lineAt = (at: string, over: Partial<OfficeDetail> = {}): string | null | undefined =>
      presentIncoming({ ...office, ...over }, t, { ...ctx, now: new Date(at) })[0]?.line;
    const ahead = 'Elected, term begins on Jan 5, 2027';
    expect(lineAt('2026-12-28T17:00:00Z')).toBe(ahead);
    // The first day lasts until midnight in the office's own zone.
    expect(lineAt('2027-01-06T04:59:00Z')).toBe(ahead);
    expect(lineAt('2027-01-06T05:01:00Z')).toBe('Elected for the term that began on Jan 5, 2027');
    const unknown = incomingWinners && { ...incomingWinners, takesOfficeOn: null };
    expect(lineAt('2027-01-06T05:01:00Z', { incomingWinners: unknown })).toBe('Elected');
    expect(presentIncoming(OFFICE, t, ctx)).toEqual([]);
  });

  it('several winners are a row each, with the day of their own election', () => {
    const board = presentIncoming(dataOf(fixtures.officeIncomingBoard).office, t, ctx);
    expect(board.map((row) => row.testID)).toEqual([
      'office.incoming-1',
      'office.incoming-2',
      'office.incoming-3',
    ]);
    expect(board.every((row) => row.href === null)).toBe(true);
    const runoff = presentIncoming(dataOf(fixtures.officeIncomingRunoff).office, t, ctx);
    expect(runoff.map(({ name, line }) => [name, line])).toEqual([
      ['Teodoro Reyes Jr.', 'Elected'],
      ['Fern Okafor', 'Elected, term begins on Jan 5, 2027'],
    ]);
  });
});

describe('the official pages', () => {
  it('have the words of their government', () => {
    const town = officeWith({
      jurisdiction: { ...OFFICE.jurisdiction, kind: 'city', name: 'Wren town' },
      bodyPageUrl: 'https://www.wren.example.test/council',
      contactUrl: 'https://www.wren.example.test/contact',
    });
    expect(presentOfficialLinks(town, t).map(({ label, href }) => [label, href])).toEqual([
      ['Official page', 'https://www.wren.example.test/council'],
      ['Contact the town', 'https://www.wren.example.test/contact'],
    ]);
    // The contact block holds the contact page where the page has one.
    expect(presentOfficialLinks(town, t, true)).toHaveLength(1);
    expect(presentOfficialLinks({ ...town, contactUrl: null }, t)).toHaveLength(1);
    expect(presentOfficialLinks({ ...town, bodyPageUrl: null, contactUrl: null }, t)).toEqual([]);
  });
});

describe('who is running', () => {
  const runningOf = (data: OfficeReadyData) =>
    presentRunning(
      data.candidates,
      data.declaredRunners,
      t,
      ctx,
      candidatePartyOf(data.office, data.depth),
    );

  it('has no row and no head where nobody is on file, and never says that nobody filed', () => {
    const running = runningOf(READY);
    expect(running).toEqual({ count: '0', rows: [], showAll: null, declared: null });
  });

  it('declared runners are counted, and a person who only says so has not filed', () => {
    const running = runningOf(dataOf(fixtures.officeDeclaredRunners));
    expect(running.count).toBe('2');
    expect(running.rows).toEqual([]);
    expect(running.declared?.head).toBe("Says they're running");
    expect(running.declared?.showAll).toBeNull();
    // Each is a plain person row marked as not verified, and a link to the account's page.
    expect(running.declared?.rows).toMatchObject([
      {
        name: 'Ames Fixture',
        handle: 'test_ames',
        tag: { label: 'Not verified', variant: 'outline' },
        href: '/u/test_ames',
        testID: 'office.declared-runner-0',
      },
      {
        name: null,
        handle: 'test_bell',
        tag: { label: 'Not verified', variant: 'outline' },
        href: '/u/test_bell',
        testID: 'office.declared-runner-1',
      },
    ]);
  });

  it('a runner who claimed a person links to that person, after the people who filed', () => {
    const running = runningOf(dataOf(fixtures.officeCandidatesAndDeclared));
    expect(running.count).toBe('2');
    expect(running.rows).toHaveLength(1);
    expect(running.declared?.rows.map((row) => [row.name, row.href, row.testID])).toEqual([
      ['Cruz Fixture', '/c/cruz-fixture', 'office.declared-runner-0'],
    ]);
  });

  it('show all the declared runners', () => {
    const onShowAll = vi.fn();
    const data = dataOf(fixtures.officeDeclaredRunnersMany);
    const running = runningOf({ ...data, declaredRunners: { ...data.declaredRunners, onShowAll } });
    expect(running.count).toBe('23');
    expect(running.declared?.rows).toHaveLength(20);
    expect(running.declared?.showAll).toMatchObject({
      label: 'Show all 23',
      testID: 'office.declared-show-all',
    });
    running.declared?.showAll?.onPress();
    expect(onShowAll).toHaveBeenCalledTimes(1);
    // The filed candidates keep their own control and their own count.
    expect(running.showAll).toBeNull();
  });

  it('show all, with how far each candidacy got and the party', () => {
    const data = dataOf(fixtures.officePointersOff);
    const running = presentRunning(data.candidates, data.declaredRunners, t, ctx);
    expect(running.rows.map((row) => row.line)).toEqual([
      'Filed Nov 12',
      'Registered a campaign committee',
    ]);
    // Every person who filed has the same row id, and no mark and no control.
    for (const row of running.rows) {
      expect(row).toMatchObject({ testID: 'office.candidate-row', tag: null, action: null });
    }
    expect(running.showAll?.label).toBe('Show all 3');
    expect(running.count).toBe('3');
    const depth = runningOf(DEPTH);
    expect(depth.rows).toHaveLength(DEPTH.depth.candidates.length);
    expect(depth.rows[0]?.line).toBe('Filed Nov 12 · Republican');
  });

  it('a filed row is a link to the person, or none for one known from a roster alone', () => {
    const [lee] = dataOf(fixtures.officeCandidates).candidates.entries;
    if (lee === undefined) throw new Error('the fixture holds four filed candidates');
    expect(presentCandidateRow(lee, t, ctx)).toMatchObject({
      name: 'Fixture Candidate Lee',
      handle: null,
      href: '/c/fixture-candidate-lee',
      testID: 'office.candidate-row',
    });
    const roster = { ...lee, entry: { ...lee.entry, href: null } };
    expect(presentCandidateRow(roster, t, ctx).href).toBeNull();
  });

  it('the people of the last ballot stand by name with their party, and nobody is said to have won', () => {
    const { office } = dataOf(fixtures.officeLastBallot);
    const first = presentLastBallot(office, t, ctx, false);
    expect(first).toMatchObject({
      title: 'On the ballot',
      line: 'The vote was on November 3, 2026. The results are not in yet.',
      showAll: 'Show all 6',
      more: null,
    });
    expect(first?.rows).toHaveLength(5);
    const all = presentLastBallot(office, t, ctx, true);
    expect(all?.rows.find((row) => row.name === 'Fixture Candidate Frye')?.line).toContain(
      'Republican',
    );
    expect(all?.showAll).toBeNull();

    const { lastBallot } = office;
    const [one, ...rest] = lastBallot?.people ?? [];
    if (lastBallot === null || one === undefined) throw new Error('expected a ballot');
    const saidOf = (over: Partial<typeof lastBallot>) =>
      presentLastBallot({ ...office, lastBallot: { ...lastBallot, ...over } }, t, ctx, true);
    // Where a file already says how one of them did, only the count of the votes is to come.
    for (const status of ['won', 'lost', 'advanced'] as const) {
      const told = saidOf({ people: [{ ...one, status }, ...rest] });
      expect(told?.line).toBe('The vote was on November 3, 2026. The vote count is not in yet.');
      expect(JSON.stringify(told)).not.toMatch(/\bwon\b|elected|winner/iu);
    }
    // One of them is only on file as having filed.
    expect(saidOf({ people: [{ ...one, status: 'filed' }, ...rest] })?.title).toBe('Filed to run');
    // More people than the answer sends are counted, not dropped.
    expect(saidOf({ peopleCount: 63 })?.more).toBe('And 57 more people');
    // An older server sends no such key.
    const { lastBallot: _none, ...oldest } = office;
    expect(presentLastBallot(oldest as OfficeDetail, t, ctx, true)).toBeNull();
  });

  it('everyone who ran in a past election', () => {
    const { office } = DEPTH;
    const [newest] = office.results;
    if (newest === undefined) {
      throw new Error('the fixture has a result');
    }
    const people = (change: Partial<typeof newest>, on = office): unknown =>
      presentResultPeople(on, { ...newest, ...change }, t, ctx);
    const [holder, challenger] = [
      { name: 'Fixture Holder', party: 'democratic', votes: 6000, winner: true },
      { name: 'Fixture Challenger', party: 'republican', votes: 3000, winner: false },
    ];
    const writeIns = { name: 'Write-ins', party: null, votes: 1000, winner: false };
    const candidates = [challenger, writeIns, holder];
    // By votes, each with a share while the list holds every vote; the write-ins name nobody.
    expect(people({ candidates, totalVotes: 10000, contested: true, certified: true })).toEqual({
      unofficial: null,
      rows: [
        {
          key: '0:Fixture Holder',
          name: 'Fixture Holder',
          party: 'Democratic',
          outcome: 'Won',
          votes: '6,000 votes',
          share: '60.0%',
        },
        {
          key: '1:Fixture Challenger',
          name: 'Fixture Challenger',
          party: 'Republican',
          outcome: null,
          votes: '3,000 votes',
          share: '30.0%',
        },
        {
          key: 'other',
          name: 'Other votes',
          party: null,
          outcome: null,
          votes: '1,000 votes',
          share: '10.0%',
        },
      ],
      note: null,
      testID: 'office.result-people',
    });
    // A list that does not add up to the total: no share of anybody, and no talk of why.
    for (const totalVotes of [10001, 9000]) {
      expect(people({ candidates, totalVotes, certified: false })).toMatchObject({
        unofficial: 'Unofficial',
        rows: [{ share: null }, { share: null }, { share: null }],
        note: null,
      });
    }
    // Only the winner is on file of an election others ran in.
    expect(people({ candidates: [holder], totalVotes: 10000, contested: true })).toMatchObject({
      rows: [{ name: 'Fixture Holder', share: null }],
      note: 'Other people ran too.',
    });
    // A ballot that named no parties shows none.
    expect(people({ candidates }, { ...office, partisan: false })).toMatchObject({
      rows: [{ party: null }, { party: null }, { party: null }],
    });
  });
});

describe('how it is won', () => {
  it('by electoral votes, and by two on one ticket', () => {
    const data = dataOf(fixtures.officePresident);
    const electoral = presentElectoral(data.office, t, ctx, data.depth);
    expect(electoral?.number).toMatchObject({
      value: { text: '270', about: false },
      label: 'of 538 electoral votes win it',
      accessibilityLabel: '270 of 538 electoral votes win it.',
      testID: 'office.electoral',
    });
    expect(electoral?.jointTicket).toBeNull();

    // The Vice President's page says the two are elected on one ticket.
    const vice = dataOf(fixtures.officeVicePresident);
    expect(presentElectoral(vice.office, t, ctx, vice.depth)?.jointTicket).toEqual({
      text: 'Elected on one ticket with the President.',
      href: null,
    });
    const { electoral: sent } = vice.depth;
    if (sent === null) {
      throw new Error('the fixture is won by electoral votes');
    }
    const linked = presentElectoral(vice.office, t, ctx, {
      ...vice.depth,
      electoral: {
        ...sent,
        jointTicketWith: {
          id: data.office.id,
          slug: 'fixture-president',
          title: 'President',
          state: 'US',
          jurisdictionName: 'Fixture Nation',
          retiredAt: null,
        },
      },
    });
    expect(linked?.jointTicket?.href).toBe('/office/fixture-president');

    // Any other office has no such block.
    expect(presentElectoral(DEPTH.office, t, ctx, DEPTH.depth)).toBeNull();
  });

  it('by the rule on file, in sentences with no hours, no cost and no estimate', () => {
    for (const [name, vm] of Object.entries(fixtures)) {
      if (vm.status !== 'ready') continue;
      const win = presentWin(vm.data.office, t, 'en');
      for (const line of [win?.line ?? '', ...(win?.sentences ?? [])]) {
        expect(line, name).not.toMatch(/\bhours?\b|\$|estimate|\d to \d|confidence|Ease|count/iu);
      }
    }
  });
});
