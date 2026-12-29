import { createI18n, formatDate } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from '@/features/office/view-models/office.types';

import {
  presentCash,
  presentDealParts,
  presentEaseInputs,
  presentEffort,
  presentImpactInputs,
  presentLean,
  presentResults,
} from './present-office-scores';
import type { OfficePageActions } from './present-office';

// The presenters are pure. The parts their index loads draw only on a page or a phone, and this
// project has neither; the year cell of a result that is not certified is read by its props.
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

type EaseRow = NonNullable<OfficeDetail['easeInputs']>[number];

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

const READY = dataOf(fixtures.officeReady);
const OFFICE = READY.office;
const UNKNOWN = dataOf(fixtures.officeAllUnknown);

function officeWith(over: Partial<OfficeDetail>): OfficeDetail {
  return { ...OFFICE, ...over };
}

/** The office with one of its Ease rows changed. */
function withEaseRow(key: EaseRow['key'], over: Partial<EaseRow>): OfficeDetail {
  return officeWith({
    easeInputs: (OFFICE.easeInputs ?? []).map((row) =>
      row.key === key ? { ...row, ...over } : row,
    ),
  });
}

function opens(): { pay: () => void; impact: () => void; votes: () => void } {
  return { pay: vi.fn(), impact: vi.fn(), votes: vi.fn() };
}

/** The page as the results read it: where a row's footing opens, and what it is bound to. */
function resultsPage(): {
  openProof: ReturnType<typeof vi.fn<OfficePageActions['openProof']>>;
  proofBind: OfficePageActions['proofBind'];
} {
  return {
    openProof: vi.fn<OfficePageActions['openProof']>(),
    proofBind: () => ({ onOpenSource: vi.fn(), onReport: null, onClose: vi.fn() }),
  };
}

describe('the deal', () => {
  it('the deal has four sentences', () => {
    const open = opens();
    const parts = presentDealParts(OFFICE, READY.issues, t, ctx, open);
    expect(parts.map((part) => part.id)).toEqual(['pay', 'hours', 'impact', 'votes']);
    expect(parts.map((part) => part.text)).toEqual([
      'Pays $52,900 a year plus benefits.',
      'About 20 hours a week.',
      'High impact on Property taxes.',
      'About 2,100 votes win it.',
    ]);
    // Each stated figure opens what explains it; the hours open nothing.
    expect(parts.map((part) => part.figure)).toEqual(['$52,900', undefined, 'High', '2,100']);
    parts[0]?.onPress?.();
    expect(open.pay).toHaveBeenCalledTimes(1);
    expect(parts[1]?.onPress).toBeUndefined();
    parts[2]?.onPress?.();
    expect(open.impact).toHaveBeenCalledTimes(1);
    parts[3]?.onPress?.();
    expect(open.votes).toHaveBeenCalledTimes(1);
  });

  it('a value nobody knows is said so and opens nothing', () => {
    const parts = presentDealParts(UNKNOWN.office, UNKNOWN.issues, t, ctx, opens());
    expect(parts.map((part) => part.id)).toEqual(['pay', 'hours', 'votes']);
    expect(parts.map((part) => part.text)).toEqual([
      'Pay not known yet.',
      'Hours not known yet.',
      'Votes to win not known yet.',
    ]);
    for (const part of parts) {
      expect(part.onPress, part.id).toBeUndefined();
      expect(part.figure, part.id).toBeUndefined();
    }
  });

  it('an office that moves none of the viewer’s issues says so, with nothing to open', () => {
    const parts = presentDealParts(
      officeWith({ headlineIssue: null, headlineIssueId: null, impact: 0 }),
      READY.issues,
      t,
      ctx,
      opens(),
    );
    const impact = parts.find((part) => part.id === 'impact');
    expect(impact?.text).toBe(t('cards:deal.impactNone'));
    expect(impact?.onPress).toBeUndefined();
  });

  it('with no issue on file of the office it says nothing of the viewer’s', () => {
    const parts = presentDealParts(
      officeWith({
        headlineIssue: null,
        headlineIssueId: null,
        impact: 0,
        issues: [],
        issueRelevance: [],
        powers: [],
      }),
      READY.issues,
      t,
      ctx,
      opens(),
    );
    expect(parts.map((part) => part.id)).toEqual(['pay', 'hours', 'votes']);
  });
});

describe('past results', () => {
  it('nobody is headed the winner while the number of seats is not known', () => {
    const headingOf = (office: OfficeDetail) =>
      presentResults(office, t, ctx, resultsPage())?.columns[1]?.header;
    expect(headingOf({ ...OFFICE, seatsKnown: false })).toBe('Elected');
    const { seatsKnown: _seats, ...older } = OFFICE;
    expect(headingOf(older as OfficeDetail)).toBe('Winner');
  });

  it('results rows', () => {
    const page = resultsPage();
    const table = presentResults(OFFICE, t, ctx, page);
    expect(table?.testID).toBe('office.results');
    expect(table?.caption).toBe('Past results');
    expect(table?.columns.map((column) => [column.header, column.numeric ?? false])).toEqual([
      ['Year', false],
      ['Winner', false],
      ['Margin', true],
      ['Votes cast', true],
    ]);
    // The year, the name and the margin have widths their words fit; the votes take what is left.
    expect(table?.columns.map((column) => column.width !== undefined)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    const rows = table?.rows ?? [];
    expect(rows).toHaveLength(2);
    // Newest first, as sent.
    expect(rows[0]?.cells).toEqual({
      year: { text: '2024 general', about: false },
      // The office is partisan: the winner's party stands after the name, as a word.
      winner: expect.objectContaining({ props: { text: 'Fixture Holder, Democratic' } }),
      margin: { text: '1,903', about: false },
      votes: { text: '34,505', about: false },
    });
    expect(rows[1]?.cells.year).toEqual({ text: '2020 general', about: false });
    expect(rows[1]?.cells.margin).toEqual({ text: 'Nobody else ran', about: false });
    // A row opens the footing of its own result: what came of it, its source and its day.
    rows[0]?.onPress?.();
    expect(page.openProof).toHaveBeenCalledTimes(1);
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'General election, November 5, 2024',
        value: 'Fixture Holder, Democratic',
        sources: [
          expect.objectContaining({
            publisher: 'example.test',
            url: 'https://example.test/fixture-results-2024',
            checked: 'Checked Nov 9, 2026',
          }),
        ],
      }),
    );
  });

  it('a result that is not certified says so, and one with no source opens nothing', () => {
    const [newest] = OFFICE.results;
    if (newest === undefined) {
      throw new Error('the fixture has no result');
    }
    const table = presentResults(
      officeWith({
        results: [
          {
            ...newest,
            kind: 'primary_runoff',
            certified: false,
            sourceUrl: null,
            candidates: null,
            marginVotes: null,
            totalVotes: null,
          },
        ],
      }),
      t,
      ctx,
      resultsPage(),
    );
    const row = table?.rows[0];
    const year = row?.cells.year;
    expect(isValidElement(year)).toBe(true);
    expect(isValidElement(year) ? year.props : null).toEqual({
      year: '2024 primary runoff',
      unofficial: 'Unofficial',
    });
    expect(row?.onPress).toBeUndefined();
    // What nobody loaded is the unknown value, never a zero.
    expect(row?.cells.winner).toEqual({ text: null, about: false });
    expect(row?.cells.margin).toEqual({ text: null, about: false });
    expect(row?.cells.votes).toEqual({ text: null, about: false });
  });

  it('a seat of a board stands under the year in plain words, and an unknown name not at all', () => {
    const [newest] = OFFICE.results;
    if (newest === undefined) {
      throw new Error('the fixture has no result');
    }
    const seatOf = (seat: string | null) => {
      const page = resultsPage();
      const office = officeWith({ results: [{ ...newest, seat }] });
      const row = presentResults(office, t, ctx, page)?.rows[0];
      const year = row?.cells.year;
      row?.onPress?.();
      const body = page.openProof.mock.calls[0]?.[0].body;
      return {
        year: isValidElement(year) ? year.props : year,
        sheet: isValidElement<{ seat?: string }>(body) ? body.props.seat : undefined,
      };
    };
    for (const [seat, words] of [
      ['ward-1', 'Ward 1'],
      ['district-3', 'District 3'],
      ['seat-b', 'Seat B'],
      ['position-2', 'Position 2'],
      ['place-4', 'Place 4'],
      ['post-5', 'Post 5'],
      ['at-large', 'At large'],
      ['short-term', 'Short term'],
      ['seat-2-short-term', 'Seat 2, short term'],
    ] as const) {
      expect(seatOf(seat)).toEqual({
        year: { year: '2024 general', seat: words, unofficial: null },
        sheet: words,
      });
    }
    for (const seat of [null, 'chancellor', 'seat-2-year']) {
      expect(seatOf(seat)).toEqual({
        year: { text: '2024 general', about: false },
        sheet: undefined,
      });
    }
  });

  it('a vote to keep the holder of one seat says the seat in its sheet too', () => {
    const [vote] = dataOf(fixtures.officeRetention).office.results;
    if (vote === undefined) {
      throw new Error('the fixture has no result');
    }
    const bodyOf = (seat: string | null) => {
      const page = resultsPage();
      const office = officeWith({ results: [{ ...vote, seat }] });
      presentResults(office, t, ctx, page)?.rows[0]?.onPress?.();
      return page.openProof.mock.calls[0]?.[0].body;
    };
    expect(bodyOf(null)).toBeNull();
    expect(bodyOf('seat-1')).toMatchObject({ props: { seat: 'Seat 1' } });
  });

  it('an office with no result loaded has no table', () => {
    expect(presentResults(UNKNOWN.office, t, ctx, resultsPage())).toBeNull();
  });
});

describe('how the district votes', () => {
  it('lean', () => {
    const ready = presentLean(OFFICE, t);
    expect(ready?.bar).toMatchObject({
      points: 4.2,
      text: 'D+4',
      approximate: false,
      leadingLabel: 'More Democratic',
      trailingLabel: 'More Republican',
      testID: 'office.lean',
    });
    expect(ready?.label).toBe('How the district votes: D+4.');
    expect(ready?.bar.accessibilityLabel).toBe(ready?.label);
    expect(ready?.primaryDecides).toBe(false);

    const primary = presentLean(dataOf(fixtures.officePrimaryDecides).office, t);
    expect(primary?.bar).toMatchObject({ text: 'D+17', approximate: true });
    expect(primary?.label).toBe('How the district votes: D+17, approximate.');
    expect(primary?.primaryDecides).toBe(true);

    // Half a point rounds away from zero. The party words keep their ends: the bar itself fills
    // from the end a negative lean points to.
    const republican = presentLean(
      officeWith({ lean: { points: -0.5, basis: 'precinct', approximate: false } }),
      t,
    );
    expect(republican?.bar).toMatchObject({
      points: -0.5,
      text: 'R+1',
      leadingLabel: 'More Democratic',
      trailingLabel: 'More Republican',
    });
    expect(republican?.label).toBe('How the district votes: R+1.');

    const none = { points: null, basis: null, approximate: false };
    expect(presentLean(officeWith({ partisan: false, lean: none }), t)).toBeNull();
    const unknown = presentLean(officeWith({ partisan: true, lean: none }), t);
    expect(unknown?.bar).toMatchObject({
      points: null,
      text: null,
      approximate: false,
      leadingLabel: 'More Democratic',
    });
    expect(unknown?.label).toBe('How the district votes is not known yet.');
    // An office whose kind of ballot nobody knows still shows that the lean is not known.
    expect(presentLean(UNKNOWN.office, t)?.bar.points).toBeNull();
  });
});

describe('what Ease is worked out from', () => {
  it('says a seat is open only where a source states it, else that it likely is', () => {
    const said = (openSeat: OfficeDetail['openSeat']) =>
      presentEaseInputs(
        {
          ...OFFICE,
          openSeat,
          easeInputs: (OFFICE.easeInputs ?? []).map((row) =>
            row.key === 'open_seat' ? { ...row, known: true, value: 1 } : row,
          ),
        },
        t,
        ctx,
      ).find((input) => input.id === 'open_seat')?.sentence;
    expect(said('vacant')).toBe('A seat up next is open.');
    // The scores are older than the answer where it no longer calls the seat open.
    for (const openSeat of ['term_limited', 'not_running', null] as const) {
      expect(said(openSeat), String(openSeat)).toBe('A seat up next is likely open.');
    }
  });

  it('says of an open seat that was worked out only what is true of either way to it', () => {
    // A count of the terms served, or the list of who filed; never the results of an election.
    const noted = presentEaseInputs(
      withEaseRow('open_seat', { note: 'open_seat_derived' }),
      t,
      ctx,
    );
    expect(noted.find((input) => input.id === 'open_seat-note')?.sentence).toBe(
      'Worked out from the terms served or from who has filed',
    );
  });

  it('ease inputs', () => {
    const inputs = presentEaseInputs(OFFICE, t, ctx);
    expect(inputs.map((input) => input.id)).toEqual([
      'votes_to_win',
      'uncontested',
      'open_seat',
      'margin_pct',
      'incumbent_cash',
      'ballot_cost',
      'deadline_pressure',
      'lean',
    ]);
    expect(inputs.map((input) => input.sentence)).toEqual([
      'Votes to win: about 4,523.',
      'Someone ran against the winner in each of the last two elections.',
      'No seat up next is known to be open.',
      'The last winning margin was 8% of the votes cast.',
      'Campaign cash of the holder up next: $125,000.',
      'Signatures needed: 25. Filing fee: $50.',
      'Filing closes in under 30 days.',
      'How the district votes: D+4.',
    ]);
    // Each sourced input names its source and the day it was checked; one with no link names none.
    inputs.forEach((input, index) => {
      if (OFFICE.easeInputs?.[index]?.sourceUrl == null) {
        expect(input.source, input.id).toBeNull();
      } else {
        expect(input.source, input.id).toContain('example.test');
      }
    });
    expect(inputs[2]?.source).toBeNull();
    expect(inputs[0]?.source).toContain('Nov 9');
    // The stored weights and contributions are never shown.
    for (const input of inputs) {
      expect(input.sentence, input.id).not.toContain('0.75');
    }
  });

  it('says that nobody else ran only where the votes of those races bear it out', () => {
    const sentenceOf = (value: number, more: number): string | null | undefined => {
      const results = OFFICE.results.map((result) => ({
        ...result,
        contested: false,
        candidates: [{ name: 'Fixture Holder', party: null, votes: 1_000, winner: true }],
        winnerVotes: 1_000,
        totalVotes: 1_000 + more,
      }));
      const { easeInputs } = withEaseRow('uncontested', { value, known: true });
      const inputs = presentEaseInputs(officeWith({ easeInputs, results }), t, ctx);
      return inputs.find((input) => input.id === 'uncontested')?.sentence;
    };
    expect(sentenceOf(1, 0)).toBe(t('office:ease.input.uncontestedBoth'));
    expect(sentenceOf(0.5, 0)).toBe(t('office:ease.input.uncontestedOne'));
    expect(sentenceOf(1, 30)).toBe(
      'No other candidate was listed in either of the last two elections.',
    );
    expect(sentenceOf(0.5, 30)).toBe(
      'No other candidate was listed in one of the last two elections.',
    );
  });

  it('an input nobody knows is named and has no sentence', () => {
    const inputs = presentEaseInputs(
      withEaseRow('margin_pct', { known: false, value: null }),
      t,
      ctx,
    );
    expect(inputs.find((input) => input.id === 'margin_pct')).toMatchObject({
      sentence: null,
      unknownLabel: 'The last winning margin',
    });
    expect(
      presentEaseInputs(withEaseRow('votes_to_win', { known: false }), t, ctx)[0],
    ).toMatchObject({ sentence: null, unknownLabel: 'Votes to win' });
  });

  it('what filing asks is read from the office, in each of its forms', () => {
    const ballot = (signaturesRequired: number | null, filingFeeCents: number | null) =>
      presentEaseInputs(officeWith({ signaturesRequired, filingFeeCents }), t, ctx).find(
        (input) => input.id === 'ballot_cost',
      )?.sentence;
    expect(ballot(500, 0)).toBe('Signatures needed: 500. No filing fee.');
    expect(ballot(500, null)).toBe('Signatures needed: 500.');
    expect(ballot(null, 5000)).toBe('Filing fee: $50.');
    expect(ballot(null, 0)).toBe('No filing fee.');
    expect(ballot(1200, 15000)).toBe('Signatures needed: 1,200. Filing fee: $150.');
    expect(ballot(null, null)).toBeNull();
  });

  it('a note follows its input, and closed filing is said in its place', () => {
    const noted = presentEaseInputs(withEaseRow('lean', { note: 'lean_approximate' }), t, ctx);
    expect(noted.map((input) => input.id).slice(-2)).toEqual(['lean', 'lean-note']);
    const note = noted.at(-1);
    expect(note?.sentence).toBe(t('office:ease.note.leanApproximate'));
    expect(note?.source).toBe(noted.at(-2)?.source);

    const closed = presentEaseInputs(
      withEaseRow('deadline_pressure', { note: 'filing_closed', value: 0 }),
      t,
      ctx,
    );
    expect(closed).toHaveLength(8);
    expect(closed.find((input) => input.id === 'deadline_pressure')?.sentence).toBe(
      'Filing has closed for the next election',
    );
  });

  it('an office with no stored inputs has none', () => {
    expect(presentEaseInputs(UNKNOWN.office, t, ctx)).toEqual([]);
  });

  it('the turnout and cash advantage rows are worded, with the benchmark the input read', () => {
    const row = (key: EaseRow['key'], over: Partial<EaseRow>): EaseRow => ({
      key,
      value: null,
      known: false,
      sourceUrl: null,
      checkedAt: null,
      contribution: 0,
      note: null,
      ...over,
    });
    const benchmark = {
      medianReceiptsCents: 10_000_000,
      medianSpentCents: null,
      spentSample: null,
      sample: 7,
      cycles: [2024, 2022],
      groupLevel: 'state' as const,
      checkedAt: '2026-11-01T00:00:00.000Z',
    };
    const office = officeWith({
      easeInputs: [
        row('cash_advantage', { value: 5000, known: true, contribution: -0.075 }),
        row('turnout', { value: 1840, known: true, note: 'turnout_registered' }),
      ],
      winPath: { ...OFFICE.winPath, money: { ...OFFICE.winPath.money, benchmark } },
    });
    const inputs = presentEaseInputs(office, t, ctx);
    expect(inputs.map((input) => [input.id, input.sentence])).toEqual([
      [
        'cash_advantage',
        "The holder's campaign cash is 50% of what winners here usually raise ($100,000).",
      ],
      ['turnout', 'Turnout used to estimate the votes to win: about 18%.'],
      ['turnout-note', t('office:ease.note.turnoutRegistered')],
    ]);
    // A national benchmark the win path does not hold leaves the sentence out, never a wrong amount.
    const national = presentEaseInputs(
      officeWith({
        easeInputs: [
          row('cash_advantage', { value: 2500, known: true, note: 'benchmark_national' }),
          row('turnout', {}),
        ],
        winPath: { ...OFFICE.winPath, money: { ...OFFICE.winPath.money, benchmark } },
      }),
      t,
      ctx,
    );
    expect(national.map((input) => [input.id, input.sentence, input.unknownLabel])).toEqual([
      ['cash_advantage', null, t('office:ease.input.cashAdvantageUnknown')],
      ['cash_advantage-note', t('office:ease.note.benchmarkNational'), ''],
      ['turnout', null, t('office:ease.input.turnoutUnknown')],
    ]);
  });

  it('turnout input sentence by basis', () => {
    const turnout = (note: string | null): (string | null)[] =>
      presentEaseInputs(
        officeWith({
          easeInputs: [
            {
              key: 'turnout',
              value: 3100,
              known: true,
              sourceUrl: 'https://example.test/fixture-registration-2024',
              checkedAt: '2026-11-09T12:00:00.000Z',
              contribution: 0,
              note,
            },
          ],
        }),
        t,
        ctx,
      ).map((input) => input.sentence);
    // The rate, then what it is a rate of: registered voters, adults, or the national table.
    expect(turnout('turnout_registered')).toEqual([
      'Turnout used to estimate the votes to win: about 31%.',
      'Turnout measured in past elections here, out of registered voters',
    ]);
    expect(turnout('turnout_adults')).toEqual([
      'Turnout used to estimate the votes to win: about 31%.',
      'Turnout measured in past elections here, out of adults who live here',
    ]);
    expect(turnout('turnout_table')).toEqual([
      'Turnout used to estimate the votes to win: about 31%.',
      'Turnout is the national average for this kind of election',
    ]);
    // With no basis sent the rate stands alone, and both lines name the same source.
    expect(turnout(null)).toEqual(['Turnout used to estimate the votes to win: about 31%.']);
    const sourced = presentEaseInputs(
      officeWith({
        easeInputs: [
          {
            key: 'turnout',
            value: 3100,
            known: true,
            sourceUrl: 'https://example.test/fixture-registration-2024',
            checkedAt: '2026-11-09T12:00:00.000Z',
            contribution: 0,
            note: 'turnout_adults',
          },
        ],
      }),
      t,
      ctx,
    );
    expect(sourced.map((input) => input.source)).toEqual([
      'example.test. Checked Nov 9.',
      'example.test. Checked Nov 9.',
    ]);
  });
});

describe('what Impact is worked out from', () => {
  it('impact inputs', () => {
    const inputs = presentImpactInputs(OFFICE, READY.issues, t, ctx);
    expect(inputs.map((input) => input.id)).toEqual([
      'issue-property-taxes',
      'issue-corporate-subsidies',
      'issue-rent-housing',
      'population',
      'board',
      'term',
    ]);
    const [decides, indirect, none, population, board, term] = inputs.map(
      (input) => input.sentence,
    );
    expect(decides).toMatch(/^This office decides on .+\.$/u);
    expect(indirect).toMatch(/^This office touches .+ indirectly\.$/u);
    expect(none).toMatch(/^This office does not decide on .+\.$/u);
    // An issue is named by its short name, as the meters name it.
    expect(decides).toBe('This office decides on Property taxes.');
    expect(indirect).toBe('This office touches Corporate subsidies indirectly.');
    expect(none).toBe('This office does not decide on Rent.');
    expect(population).toBe('People in this district: 100,000.');
    expect(board).toBe('One person holds this office.');
    expect(term).toBe('A term lasts 4 years.');
    // A decided issue carries the source of the power that says so; an issue with no power has none.
    expect(inputs[0]?.source).toContain('wrencounty.example');
    expect(inputs[2]?.source).toBeNull();
    expect(inputs[3]?.source).toBeNull();
    expect(inputs[5]?.source).toContain('wrencounty.example');
  });

  it('shared decisions, a board and what nobody knows', () => {
    const board = dataOf(fixtures.officeBoard);
    const inputs = presentImpactInputs(
      {
        ...board.office,
        termYears: 1,
        impactInputs: {
          ...board.office.impactInputs,
          issues: [
            {
              issueId: 'public-money',
              starred: true,
              a: 0.9,
              relevance: 2,
              relevanceBasis: 'default',
            },
          ],
        },
      },
      board.issues,
      t,
      ctx,
    );
    expect(inputs[0]?.sentence).toMatch(/^This office shares decisions on .+\.$/u);
    expect(inputs.find((input) => input.id === 'board')?.sentence).toBe(
      'The holder is one of 7 members.',
    );
    expect(inputs.find((input) => input.id === 'term')?.sentence).toBe('A term lasts 1 year.');

    const unknown = presentImpactInputs(UNKNOWN.office, UNKNOWN.issues, t, ctx);
    expect(unknown.find((input) => input.id === 'population')).toMatchObject({
      sentence: null,
      unknownLabel: 'People in this district',
    });
    expect(unknown.find((input) => input.id === 'term')).toMatchObject({
      sentence: null,
      unknownLabel: 'Term length',
    });
  });

  it('one person is not said to hold an office whose number of seats is not known', () => {
    const boardOf = (seatsKnown: boolean) =>
      presentImpactInputs(
        { ...OFFICE, seats: 1, bodySize: null, seatsKnown },
        READY.issues,
        t,
        ctx,
      ).find((input) => input.id === 'board');
    expect(boardOf(true)?.sentence).toBe('One person holds this office.');
    // The panel writes "not known yet" after the name of an input nobody knows.
    expect(boardOf(false)).toMatchObject({ sentence: null, unknownLabel: 'Number of seats' });
  });
});

describe('the campaign', () => {
  it('effort', () => {
    const effort = presentEffort(OFFICE, t, ctx);
    // Both are estimates: each is drawn with "about" before it.
    expect(effort.hours).toEqual({ text: '1,150 hours', about: true });
    expect(effort.cost).toEqual({ text: '$6,950', about: true });
    expect(effort.assumptions).toEqual([
      { key: 'conversations_per_vote', text: '3 conversations for each vote needed' },
      { key: 'conversations_per_hour', text: '12 conversations an hour' },
      { key: 'paperwork_hours', text: '20 hours of filing and paperwork' },
      { key: 'dollars_per_vote', text: '$1.20 for each vote needed' },
      { key: 'dollars_floor', text: 'At least $200 in all' },
      { key: 'filing_fee', text: 'Filing fee: $1,500' },
    ]);
  });

  it('a fee nobody knows is said, and an assumption with no words is left out', () => {
    const effort = presentEffort(
      officeWith({
        effort: {
          hours: 1,
          costCents: 0,
          assumptions: [
            { key: 'filing_fee', value: null, unit: 'cents' },
            { key: 'never_heard_of', value: 4, unit: 'hours' },
            { key: 'notarization', value: null, unit: 'cents' },
          ],
        },
      }),
      t,
      ctx,
    );
    expect(effort.hours.text).toBe('1 hour');
    expect(effort.assumptions).toEqual([{ key: 'filing_fee', text: 'Filing fee not known yet' }]);

    const none = presentEffort(UNKNOWN.office, t, ctx);
    expect(none.hours).toEqual({ text: null, about: false });
    expect(none.cost).toEqual({ text: null, about: false });
    expect(none.assumptions).toEqual([]);
  });
});

describe('campaign cash', () => {
  it('cash', () => {
    const [first] = READY.officeholders;
    if (first === undefined) {
      throw new Error('the fixture has no holder');
    }
    const cash = presentCash(first.holder, t, ctx);
    expect(cash).toEqual({
      text: `$12,500 on ${formatDate('2026-10-01', 'en', 'medium')}`,
      about: false,
    });
    expect(cash?.text).toMatch(/^\$12,500 on \S/u);
    expect(presentCash({ ...first.holder, cashAsOf: null }, t, ctx)).toEqual({
      text: '$12,500',
      about: false,
    });
    expect(presentCash({ ...first.holder, cashOnHandCents: null }, t, ctx)).toBeNull();
  });
});
