import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeSummary, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { createElement, Fragment } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { OfficeActions, OfficeEntry } from '@/lib/view-models/common.types';
import { winLineOf } from '@/lib/view-models/win';
import { closingLineText } from '@/ui/components/deadline-line';

import { WIN_LINE_BUDGET } from './office-win-line';
import {
  LAST_RESULT_FIXTURES,
  OFFICE_DEPTH_FIXTURES,
  OFFICE_FIXTURES,
  WIN_LINE_FIXTURES,
} from './office-summary.fixtures';
import { presentLastResult } from './present-last-result';
import { presentOfficeCard } from './present-office-card';
import type { OfficeCardContext } from './present-office-card';
import { presentWinLine } from './present-win';

// The closing text is pure and lives in C-DeadlineLine's file. The parts that draw the line load
// modules only a page or a phone can, and this project has neither; the text needs none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
// Noon on Sunday, November 15 in New York.
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

const noop = (): void => undefined;

function proof(confidence: FieldMeta['confidence']): FieldMeta {
  return {
    sourceUrl: 'https://wrencounty.example/budget-2026',
    quote: 'A fixture quote.',
    confidence,
    checkedAt: '2026-11-09T15:00:00.000Z',
    ruleCitation: null,
    asOf: '2026-11-09',
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

// An invented office: the County Treasurer of Fixture Wren County in the state ZZ, not yet scored.
const OFFICE: OfficeSummary = {
  id: '01890000-0000-7000-8000-000000000101',
  slug: 'county-treasurer-wren',
  title: 'County Treasurer',
  officeTypeId: 'county-treasurer',
  level: 'county',
  electorate: 'public',
  state: 'ZZ',
  jurisdiction: {
    id: '01890000-0000-7000-8000-000000000102',
    name: 'Fixture Wren County',
    kind: 'county',
    state: 'ZZ',
    website: null,
    timezone: 'America/New_York',
  },
  district: {
    id: '01890000-0000-7000-8000-000000000103',
    tileId: 101,
    name: 'Fixture Wren County',
    level: 'county',
    geometryQuality: 'exact',
  },
  outline: null,
  placeholder: false,
  completeness: null,
  partisan: true,
  partySelection: null,
  seats: 1,
  seatsKnown: true,
  bodySize: null,
  seatsUpNext: 1,
  payAnnualCents: 5290000,
  payKind: 'salary',
  payAmountCents: 5290000,
  payPeriod: 'year',
  payMaxCents: null,
  payMaxPeriod: null,
  payMaxAnnualCents: null,
  payMinCents: null,
  payMinPeriod: null,
  payMinAnnualCents: null,
  paySort: { cents: null, basis: null },
  termPayCents: null,
  effectiveHourlyCents: null,
  hoursPerWeek: 20,
  fitsDayJob: 'likely',
  fullTime: false,
  signaturesRequired: null,
  filingFeeCents: 5000,
  costToRunCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  impactMode: 'personal',
  impactIssueId: null,
  opportunity: null,
  overall: null,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  nextElection: {
    id: '01890000-0000-7000-8000-000000000104',
    electionDate: '2027-04-06',
    kind: 'general',
    party: null,
  },
  nextVote: null,
  filingOpens: null,
  filingDeadline: { date: '2026-11-27', time: '17:00', timezone: 'America/New_York' },
  filingStatus: 'open',
  headlineIssueId: 'public-money',
  issues: [
    { issueId: 'public-money', relevance: 3 },
    { issueId: 'property-taxes', relevance: 3 },
  ],
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  featuredHolderTermEndedOn: null,
  featuredHolderParty: null,
  openSeat: null,
  lastResult: null,
  electoral: null,
  winLine: {
    result: null,
    turnout: null,
    votes: null,
    ballot: null,
    money: null,
    record: null,
    notKnown: ['result', 'votes', 'ballot', 'money', 'record'],
  },
  fieldMeta: { payAnnualCents: proof('high'), filingDeadline: proof('high') },
  retiredAt: null,
  endedOn: null,
  viewer: { following: false, bookmarked: false, running: false, declarationId: null },
};

const ACTIONS: OfficeActions = {
  runState: 'idle',
  runUnavailable: null,
  following: true,
  bookmarked: false,
  onRun: noop,
  onToggleFollow: noop,
  onToggleBookmark: noop,
};

const CANVAS = { element: createElement(Fragment), altText: 'A fixture canvas.' };

const CARD: OfficeCardContext = {
  reason: 'Near you',
  viewerIssueIds: [],
  onOpenSources: noop,
  onOpenEffort: noop,
  testID: 'probe.card',
};

function present(
  over: Partial<OfficeSummary> = {},
  actions: Partial<OfficeActions> = {},
  card: Partial<OfficeCardContext> = {},
) {
  const entry: OfficeEntry = {
    office: { ...OFFICE, ...over },
    href: '/office/county-treasurer-wren',
    actions: { ...ACTIONS, ...actions },
    itemKey: 'office:01890000-0000-7000-8000-000000000101',
  };
  return presentOfficeCard(entry, CANVAS, t, ctx, { ...CARD, ...card });
}

/** What stands between two clauses of a win line. */
const SEPARATOR = ' · ';
/** A contested general on record. */
const WON_BY = LAST_RESULT_FIXTURES.wonBy.lastResult;
/** The treasurer with no win line and no result on record. */
const PLAIN = OFFICE_FIXTURES.known;

/** The card of an office as it is sent. */
function cardOf(office: OfficeSummary) {
  return present(office);
}

describe('presentOfficeCard', () => {
  it('unscored office has no meter row', () => {
    const props = present();
    expect(props.ease).toBeNull();
    expect(props.impact).toBeNull();
    // The rest of the card is whole before scoring.
    expect(props).toMatchObject({
      header: { illustration: 'county-treasurer', reason: 'Near you', match: 'County office' },
      canvas: CANVAS.element,
      altText: 'A fixture canvas.',
      href: '/office/county-treasurer-wren',
      onOpenMenu: null,
      itemKey: 'office:01890000-0000-7000-8000-000000000101',
      testID: 'probe.card',
    });
  });

  it('the last result in words, where no win line is sent', () => {
    // No result on record: the card has no row.
    expect(present().winLine).toBeNull();
    const wonBy: OfficeSummary['lastResult'] = {
      resultId: '01890000-0000-7000-8000-000000000105',
      electionDate: '2024-11-05',
      totalVotes: 52000,
      winnerVotes: 28700,
      marginVotes: 5400,
      marginPoints: 10.4,
      contested: true,
      nobodyElseRan: false,
      certified: true,
      sourceUrl: 'https://wrencounty.example/results-2024',
      checkedAt: '2026-11-09T15:00:00.000Z',
      turnoutRate: null,
      turnoutBasis: null,
      turnoutDenominator: null,
      turnoutAsOf: null,
      turnoutPopulationYear: null,
      turnoutSourceUrl: null,
      turnoutConflict: null,
    };
    expect(present({ lastResult: wonBy }).winLine).toBe(
      'Won by 10.4 points (5,400 votes) in 2024.',
    );
    const cases: readonly Partial<OfficeSummary>[] = [
      { lastResult: wonBy },
      { lastResult: { ...wonBy, certified: false } },
      { lastResult: wonBy, seats: 3 },
      {
        lastResult: {
          ...wonBy,
          contested: false,
          nobodyElseRan: true,
          marginVotes: null,
          marginPoints: null,
        },
      },
      { lastResult: { ...wonBy, marginVotes: null, marginPoints: null } },
    ];
    for (const over of cases) {
      expect(present(over).winLine).toBe(presentLastResult({ ...OFFICE, ...over }, t, ctx));
    }
    // The other rows are the same with a result and without one.
    const { winLine: _with, ...withResult } = present({ lastResult: wonBy });
    const { winLine: _without, ...withoutResult } = present();
    expect(JSON.stringify(withResult)).toBe(JSON.stringify(withoutResult));
  });

  it("the win line in the result line's place", () => {
    const civic = cardOf(WIN_LINE_FIXTURES.civic);
    expect(civic.winLine).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by November 27, 2026 · $50 fee · 0 signatures',
    );
    // The line stands where the last result stood: nothing else of the office changes with it.
    const { winLine: _line, ...withLine } = civic;
    const { winLine: _none, ...without } = cardOf(PLAIN);
    expect(JSON.stringify(withLine)).toBe(JSON.stringify(without));
    // A last result on record gives way to the line: the two are never both said.
    const both = cardOf({ ...WIN_LINE_FIXTURES.civic, lastResult: WON_BY });
    expect(both.winLine).toBe(civic.winLine);
  });

  it('no win line falls back to the last result', () => {
    // Every clause null: the office says how its last general went, as before.
    expect(cardOf({ ...PLAIN, lastResult: WON_BY }).winLine).toBe(
      'Won by 10.4 points (5,400 votes) in 2024.',
    );
    // Neither a line nor a result: no row.
    expect(cardOf(PLAIN).winLine).toBeNull();
    // A ballot clause with nothing in it says nothing, so the result stands.
    const hollow = {
      ...PLAIN,
      lastResult: WON_BY,
      winLine: {
        ...PLAIN.winLine,
        ballot: { deadline: null, feeCents: null, signatures: null },
      },
    };
    expect(cardOf(hollow).winLine).toBe('Won by 10.4 points (5,400 votes) in 2024.');
  });

  it('a long win line keeps every figure whole', () => {
    const whole = presentWinLine(winLineOf(WIN_LINE_FIXTURES.long), t, ctx.locale) ?? '';
    const clauses = whole.split(SEPARATOR);
    const drawn = cardOf(WIN_LINE_FIXTURES.long).winLine ?? '';
    const kept = drawn.split(SEPARATOR);
    // Shorter than the whole line, within its room, and made of whole clauses in their order.
    expect(drawn.length).toBeLessThan(whole.length);
    expect(drawn.length).toBeLessThanOrEqual(WIN_LINE_BUDGET.card);
    expect(drawn).not.toMatch(/…|\.\.\./u);
    expect(kept.every((clause) => clauses.includes(clause))).toBe(true);
    expect(kept).toEqual(clauses.filter((clause) => kept.includes(clause)));
    // Clauses leave from the end; the ballot clause, the last of the line, is the last to go.
    expect(drawn.startsWith('Won by 3,402 votes in 2024 · 31.0% turnout')).toBe(true);
    expect(drawn.endsWith('File by November 27, 2026 · $1,250 fee · 1,500 signatures')).toBe(true);
    expect(drawn).not.toMatch(/Voted yes|raised/u);
    // A line of one clause is never shortened to nothing, whatever its length.
    const lone = {
      ...WIN_LINE_FIXTURES.long,
      winLine: {
        ...WIN_LINE_FIXTURES.long.winLine,
        result: null,
        turnout: null,
        votes: null,
        ballot: null,
        record: null,
      },
    };
    expect(cardOf(lone).winLine).toBe(
      'Carolina Wynn-Abernathy Featherstonehaugh raised $1,152,000 (winners: about $980,000)',
    );
  });

  it('money and record clauses are drawn when sent and absent when null', () => {
    const sent = WIN_LINE_FIXTURES.moneyRecord;
    const roomy = {
      ...sent,
      winLine: { ...sent.winLine, turnout: null, votes: null, ballot: null },
    };
    // As the API sends them, in the line's order, with no word of the app's own.
    expect(cardOf(roomy).winLine).toBe(
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)' +
        ' · Voted yes on Fixture Ord. 2026-14 (Housing costs)',
    );
    const recordOnly = { ...roomy, winLine: { ...roomy.winLine, money: null } };
    expect(cardOf(recordOnly).winLine).toBe(
      'Unopposed in 2024 · Voted yes on Fixture Ord. 2026-14 (Housing costs)',
    );
    const moneyOnly = { ...roomy, winLine: { ...roomy.winLine, record: null } };
    expect(cardOf(moneyOnly).winLine).toBe(
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)',
    );
    // Switched off or held: sent null, and nothing of them is drawn.
    expect(cardOf(WIN_LINE_FIXTURES.civic).winLine).not.toMatch(/raised|Voted|Dana Okafor/u);
  });

  it('the header says why the office is shown and which of the viewer’s issues it decides', () => {
    expect(present({}, {}, { viewerIssueIds: ['property-taxes'] }).header.match).toBe(
      'Matches Property taxes',
    );
    expect(
      present({}, {}, { viewerIssueIds: ['property-taxes', 'public-money'] }).header.match,
    ).toBe('Matches Public money and Property taxes');
    // An office type this build does not know draws the fallback illustration.
    expect(present({ officeTypeId: 'zz-unknown-type' }).header.illustration).toBe('city-council');
  });

  it('the action row carries the entry’s actions', () => {
    const onRun = vi.fn();
    const onToggleFollow = vi.fn();
    const onToggleBookmark = vi.fn();
    const { actions } = present(
      {},
      {
        runState: 'unavailable',
        runUnavailable: 'closed',
        onRun,
        onToggleFollow,
        onToggleBookmark,
      },
    );
    expect(actions).toEqual({
      kind: 'office',
      layout: 'row',
      run: { state: 'unavailable', label: 'Filing closed' },
      following: true,
      bookmarked: false,
      onRun,
      onToggleFollow,
      onToggleBookmark,
      itemKey: 'office:01890000-0000-7000-8000-000000000101',
      testID: 'probe.card-actions',
    });
    expect(present().actions.run).toEqual({ state: 'idle' });
  });

  it('scored office phrases', () => {
    const onOpenEffort = vi.fn();
    const scored = present({ ease: 72, easeConfidence: 'high', impact: 60 }, {}, { onOpenEffort });
    expect(scored.ease).toEqual({
      name: 'Ease',
      score: 72,
      phrase: 'Easier than most',
      onPress: onOpenEffort,
      itemKey: 'office:01890000-0000-7000-8000-000000000101',
    });
    expect(scored.impact).toEqual({
      name: 'Impact',
      score: 60,
      phrase: 'High on Public money',
      onPress: onOpenEffort,
      itemKey: 'office:01890000-0000-7000-8000-000000000101',
    });

    const easeOf = (ease: number, easeConfidence: FieldMeta['confidence'] | null) =>
      present({ ease, easeConfidence, impact: 10 }).ease?.phrase;
    expect(easeOf(50, 'low')).toBe('About: average to win');
    // The thirds: 67 and up, 34 to 66, 33 and down.
    expect(easeOf(100, 'medium')).toBe('Easier than most');
    expect(easeOf(67, 'medium')).toBe('Easier than most');
    expect(easeOf(66, 'medium')).toBe('Average to win');
    expect(easeOf(34, null)).toBe('Average to win');
    expect(easeOf(33, 'high')).toBe('Harder than most');
    expect(easeOf(0, 'high')).toBe('Harder than most');
    expect(easeOf(80, 'low')).toBe('About: easier than most');
    expect(easeOf(12, 'low')).toBe('About: harder than most');

    const impactOf = (impact: number, over: Partial<OfficeSummary> = {}) =>
      present({ ease: 50, easeConfidence: 'high', impact, ...over }).impact?.phrase;
    // High above 50, medium from 25 to 50, low below 25.
    expect(impactOf(51)).toBe('High on Public money');
    expect(impactOf(50)).toBe('Medium on Public money');
    expect(impactOf(25)).toBe('Medium on Public money');
    expect(impactOf(24)).toBe('Low on Public money');
    expect(impactOf(60, { headlineIssueId: null })).toBe('Does not touch your issues');
    // In single-issue mode the phrase names the issue the viewer chose.
    expect(impactOf(60, { impactMode: 'single_issue', impactIssueId: 'schools' })).toBe(
      'High on Schools',
    );
    // An issue this build has no words for leaves the phrase to the meter.
    expect(impactOf(60, { headlineIssueId: 'zz-unknown' })).toBeNull();
  });

  it('one known score still gives both meters, the other not known yet', () => {
    // With no issue on file nothing says what the office decides: neither that it touches none of
    // the viewer's, nor a score. With no other score the row is gone.
    const unread = { impact: 0, headlineIssueId: null, issues: [] };
    for (const impactMode of ['personal', 'single_issue'] as const) {
      const card = present({ ...unread, impactMode, ease: 50, easeConfidence: 'high' });
      expect(card.impact).toMatchObject({ name: 'Impact', score: null, phrase: null });
      expect(present({ ...unread, impactMode, ease: null }).impact).toBeNull();
    }
    const easeOnly = present({ ease: 72, easeConfidence: 'high', impact: null });
    expect(easeOnly.ease?.phrase).toBe('Easier than most');
    expect(easeOnly.impact).toMatchObject({ name: 'Impact', score: null, phrase: null });
    const impactOnly = present({ ease: null, impact: 30 });
    expect(impactOnly.ease).toMatchObject({ name: 'Ease', score: null, phrase: null });
    expect(impactOnly.impact?.phrase).toBe('Medium on Public money');
  });

  it('cost line forms', () => {
    const costOf = (over: Partial<OfficeSummary>) => present(over).costLine;
    expect(costOf({ filingFeeCents: 5000, costToRunCents: null })).toBe('$50 to file.');
    expect(costOf({ filingFeeCents: 0, costToRunCents: null })).toBe('No filing fee.');
    expect(costOf({ filingFeeCents: null, costToRunCents: 120000 })).toBeNull();
    // With the cost to run, which is always an estimate.
    expect(costOf({ filingFeeCents: 5000, costToRunCents: 120000 })).toBe(
      '$50 to file. About $1,200 to run.',
    );
    expect(costOf({ filingFeeCents: 0, costToRunCents: 120000 })).toBe(
      'No filing fee. About $1,200 to run.',
    );
    expect(costOf({ filingFeeCents: 5000, costToRunCents: 120000, signaturesRequired: 25 })).toBe(
      '$50 to file. 25 signatures. About $1,200 to run.',
    );
    expect(costOf({ filingFeeCents: 5000, costToRunCents: 120000, signaturesRequired: 1 })).toBe(
      '$50 to file. 1 signature. About $1,200 to run.',
    );
    // Signatures are named only beside a fee and a cost.
    expect(costOf({ filingFeeCents: 5000, costToRunCents: null, signaturesRequired: 25 })).toBe(
      '$50 to file.',
    );
    expect(costOf({ filingFeeCents: 1250, costToRunCents: null })).toBe('$12.50 to file.');
  });

  it('closing line', () => {
    expect(present().closingLine).toBe(
      closingLineText({ state: 'open', date: 'Fri, Nov 27', time: '5:00 pm Eastern' }, t),
    );
    expect(present().closingLine).toBe(
      'Filing closes Fri, Nov 27 at 5:00 pm Eastern. Confirm with your election office.',
    );
    // No closing hour is said where no source states one.
    expect(
      present({ filingDeadline: { date: '2026-11-27', time: null, timezone: null } }).closingLine,
    ).toBe('Filing closes Fri, Nov 27. Confirm with your election office.');

    const none = present({ filingStatus: 'no_election', filingDeadline: null, nextElection: null });
    expect(none.closingLine).toBe(closingLineText({ state: 'none', date: null, time: null }, t));
    expect(none.closingLine).toBe('Next election not known yet.');
    // None is looked for of an office that is no longer listed: the Run button says that it is not.
    expect(
      present({
        retiredAt: '2026-10-01T00:00:00.000Z',
        filingStatus: 'no_election',
        filingDeadline: null,
        nextElection: null,
      }).closingLine,
    ).toBeNull();

    // Of a government that has ended the day is known, and no next election is awaited.
    const ended = present({
      endedOn: '2026-06-30',
      filingStatus: 'no_election',
      filingDeadline: null,
      nextElection: null,
    });
    expect(ended.closingLine).toBe(
      'This government ended on June 30, 2026. No one can run for this office.',
    );

    // The status says closed on the last day itself, before the window's own count does.
    const closed = present({
      filingStatus: 'closed',
      filingDeadline: { date: '2026-11-15', time: null, timezone: 'America/New_York' },
    });
    expect(closed.closingLine).toBe(
      closingLineText({ state: 'closed', date: 'Sun, Nov 15', time: null }, t),
    );
    expect(closed.closingLine).toBe('Filing closed Sun, Nov 15.');
    // A deadline that has passed reads closed whatever the status still says.
    expect(
      present({ filingDeadline: { date: '2026-11-02', time: null, timezone: null } }).closingLine,
    ).toBe('Filing closed Mon, Nov 2.');

    expect(present({ filingStatus: 'dates_not_known', filingDeadline: null }).closingLine).toBe(
      'Filing deadline not known yet. Confirm with your election office.',
    );
    // A party seat says where it is filled, and only while no next election is known.
    const seat = {
      partySelection: 'party_meeting',
      filingStatus: 'dates_not_known',
      filingDeadline: null,
    } as const;
    expect(present({ ...seat, nextElection: null }).closingLine).toBe(
      'Filled at a party meeting, not by filing.',
    );
    expect(present(seat).closingLine).toBe(
      'Filing deadline not known yet. Confirm with your election office.',
    );
    // A date in another year carries the year.
    expect(
      present({ filingDeadline: { date: '2027-02-05', time: null, timezone: null } }).closingLine,
    ).toBe('Filing closes Feb 5, 2027. Confirm with your election office.');
  });

  it('payUpTo and president states render the line', () => {
    // The maximum is said in the cost line, before what it costs to file: never as the pay.
    const upTo = present(OFFICE_DEPTH_FIXTURES.payUpTo);
    expect(upTo.costLine).toBe('Pays up to $12,000 a year. $50 to file.');
    expect(upTo.header.illustration).toBe('city-council');
    // The card stands on the maximum's proof, which is what its canvas shows.
    expect(upTo.source).toMatchObject({ confidence: 'high', text: 'High confidence · Sources' });
    // The minimum is said as the law's, and the card stands on its proof.
    const atLeast = present(OFFICE_DEPTH_FIXTURES.payAtLeast);
    expect(atLeast.costLine).toBe('By law, the pay is at least $30,000 a year. $50 to file.');
    expect(atLeast.source).toMatchObject({ confidence: 'high', text: 'High confidence · Sources' });
    // The President: the pay is known and the fee is not, so there is no cost line.
    const president = present(OFFICE_DEPTH_FIXTURES.president);
    expect(president.costLine).toBeNull();
    expect(president.header.illustration).toBe('us-president');
    expect(president.closingLine).toBe(
      'Filing deadline not known yet. Confirm with your election office.',
    );
  });

  it('the cost line of a pay maximum', () => {
    const none = { payAnnualCents: null, payAmountCents: null, payPeriod: null, payKind: null };
    const costOf = (over: Partial<OfficeSummary>) => present({ ...none, ...over }).costLine;
    const max = { payMaxCents: 15_000, payMaxPeriod: 'meeting' } as const;
    expect(costOf({ ...max, filingFeeCents: 5000, costToRunCents: 120000 })).toBe(
      'Pays up to $150 a meeting. $50 to file. About $1,200 to run.',
    );
    expect(costOf({ ...max, payMaxPeriod: 'month', filingFeeCents: 0 })).toBe(
      'Pays up to $150 a month. No filing fee.',
    );
    expect(costOf({ ...max, payMaxPeriod: 'day', filingFeeCents: null })).toBe(
      'Pays up to $150 per day of service.',
    );
    // A maximum with no period is not said; with no fee either there is no line.
    expect(costOf({ ...max, payMaxPeriod: null, filingFeeCents: null })).toBeNull();
    expect(costOf({ filingFeeCents: 5000 })).toBe('$50 to file.');
    // A pay that is known beats its maximum: the canvas shows the pay, and the line only the cost.
    expect(present({ ...max, payMaxPeriod: 'year', filingFeeCents: 5000 }).costLine).toBe(
      '$50 to file.',
    );
    expect(costOf({ ...max, payKind: 'none', filingFeeCents: 5000 })).toBe('$50 to file.');
  });

  it('the source row stands on the maximum where the canvas shows it', () => {
    const none = { payAnnualCents: null, payAmountCents: null, payPeriod: null, payKind: null };
    const max = { payMaxCents: 1_200_000, payMaxPeriod: 'year' } as const;
    const sourceOf = (over: Partial<OfficeSummary>, fieldMeta: OfficeSummary['fieldMeta']) =>
      present({ ...over, fieldMeta }).source.confidence;
    expect(
      sourceOf({ ...none, ...max }, { payMaxCents: proof('low'), filingDeadline: proof('high') }),
    ).toBe('low');
    // The pay's own proofs are of a value the canvas does not show here.
    expect(
      sourceOf({ ...none, ...max }, { payAnnualCents: proof('low'), payMaxCents: proof('high') }),
    ).toBe('high');
    // With the pay known, the maximum's proof does not count.
    expect(sourceOf(max, { payAnnualCents: proof('high'), payMaxCents: proof('low') })).toBe(
      'high',
    );
  });

  it('a date the canvas states is not said again under it', () => {
    const due = { date: '2026-11-27', time: null, timezone: null };
    const timed = { ...due, time: '17:00' };
    const rows = (
      over: Partial<OfficeSummary>,
      canvasCloses: NonNullable<OfficeCardContext['canvasCloses']> | null,
    ) => {
      const { closingLine, costLine } = present(
        { filingStatus: 'open', filingFeeCents: 5000, costToRunCents: null, ...over },
        {},
        { canvasCloses },
      );
      return { closingLine, costLine };
    };
    expect(rows({ filingDeadline: due }, 'date')).toEqual({
      closingLine: null,
      costLine: '$50 to file. Confirm with your election office.',
    });
    // The hour is kept where the canvas does not have it.
    expect(rows({ filingDeadline: timed }, 'date').costLine).toBe(
      '$50 to file. Filing closes at 5:00 pm Eastern. Confirm with your election office.',
    );
    expect(rows({ filingDeadline: timed }, 'dateAndTime').costLine).toBe(
      '$50 to file. Confirm with your election office.',
    );
    // With no cost known the caution still stands.
    expect(rows({ filingDeadline: due, filingFeeCents: null }, 'date').costLine).toBe(
      'Confirm with your election office.',
    );
    // A canvas that states no date leaves the whole sentence to the line.
    expect(rows({ filingDeadline: due }, null)).toEqual({
      closingLine: 'Filing closes Fri, Nov 27. Confirm with your election office.',
      costLine: '$50 to file.',
    });
    expect(rows({ filingDeadline: null }, 'date').closingLine).toBe(
      'Filing deadline not known yet. Confirm with your election office.',
    );
  });

  it('source row confidence', () => {
    const onOpenSources = vi.fn();
    const sourceOf = (fieldMeta: OfficeSummary['fieldMeta']) =>
      present({ fieldMeta }, {}, { onOpenSources }).source;
    expect(sourceOf({ payAnnualCents: proof('high'), filingDeadline: proof('medium') })).toEqual({
      confidence: 'medium',
      text: 'Medium confidence · Sources',
      onPress: onOpenSources,
    });
    expect(sourceOf({ payAnnualCents: proof('high'), filingDeadline: proof('high') }).text).toBe(
      'High confidence · Sources',
    );
    // Pay stands on the per-period proof when there is no annual one.
    expect(sourceOf({ payAmountCents: proof('low'), filingDeadline: proof('high') })).toMatchObject(
      { confidence: 'low', text: 'Low confidence · Sources' },
    );
    // A proof the canvas does not show does not count.
    expect(
      sourceOf({
        payAnnualCents: proof('high'),
        payAmountCents: proof('low'),
        hoursPerWeek: proof('low'),
        filingFeeCents: proof('low'),
      }).confidence,
    ).toBe('high');
    expect(sourceOf({})).toEqual({ confidence: null, text: 'Sources', onPress: onOpenSources });
  });
});
