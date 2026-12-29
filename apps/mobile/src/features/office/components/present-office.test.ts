import { FIELD_REPORT_FIELDS, createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeDetail, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { createElement, isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import { OFFICE_SECTION_ORDER } from '@/features/office/view-models/office-sections';
import type {
  OfficeMissingItem,
  OfficeReadyData,
  OfficeSections,
  OfficeViewModel,
} from '@/features/office/view-models/office.types';
import { officeDepthOf } from '@/lib/view-models/depth';
import type { BallotStepView, RunDepth } from '@/lib/view-models/win.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { presentPartyFacts, presentPersonRow } from '@/ui/present';

import {
  candidatePartyOf,
  fieldLabel,
  formatBudgetFigure,
  formatPayFigure,
  pageFieldMeta,
  presentActionCard,
  presentBoard,
  presentBudget,
  presentCandidateRow,
  presentControls,
  presentElectoral,
  presentFiling,
  presentHero,
  presentHolders,
  presentMissing,
  presentSignUpSubject,
  presentStillCollecting,
  presentIssueChips,
  presentNoDateSource,
  presentNotices,
  presentOfficialLinks,
  presentPageSources,
  presentPay,
  roundEstimate,
  presentRecordMark,
  presentRun,
  presentRunning,
  presentTracks,
  presentMembersLine,
  reportFieldLabel,
} from './present-office';
import type { Fact, OfficePageActions } from './present-office';
import { presentHolderSources } from './present-holder-sources';
import { presentLastBallot } from './present-office-ballot';
import { presentIncoming } from './present-office-incoming';
import {
  presentResultPeople,
  presentResults,
  presentTurnoutNotKnown,
} from './present-office-scores';
import {
  presentHolderRecord,
  presentPersonDepth,
  presentWin,
  winNamesCommittees,
} from './present-office-win';
import type { PersonDepthBind } from './present-office-win';

// The closing text and the map row's words are pure and live in their components' files. The parts
// that draw them load modules only a page or a phone can, and this project has neither. The closing
// text needs none of them; the map row's words are stood in for here and read for real where the
// page is drawn. The row card's tile, which the presenters' index loads, draws nothing here.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));

// The people of a past result are read by the props they are given.
vi.mock('./office-result-people', () => ({ OfficeResultPeople: (): null => null }));

// The cells of a past result that are drawn as given are read by their props.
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

function officeWith(over: Partial<OfficeDetail>): OfficeDetail {
  return { ...OFFICE, ...over };
}

/** The page as a presenter sees it. A footing is bound to the field its report would name. */
function pageActions(): OfficePageActions & {
  openSources: ReturnType<typeof vi.fn<OfficePageActions['openSources']>>;
  openProof: ReturnType<typeof vi.fn<OfficePageActions['openProof']>>;
  proofBind: ReturnType<typeof vi.fn<OfficePageActions['proofBind']>>;
} {
  return {
    openSources: vi.fn<OfficePageActions['openSources']>(),
    openProof: vi.fn<OfficePageActions['openProof']>(),
    proofBind: vi.fn<OfficePageActions['proofBind']>(() => ({
      onOpenSource: vi.fn(),
      onReport: vi.fn(),
      onClose: vi.fn(),
    })),
    openSteps: vi.fn(),
    openReport: vi.fn(),
    scrollToBlock: vi.fn(),
    tellSource: vi.fn(),
  };
}

/** The budget of an office that has one. */
function budgetOf(
  ...args: Parameters<typeof presentBudget>
): NonNullable<ReturnType<typeof presentBudget>> {
  const budget = presentBudget(...args);
  if (budget === null) {
    throw new Error('the office has a budget');
  }
  return budget;
}

/** The value a pay row prints, by the row's key. */
function payRow(office: OfficeDetail, key: string): string | null | undefined {
  return presentPay(office, t, ctx, pageActions()).rows.find((row) => row.key === key)?.value.text;
}

describe('the deal', () => {
  it('the issues are small chips, and a choice of one in single-issue mode', () => {
    const shown = presentIssueChips(OFFICE, READY.issues, null, t);
    expect(shown.map((chip) => chip.testID)).toEqual(
      OFFICE.issueRelevance.map((each) => `office.issue-${each.issueId}`),
    );
    expect(shown.every((chip) => chip.size === 'sm' && chip.onPress === undefined)).toBe(true);
    expect(shown.every((chip) => chip.name !== '')).toBe(true);

    const single = dataOf(fixtures.officeSingleIssue);
    const onSelect = vi.fn();
    const chosen = presentIssueChips(
      single.office,
      single.issues,
      { issueId: 'property-taxes', onSelect },
      t,
    );
    expect(chosen.filter((chip) => chip.selected === true).map((chip) => chip.issueId)).toEqual([
      'property-taxes',
    ]);
    chosen.find((chip) => chip.issueId === 'public-money')?.onPress?.();
    expect(onSelect).toHaveBeenCalledWith('public-money');
  });
});

describe('where it is', () => {
  it('the line for an office only members vote for', () => {
    expect(presentMembersLine(OFFICE, t)).toBeNull();
    expect(presentMembersLine(dataOf(fixtures.officeMembersOnly).office, t)).toBe(
      'Only members vote in this election.',
    );
  });
});

describe('the notices', () => {
  it('notices in order', () => {
    const onOpenSource = vi.fn();
    const notices = presentNotices(
      officeWith({
        retiredAt: '2026-10-01T00:00:00.000Z',
        placeholder: true,
        filingStatus: 'closed',
        jurisdiction: { ...OFFICE.jurisdiction, website: 'https://wrencounty.example' },
      }),
      t,
      onOpenSource,
    );
    expect(notices.map((notice) => notice.testID)).toEqual([
      'office.notice-retired',
      'office.notice-placeholder',
      'office.notice-closed',
    ]);
    expect(notices.map((notice) => notice.kind)).toEqual(['warning', 'info', 'info']);
    expect(notices[1]?.action?.label).toBe('Ask the clerk');
    notices[1]?.action?.onPress();
    expect(onOpenSource).toHaveBeenCalledWith('https://wrencounty.example');
  });

  it('looks for the next election of a listed office, and of no other', () => {
    const keysOf = (over: Partial<OfficeDetail>): string[] =>
      presentNotices(
        officeWith({ filingStatus: 'no_election', nextElection: null, ...over }),
        t,
        vi.fn(),
      ).map((notice) => notice.key);
    expect(keysOf({})).toEqual(['no-election']);
    expect(keysOf({ retiredAt: '2026-10-01T00:00:00.000Z' })).toEqual(['retired']);
    expect(keysOf({ partySelection: 'caucus' })).toEqual([]);
    expect(keysOf({ partySelection: 'party_meeting' })).toEqual([]);
    expect(keysOf({ partySelection: 'primary_ballot' })).toEqual(['no-election']);
    // Where none of the details are known, one notice says so for all of them.
    expect(keysOf({ placeholder: true })).toEqual(['placeholder']);
  });

  it('says why the next election has no date in the hero and the notice, with the law one tap away', () => {
    const { office } = dataOf(fixtures.officeNoDateWindow);
    const [notice] = presentNotices(office, t, vi.fn());
    expect(notice?.key).toBe('no-election');
    expect(notice?.text).toBe(
      "This election is held once a year, usually in January or February. We don't know the next date yet.",
    );
    const data = dataOf(fixtures.officeNoDateWindow);
    expect(presentHero(data, t, ctx, pageActions()).lines.at(-1)).toBe(
      'Yearly election, usually in January or\u00a0February',
    );
    const page = pageActions();
    const source = presentNoDateSource(office, t, ctx, page);
    expect(source?.text).toContain('legislature.example');
    source?.onPress();
    expect(page.openSources).toHaveBeenCalledWith(expect.any(String), [
      expect.objectContaining({
        covers: 'When the election is held',
        quote: expect.stringContaining('January or February') as string,
      }),
    ]);
  });

  it('leaves no word of a hero line without a date alone on its last line', () => {
    const { office } = dataOf(fixtures.officeNoDateWindow);
    const lineOf = (reason: NonNullable<OfficeDetail['noDate']>['reason'], kind = 'township') =>
      presentHero(
        {
          ...dataOf(fixtures.officeNoDateWindow),
          office: {
            ...office,
            noDate: { reason, from: null, to: null },
            jurisdiction: { ...office.jurisdiction, kind, name: 'Fixture town' } as never,
          },
        },
        t,
        ctx,
        pageActions(),
      ).lines.at(-1);
    expect(lineOf('set_locally')).toBe('The town sets its own election\u00a0day');
    expect(lineOf('set_locally', 'special_district')).toBe(
      'The district sets its own election\u00a0day',
    );
    expect(lineOf('year_unknown')).toBe('Year of the next election not known\u00a0yet');
    expect(lineOf('part_unknown')).toBe('Election year of part of the board not known\u00a0yet');
  });

  it('says the general sentence where no reason is on file, and in an answer from before it', () => {
    const general = "We don't know the next election date yet. We are still looking for it.";
    const { office } = dataOf(fixtures.officeNoElection);
    const { noDate: _none, ...before } = office;
    for (const each of [office, before as OfficeDetail]) {
      expect(presentNotices(each, t, vi.fn()).map(({ text }) => text)).toEqual([general]);
      expect(presentNoDateSource(each, t, ctx, pageActions())).toBeNull();
    }
    const heroOf = (office: OfficeDetail) =>
      presentHero({ ...dataOf(fixtures.officeNoElection), office }, t, ctx, pageActions()).lines;
    expect(heroOf(before as OfficeDetail).at(-1)).toBe('Election not known\u00a0yet');
  });

  it('a placeholder with no website offers no clerk', () => {
    const notices = presentNotices(
      officeWith({
        placeholder: true,
        jurisdiction: { ...OFFICE.jurisdiction, website: null },
      }),
      t,
      vi.fn(),
    );
    expect(notices.map((notice) => notice.key)).toEqual(['placeholder']);
    expect(notices[0]?.action).toBeUndefined();
  });

  it('a minimal record has no notice: its sections name what is missing', () => {
    const { office, sections } = dataOf(fixtures.officeMinimal);
    expect(presentNotices(office, t, vi.fn())).toEqual([]);
    // Each value a person acts on is named once, by the section it belongs to.
    const named = [presentMissing(sections, 'pay', t), presentMissing(sections, 'filing', t)]
      .filter((line) => line !== null)
      .join(' ');
    const still = presentStillCollecting(sections, t) ?? '';
    for (const [section, words] of [
      ['pay', 'pay'],
      ['filing', 'filing fee'],
      ['filing', 'signatures'],
      ['filing', 'where to file'],
    ] as const) {
      const drawn = sections.byId[section].known.length > 0;
      expect(drawn ? named : still, words).toContain(drawn ? words : section);
    }
  });

  it('a complete office with an open window has no notice', () => {
    expect(presentNotices(OFFICE, t, vi.fn())).toEqual([]);
  });
});

describe('the record completeness', () => {
  it('no mark before the label exists', () => {
    expect(OFFICE.completeness).toBeNull();
    expect(presentRecordMark(OFFICE)).toBeNull();
  });

  it('the mark carries the level', () => {
    for (const level of ['complete', 'partial', 'minimal'] as const) {
      expect(presentRecordMark(officeWith({ completeness: level }))).toEqual({
        kind: 'record',
        level,
      });
    }
    // A placeholder's mark is drawn like any other.
    expect(presentRecordMark(dataOf(fixtures.officePlaceholder).office)).toEqual({
      kind: 'record',
      level: 'minimal',
    });
  });

  it('the fixtures carry the label their names say', () => {
    const complete = dataOf(fixtures.officeRecordComplete).office;
    expect(complete.completeness).toBe('complete');
    for (const field of [
      'payAnnualCents',
      'filingFeeCents',
      'signaturesRequired',
      'whereToFile',
      'filingDeadline',
    ] as const) {
      expect(['medium', 'high'], field).toContain(complete.fieldMeta[field]?.confidence);
    }

    const partial = dataOf(fixtures.officeRecordPartial).office;
    expect(partial.completeness).toBe('partial');
    // A value that is not known has no proof.
    expect(partial.fieldMeta.signaturesRequired).toBeUndefined();
    expect(partial.fieldMeta.whereToFile).toBeUndefined();

    const minimal = dataOf(fixtures.officeMinimal).office;
    expect(minimal.completeness).toBe('minimal');
    expect(minimal.placeholder).toBe(false);
    expect(minimal.fieldMeta.filingDeadline).toBeDefined();
    for (const field of [
      'payAnnualCents',
      'payAmountCents',
      'payPeriod',
      'payKind',
      'filingFeeCents',
      'signaturesRequired',
      'whereToFile',
    ] as const) {
      expect(minimal[field], field).toBeNull();
      expect(minimal.fieldMeta[field], field).toBeUndefined();
    }

    const placeholder = dataOf(fixtures.officePlaceholder).office;
    expect(placeholder.completeness).toBe('minimal');
    expect(placeholder.placeholder).toBe(true);

    // Every other state was loaded before records carried the label.
    const labelled = Object.entries(fixtures)
      .filter(([, vm]) => vm.status === 'ready' && vm.data.office.completeness !== null)
      .map(([name]) => name)
      .sort();
    expect(labelled).toEqual([
      'officeGaps',
      'officeMinimal',
      'officePlaceholder',
      'officeRecordComplete',
      'officeRecordPartial',
    ]);
  });
});

describe('pay and time', () => {
  it('pay figure compacts from $100,000', () => {
    expect(formatPayFigure(17_400_000, t, ctx)).toBe('$174K');
    expect(formatPayFigure(5_290_000, t, ctx)).toBe('$52,900');
    expect(formatBudgetFigure(8_400_000_000, t, ctx)).toBe('$84M');
    expect(formatBudgetFigure(99_999_900, t, ctx)).toBe('$999,999');
  });

  it('the pay is stated once, with its period and its sentence', () => {
    const { figure } = presentPay(OFFICE, t, ctx, pageActions());
    if (figure?.kind !== 'number') {
      throw new Error('a paid office states its pay as a number');
    }
    expect(figure.number.value).toEqual({ text: '$52,900', about: false });
    expect(figure.number.label).toBe('a year');
    expect(figure.number.accessibilityLabel).toBe('Pays $52,900 a year.');
    expect(figure.number.testID).toBe('office.field-payAmountCents');
    // Its footing states the pay as the same sentence.
    expect(figure.proof?.value).toBe('Pays $52,900 a year.');
    expect(figure.mark).toBeNull();

    const unknown = presentPay(dataOf(fixtures.officeAllUnknown).office, t, ctx, pageActions());
    // No figure and no tile stands for a value nobody knows.
    expect(unknown.figure).toBeNull();
    expect(unknown.rows.every((row) => row.value.text !== null)).toBe(true);
    // An unknown is said once: a section with no proof draws no source row.
    expect(unknown.sources).toEqual([]);
  });

  it('shows and reads a daily stipend in its stated unit', () => {
    const pay = presentPay(
      officeWith({
        payKind: 'stipend',
        payAnnualCents: null,
        payAmountCents: 12000,
        payPeriod: 'day',
      }),
      t,
      ctx,
      pageActions(),
    );
    expect(pay.figure).toMatchObject({
      kind: 'number',
      number: {
        value: { text: '$120' },
        label: 'per day of service',
        accessibilityLabel: 'Pays $120 per day of service.',
      },
    });
  });

  it('unpaid', () => {
    const pay = presentPay(officeWith({ payKind: 'none' }), t, ctx, pageActions());
    expect(pay.figure).toMatchObject({
      kind: 'unpaid',
      text: 'Unpaid',
      mark: null,
      testID: 'office.field-payAmountCents',
    });
  });

  it('benefits', () => {
    expect(payRow(officeWith({ benefits: [] }), 'benefits')).toBe('None');
    expect(payRow(officeWith({ benefits: null }), 'benefits')).toBeUndefined();
    expect(payRow(officeWith({ benefits: ['health', 'retirement'] }), 'benefits')).toBe(
      'Health insurance and Retirement',
    );
  });

  it('fits around a job is one word, and when the office meets is a tile of its own', () => {
    const meets = officeWith({ fitsDayJob: 'likely', meetingTimes: ['daytime'] });
    // The meeting times are said once: on their own tile, not again in this one.
    expect(payRow(meets, 'fitsDayJob')).toBe('Likely');
    expect(payRow(meets, 'meetingTimes')).toBe('In the daytime');
    expect(payRow(officeWith({ fitsDayJob: 'yes', meetingTimes: null }), 'fitsDayJob')).toBe('Yes');
    expect(payRow(officeWith({ fitsDayJob: 'no', meetingTimes: [] }), 'meetingTimes')).toBe(
      undefined,
    );
    expect(payRow(officeWith({ fitsDayJob: null }), 'fitsDayJob')).toBeUndefined();
  });

  it('the rows of the ready office', () => {
    const { rows } = presentPay(OFFICE, t, ctx, pageActions());
    expect(rows.map((row) => [row.label, row.value.text, row.value.about])).toEqual([
      ['Hours', '20 hours a week', true],
      ['Term', '4 years', false],
      ['Benefits', 'Health insurance and Retirement', false],
      ['Fits around a job', 'Likely', false],
      ['Meets', 'In the daytime', false],
      ['Pay over one term', '$211,600', false],
      ['Pay per hour', '$51 an hour', true],
    ]);
    expect(rows.map((row) => row.testID)).toContain('office.field-hoursPerWeek');
    // Full-time is said in words, and the rate is drawn only where it is known.
    expect(payRow(officeWith({ fullTime: true }), 'hoursPerWeek')).toBe('Full-time');
    expect(payRow(officeWith({ effectiveHourlyCents: null }), 'effectiveHourlyCents')).toBe(
      undefined,
    );
  });

  it('a known row with a proof of its own opens that proof, and one worked out from several lists them', () => {
    const page = pageActions();
    const { rows } = presentPay(OFFICE, t, ctx, page);
    const term = rows.find((row) => row.key === 'termYears');
    term?.onPress?.();
    expect(page.openProof).toHaveBeenCalledTimes(1);
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'Term', value: '4 years' }),
    );
    expect(term?.proof?.sources[0]).toMatchObject({
      publisher: 'wrencounty.example',
      url: OFFICE.fieldMeta.termYears?.sourceUrl,
      quote: OFFICE.fieldMeta.termYears?.quote,
      checked: 'Checked Nov 9, 2026',
    });
    // A report from the footing starts on the field the value is stored in.
    expect(page.proofBind).toHaveBeenCalledWith('term_years');
    expect(page.openSources).not.toHaveBeenCalled();
    // The pay over one term stands on the pay and on the term: its press lists both sources.
    rows.find((row) => row.key === 'termPayCents')?.onPress?.();
    expect(page.openSources).toHaveBeenCalledTimes(1);
    expect(page.openSources).toHaveBeenCalledWith('Pay over one term', expect.any(Array));
    // A value that is not known opens nothing.
    const unknown = presentPay(officeWith({ termYears: null }), t, ctx, page);
    expect(unknown.rows.find((row) => row.key === 'termYears')?.onPress).toBeUndefined();
  });

  it('one source row for the section, whatever number of links it has', () => {
    const page = pageActions();
    const payProof = OFFICE.fieldMeta.payAmountCents ?? OFFICE.fieldMeta.payAnnualCents;
    const termProof = OFFICE.fieldMeta.termYears;
    if (payProof === undefined || termProof === undefined) {
      throw new Error('the ready office has a proof for its pay and for its term');
    }
    const office = officeWith({
      fieldMeta: {
        payAmountCents: payProof,
        payAnnualCents: payProof,
        benefits: payProof,
        termYears: { ...termProof, sourceUrl: 'https://wrencounty.example/code/terms' },
      },
    });
    const { sources } = presentPay(office, t, ctx, page);
    expect(sources.map((source) => [source.testID, source.text])).toEqual([
      ['office.source-link-pay-1', 'View all 2 sources'],
    ]);
    // The row opens the sheet with every source of the section.
    sources[0]?.onPress();
    expect(page.openSources).toHaveBeenCalledWith('Sources', [
      expect.objectContaining({ url: payProof.sourceUrl }),
      expect.objectContaining({ url: 'https://wrencounty.example/code/terms' }),
    ]);
  });
});

describe('what it controls, and the budget', () => {
  it('each power opens its own source', () => {
    const page = pageActions();
    const controls = presentControls(OFFICE, READY.issues, t, ctx, page);
    expect(controls.map((row) => row.testID)).toEqual(
      OFFICE.powers.map((power) => `office.power-${power.powerId}`),
    );
    const words = new Set(['Decides this', 'Shares the decision', 'Indirect']);
    expect(controls.every((row) => row.relevance !== null && words.has(row.relevance))).toBe(true);
    controls[0]?.onPress();
    // The power's own footing: its name, the text it was read from, its link and its day.
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'What it controls',
        value: OFFICE.powers[0]?.name,
        sources: [
          expect.objectContaining({
            publisher: 'wrencounty.example',
            url: OFFICE.powers[0]?.sourceUrl,
            quote: OFFICE.powers[0]?.quote,
            checked: 'Checked Nov 9, 2026',
          }),
        ],
      }),
    );
    expect(page.openSources).not.toHaveBeenCalled();
  });

  it('a power whose page has a kept back address has a source, and a default has none', () => {
    const [first] = OFFICE.powers;
    if (first === undefined) {
      throw new Error('the fixture has a power');
    }
    const publisherOf = (
      confidence: 'high' | 'low',
      sourceWithheld = false,
    ): string | undefined => {
      const page = pageActions();
      const office = officeWith({
        powers: [{ ...first, sourceUrl: null, confidence, sourceWithheld }],
      });
      presentControls(office, READY.issues, t, ctx, page)[0]?.onPress();
      return vi.mocked(page.openProof).mock.calls[0]?.[0].sources[0]?.publisher;
    };
    // The answer says which it is, however sure the power is.
    for (const confidence of ['high', 'low'] as const) {
      expect(publisherOf(confidence, true), confidence).toBe(
        'Address not shown because it holds personal details',
      );
      expect(publisherOf(confidence), confidence).toBe('A default value with no source yet');
    }
  });

  it('no powers', () => {
    const controls = presentControls(
      officeWith({ powers: [] }),
      READY.issues,
      t,
      ctx,
      pageActions(),
    );
    expect(controls).toEqual([]);
  });

  it('a power checked at no known time names its source alone', () => {
    const [first] = OFFICE.powers;
    if (first === undefined) {
      throw new Error('the ready office has a power');
    }
    const page = pageActions();
    const controls = presentControls(
      officeWith({ powers: [{ ...first, checkedAt: null }] }),
      READY.issues,
      t,
      ctx,
      page,
    );
    controls[0]?.onPress();
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({
        sources: [
          expect.objectContaining({
            publisher: 'wrencounty.example',
            checked: 'The day this was checked is not known yet',
          }),
        ],
      }),
    );
  });

  it('the budget', () => {
    const budget = budgetOf(OFFICE, t, ctx, pageActions());
    expect(budget.number.value).toEqual({ text: '$84M', about: false });
    expect(budget.number.label).toBe('Budget, 2024');
    expect(budget.number.accessibilityLabel).toBe('Budget $84M.');
    expect(budget.sources.map((source) => source.testID)).toEqual(['office.source-link-budget-1']);

    const unknown = presentBudget(
      officeWith({ budget: { cents: null, year: null, meta: null } }),
      t,
      ctx,
      pageActions(),
    );
    expect(unknown).toBeNull();
  });
});

describe('the board and filing', () => {
  it('board rows', () => {
    const rows = presentBoard(dataOf(fixtures.officeBoard).office, t);
    expect(rows?.map((row) => `${row.label}: ${String(row.value.text)}`)).toEqual([
      'Seats up next: 3 of 7 seats are up',
      'Majority: 4 make a majority',
      'Democratic: 4 members',
      'Republican: 3 members',
    ]);
    expect(rows?.map((row) => row.testID)).toEqual([
      'office.field-seatsUpNext',
      'office.field-majority',
      'office.field-party-democratic',
      'office.field-party-republican',
    ]);
    expect(presentBoard(OFFICE, t)).toBeNull();
  });

  it('party seat by caucus', () => {
    const filing = presentFiling(
      dataOf(fixtures.officePartySelection).office,
      t,
      ctx,
      pageActions(),
    );
    expect(filing.partySeat?.sentence).toBe('Filled at a party caucus, not by filing.');
    expect(filing.partySeat?.quote).toBe('“Precinct committee members are chosen at the caucus.”');
    expect(filing.partySeat?.source?.testID).toBe('office.source-link-filing-1');
    // The rows under the sentence stand on the same source, which is not listed twice.
    expect(filing.sources).toEqual([]);
    expect(filing.deadline).toBeNull();
    expect(filing.steps).toBeNull();
  });

  it('a party seat whose election is known has its deadline, whatever the party rule says', () => {
    for (const partySelection of ['caucus', 'party_meeting'] as const) {
      const filing = presentFiling(officeWith({ partySelection }), t, ctx, pageActions());
      expect(filing.partySeat).toBeNull();
      expect(filing.deadline?.testID).toBe('office.field-filingDeadline');
      expect(filing.steps?.label).toBe('See the filing steps');
    }
  });

  it('the deadline, the rows and the way to the steps', () => {
    const page = pageActions();
    const filing = presentFiling(OFFICE, t, ctx, page);
    expect(filing.partySeat).toBeNull();
    expect(filing.deadline?.testID).toBe('office.field-filingDeadline');
    expect(filing.deadline?.state).toBe('open');
    expect(filing.deadline?.daysLeft).toBe(12);
    expect(filing.rows.map((row) => [row.label, row.value.text])).toEqual([
      ['Filing fee', '$50'],
      ['Signatures', '25'],
      ['Where to file', OFFICE.whereToFile],
      ['Next vote', 'Tuesday, April 6, 2027'],
      ['Who can run', 'Age 18 or over, residence, and other rules'],
    ]);
    // What a campaign costs is no rule of filing: it stands with the other estimates.
    expect(filing.rows.some((row) => row.key === 'costToRunCents')).toBe(false);
    expect(filing.steps?.label).toBe('See the filing steps');
    filing.steps?.onPress();
    expect(page.openSteps).toHaveBeenCalledTimes(1);
    // No fee is a known value, said in words.
    const free = presentFiling(officeWith({ filingFeeCents: 0 }), t, ctx, page);
    expect(free.rows[0]?.value.text).toBe('No fee');
    // So is a filing that needs no signatures.
    const unsigned = presentFiling(officeWith({ signaturesRequired: 0 }), t, ctx, page);
    expect(unsigned.rows.find((row) => row.key === 'signaturesRequired')?.value.text).toBe(
      'No signatures needed',
    );
  });

  it('no election draws no deadline, no election day and no steps', () => {
    const filing = presentFiling(dataOf(fixtures.officeNoElection).office, t, ctx, pageActions());
    expect(filing.deadline).toBeNull();
    expect(filing.steps).toBeNull();
    expect(filing.rows.some((row) => row.key === 'electionDate')).toBe(false);
  });

  it('where to file begins with a capital and says its first sentence, with the rest in the sheet', () => {
    const { office, depth } = dataOf(fixtures.officeFilingInWords);
    const page = pageActions();
    const tileOf = (each: OfficeDetail, facts = depth) =>
      presentFiling(each, t, ctx, page, facts).rows.find((row) => row.key === 'whereToFile');
    const tile = tileOf(office);
    expect(tile).toMatchObject({
      value: { text: 'The county board of elections.' },
      line: 'Read the rest',
    });
    const whole = `T${office.whereToFile?.slice(1) ?? ''}`;
    tile?.onPress?.();
    const [proof] = page.openProof.mock.calls.at(-1) ?? [];
    expect(proof?.value).toBe(whole);
    // The text of the source stays as it was read.
    expect(proof?.sources[0]?.quote).toBe(office.whereToFile);
    // With nothing to open that holds the rest, the tile has it all.
    const bare = tileOf(office, { ...depth, proofs: {} });
    expect(bare?.value.text).toBe(whole);
    expect(bare?.line).toBeUndefined();
    // So it does under a mark, which takes the place of the way to the rest.
    const own = depth.proofs['whereToFile'];
    if (own === undefined) {
      throw new Error('the fixture has a proof');
    }
    const late = tileOf(office, {
      ...depth,
      proofs: { ...depth.proofs, whereToFile: { ...own, stale: true } },
    });
    expect(late?.mark?.kind).toBe('stale');
    expect(late?.value.text).toBe(whole);
    // One sentence is said whole, with no word of a rest.
    const one = tileOf({ ...office, whereToFile: 'the county clerk' });
    expect(one).toMatchObject({ value: { text: 'The county clerk' } });
    expect(one?.line).toBeUndefined();
  });

  it('the way to where to vote stands once a vote is near, never without one', () => {
    const wayOf = (over: Partial<OfficeDetail>) =>
      presentFiling(officeWith(over), t, ctx, pageActions()).whereToVote;
    const voterInfoUrl = 'https://example.test/fixture-where-to-vote';
    const near = officeWith({}).upcomingElections.map((each) => ({
      ...each,
      electionDate: '2027-03-15',
    }));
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
    expect(presentFiling(older as OfficeDetail, t, ctx, pageActions()).whereToVote).toBeNull();
  });

  it('the next vote stands on the page also once filing has closed', () => {
    const page = pageActions();
    const closed = officeWith({
      nextElection: null,
      nextElectionDetail: null,
      filingDeadline: null,
      filingStatus: 'closed',
    });
    const tile = presentFiling(closed, t, ctx, page).rows.find((row) => row.key === 'electionDate');
    expect(tile).toMatchObject({
      label: 'Next vote',
      value: { text: 'Tuesday, April 6, 2027' },
      line: 'General election',
      mark: null,
    });
    tile?.onPress?.();
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'General election', value: 'Tuesday, April 6, 2027' }),
    );
    expect(
      presentHero({ ...dataOf(fixtures.officeReady), office: closed }, t, ctx, page).lines,
    ).toEqual(['Fixture Wren County, ZZ', 'General election, Apr 6, 2027']);
  });

  it('the people of the last ballot stand by name with their party, and nobody is said to have won', () => {
    const page = pageActions();
    const { office } = dataOf(fixtures.officeLastBallot);
    const first = presentLastBallot(office, t, ctx, page, false);
    expect(first).toMatchObject({
      title: 'On the ballot',
      line: 'The vote was on November 3, 2026. The results are not known yet.',
      showAll: 'Show all 6',
      more: null,
    });
    expect(first?.rows).toHaveLength(5);
    const all = presentLastBallot(office, t, ctx, page, true);
    expect(all?.rows.map((row) => [row.name, row.tags?.map((tag) => tag.text)])).toContainEqual([
      'Fixture Candidate Frye',
      ['Republican'],
    ]);
    expect(all?.showAll).toBeNull();
    // The day's source, then the page the names were read from.
    first?.source.onPress();
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({
        value: 'November 3, 2026',
        sources: [
          expect.objectContaining({ quote: 'The general election is November 3, 2026.' }),
          expect.objectContaining({
            url: 'https://example.test/filings',
            value: expect.stringContaining('Fixture Candidate Abbott, Fixture Candidate Boyd'),
          }),
        ],
      }),
    );

    const { lastBallot } = office;
    if (lastBallot === null) throw new Error('expected a ballot');
    // Another election of the day has its own page, which stands behind the day too.
    const otherPage = 'https://clerk.example.test/primary';
    const both = {
      ...lastBallot,
      otherDateMetas: [{ ...lastBallot.electionDateMeta, sourceUrl: otherPage }],
    };
    const openBoth = pageActions();
    presentLastBallot({ ...office, lastBallot: both }, t, ctx, openBoth, false)?.source.onPress();
    expect(vi.mocked(openBoth.openProof).mock.calls[0]?.[0].sources.map(({ url }) => url)).toEqual([
      lastBallot.electionDateMeta.sourceUrl,
      otherPage,
      'https://example.test/filings',
    ]);
    // An answer from before that key was sent.
    const { otherDateMetas: _absent, ...olderBallot } = lastBallot;
    const older = { ...office, lastBallot: olderBallot } as OfficeDetail;
    expect(presentLastBallot(older, t, ctx, pageActions(), false)?.rows).toHaveLength(5);
    const [one, ...rest] = lastBallot.people;
    if (one === undefined) throw new Error('expected a person');
    const won = { ...lastBallot, people: [{ ...one, status: 'won' as const }, ...rest] };
    const said = presentLastBallot({ ...office, lastBallot: won }, t, ctx, page, true);
    expect(JSON.stringify([said?.title, said?.line, said?.rows])).not.toMatch(
      /won|elected|winner/iu,
    );
    // Where a file already says how one of them did, only the count of the votes is not known.
    for (const status of ['won', 'lost', 'advanced'] as const) {
      const told = { ...lastBallot, people: [{ ...one, status }, ...rest] };
      expect(presentLastBallot({ ...office, lastBallot: told }, t, ctx, page, true)?.line).toBe(
        'The vote was on November 3, 2026. The vote count is not known yet.',
      );
    }
    // One of them is only on file as having filed.
    const filed = { ...lastBallot, people: [{ ...one, status: 'filed' as const }, ...rest] };
    expect(presentLastBallot({ ...office, lastBallot: filed }, t, ctx, page, true)?.title).toBe(
      'Filed to run',
    );
    // More people than the answer sends are counted, not dropped.
    const many = { ...lastBallot, peopleCount: 63 };
    expect(presentLastBallot({ ...office, lastBallot: many }, t, ctx, page, true)?.more).toBe(
      'And 57 more people',
    );
    // An older server sends no such key.
    const { lastBallot: _none, ...oldest } = office;
    expect(presentLastBallot(oldest as OfficeDetail, t, ctx, page, true)).toBeNull();
  });

  it('a day that was worked out is said as expected, with what it was worked out from', () => {
    const [vote] = OFFICE.upcomingElections;
    if (vote?.electionDateMeta == null) throw new Error('expected a vote with a source');
    const office = officeWith({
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
    const tile = presentFiling(office, t, ctx, pageActions()).rows.find(
      (row) => row.key === 'electionDate',
    );
    expect(tile?.value.text).toBe('Expected Tuesday, April 6, 2027');
    expect(tile?.mark?.text).toBe('General election. From an election result.');
    expect(
      presentHero({ ...dataOf(fixtures.officeReady), office }, t, ctx, pageActions()).lines[1],
    ).toBe('General election, expected Apr 6, 2027');
  });

  it('several coming votes open one list, each with its source', () => {
    const [vote] = OFFICE.upcomingElections;
    if (vote === undefined) throw new Error('expected a vote');
    const page = pageActions();
    const office = officeWith({
      upcomingElections: [
        { ...vote, id: 'fixture-primary', kind: 'primary', electionDate: '2027-02-02' },
        vote,
      ],
    });
    const tile = presentFiling(office, t, ctx, page).rows.find((row) => row.key === 'electionDate');
    expect(tile).toMatchObject({ value: { text: 'Tuesday, February 2, 2027' }, line: 'Primary' });
    tile?.onPress?.();
    expect(page.openSources).toHaveBeenCalledWith('Coming votes', [
      expect.objectContaining({ covers: 'Primary, Tuesday, February 2, 2027' }),
      expect.objectContaining({ covers: 'General election, Tuesday, April 6, 2027' }),
    ]);
  });

  it('the tracks of the next election', () => {
    const page = pageActions();
    const steps = presentTracks(OFFICE.nextElectionDetail, t, ctx, page);
    expect(steps.none).toBeNull();
    expect(steps.tracks.map((track) => track.name)).toEqual(['Nonpartisan']);
    expect(steps.tracks[0]?.rows.map((row) => row.label)).toEqual([
      'Opens',
      'Closes',
      'Petitions open',
      'Petitions due',
      'Fee',
      'Signatures',
      'Where to file',
    ]);
    expect(steps.tracks[0]?.rows.find((row) => row.key === 'feeCents')?.value.text).toBe('$50');
    expect(steps.caution).toBe('Confirm with your election office.');
    steps.tracks[0]?.source.onPress();
    expect(page.openSources).toHaveBeenCalledWith('Nonpartisan', [
      expect.objectContaining({ covers: 'Nonpartisan' }),
    ]);

    const none = presentTracks(null, t, ctx, page);
    expect(none.tracks).toEqual([]);
    expect(none.none).toBe('The filing steps are not known yet.');
    // The line that points to Run is there in every state.
    expect(steps.runHint).toBe('Tap Run for a step-by-step plan with these dates.');
    expect(none.runHint).toBe(steps.runHint);
  });
});

describe('labels and sources', () => {
  it('field labels cover the report list', () => {
    const labels = FIELD_REPORT_FIELDS.map((field) => reportFieldLabel(field, t));
    expect(labels).toHaveLength(26);
    expect(labels.slice(0, 2)).toEqual([
      'The wrong person is named as the holder',
      'The holder is no longer in office',
    ]);
    for (const label of labels) {
      expect(label).not.toBe('');
      expect(label).not.toContain('office:');
      expect(label).not.toContain('_');
    }
    const keys = [
      ...Object.keys(pageFieldMeta(OFFICE, ctx.now)),
      'partySelection',
      'electorateCount',
    ];
    expect(keys).toContain('budget');
    expect(keys).toContain('electionDate');
    for (const key of keys) {
      const label = fieldLabel(key, t);
      expect(label, key).not.toBe('');
      expect(label, key).not.toBe(key);
      expect(label, key).not.toContain('office:');
    }
  });

  it('the page lists each distinct source once', () => {
    const sources = presentPageSources(OFFICE, t, ctx);
    const links = new Set(
      Object.values(pageFieldMeta(OFFICE, ctx.now)).flatMap((proof) =>
        proof === undefined || proof.sourceUrl === null ? [] : [proof.sourceUrl],
      ),
    );
    expect(sources.filter((source) => source.url !== null)).toHaveLength(links.size);
    expect(new Set(sources.map((source) => source.id)).size).toBe(sources.length);
    expect(presentPageSources(dataOf(fixtures.officeAllUnknown).office, t, ctx)).toEqual([]);
  });
});

describe('who is running, and the action card', () => {
  it('with nobody on file, who has filed is not known', () => {
    const running = presentRunning(READY.candidates, READY.declaredRunners, t, ctx);
    expect(running.none).toBe('Who has filed is not known yet.');
    expect(running.rows).toEqual([]);
    expect(running.showAll).toBeNull();
    expect(running.count).toBe('0');
    // Nobody says they are running either: no head stands over an empty list.
    expect(running.declared).toBeNull();
  });

  it('declared runners are counted, and a person who only says so has not filed', () => {
    const data = dataOf(fixtures.officeDeclaredRunners);
    const running = presentRunning(data.candidates, data.declaredRunners, t, ctx);
    expect(running.count).toBe('2');
    expect(running.none).toBe('Who has filed is not known yet.');
    expect(running.rows).toEqual([]);
    expect(running.declared?.head).toBe("Says they're running");
    expect(running.declared?.showAll).toBeNull();
    // Each is a plain person row marked as not verified, and a link to the account's page.
    expect(running.declared?.rows).toEqual([
      {
        image: null,
        name: 'Ames Fixture',
        handle: 'test_ames',
        line: "Says they're running, not verified",
        tags: [{ text: 'Not verified', variant: 'neutral' }],
        note: null,
        tag: { label: 'Not verified', variant: 'outline' },
        action: null,
        href: '/u/test_ames',
        testID: 'office.declared-runner-0',
      },
      {
        image: null,
        name: null,
        handle: 'test_bell',
        line: "Says they're running, not verified",
        tags: [{ text: 'Not verified', variant: 'neutral' }],
        note: null,
        tag: { label: 'Not verified', variant: 'outline' },
        action: null,
        href: '/u/test_bell',
        testID: 'office.declared-runner-1',
      },
    ]);
  });

  it('a runner who claimed a person links to that person, after the people who filed', () => {
    const data = dataOf(fixtures.officeCandidatesAndDeclared);
    const running = presentRunning(data.candidates, data.declaredRunners, t, ctx);
    expect(running.count).toBe('2');
    expect(running.none).toBeNull();
    expect(running.rows).toHaveLength(1);
    expect(running.declared?.rows.map((row) => [row.name, row.href, row.testID])).toEqual([
      ['Cruz Fixture', '/c/cruz-fixture', 'office.declared-runner-0'],
    ]);
  });

  it('show all the declared runners', () => {
    const onShowAll = vi.fn();
    const data = dataOf(fixtures.officeDeclaredRunnersMany);
    const running = presentRunning(data.candidates, { ...data.declaredRunners, onShowAll }, t, ctx);
    expect(running.count).toBe('23');
    expect(running.declared?.rows).toHaveLength(20);
    expect(running.declared?.showAll?.label).toBe('Show all 23');
    expect(running.declared?.showAll?.testID).toBe('office.declared-show-all');
    running.declared?.showAll?.onPress();
    expect(onShowAll).toHaveBeenCalledTimes(1);
    // The filed candidates keep their own control and their own count.
    expect(running.showAll).toBeNull();
  });

  it('show all', () => {
    const candidates = dataOf(fixtures.officePointersOff);
    const running = presentRunning(candidates.candidates, candidates.declaredRunners, t, ctx);
    expect(running.rows.map((row) => row.tag)).toEqual([
      { label: 'Filed', variant: 'solid' },
      { label: 'Committee registered', variant: 'outline' },
    ]);
    expect(running.rows[1]?.line).toBe('Registered a campaign committee');
    // Every person who filed has the same row id, and no control unless the page gives one.
    expect(running.rows.map((row) => row.testID)).toEqual([
      'office.candidate-row',
      'office.candidate-row',
    ]);
    expect(running.rows.map((row) => row.action)).toEqual([null, null]);
    expect(running.showAll?.label).toBe('Show all 3');
    expect(running.none).toBeNull();
    expect(running.count).toBe('3');
  });

  it('gives each filed row the control of its own candidacy', () => {
    const data = dataOf(fixtures.officeCandidates);
    const asked: string[] = [];
    const running = presentRunning(data.candidates, data.declaredRunners, t, ctx, (candidacy) => {
      asked.push(candidacy.id);
      return createElement('span', { id: candidacy.id });
    });
    const ids = data.candidates.entries.map(({ candidacy }) => candidacy.id);
    expect(ids).toHaveLength(4);
    expect(asked).toEqual(ids);
    expect(
      running.rows.map((row) => (row.action?.props as { id?: string } | undefined)?.id),
    ).toEqual(ids);
    // The people who only say they are running get none from it.
    expect(running.declared?.rows.map((row) => row.action)).toEqual([null]);
  });

  it('the action card counts the days beside their date', () => {
    const open = presentActionCard(OFFICE, t, ctx);
    expect(open.filing).toEqual({
      days: { count: '12', words: 'days left' },
      head: 'Filing closes Fri, Nov 27',
      caution: 'Confirm with your election office.',
    });
    // The deadline is all it says: the scores stand in the page, beside what they are made of.
    expect(Object.keys(open)).toEqual(['filing']);
    // What nobody knows is not on the card.
    const unscored = presentActionCard(dataOf(fixtures.officeAllUnknown).office, t, ctx);
    expect(unscored).toEqual({ filing: null });
    expect(presentActionCard(dataOf(fixtures.officeNoElection).office, t, ctx).filing).toBeNull();

    // No day count where filing is not open: the closing line stands alone.
    for (const [name, vm] of [
      ['officeClosed', fixtures.officeClosed],
      ['officeNotOpenYet', fixtures.officeNotOpenYet],
    ] as const) {
      const card = presentActionCard(dataOf(vm).office, t, ctx);
      expect(card.filing, name).toMatchObject({ days: null, caution: null });
      expect(card.filing?.head, name).not.toBe('');
    }
  });

  it('the last day says so in words and counts nothing', () => {
    const last = { locale: 'en', now: new FakeClock('2026-11-27T17:00:00.000Z').now() };
    expect(presentActionCard(OFFICE, t, last).filing?.days).toEqual({
      count: null,
      words: 'Last day',
    });
    const { nextElectionDetail: next } = OFFICE;
    if (next?.filingDeadline == null) throw new Error('The fixture has a deadline.');
    const untimed: OfficeDetail = {
      ...OFFICE,
      nextElectionDetail: { ...next, filingDeadline: { ...next.filingDeadline, time: null } },
    };
    expect(presentActionCard(untimed, t, last).filing?.days).toEqual({
      count: null,
      words: 'Last day, hour not known',
    });
  });
});

describe('the first facts', () => {
  const heroOf = (data: OfficeReadyData, page = pageActions()) => presentHero(data, t, ctx, page);

  it('the two strongest facts lead, each with where it comes from', () => {
    const { leads } = heroOf(READY);
    expect(leads.map((tile) => tile.key)).toEqual(['pay', 'votes']);
    expect(leads.every((tile) => tile.form === 'lead' && tile.value.text !== null)).toBe(true);
    expect(leads[0]?.line).toBe('a year, plus benefits');

    const gaps = heroOf(dataOf(fixtures.officeGaps));
    expect(gaps.leads.map((tile) => tile.key)).toEqual(dataOf(fixtures.officeGaps).sections.lead);
    for (const tile of gaps.leads) {
      expect(tile.line, tile.key).not.toBeNull();
    }
  });

  it('an estimate says it is one, and a counted figure says what it was counted from', () => {
    const votesOf = (over: Partial<OfficeDetail>) =>
      heroOf({
        ...READY,
        office: officeWith(over),
        sections: { ...READY.sections, lead: ['votes'] },
      }).leads[0];
    expect(votesOf({ votesToWin: 548, votesEstimated: true })).toMatchObject({
      value: { text: '548', about: true },
      line: 'Estimated from population',
    });
    expect(votesOf({ votesToWin: 548, votesEstimated: false })).toMatchObject({
      value: { text: '548', about: false },
      line: 'From the last result',
    });
    // With no result on the page, nothing is said of where the figure is from.
    expect(votesOf({ votesToWin: 548, votesEstimated: false, results: [] })?.line).toBeNull();
  });

  it('the deadline tile needs a date', () => {
    expect(heroOf(READY).deadline).toMatchObject({
      form: 'split',
      value: { text: 'Fri, Nov 27', about: false },
      daysLeft: { count: '12', words: 'days left' },
    });
    for (const [name, vm] of [
      ['officeAllUnknown', fixtures.officeAllUnknown],
      ['officeNoElection', fixtures.officeNoElection],
    ] as const) {
      expect(heroOf(dataOf(vm)).deadline, name).toBeNull();
    }
  });

  it('one source row for the first facts, as sure as the least sure source under it', () => {
    const page = pageActions();
    const payProof = OFFICE.fieldMeta.payAmountCents ?? OFFICE.fieldMeta.payAnnualCents;
    if (payProof === undefined) {
      throw new Error('the ready office has a proof for its pay');
    }
    const strong = { ...payProof, confidence: 'high' as const };
    const weak = {
      ...payProof,
      sourceUrl: 'https://elections.example/terms',
      confidence: 'low' as const,
    };
    const office = officeWith({
      fieldMeta: {
        ...OFFICE.fieldMeta,
        payAmountCents: strong,
        payAnnualCents: strong,
        termYears: weak,
        // The deadline names its source in Filing, where its tile leads.
        filingDeadline: { ...weak, sourceUrl: 'https://elections.example/calendar' },
      },
    });
    // Where the votes to win are not known the term stands beside the pay.
    const facts = { ...READY, office, sections: { ...READY.sections, lead: ['pay', 'term'] } };
    const { source } = heroOf(facts as OfficeReadyData, page);
    expect(source).toMatchObject({ confidence: 'low', text: 'View all 2 sources' });
    source?.onPress();
    expect(page.openSources).toHaveBeenCalledWith('Sources', [
      expect.objectContaining({ confidence: 'high' }),
      expect.objectContaining({ confidence: 'low' }),
    ]);
    expect(heroOf(dataOf(fixtures.officeAllUnknown)).source).toBeNull();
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
});

describe('what is not known yet', () => {
  it('every fact and every section has a name', () => {
    const every: OfficeMissingItem[] = [
      'holder',
      'pay',
      'hours',
      'term',
      'benefits',
      'meetingTimes',
      'termLimit',
      'filingFee',
      'signatures',
      'whereToFile',
      'electionDay',
      'lean',
      'results',
      'votesToWin',
      'campaignMoney',
      'holderRecord',
      'powers',
      'budget',
      'seatsUpNext',
      'boardSize',
      'ease',
      'campaignCost',
    ];
    const sections: OfficeSections = {
      ...READY.sections,
      byId: {
        ...READY.sections.byId,
        pay: { id: 'pay', known: ['payAmountCents'], missing: every },
      },
      empty: OFFICE_SECTION_ORDER,
    };
    const line = presentMissing(sections, 'pay', t) ?? '';
    expect(line).not.toContain('office:');
    expect(line.split(', ')).toHaveLength(every.length);
    expect(line.endsWith('.')).toBe(true);
    expect(presentStillCollecting(sections, t)).toBe(
      'who holds it, pay and time, filing, how the district votes, results, what it takes to win, ' +
        'what it controls, budget, board control, and how hard it is',
    );
  });

  it('a section with nothing in it has no line of its own, nor one that lacks nothing', () => {
    const { sections } = dataOf(fixtures.officeAllUnknown);
    for (const id of sections.empty) {
      expect(presentMissing(sections, id, t), id).toBeNull();
    }
    const whole: OfficeSections = {
      ...READY.sections,
      byId: {
        ...READY.sections.byId,
        pay: { id: 'pay', known: ['payAmountCents'], missing: [] },
      },
      empty: [],
    };
    expect(presentMissing(whole, 'pay', t)).toBeNull();
    expect(presentStillCollecting(whole, t)).toBeNull();
  });
});

describe("a filed candidate's row", () => {
  type Item = OfficeReadyData['candidates']['entries'][number];
  /** One of the four people who filed, by its place in the fixture. */
  function filed(index: number): Item {
    const item = dataOf(fixtures.officeCandidates).candidates.entries[index];
    if (item === undefined) {
      throw new Error('the fixture holds four filed candidates');
    }
    return item;
  }
  const LEE = filed(0);
  const PARK = filed(2);
  const REYES = filed(3);
  /** Lee's row item with parts of the candidacy replaced. */
  function leeWith(over: Partial<Item['candidacy']>): Item {
    return { ...LEE, candidacy: { ...LEE.candidacy, ...over } };
  }

  it('words a filed candidacy with its date', () => {
    expect(LEE.candidacy).toMatchObject({ status: 'filed', filedOn: '2027-03-02' });
    expect(presentCandidateRow(LEE, t, ctx, null).line).toBe(
      'Filed Mar 2 · created from public filings',
    );
  });

  it('words a committee registration', () => {
    expect(PARK.candidacy).toMatchObject({ status: 'committee_registered', filedOn: null });
    expect(presentCandidateRow(PARK, t, ctx, null).line).toBe('Registered a campaign committee');
    // A committee is never worded as a filing, whatever date stands beside it.
    const dated = leeWith({ status: 'committee_registered', filedOn: '2027-03-02' });
    expect(presentCandidateRow(dated, t, ctx, null).line).toBe('Registered a campaign committee');
  });

  it('words a filing with no date', () => {
    const undated = leeWith({ status: 'qualified', filedOn: null });
    expect(presentCandidateRow(undated, t, ctx, null).line).toBe('Created from public filings');
  });

  it('takes the tag from presentPersonRow', () => {
    expect(presentCandidateRow(LEE, t, ctx, null).tag).toEqual({
      label: 'Filed',
      variant: 'solid',
    });
    expect(REYES.candidacy.status).toBe('withdrawn');
    expect(presentCandidateRow(REYES, t, ctx, null).tag).toEqual({
      label: 'No longer running',
      variant: 'outline',
    });
    // Every status is a word in one of the tag's two looks, the one the shared presenter gives.
    for (const item of [LEE, PARK, REYES]) {
      expect(presentCandidateRow(item, t, ctx, null).tag).toEqual(
        presentPersonRow({ kind: 'candidate', ...item, testID: 'office.candidate-row' }, t, ctx)
          .tag,
      );
    }
  });

  it('links the row and passes the menu', () => {
    const menu = createElement('span');
    const withMenu = presentCandidateRow(LEE, t, ctx, menu);
    expect(LEE.entry.href).toBe('/c/fixture-candidate-lee');
    expect(withMenu.href).toBe(LEE.entry.href);
    expect(withMenu.action).toBe(menu);
    expect(withMenu.testID).toBe('office.candidate-row');
    const visitor = presentCandidateRow(LEE, t, ctx, null);
    expect(visitor.action).toBeNull();
    expect(visitor.href).toBe(LEE.entry.href);
    expect(visitor.testID).toBe('office.candidate-row');
    // The row is the same for every person: the name, with no handle and no party.
    expect(visitor.name).toBe('Fixture Candidate Lee');
    expect(visitor.handle).toBeNull();
    // A person known from a roster alone has no page, and the row is not a link.
    const roster = { ...LEE, entry: { ...LEE.entry, href: null } };
    expect(presentCandidateRow(roster, t, ctx, null).href).toBeNull();
  });
});

describe('the office in depth', () => {
  const DEPTH = dataOf(fixtures.officeDepthReady);

  /** The props of a cell the table draws as given. */
  function cellProps(cell: unknown): unknown {
    return isValidElement(cell) ? cell.props : cell;
  }

  it('pay up to', () => {
    const data = dataOf(fixtures.officePayUpTo);
    const pay = presentPay(data.office, t, ctx, pageActions(), data.depth);
    if (pay.figure?.kind !== 'limit') {
      throw new Error('a maximum is stated as a wash tile');
    }
    // The most the law allows, with "up to" before it: never the pay itself.
    expect(pay.figure.tile).toMatchObject({
      form: 'wash',
      label: 'Pay',
      value: { text: '$12,000', about: false },
      qualifier: 'upTo',
      line: 'a year, the most the law allows',
    });
    expect(pay.figure.tile.proof).toMatchObject({
      value: 'up to $12,000 a year',
      sources: [{ quote: 'The treasurer may be paid up to $12,000 a year.' }],
    });
    // The maximum is the figure: no second tile repeats it.
    expect(pay.rows.some((row) => row.key === 'payMaxCents')).toBe(false);
    expect(pay.rows.some((row) => row.label === 'Can rise to')).toBe(false);
    // The hero's tile says the same, and its source row stands on the maximum's proof.
    const hero = presentHero(data, t, ctx, pageActions());
    expect(hero.leads[0]).toMatchObject({
      label: 'Pay',
      value: { text: '$12,000' },
      qualifier: 'upTo',
      line: 'a year, the most the law allows',
    });
    expect(hero.source).not.toBeNull();
  });

  it('pay at least', () => {
    const data = dataOf(fixtures.officePayAtLeast);
    const pay = presentPay(data.office, t, ctx, pageActions(), data.depth);
    if (pay.figure?.kind !== 'limit') {
      throw new Error('a minimum is stated as a wash tile');
    }
    expect(pay.figure.tile).toMatchObject({
      form: 'wash',
      label: 'Pay',
      value: { text: '$30,000', about: false },
      qualifier: 'atLeast',
      line: 'a year, the least the law allows',
      testID: 'office.field-payMinCents',
    });
    const quote = 'The salary of the treasurer shall be not less than $30,000 a year.';
    expect(pay.figure.law).toBe(quote);
    expect(pay.figure.tile.proof).toMatchObject({
      value: 'at least $30,000 a year',
      sources: [{ quote }],
    });
    // The hero states the pay, and the pay is not known.
    const hero = presentHero(data, t, ctx, pageActions());
    expect(JSON.stringify(hero.leads)).not.toContain('30,000');
    // Under a known maximum the minimum is not shown, and neither is its source.
    const capped = { ...data.office, payMaxCents: 6_000_000, payMaxPeriod: 'year' as const };
    const over = presentPay(capped, t, ctx, pageActions(), data.depth);
    expect(JSON.stringify(over)).not.toContain('30,000');
    expect(pageFieldMeta(data.office, ctx.now).payMinCents).toBeDefined();
    expect(pageFieldMeta(capped, ctx.now).payMinCents).toBeUndefined();
  });

  it('pay and maximum', () => {
    const pay = presentPay(DEPTH.office, t, ctx, pageActions(), DEPTH.depth);
    if (pay.figure?.kind !== 'number') {
      throw new Error('a paid office states its pay as a number');
    }
    expect(pay.figure.number.value.text).toBe('$52,900');
    // The pay is the one large figure; the most it can rise to is a plain tile, the first.
    expect(pay.rows[0]).toMatchObject({
      key: 'payMaxCents',
      label: 'Can rise to',
      value: { text: '$60,000 a year', about: false },
    });
    expect(pay.rows[0]?.proof?.sources[0]?.quote).toBe(
      'The treasurer may be paid up to $60,000 a year.',
    );
    // The office with no maximum sent draws no such tile.
    expect(presentPay(OFFICE, t, ctx, pageActions()).rows.map((row) => row.key)).not.toContain(
      'payMaxCents',
    );
  });

  it('meetings', () => {
    const page = pageActions();
    const pay = presentPay(DEPTH.office, t, ctx, page, DEPTH.depth);
    const meets = pay.rows.find((row) => row.key === 'meetingTimes');
    // The parts of the day the office meets in are all that is sent: the tile says those.
    expect(meets).toMatchObject({ label: 'Meets', value: { text: 'In the evenings' } });
    expect(meets?.proof?.sources[0]?.quote).toBe(
      'The board meets on the first and third Tuesday at 7 pm.',
    );
    const both = presentPay(
      { ...DEPTH.office, meetingTimes: ['evenings', 'weekends'] },
      t,
      ctx,
      page,
    );
    expect(both.rows.find((row) => row.key === 'meetingTimes')?.value.text).toBe(
      'In the evenings and on weekends',
    );
    // Not known: no tile, and nothing said in its place.
    const none = presentPay({ ...DEPTH.office, meetingTimes: null }, t, ctx, page);
    expect(none.rows.some((row) => row.key === 'meetingTimes')).toBe(false);
  });

  it('budget basis', () => {
    const page = pageActions();
    const census = budgetOf(DEPTH.office, t, ctx, page, {
      ...DEPTH.depth,
      budget: { ...DEPTH.depth.budget, basis: 'census_total_expenditure' },
    });
    expect(census.number.label).toBe('Total spending, 2022');
    expect(census.caption).toBe('Census of Governments');
    const school = budgetOf(DEPTH.office, t, ctx, page, {
      ...DEPTH.depth,
      budget: { ...DEPTH.depth.budget, basis: 'school_total_expenditure' },
    });
    expect(school.caption).toBe('School district finance survey');
    // With no basis sent the figure keeps its plain label and has no caption.
    const plain = budgetOf(DEPTH.office, t, ctx, page, DEPTH.depth);
    expect(plain.number.label).toBe('Budget, 2022');
    expect(plain.caption).toBeNull();
    // The figure opens its own footing.
    expect(plain.proof?.sources[0]?.quote).toBe(
      'Total expenditure, Fixture Wren County, 2022: $84,000,000.',
    );
    plain.onPress?.();
    expect(page.openProof).toHaveBeenCalledWith(plain.proof);
  });

  it('turnout', () => {
    const table = presentResults(DEPTH.office, t, ctx, pageActions(), DEPTH.depth);
    // The column is the table's last.
    expect(table?.columns.map((column) => column.header)).toEqual([
      'Year',
      'Winner',
      'Margin',
      'Votes cast',
      'Turnout',
    ]);
    // A rate with what it is a rate of, in words.
    expect(cellProps(table?.rows[0]?.cells['turnout'])).toEqual({
      text: '31.0% of registered voters',
      testID: 'office.result-turnout',
    });
    // An older result has no turnout sent: its row leaves it out, and one line says so of them all.
    expect(table?.rows[1]?.cells).toHaveProperty('turnout', null);

    const adults = dataOf(fixtures.officeTurnoutAdults);
    const ofAdults = presentResults(adults.office, t, ctx, pageActions(), adults.depth);
    expect(cellProps(ofAdults?.rows[0]?.cells['turnout'])).toMatchObject({
      text: '22.4% of adults',
    });
  });

  it('the turnout nobody knows is said once, by the years or by how many', () => {
    const [first] = DEPTH.office.results;
    if (first === undefined) {
      throw new Error('the fixture has results');
    }
    const lineOf = (...dates: string[]) => {
      const older = dates.map((electionDate, place) => ({
        ...first,
        id: `older-${String(place)}`,
        electionDate,
      }));
      return presentTurnoutNotKnown({ ...DEPTH.office, results: [first, ...older] }, t, ctx, {
        ...DEPTH.depth,
        results: DEPTH.depth.results.slice(0, 1),
      });
    };
    expect(lineOf()).toBeNull();
    expect(lineOf('2022-11-08')).toBe('Turnout is not known yet for 2022.');
    expect(lineOf('2022-11-08', '2020-11-03')).toBe('Turnout is not known yet for 2022 and 2020.');
    // Two results of one year are told apart as their rows are.
    expect(lineOf(first.electionDate, '2022-11-08')).toBe(
      'Turnout is not known yet for 2024 general and 2022 general.',
    );
    // And two seats of one day by their seats; one nobody has words for is not said twice.
    const seated = (...seats: string[]) =>
      presentTurnoutNotKnown(
        {
          ...DEPTH.office,
          results: [
            first,
            ...seats.map((seat) => ({ ...first, id: seat, seat, electionDate: '2022-11-08' })),
          ],
        },
        t,
        ctx,
        { ...DEPTH.depth, results: DEPTH.depth.results.slice(0, 1) },
      );
    expect(seated('ward-1', 'ward-2')).toBe(
      'Turnout is not known yet for 2022 general (Ward 1) and 2022 general (Ward 2).',
    );
    expect(seated('chancellor', 'berkeley')).toBe('Turnout is not known yet for 2022 general.');
    expect(lineOf('2022-11-08', '2020-11-03', '2018-11-06', '2016-11-08')).toBe(
      'Turnout is not known yet for 4 of these 5 results.',
    );
    // Where none is known the results have no turnout at all.
    const none = { ...DEPTH.depth, results: [] };
    expect(presentTurnoutNotKnown(DEPTH.office, t, ctx, none)).toBeNull();
    const plain = presentResults(DEPTH.office, t, ctx, pageActions(), none);
    expect(plain?.columns.some((column) => column.id === 'turnout')).toBe(false);
  });

  it('a vote to keep the holder is not named there while its turnout stands on the page', () => {
    const [first] = DEPTH.office.results;
    if (first === undefined) {
      throw new Error('the fixture has results');
    }
    const kept = { ...first, id: 'kept', kind: 'retention' as const, electionDate: '2026-11-03' };
    const lineOf = (rateBp: number | null) =>
      presentTurnoutNotKnown(
        {
          ...DEPTH.office,
          results: [kept, first],
          winPath: {
            ...DEPTH.office.winPath,
            result: {
              ...DEPTH.office.winPath.result,
              retention: {
                resultId: kept.id,
                electionDate: kept.electionDate,
                yesVotes: 4000,
                noVotes: 2151,
                yesPoints: 65,
                certified: true,
                retained: true,
                proof: { sourceUrl: null, checkedAt: null },
              },
              turnout:
                rateBp === null
                  ? null
                  : {
                      ballots: 6151,
                      base: 33000,
                      baseKind: 'registered',
                      rateBp,
                      baseProof: { sourceUrl: null, checkedAt: null },
                    },
            },
          },
        },
        t,
        ctx,
        { ...DEPTH.depth, results: DEPTH.depth.results.slice(0, 1) },
      );
    expect(lineOf(1864)).toBeNull();
    expect(lineOf(null)).toBe('Turnout is not known yet for 2026.');
  });

  it('turnout with two counts of the voters says that the sources differ, and no exact share', () => {
    const { office, depth } = dataOf(fixtures.officeTurnoutConflict);
    const page = pageActions();
    const table = presentResults(office, t, ctx, page, depth);
    expect(cellProps(table?.rows[0]?.cells['turnout'])).toEqual({
      text: 'About 31% of registered voters. Sources differ on how many there are.',
      testID: 'office.result-turnout',
    });
    // Both counts are one tap away, each with its own source and its own day.
    table?.rows[0]?.onPress?.();
    const proof = vi.mocked(page.openProof).mock.calls[0]?.[0];
    expect(proof?.sources.slice(1)).toEqual([
      {
        publisher: 'example.test',
        url: 'https://example.test/fixture-registration-2024',
        quote: null,
        checked: 'As of Oct 15, 2024',
        value: '111,300 registered voters',
      },
      {
        publisher: 'example.test',
        url: 'https://example.test/fixture-registration-second',
        quote: null,
        checked: 'As of Oct 18, 2024',
        value: '118,240 registered voters',
      },
    ]);
    // A result whose counts agree names the source of the result alone.
    const plain = pageActions();
    presentResults(DEPTH.office, t, ctx, plain, DEPTH.depth)?.rows[0]?.onPress?.();
    expect(vi.mocked(plain.openProof).mock.calls[0]?.[0].sources).toHaveLength(1);
  });

  it('the winner of a partisan contest carries the party as a word', () => {
    const table = presentResults(DEPTH.office, t, ctx, pageActions(), DEPTH.depth);
    expect(cellProps(table?.rows[0]?.cells['winner'])).toEqual({
      text: 'Fixture Holder, Democratic',
    });
    // On a nonpartisan ballot the name stands alone.
    const nonpartisan = presentResults(
      { ...DEPTH.office, partisan: false },
      t,
      ctx,
      pageActions(),
      DEPTH.depth,
    );
    expect(nonpartisan?.rows[0]?.cells['winner']).toEqual({
      text: 'Fixture Holder',
      about: false,
    });
  });

  it('retention', () => {
    const data = dataOf(fixtures.officeRetention);
    const page = pageActions();
    const table = presentResults(data.office, t, ctx, page, data.depth);
    const row = table?.rows[0];
    expect(row?.cells['year']).toEqual({ text: '2020 retention', about: false });
    // The margin of such a vote is words: its column is set as words are, not as digits.
    expect(table?.columns.find((column) => column.id === 'margin')?.numeric).toBe(false);
    expect(cellProps(row?.cells['margin'])).toEqual({
      text: 'Kept: 71,000 yes, 29,000 no',
      testID: 'office.result-retention',
    });
    // Nobody wins or loses a vote to keep the holder.
    expect(row?.cells['winner']).toEqual({ text: 'Yes or no vote', about: false });
    row?.onPress?.();
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Retention vote, November 3, 2020',
        // Nobody ran: the yes and the no are the whole of it.
        body: null,
        value: 'Kept: 71,000 yes, 29,000 no',
      }),
    );

    const [result] = data.depth.results;
    if (result === undefined || result.retention === null) {
      throw new Error('the fixture has a retention result');
    }
    const withRetention = (
      retention: NonNullable<typeof result.retention>,
    ): Record<string, unknown> | undefined =>
      presentResults(data.office, t, ctx, pageActions(), {
        ...data.depth,
        results: [{ ...result, retention }],
      })?.rows[0]?.cells;
    expect(
      cellProps(withRetention({ yes: 29000, no: 71000, retained: false })?.['margin']),
    ).toMatchObject({ text: 'Not kept: 29,000 yes, 71,000 no' });
    // Whether the holder was kept is not said where it is not sent.
    expect(
      cellProps(withRetention({ yes: 71000, no: 29000, retained: null })?.['margin']),
    ).toMatchObject({ text: '71,000 yes, 29,000 no' });
    expect(withRetention({ yes: null, no: null, retained: true })?.['margin']).toEqual({
      text: null,
      about: false,
    });

    // The filing section names the next election as what it is, and the holder's row says it.
    const filing = presentFiling(data.office, t, ctx, pageActions(), data.depth);
    expect(filing.rows.find((each) => each.key === 'electionDate')).toMatchObject({
      value: { text: 'Tuesday, November 7, 2028' },
      line: 'Retention vote',
    });
    const holders = presentHolders(
      data.office,
      data.officeholders,
      t,
      ctx,
      pageActions(),
      data.depth,
    );
    expect(holders[0]?.retention).toBe('Faces a retention vote on Nov 7, 2028.');
    // A seat on a nonpartisan ballot says so, whatever the holder's party.
    expect(holders[0]?.person.tags).toEqual([{ text: 'Nonpartisan', variant: 'neutral' }]);
  });

  it('who can run is one line, and each rule stands whole with its source in the sheet', () => {
    const { office } = DEPTH;
    const rule = (
      kind: NonNullable<typeof office.eligibility>[number]['kind'],
      value: string,
    ): NonNullable<typeof office.eligibility>[number] => ({
      kind,
      value,
      quote: 'The words of the law.',
      sourceUrl: 'https://example.test/fixture-code',
      confidence: 'medium',
    });
    const page = pageActions();
    const tile = (eligibility: typeof office.eligibility) =>
      presentFiling({ ...office, eligibility }, t, ctx, page).rows.find(
        ({ key }) => key === 'eligibility',
      );
    const known = tile([
      rule('other', 'member of the state bar'),
      rule('registered_voter', 'elector of the county'),
      rule('min_age', '25'),
      rule('residency', 'resident of the county'),
      rule('residency', 'resident of the state'),
    ]);
    expect(known).toMatchObject({
      label: 'Who can run',
      value: { text: 'Age 25 or over, residence, voter registration, and other rules' },
    });
    known?.onPress?.();
    expect(page.openSources).toHaveBeenCalledWith('Who can run', expect.any(Array));
    const [, entries] = page.openSources.mock.calls.at(-1) ?? [];
    expect(entries).toHaveLength(5);
    expect(entries?.[0]).toMatchObject({
      covers: 'Also required: member of the state bar',
      // The sheet draws the confidence itself, and nothing more is known of when it was read.
      confidence: 'medium',
      line: null,
      quote: 'The words of the law.',
      url: 'https://example.test/fixture-code',
    });
    // Two ages, or an age with a condition, are read in the sheet.
    expect(tile([rule('min_age', '25'), rule('min_age', '21')])?.value.text).toBe('Age');
    expect(tile([rule('min_age', '30 when sworn in')])?.value.text).toBe('Age');
    // A sure rule whose address is kept back says so; nothing on file draws no tile.
    tile([{ ...rule('min_age', '18'), sourceUrl: null }])?.onPress?.();
    expect(page.openSources.mock.calls.at(-1)?.[1][0]).toMatchObject({ url: null, withheld: true });
    expect(tile([])).toBeUndefined();
    expect(tile(null)).toBeUndefined();
  });

  it('the hero says that a seat is open, or likely so, and the whole reason', () => {
    const { office } = READY;
    const cardOf = (openSeat: OfficeReadyData['office']['openSeat']) =>
      presentHero({ ...READY, office: { ...office, openSeat } }, t, ctx, pageActions()).holder;
    expect(cardOf('vacant')).toMatchObject({ title: 'Open seat', line: 'seat is vacant' });
    expect(cardOf('term_limited')).toMatchObject({
      title: 'Likely open seat',
      line: 'holder at the term limit, by our count',
    });
    expect(cardOf('not_running')).toMatchObject({
      title: 'Likely open seat',
      line: 'holder not on the list of candidates',
    });
  });

  it('a holder who is not in the next race says so in one line over its source', () => {
    const leavingOf = (
      vm: OfficeViewModel,
      change: Partial<
        NonNullable<OfficeReadyData['office']['officeholders'][number]['leaving']>
      > = {},
    ) => {
      const data = dataOf(vm);
      const page = pageActions();
      const holders = data.officeholders.map((item) => ({
        ...item,
        holder: {
          ...item.holder,
          leaving: item.holder.leaving === null ? null : { ...item.holder.leaving, ...change },
        },
      }));
      const [row] = presentHolders(data.office, holders, t, ctx, page, data.depth);
      row?.leaving?.onPress();
      return {
        row,
        sheet: page.openProof.mock.calls[0]?.[0],
        sources: page.openSources.mock.calls[0],
      };
    };
    const limited = leavingOf(fixtures.officeTermLimited);
    const counted = 'By our count, has served as many terms in a row as the law allows';
    expect(limited.row?.leaving).toMatchObject({ confidence: 'low', text: counted });
    // One tap: how it was counted, from the day the holder took the seat, and the law.
    expect(limited.sheet).toBeUndefined();
    expect(limited.sources).toEqual([
      'Carol Wynn',
      [
        expect.objectContaining({
          covers: counted,
          confidence: 'low',
          line: 'In the seat since January 1, 2019: about 2 terms of 4 years each.',
          url: expect.stringContaining('https://'),
        }),
        expect.objectContaining({
          covers: 'The law: Fixture Code § 12-4',
          quote: 'No person may serve more than two consecutive terms as county treasurer.',
          url: 'https://example.test/fixture-code-12-4',
        }),
      ],
    ]);
    // The day says how long they hold this seat; the count may be of more seats than that.
    const { office } = dataOf(fixtures.officeTermLimited);
    const moved = dataOf(fixtures.officeTermLimited).officeholders.map((item) => ({
      ...item,
      holder: { ...item.holder, since: '2023-01-09' },
    }));
    const page = pageActions();
    presentHolders(office, moved, t, ctx, page)[0]?.leaving?.onPress();
    expect(page.openSources.mock.calls[0]?.[1][0]?.line).toBe(
      'In the seat since January 9, 2023: about 1 term of 4 years. Our count may include terms in an earlier seat.',
    );
    // What a source says itself is said flatly, over that source.
    const { derived: _counted, ...limitMeta } =
      dataOf(fixtures.officeTermLimited).office.officeholders[0]?.leaving?.meta ??
      expect.fail('the fixture says why the holder leaves');
    const stated = leavingOf(fixtures.officeTermLimited, {
      meta: { ...limitMeta, quote: 'The treasurer may not serve another term.' },
    });
    expect(stated.row?.leaving?.text).toBe('Term limit reached: cannot run for the next term');
    expect(stated.sheet).toMatchObject({
      label: 'Carol Wynn',
      ruleCitation: 'Fixture Code § 12-4',
      confidence: 'Low confidence',
    });
    // Read from who filed, it is not the holder's word.
    const listed = leavingOf(fixtures.officeDerivedFacts);
    expect(listed.row?.leaving?.text).toBe('Not on the list of candidates for the next vote');
    const { derived: _derived, ...meta } =
      dataOf(fixtures.officeDerivedFacts).office.officeholders[0]?.leaving?.meta ??
      expect.fail('the fixture says why the holder leaves');
    const own = leavingOf(fixtures.officeDerivedFacts, {
      meta: { ...meta, quote: 'I will not run again.' },
    });
    expect(own.row?.leaving?.text).toBe('Is not running again');
    expect(own.sheet?.sources[0]).toMatchObject({
      quote: 'I will not run again.',
      checked: 'Checked Nov 9, 2026',
    });
    // A row that says a holder is limited, without the answer's word on the next vote, says nothing.
    const data = dataOf(fixtures.officeDepthReady);
    const silent = data.officeholders.map((item) => ({
      ...item,
      holder: { ...item.holder, termLimited: true, notRunning: true },
    }));
    expect(
      presentHolders(data.office, silent, t, ctx, pageActions(), data.depth)[0]?.leaving,
    ).toBeNull();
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
    // A vote missing from the list: no share of anybody.
    expect(people({ candidates, totalVotes: 10001, certified: false })).toMatchObject({
      unofficial: 'Unofficial',
      rows: [{ share: null }, { share: null }, { share: null }],
      note: 'This list is 1 vote short of the total, so no shares are shown.',
    });
    expect(people({ candidates, totalVotes: 9000 })).toMatchObject({
      note: 'These votes add up to more than the total, so no shares are shown.',
    });
    // Only the winner is on file of an election others ran in.
    expect(people({ candidates: [holder], totalVotes: 10000, contested: true })).toMatchObject({
      rows: [{ name: 'Fixture Holder', share: null }],
      note: 'The votes of everyone else who ran are not known yet.',
    });
    expect(people({ candidates: null })).toMatchObject({
      rows: [],
      note: 'The votes of everyone who ran are not known yet.',
    });
    // A ballot that named no parties shows none.
    expect(people({ candidates }, { ...office, partisan: false })).toMatchObject({
      rows: [{ party: null }, { party: null }, { party: null }],
    });
  });

  it('a past result with no address of its source still opens who ran', () => {
    const page = pageActions();
    const [newest] = DEPTH.office.results;
    if (newest === undefined) {
      throw new Error('the fixture has a result');
    }
    const table = presentResults(
      { ...DEPTH.office, results: [{ ...newest, sourceUrl: null, party: 'republican' }] },
      t,
      ctx,
      page,
      DEPTH.depth,
    );
    table?.rows[0]?.onPress?.();
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'General election, Republican, November 5, 2024' }),
    );
  });

  it('holder line', () => {
    const page = pageActions();
    const holders = presentHolders(DEPTH.office, DEPTH.officeholders, t, ctx, page, DEPTH.depth);
    const [row] = holders;
    expect(row?.person.line).toBe('Holder since 2019 · term ends Jan 4, 2027');
    expect(row?.person.tags).toEqual([{ text: 'Democratic', variant: 'neutral' }]);
    expect(row?.person.note).toBeNull();
    expect(row?.retention).toBeNull();
    // One row under the holder names the source of the dates and opens their footing.
    const [source] = presentHolderSources(holders, t, ctx, page.openProof).own;
    expect(source).toMatchObject({
      text: 'wrencounty.example. Checked Nov 9.',
      testID: 'office.holder-term',
    });
    source?.onPress();
    expect(page.openProof).toHaveBeenCalledWith(row?.proof);
    // The footing names the holder and gives each fact its own source and words.
    expect(row?.proof).toMatchObject({ label: 'Holder', value: 'Carol Wynn' });
    expect(row?.proof?.sources.map((source) => [source.value, source.quote])).toEqual([
      ['Party: Democratic', null],
      ['In office since Jan 1, 2019', 'Carol Wynn, County Treasurer, took office January 1, 2019.'],
      ['Term ends Jan 4, 2027', 'The present term ends January 4, 2027.'],
    ]);
    // The row is the one place that names the holder: the hero does not say it again.
    expect(presentHero(DEPTH, t, ctx, pageActions()).holder).toBeNull();
  });

  const sourcesOf = (vm: OfficeViewModel, zoned = true) => {
    const data = dataOf(vm);
    const page = pageActions();
    const { timezone } = data.office.jurisdiction;
    const at = zoned ? { ...ctx, zone: timezone } : ctx;
    const rows = presentHolders(data.office, data.officeholders, t, at, page, data.depth);
    return { rows, page, ...presentHolderSources(rows, t, at, page.openProof) };
  };

  it("a holder's row says where the name was read and when, and opens its page and day", () => {
    const fresh = sourcesOf(fixtures.officeNameChecked);
    expect(fresh.shared).toEqual([]);
    expect(fresh.own).toMatchObject([
      {
        confidence: null,
        text: 'wrencounty.example. Checked today.',
        testID: 'office.holder-term',
      },
    ]);
    fresh.own[0]?.onPress();
    expect(fresh.page.openProof).toHaveBeenCalledWith(fresh.rows[0]?.proof);
    expect(fresh.rows[0]?.proof).toMatchObject({
      label: 'Holder',
      confidence: 'High confidence',
      stale: null,
    });
    expect(fresh.rows[0]?.proof?.sources[0]).toEqual({
      publisher: 'wrencounty.example',
      url: 'https://www.wrencounty.example/council/members',
      quote: null,
      checked: 'Checked today',
      value: 'Named as the holder',
    });
    // Without the office's clock the day is printed, and never called today.
    expect(sourcesOf(fixtures.officeNameChecked, false).own[0]?.text).toBe(
      'wrencounty.example. Checked Nov 15.',
    );
    const aged = sourcesOf(fixtures.officeNameAged);
    expect(aged.own[0]?.text).toBe('wrencounty.example. Last confirmed Oct 12.');
    // The sheet says the day once, with the page it was read on, and in the words of the line.
    expect(aged.rows[0]?.proof?.stale).toBeNull();
    expect(aged.rows[0]?.proof?.sources[0]?.checked).toBe(
      'Last confirmed Oct 12, 2026, not confirmed since',
    );
    expect(aged.rows[0]?.person.note).toBeNull();
  });

  it('a source that a whole council shares is said once under the list', () => {
    const { rows, own, shared, page } = sourcesOf(fixtures.officeCouncil);
    expect(rows).toHaveLength(30);
    expect(own.every((line) => line === null)).toBe(true);
    expect(shared.map(({ text, confidence }) => [text, confidence])).toEqual([
      ['Names: wrencounty.example. Checked today.', null],
    ]);
    shared[0]?.onPress();
    const [[proof] = []] = page.openProof.mock.calls;
    expect(proof).toMatchObject({ label: 'Holder', value: '30 people', confidenceLevel: 'high' });
    expect(proof?.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: 'https://www.wrencounty.example/council/members',
        quote: null,
        checked: 'Checked today',
        value: null,
      },
    ]);
  });

  it('a holder whose proof differs keeps a line of its own, and the shared one counts its names', () => {
    const { own, shared } = sourcesOf(fixtures.officeCouncilMixed);
    expect(shared.map(({ text }) => text)).toEqual([
      '4 of 6 names: wrencounty.example. Checked today.',
    ]);
    expect(own.map((line) => line?.text ?? null)).toEqual([
      null,
      null,
      'moreau.example.test. Last confirmed Oct 12.',
      null,
      // This one has no source, and the count above leaves it out.
      null,
      null,
    ]);
  });

  const NAME = {
    sourceUrl: 'https://www.wrencounty.example/council/members',
    confidence: 'high',
    checkedAt: '2026-11-13T15:00:00.000Z',
    stale: false,
    derivedRule: null,
    cadence: null,
    sourceWithheld: false,
    disputed: false,
    statedOn: null,
    statedBy: null,
  } as const;
  const RESULT = {
    ...NAME,
    sourceUrl: 'https://results.example.test/2024',
    confidence: 'low',
    derivedRule: 'result_winner',
  } as const;

  /** The first holders of the council, each changed as given, presented by the clock of the office. */
  const councilOf = (
    changes: readonly Partial<OfficeDetail['officeholders'][number]>[],
    zone: string | null = 'America/New_York',
  ) => {
    const data = dataOf(fixtures.officeCouncil);
    const officeholders = changes.map((change, place) => {
      const item = data.officeholders[place];
      if (item === undefined) {
        throw new Error('The council has thirty members.');
      }
      return { ...item, holder: { ...item.holder, nameProof: NAME, ...change } };
    });
    const office = { ...data.office, officeholders: officeholders.map(({ holder }) => holder) };
    const page = pageActions();
    const at = { ...ctx, zone };
    const rows = presentHolders(office, officeholders, t, at, page, officeDepthOf(office));
    const lines = presentHolderSources(rows, t, at, page.openProof);
    const opened = (press: (() => void) | undefined): FieldProofProps => {
      press?.();
      const [proof] = page.openProof.mock.calls.at(-1) ?? [];
      if (proof === undefined) {
        throw new Error('The line opens a sheet.');
      }
      return proof;
    };
    return { rows, ...lines, opened, text: lines.shared.map((line) => line.text) };
  };
  const STALE_META = {
    ...(OFFICE.fieldMeta.termYears as NonNullable<OfficeDetail['fieldMeta']['termYears']>),
    sourceUrl: 'https://law.example.test/terms',
    checkedAt: '2026-10-02T15:00:00.000Z',
    asOf: '2026-10-02',
    stale: true,
  };

  const LISTED = { ...NAME, statedOn: '2025-10-20', statedBy: 'printed' } as const;

  it('a name on an old list says of which month it is, and the sheet says the day', () => {
    const { own, opened } = councilOf([{ nameProof: LISTED }]);
    expect(own[0]?.text).toBe('List of October 2025, checked Nov 13.');
    expect(opened(own[0]?.onPress).sources[0]).toMatchObject({
      publisher: 'wrencounty.example',
      value: 'Named as the holder',
      checked: 'List dated October 20, 2025. Checked Nov 13, 2026',
    });
    const today = { ...LISTED, checkedAt: '2026-11-15T15:00:00.000Z' };
    expect(councilOf([{ nameProof: today }]).own[0]?.text).toBe(
      'List of October 2025, checked today.',
    );
    const year = { ...today, statedOn: '2025', statedBy: 'file' } as const;
    const byFile = councilOf([{ nameProof: year }]);
    expect(byFile.own[0]?.text).toBe('List of 2025, checked today.');
    expect(byFile.opened(byFile.own[0]?.onPress).sources[0]?.checked).toBe(
      'File of the list dated 2025. Checked today',
    );
    const late = { ...LISTED, stale: true };
    expect(councilOf([{ nameProof: late }]).own[0]?.text).toBe(
      'List of October 2025, last confirmed Nov 13.',
    );
  });

  it('a list of the last 30 days, of this year alone or of no known day changes nothing on the row', () => {
    const plain = councilOf([{}]).own[0]?.text;
    for (const statedOn of ['2026-10-16', '2026-10', '2026', null]) {
      const nameProof = {
        ...NAME,
        statedOn,
        statedBy: statedOn === null ? null : 'printed',
      } as const;
      expect(councilOf([{ nameProof }]).own[0]?.text, String(statedOn)).toBe(plain);
    }
    const old = councilOf([{ nameProof: { ...LISTED, statedOn: '2026-10-15' } }]);
    expect(old.own[0]?.text).toBe('List of October 2026, checked Nov 13.');
    // An answer of a server from before the list day was sent has neither key.
    const before = Object.fromEntries(
      Object.entries(NAME).filter(([key]) => !key.startsWith('stated')),
    );
    const { own, opened } = councilOf([
      { nameProof: before as NonNullable<OfficeDetail['officeholders'][number]['nameProof']> },
    ]);
    expect(own[0]?.text).toBe(plain);
    expect(opened(own[0]?.onPress).sources[0]?.checked).toBe('Checked Nov 13, 2026');
  });

  it('holders of one old list share its line, and a list of another month has its own', () => {
    const all = councilOf([{ nameProof: LISTED }, { nameProof: LISTED }]);
    expect(all.text).toEqual(['List of October 2025, checked Nov 13.']);
    expect(all.opened(all.shared[0]?.onPress).sources[0]?.checked).toBe(
      'List dated October 20, 2025. Checked Nov 13, 2026',
    );
    const june = { ...LISTED, statedOn: '2025-06' };
    const two = councilOf([{ nameProof: LISTED }, { nameProof: LISTED }, { nameProof: june }]);
    expect(two.text).toEqual(['List of October 2025, checked Nov 13. 2 of 3 names.']);
    expect(two.own.map((line) => line?.text ?? null)).toEqual([
      null,
      null,
      'List of June 2025, checked Nov 13.',
    ]);
  });

  it('a name worked out from a result says so, and is never said to be named as the holder', () => {
    const { own, shared, rows, opened } = councilOf([{ nameProof: RESULT }]);
    expect(shared).toEqual([]);
    expect(own[0]?.text).toBe('From the election result. Checked Nov 13.');
    const proof = opened(own[0]?.onPress);
    expect(proof).toBe(rows[0]?.proof);
    expect(proof.derived).toBe('Worked out from an election result.');
    expect(proof.sources[0]).toMatchObject({
      publisher: 'results.example.test',
      value: 'Named as the winner',
    });
    expect(JSON.stringify(proof)).not.toContain('Named as the holder');
    // A board of them says it once, from however many results.
    const board = councilOf([
      { nameProof: RESULT },
      { nameProof: { ...RESULT, sourceUrl: 'https://results.example.test/2022' } },
      {},
    ]);
    expect(board.text).toEqual(['2 of 3 names from the election result. Checked Nov 13.']);
    const sheet = board.opened(board.shared[0]?.onPress);
    expect(sheet.derived).toBe('Worked out from an election result.');
    expect(JSON.stringify(sheet)).not.toContain('Named as the holder');
  });

  it('a name another source disputes says so on its row and in its own sheet', () => {
    const { own, text, opened, rows } = councilOf([
      { nameProof: { ...NAME, disputed: true } },
      {},
      {},
    ]);
    // The row says it as the party's does, before any sheet is opened.
    expect(rows.map((row) => row.person.note)).toEqual([
      'Sources differ on who holds this office.',
      null,
      null,
    ]);
    expect(text).toEqual(['2 of 3 names: wrencounty.example. Checked Nov 13.']);
    expect(own[0]?.text).toBe('wrencounty.example. Checked Nov 13.');
    expect(opened(own[0]?.onPress).disputed).toBe('Sources differ on who holds this office.');
  });

  it('one page read on several days is one line with the oldest day, and the sheet has the days', () => {
    const { rows, own, shared, page } = sourcesOf(fixtures.officeCouncilDays);
    expect(rows).toHaveLength(30);
    expect(own.every((line) => line === null)).toBe(true);
    expect(shared.map(({ text }) => text)).toEqual(['Names: wrencounty.example. Checked Nov 13.']);
    shared[0]?.onPress();
    const [[proof] = []] = page.openProof.mock.calls;
    expect(proof?.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: 'https://www.wrencounty.example/council/members',
        quote: null,
        checked: 'Checked Nov 13, 2026 to Nov 15, 2026',
        value: null,
      },
    ]);
  });

  it('a shared line says today only when every name was read today', () => {
    const today = { nameProof: { ...NAME, checkedAt: '2026-11-15T09:00:00.000Z' } };
    expect(councilOf([today, today]).text).toEqual(['Names: wrencounty.example. Checked today.']);
    expect(councilOf([today, { nameProof: NAME }]).text).toEqual([
      'Names: wrencounty.example. Checked Nov 13.',
    ]);
    // A day stored without a time is not known to be today's.
    const bare = { nameProof: { ...NAME, checkedAt: '2026-11-15T00:00:00.000Z' } };
    expect(councilOf([today, bare]).text).toEqual(['Names: wrencounty.example. Checked Nov 15.']);
  });

  it('a name past its target among names that are not has a line of its own', () => {
    const { own, shared, rows } = sourcesOf(fixtures.officeBoardDays);
    expect(rows).toHaveLength(6);
    expect(shared.map(({ text }) => text)).toEqual([
      '5 of 6 names: wrencounty.example. Checked Nov 13.',
    ]);
    expect(own.map((line) => line?.text ?? null)).toEqual([
      null,
      null,
      null,
      'wrencounty.example. Last confirmed Oct 12.',
      null,
      null,
    ]);
  });

  it('the sheet of a shared name says nothing that is true of one of them', () => {
    const { shared, opened } = councilOf([
      { fieldMeta: { since: { ...STALE_META, derived: { rule: 'term_count', inputCount: 1 } } } },
      {},
      {},
    ]);
    expect(shared).toHaveLength(1);
    const proof = opened(shared[0]?.onPress);
    expect(proof).toMatchObject({ stale: null, derived: null });
    expect(proof.sources).toHaveLength(1);
    expect(JSON.stringify(proof)).not.toMatch(/Last confirmed|Party or dates|law\.example/u);
  });

  it('how often a source is checked is said only where it is true of every source in the sheet', () => {
    const DAILY = { ...NAME, cadence: 'daily' } as const;
    const since = (cadence: 'daily' | 'weekly') => ({
      fieldMeta: { since: { ...STALE_META, stale: false, cadence } },
    });
    const said = (...changes: Partial<OfficeDetail['officeholders'][number]>[]) => {
      const { own, shared, opened } = councilOf(changes);
      return opened((shared[0] ?? own[0])?.onPress).cadence;
    };
    expect(said({ nameProof: DAILY })).toBe('Checked daily');
    expect(said({ nameProof: DAILY, ...since('daily') })).toBe('Checked daily');
    expect(said({ nameProof: DAILY, ...since('weekly') })).toBeNull();
    expect(said({ nameProof: { ...DAILY, stale: true } })).toBeNull();
    // The line of several people.
    const all = { nameProof: DAILY };
    expect(said(all, all, all)).toBe('Checked daily');
    expect(said(all, all, { nameProof: NAME })).toBeNull();
    // An answer from before it was sent.
    const { cadence: _unsent, ...older } = NAME;
    expect(said({ nameProof: older as typeof NAME })).toBeNull();
  });

  it('a late date stands with its own source, not under a name that is fresh', () => {
    const { own, rows, opened } = councilOf([
      { fieldMeta: { since: { ...STALE_META, derived: { rule: 'term_count', inputCount: 1 } } } },
    ]);
    const proof = opened(own[0]?.onPress);
    expect(proof).toMatchObject({ stale: null, derived: null });
    expect(proof.sources.map(({ publisher, checked }) => [publisher, checked])).toEqual([
      ['wrencounty.example', 'Checked Nov 13, 2026'],
      ['law.example.test', 'Last confirmed Oct 2, 2026, not confirmed since'],
    ]);
    expect(proof.sources[1]?.value).toBe(
      'In office since Jan 1, 2023. Worked out by counting the terms served against the limit set by law.',
    );
    expect(rows[0]?.person.note).toBe('Last confirmed Oct 2.');
  });

  it('an older date keeps its note beside a late name, and the same day is said once', () => {
    const late = { ...NAME, checkedAt: '2026-10-12T15:00:00.000Z', stale: true };
    const older = councilOf([{ nameProof: late, fieldMeta: { since: STALE_META } }]);
    expect(older.own[0]?.text).toBe('wrencounty.example. Last confirmed Oct 12.');
    expect(older.rows[0]?.person.note).toBe('Last confirmed Oct 2.');
    const same = { ...STALE_META, checkedAt: '2026-10-12T19:00:00.000Z', asOf: '2026-10-12' };
    const once = councilOf([{ nameProof: late, fieldMeta: { since: same } }]);
    expect(once.rows[0]?.person.note).toBeNull();
  });

  it('a late party says so, and its day is that day on every clock', () => {
    const partyOf = (asOf: string, stale: boolean, zone: string | null = 'America/New_York') => {
      const data = dataOf(fixtures.officeCouncil);
      const [first] = data.office.officeholders;
      const label = first?.partyLabel ?? first?.person.partyLabel;
      if (first === undefined || label === undefined) {
        throw new Error('The council has a holder with a party.');
      }
      const partyLabel = { ...label, sourceUrl: 'https://party.example.test/roll', asOf, stale };
      const { own, opened } = councilOf([{ nameProof: null, fieldMeta: {}, partyLabel }], zone);
      return [own[0]?.text, opened(own[0]?.onPress).sources[0]?.checked];
    };
    expect(partyOf('2026-10-01', true)).toEqual([
      'party.example.test. Last confirmed Oct 1.',
      'Last confirmed Oct 1, 2026, not confirmed since',
    ]);
    // The day itself is not said to be today's, whatever the zone.
    for (const zone of ['America/New_York', 'Pacific/Honolulu', 'Pacific/Guam', null]) {
      expect(partyOf('2026-11-14', false, zone)).toEqual([
        'party.example.test. Checked Nov 14.',
        'Checked Nov 14, 2026',
      ]);
    }
    expect(partyOf('2026-11-15', false)[0]).toBe('party.example.test. Checked Nov 15.');
  });

  it('a filing step past its target was last confirmed on its day', () => {
    const election = OFFICE.nextElectionDetail;
    const [track] = election?.tracks ?? [];
    if (election === null || track === undefined) {
      throw new Error('The fixture has a filing step.');
    }
    const meta = {
      ...STALE_META,
      sourceUrl: track.sourceUrl,
      checkedAt: track.checkedAt,
      asOf: track.checkedAt.slice(0, 10),
    };
    const lineOf = (stale: boolean) =>
      presentTracks(
        { ...election, tracks: [{ ...track, fieldMeta: { closesOn: { ...meta, stale } } }] },
        t,
        ctx,
        pageActions(),
      ).tracks[0]?.source.text;
    expect(lineOf(false)).toContain('. Checked ');
    expect(lineOf(true)).toContain('. Last confirmed ');
  });

  it('two pages of one site are one line, and its footing names who was read on each', () => {
    const data = dataOf(fixtures.officeCouncilMixed);
    const officeholders = data.officeholders.slice(0, 3).map((item, place) => ({
      ...item,
      holder: {
        ...item.holder,
        nameProof: {
          sourceUrl: `https://www.wrencounty.example/council/${place === 0 ? 'one' : 'two'}`,
          confidence: place === 1 ? ('low' as const) : ('high' as const),
          checkedAt: '2026-11-09T15:00:00.000Z',
          stale: false,
          derivedRule: null,
          cadence: null,
          sourceWithheld: false,
          disputed: false,
          statedOn: null,
          statedBy: null,
        },
      },
    }));
    const office = {
      ...data.office,
      officeholders: officeholders.map(({ holder }) => holder),
    };
    const page = pageActions();
    const depth = officeDepthOf(office);
    const rows = presentHolders(office, officeholders, t, ctx, page, depth);
    const { own, shared } = presentHolderSources(rows, t, ctx, page.openProof);
    expect(own).toEqual([null, null, null]);
    expect(shared).toHaveLength(1);
    shared[0]?.onPress();
    const [[proof] = []] = page.openProof.mock.calls;
    // One of the three is less sure, and the footing of them all says so.
    expect(proof?.confidenceLevel).toBe('low');
    expect(proof?.sources.map(({ url, value }) => [url, value])).toEqual([
      ['https://www.wrencounty.example/council/one', 'Ines Abara'],
      ['https://www.wrencounty.example/council/two', 'Marek Abara and Odile Abara'],
    ]);
  });

  it('an answer without the source of the names keeps the line of the dates or the party', () => {
    const data = dataOf(fixtures.officeNameChecked);
    const office = structuredClone(data.office);
    const officeholders = data.officeholders.map((item, index) => ({
      ...item,
      holder: office.officeholders[index] ?? item.holder,
    }));
    const linesOf = (): unknown => {
      const depth = officeDepthOf(office);
      const rows = presentHolders(office, officeholders, t, ctx, pageActions(), depth);
      return rows.map(({ line, proof, person }) => [line, proof?.value ?? null, person.line]);
    };
    for (const holder of office.officeholders) {
      holder.nameProof = null;
    }
    const before = linesOf();
    for (const holder of office.officeholders) {
      Reflect.deleteProperty(holder, 'nameProof');
    }
    expect(linesOf()).toEqual(before);
    expect(before).toEqual([[null, null, 'Holder since 2019']]);
  });

  it('the official pages have the words of their government, the site and the day of the check', () => {
    const proof = OFFICE.fieldMeta.termYears;
    if (proof === undefined) {
      throw new Error('The fixture has a proof.');
    }
    const meta = {
      ...proof,
      sourceUrl: 'https://www.wren.example.test/',
      checkedAt: '2026-11-09T00:00:00.000Z',
    };
    const town = officeWith({
      jurisdiction: { ...OFFICE.jurisdiction, kind: 'city', name: 'Wren town' },
      bodyPageUrl: 'https://www.wren.example.test/council',
      contactUrl: 'https://www.wren.example.test/contact',
      fieldMeta: { ...OFFICE.fieldMeta, bodyPageUrl: meta, contactUrl: meta },
    });
    const links = presentOfficialLinks(town, t, ctx);
    expect(links.map(({ label, href, source }) => ({ label, href, source }))).toEqual([
      {
        label: 'Official page',
        href: 'https://www.wren.example.test/council',
        source: 'wren.example.test. Checked Nov 9.',
      },
      {
        label: 'Contact the town',
        href: 'https://www.wren.example.test/contact',
        source: 'wren.example.test. Checked Nov 9.',
      },
    ]);
    expect(presentOfficialLinks({ ...town, contactUrl: null }, t, ctx)).toHaveLength(1);
    expect(
      presentOfficialLinks(officeWith({ bodyPageUrl: null, contactUrl: null }), t, ctx),
    ).toEqual([]);
  });

  it('a holder whose term ended has the mark on the row and in the footing', () => {
    const [first] = DEPTH.office.officeholders;
    const termProof = OFFICE.fieldMeta.termYears;
    if (first === undefined || termProof === undefined) {
      throw new Error('The depth fixture has a holder.');
    }
    const meta = {
      ...termProof,
      sourceUrl: 'https://law.example.test/terms',
    };
    const holder = {
      ...first,
      termEndedOn: '2027-01-04',
      fieldMeta: { ...first.fieldMeta, termEndedOn: meta },
    };
    const office = {
      ...DEPTH.office,
      officeholders: [holder],
      featuredHolderTermEndedOn: '2027-01-04',
    };
    const [item] = DEPTH.officeholders;
    const officeholders = item === undefined ? [] : [{ ...item, holder }];
    const depth = officeDepthOf(office);
    // The API counts the days: a clock that runs behind it changes nothing.
    const [row] = presentHolders(office, officeholders, t, ctx, pageActions(), depth);
    expect(row?.person.line).toBe('Took office 2019 · term ran to Jan 4, 2027');
    expect(row?.person.note).toContain('Term ended, successor not confirmed');
    expect(row?.proof?.sources.map((source) => source.value)).toContain('Term ran to Jan 4, 2027');
    const parts = { ...DEPTH, office, officeholders, depth };
    expect(presentHero(parts, t, ctx, pageActions()).holder).toBeNull();
    // The hero says it where the holder is not among those listed.
    const alone = presentHero({ ...parts, officeholders: [] }, t, ctx, pageActions());
    expect(alone.holder).toMatchObject({ line: 'Term ended, successor not confirmed' });
  });

  it('a winner says the first day until it has passed, and then never that they took the seat', () => {
    const { incomingWinners } = dataOf(fixtures.officeIncoming).office;
    const office = officeWith({
      incomingWinners,
      jurisdiction: { ...OFFICE.jurisdiction, timezone: 'America/New_York' },
    });
    const lineAt = (at: string, over: Partial<OfficeDetail> = {}): string | null | undefined =>
      presentIncoming({ ...office, ...over }, t, { ...ctx, now: new Date(at) }, pageActions())
        ?.people[0]?.line;
    const ahead = 'Elected, term begins on Jan 5, 2027';
    expect(lineAt('2026-12-28T17:00:00Z')).toBe(ahead);
    // The first day lasts until midnight in the office's own zone.
    expect(lineAt('2027-01-06T04:59:00Z')).toBe(ahead);
    expect(lineAt('2027-01-06T05:01:00Z')).toBe(
      'Elected for the term that began on Jan 5, 2027, not yet confirmed in office',
    );
    const unknown = incomingWinners && { ...incomingWinners, takesOfficeOn: null };
    expect(lineAt('2027-01-06T05:01:00Z', { incomingWinners: unknown })).toBe(
      'Elected, start of term not known yet',
    );
    expect(presentIncoming(OFFICE, t, ctx, pageActions())).toBeNull();
  });

  it('several winners are a row each, over the one source of the result', () => {
    const { office } = dataOf(fixtures.officeIncomingBoard);
    const page = pageActions();
    const rows = presentIncoming(office, t, ctx, page);
    expect(rows?.people.map((row) => row.testID)).toEqual([
      'office.incoming-1',
      'office.incoming-2',
      'office.incoming-3',
    ]);
    expect(rows?.people.every((row) => row.href === null)).toBe(true);
    expect(rows?.source).toMatchObject({
      confidence: null,
      text: 'results.example.test. Checked Nov 9.',
    });
    rows?.source?.onPress();
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Election result',
        value: 'Fern Okafor, Maximiliana Featherstonehaugh-Villanueva, Teodoro Reyes Jr.',
      }),
    );
    const { incomingWinners } = office;
    const noPage = incomingWinners && { ...incomingWinners, sourceUrl: null };
    expect(
      presentIncoming({ ...office, incomingWinners: noPage }, t, ctx, page)?.source,
    ).toBeNull();
  });

  it('winners of the general and of the runoff each keep their first day and their page', () => {
    const { office } = dataOf(fixtures.officeIncomingRunoff);
    const page = pageActions();
    const rows = presentIncoming(office, t, ctx, page);
    expect(rows?.people.map(({ name, line, testID }) => [name, line, testID])).toEqual([
      ['Teodoro Reyes Jr.', 'Elected, start of term not known yet', 'office.incoming-1'],
      ['Fern Okafor', 'Elected, term begins on Jan 5, 2027', 'office.incoming-2'],
    ]);
    expect(rows?.source?.text).toBe('runoff.example.test. Checked Nov 9.');
    rows?.source?.onPress();
    expect(page.openProof).toHaveBeenCalledWith(
      expect.objectContaining({
        value: 'Teodoro Reyes Jr., Fern Okafor',
        sources: [
          expect.objectContaining({
            url: 'https://runoff.example.test/fixture-wren-2026',
            value: 'Teodoro Reyes Jr.',
          }),
          expect.objectContaining({
            url: 'https://results.example.test/fixture-wren-2026',
            value: 'Fern Okafor',
          }),
        ],
      }),
    );
  });

  it('a term end that is past is never said as ahead, by the calendar of the office', () => {
    const { office } = DEPTH;
    const zoned = {
      ...office,
      jurisdiction: { ...office.jurisdiction, timezone: 'America/New_York' },
    };
    const rowOn = (now: string, on = zoned, seatLabel: string | null = null) => {
      const officeholders = DEPTH.officeholders.map((item) => ({
        ...item,
        holder: { ...item.holder, seatLabel },
      }));
      return presentHolders(
        on,
        officeholders,
        t,
        { ...ctx, now: new Date(now) },
        pageActions(),
        DEPTH.depth,
      )[0];
    };
    const ahead = 'Holder since 2019 · term ends Jan 4, 2027';
    const past = 'Holder since 2019 · term ran to Jan 4, 2027';
    expect(rowOn('2027-01-03T17:00:00Z')?.person.line).toBe(ahead);
    expect(rowOn('2027-01-04T17:00:00Z')?.person.line).toBe(ahead);
    // 02:00 UTC on January 5 is still January 4 in New York; 06:00 UTC is not.
    expect(rowOn('2027-01-05T02:00:00Z')?.person.line).toBe(ahead);
    const over = rowOn('2027-01-05T06:00:00Z');
    expect(over?.person.line).toBe(past);
    const honolulu = {
      ...office,
      jurisdiction: { ...office.jurisdiction, timezone: 'Pacific/Honolulu' },
    };
    expect(rowOn('2027-01-05T06:00:00Z', honolulu)?.person.line).toBe(ahead);
    expect(rowOn('2027-01-05T17:00:00Z', zoned, 'Seat 2')?.person.line).toBe(
      'Seat 2 · Holder since 2019 · term ran to Jan 4, 2027',
    );
    // The footing words the date as the row does.
    expect(over?.proof?.sources.map((source) => source.value)).toContain('Term ran to Jan 4, 2027');
  });

  it('a term end stays attached to its seat and to a source', () => {
    const [item] = DEPTH.officeholders;
    const [each] = DEPTH.depth.holders;
    if (item === undefined || each === undefined) {
      throw new Error('the fixture has a holder');
    }
    const lineWith = (termEndsOn: typeof each.termEndsOn, since = each.since): string | null =>
      presentHolders(
        DEPTH.office,
        [{ ...item, holder: { ...item.holder, since: since.value } }],
        t,
        ctx,
        pageActions(),
        { ...DEPTH.depth, holders: [{ ...each, since, termEndsOn }] },
      )[0]?.person.line ?? null;
    // No proof, or a date before the holder took the seat: the line says the year alone.
    expect(lineWith({ value: '2027-01-04', proof: null })).toBe('Holder since 2019');
    expect(lineWith({ ...each.termEndsOn, value: '2018-01-01' })).toBe('Holder since 2019');
    expect(lineWith({ value: null, proof: null })).toBe('Holder since 2019');
    // With no year the seat was taken in, the term's end stands alone.
    expect(lineWith(each.termEndsOn, { value: null, proof: null })).toBe('Term ends Jan 4, 2027');
    expect(lineWith({ value: null, proof: null }, { value: null, proof: null })).toBe(
      'Current holder',
    );
  });

  it('a term end that has passed never leaves the words of a holder of today, whatever its proof', () => {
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
    ): string | null =>
      presentHolders(
        DEPTH.office,
        [{ ...item, holder: { ...item.holder, since, seatLabel } }],
        t,
        { ...ctx, now: new Date(now) },
        pageActions(),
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
      )[0]?.person.line ?? null;
    const BEFORE = '2027-01-03T17:00:00Z';
    const AFTER = '2027-01-06T17:00:00Z';
    // Read from a page without a quote, so with low confidence; and from a page whose address is kept back.
    const low: FieldMeta = { ...read, quote: null, confidence: 'low' };
    const withheld: FieldMeta = { ...read, sourceUrl: null, sourceWithheld: true };
    for (const meta of [read, low, withheld]) {
      expect(lineOn(BEFORE, meta)).toBe('Holder since 2019 · term ends Jan 4, 2027');
      expect(lineOn(AFTER, meta)).toBe('Holder since 2019 · term ran to Jan 4, 2027');
      expect(lineOn(AFTER, meta, null)).toBe('Term ran to Jan 4, 2027');
    }
    // A default with no page is not stated; once its day has passed nobody is a holder of today.
    for (const meta of [null, { ...low, sourceUrl: null }]) {
      expect(lineOn(BEFORE, meta)).toBe('Holder since 2019');
      expect(lineOn(BEFORE, meta, null)).toBe('Current holder');
      expect(lineOn(AFTER, meta)).toBe('Took office 2019');
      expect(lineOn(AFTER, meta, null)).toBe('Last known holder');
      expect(lineOn(BEFORE, meta, '2019-01-07', 'Seat 2')).toBe('Seat 2 · Holder since 2019');
      expect(lineOn(AFTER, meta, '2019-01-07', 'Seat 2')).toBe('Seat 2');
    }
  });

  it('a featured holder the page does not list follows the same rule', () => {
    const { office } = DEPTH;
    const featuredOn = (now: string, since: string | null): unknown =>
      presentHero(
        {
          ...DEPTH,
          officeholders: [],
          office: { ...office, featuredHolderSince: since, featuredHolderTermEnd: '2027-01-04' },
        },
        t,
        { ...ctx, now: new Date(now) },
        pageActions(),
      ).holder;
    expect(featuredOn('2027-01-03T17:00:00Z', '2019-01-07')).toMatchObject({
      line: 'Holder since 2019',
    });
    expect(featuredOn('2027-01-06T17:00:00Z', '2019-01-07')).toMatchObject({
      line: 'Took office 2019',
    });
    expect(featuredOn('2027-01-06T17:00:00Z', null)).toMatchObject({ line: 'Last known holder' });
    // A date before the holder took the seat is of another term.
    expect(featuredOn('2027-01-06T17:00:00Z', '2027-01-05')).toMatchObject({
      line: 'Holder since 2027',
    });
  });

  it('derived holder', () => {
    const data = dataOf(fixtures.officeDerivedFacts);
    const holders = presentHolders(
      data.office,
      data.officeholders,
      t,
      ctx,
      pageActions(),
      data.depth,
    );
    const [row] = holders;
    expect(row?.person.line).toBe('Holder since 2025 · term ends Jan 1, 2029');
    // The result's year is not sent with the derivation, so the note names no year.
    expect(row?.person.note).toBe('From an election result.');
    expect(row?.proof?.derived).toBe('Worked out from an election result.');
    // With the year known, the note names it.
    const [each] = data.depth.holders;
    const proof = each?.termEndsOn.proof;
    if (each === undefined || proof === null || proof === undefined || proof.derivedFrom === null) {
      throw new Error('the fixture has a derived term end');
    }
    const dated = presentHolders(data.office, data.officeholders, t, ctx, pageActions(), {
      ...data.depth,
      holders: [
        {
          ...each,
          termEndsOn: {
            ...each.termEndsOn,
            proof: { ...proof, derivedFrom: { ...proof.derivedFrom, year: 2024 } },
          },
        },
      ],
    });
    expect(dated[0]?.person.note).toBe('From the 2024 result.');
  });

  it('party conflict', () => {
    const data = dataOf(fixtures.officePartyConflict);
    const sent = presentHolders(data.office, data.officeholders, t, ctx, pageActions(), data.depth);
    // The office is sent only that the sources differ: the party named, and the note.
    expect(sent[0]?.person.tags).toEqual([{ text: 'Democratic', variant: 'neutral' }]);
    expect(sent[0]?.person.note).toBe('Sources differ on party.');

    // Where what each source says is sent, every party is a tag of its own, and none is picked.
    const [each] = data.depth.holders;
    if (each === undefined) {
      throw new Error('the fixture has a holder');
    }
    const both = presentHolders(data.office, data.officeholders, t, ctx, pageActions(), {
      ...data.depth,
      holders: [
        {
          ...each,
          party: {
            ...each.party,
            proof: {
              meta: null,
              derivedFrom: null,
              cadence: null,
              conflict: [
                {
                  value: 'independent',
                  sourceUrl: 'https://example.test/fixture-voter-file',
                  checkedAt: '2026-11-09T15:00:00.000Z',
                },
              ],
              asOf: '2026-11-09',
              stale: false,
            },
          },
        },
      ],
    });
    expect(both[0]?.person.tags).toEqual([
      { text: 'Democratic', variant: 'neutral' },
      { text: 'Independent', variant: 'neutral' },
    ]);
    expect(both[0]?.person.note).toBe('Sources differ on party.');
  });

  it('fusion parties share one tag, and an unknown party in a partisan seat says so once', () => {
    const fusion = dataOf(fixtures.officeFusion);
    expect(
      presentHolders(fusion.office, fusion.officeholders, t, ctx, pageActions(), fusion.depth)[0]
        ?.person.tags,
    ).toEqual([{ text: 'Democratic, Working families', variant: 'neutral' }]);

    const [each] = DEPTH.depth.holders;
    if (each === undefined) {
      throw new Error('the fixture has a holder');
    }
    const unknown = presentHolders(DEPTH.office, DEPTH.officeholders, t, ctx, pageActions(), {
      ...DEPTH.depth,
      holders: [
        {
          ...each,
          party: { ...each.party, party: null, fusion: [], proof: null, sourceUrl: null },
        },
      ],
    });
    expect(unknown[0]?.person.tags).toEqual([{ text: 'Party not known yet', variant: 'unknown' }]);
    expect(unknown[0]?.person.note).toBeNull();
  });

  it('candidates carry the status, then the party', () => {
    const running = presentRunning(
      DEPTH.candidates,
      DEPTH.declaredRunners,
      t,
      ctx,
      () => null,
      candidatePartyOf(DEPTH.office, DEPTH.depth),
    );
    expect(running.rows).toHaveLength(DEPTH.depth.candidates.length);
    DEPTH.candidates.entries.forEach((item, index) => {
      const row = running.rows[index];
      const party = DEPTH.depth.candidates.find((each) => each.candidacyId === item.candidacy.id);
      if (party === undefined) {
        throw new Error('the depth facts hold every candidate of the office');
      }
      // The status first, as the row drew it before; then the party as the race's ballot reads it.
      const [status] = presentCandidateRow(item, t, ctx, null).tags ?? [];
      const words = presentPartyFacts(party.party, t).tags;
      expect(words.length, item.candidacy.person.name).toBeGreaterThan(0);
      expect(row?.tags, item.candidacy.person.name).toEqual([status, ...words]);
    });
    expect(running.rows[0]?.tags?.map((tag) => tag.text)).toEqual(['Filed', 'Republican']);
    // A declared runner names no party.
    const declared = dataOf(fixtures.officeDeclaredRunners);
    const says = presentRunning(
      declared.candidates,
      declared.declaredRunners,
      t,
      ctx,
      () => null,
      candidatePartyOf(declared.office, declared.depth),
    );
    expect(says.declared?.rows.every((row) => row.tags?.length === 1)).toBe(true);
  });

  it('electoral', () => {
    const data = dataOf(fixtures.officePresident);
    const electoral = presentElectoral(data.office, t, ctx, pageActions(), data.depth);
    expect(electoral?.number).toMatchObject({
      value: { text: '270', about: false },
      label: 'of 538 electoral votes win it',
      accessibilityLabel: '270 of 538 electoral votes win it.',
      testID: 'office.electoral',
    });
    expect(electoral?.jointTicket).toBeNull();
    // The hero states electoral votes, never a count of votes to win.
    const hero = presentHero(data, t, ctx, pageActions());
    expect(hero.leads.map((tile) => tile.label)).toEqual(['Pay', 'Electoral votes to win']);
    expect(hero.leads[1]).toMatchObject({ value: { text: '270', about: false }, line: 'of 538' });

    // The Vice President's page says the two are elected on one ticket.
    const vice = dataOf(fixtures.officeVicePresident);
    const second = presentElectoral(vice.office, t, ctx, pageActions(), vice.depth);
    expect(second?.jointTicket).toEqual({
      text: 'Elected on one ticket with the President.',
      href: null,
    });
    const { electoral: sent } = vice.depth;
    if (sent === null) {
      throw new Error('the fixture is won by electoral votes');
    }
    const linked = presentElectoral(vice.office, t, ctx, pageActions(), {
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
    expect(presentElectoral(DEPTH.office, t, ctx, pageActions(), DEPTH.depth)).toBeNull();
  });

  it('party seat notice', () => {
    const data = dataOf(fixtures.officePrecinctSeat);
    const notices = presentNotices(data.office, t, vi.fn(), data.depth.partySeat);
    expect(notices.at(-1)).toMatchObject({
      kind: 'info',
      text: 'Only Democratic voters in Precinct 4-12 elect this seat.',
      testID: 'office.notice-party-seat',
    });
    expect(presentNotices(DEPTH.office, t, vi.fn(), DEPTH.depth.partySeat)).toEqual([]);
  });

  it('stale facts show their age', () => {
    const data = dataOf(fixtures.officeStaleFacts);
    const page = pageActions();
    const pay = presentPay(data.office, t, ctx, page, data.depth);
    if (pay.figure?.kind !== 'number') {
      throw new Error('a paid office states its pay as a number');
    }
    // A stale value keeps its value and its tile; one caption says its age.
    expect(pay.figure.number.value.text).toBe('$52,900');
    expect(pay.figure.mark).toEqual({ kind: 'stale', text: 'Last confirmed Mar 2.' });
    expect(pay.rows.find((row) => row.key === 'hoursPerWeek')?.mark).toEqual({
      kind: 'stale',
      text: 'Last confirmed Mar 2.',
    });
    expect(pay.figure.proof?.sources[0]?.checked).toBe(
      'Last confirmed Mar 2, 2026, not confirmed since',
    );
    // Each value says its own age, and the one source row under them that some are out of date.
    expect(pay.sources.map((source) => source.text)).toEqual([
      'Some facts are out of date · View all 2 sources',
    ]);
    // Disputed and stale: "Sources differ." is the caption, and the sheet says both.
    const budget = budgetOf(data.office, t, ctx, page, data.depth);
    expect(budget.number.value.text).toBe('$84M');
    expect(budget.mark).toEqual({ kind: 'disputed', text: 'Sources differ.' });
    expect(budget.proof?.sources[0]?.checked).toContain('Last confirmed');
    expect(budget.proof?.disputed).toBe(
      'These sources disagree. We show both until one is corrected.',
    );
    // Each source is named with what it says, in the page's own words.
    expect(budget.proof?.sources.map((source) => source.value)).toEqual(['$84M', '$79M']);
  });

  it('a disputed pay names each source with its own figure', () => {
    const data = dataOf(fixtures.officeDisputedPay);
    const pay = presentPay(data.office, t, ctx, pageActions(), data.depth);
    if (pay.figure?.kind !== 'number') {
      throw new Error('a paid office states its pay as a number');
    }
    // The value sent as the pay is the one drawn; nothing settles the difference.
    expect(pay.figure.number.value.text).toBe('$52,900');
    expect(pay.figure.mark).toEqual({ kind: 'disputed', text: 'Sources differ.' });
    expect(pay.figure.proof?.sources.map((source) => source.value)).toEqual([
      'Pays $52,900 a year.',
      '$48,000',
    ]);
  });

  it('every fact has its proof', () => {
    const page = pageActions();
    const { office, depth } = DEPTH;
    const pay = presentPay(office, t, ctx, page, depth);
    if (pay.figure?.kind !== 'number') {
      throw new Error('a paid office states its pay as a number');
    }
    expect(pay.figure.proof).not.toBeNull();
    /** The fields a row of this office stands on with one proof of its own. */
    const own: Readonly<Record<string, string>> = {
      payMaxCents: 'payMaxCents',
      hoursPerWeek: 'hoursPerWeek',
      termYears: 'termYears',
      benefits: 'benefits',
      meetingTimes: 'meetingTimes',
      payChangeNote: 'payChangeNote',
      termLimitTerms: 'termLimitTerms',
      filingFeeCents: 'filingFeeCents',
      signaturesRequired: 'signaturesRequired',
      whereToFile: 'whereToFile',
    };
    const check = (rows: readonly Fact[]): void => {
      for (const row of rows) {
        const field = own[row.key];
        if (field === undefined || row.value.text === null) {
          continue;
        }
        if (Object.hasOwn(office.fieldMeta, field)) {
          expect(row.proof, row.key).toBeDefined();
          expect(row.proof, row.key).not.toBeNull();
          expect(row.onPress, row.key).toBeDefined();
        } else {
          expect(row.proof ?? null, row.key).toBeNull();
        }
      }
    };
    check(pay.rows);
    // Every such field of the fixture is drawn, so the loop above checks each of them.
    expect(pay.rows.filter((row) => row.proof != null).map((row) => row.key)).toEqual(
      expect.arrayContaining(['payMaxCents', 'hoursPerWeek', 'termYears', 'meetingTimes']),
    );
    const filing = presentFiling(office, t, ctx, page, depth);
    check(filing.rows);
    expect(filing.rows.find((row) => row.key === 'electionDate')?.proof).not.toBeNull();
    expect(budgetOf(office, t, ctx, page, depth).proof).not.toBeNull();
    for (const row of presentHolders(office, DEPTH.officeholders, t, ctx, page, depth)) {
      expect(row.proof).not.toBeNull();
      expect(row.line).not.toBeNull();
    }
    const board = dataOf(fixtures.officeBoard);
    const seats = presentBoard(board.office, t, { ctx, page, depth: board.depth })?.[0];
    expect(seats?.key).toBe('seatsUpNext');
    expect(seats?.proof != null).toBe(Object.hasOwn(board.office.fieldMeta, 'seatsUpNext'));
  });

  it('a report from a footing starts on the field, or on the office as a whole', () => {
    const page = pageActions();
    presentPay(DEPTH.office, t, ctx, page, DEPTH.depth);
    budgetOf(DEPTH.office, t, ctx, page, DEPTH.depth);
    const asked = page.proofBind.mock.calls.map(([field]) => field);
    // The pay is a field a report names; the most it can rise to and the budget are not.
    expect(asked).toContain('pay_amount_cents');
    expect(asked).toContain('hours_per_week');
    expect(asked).toContain('meeting_times');
    expect(asked).toContain(null);
    expect(asked.every((field) => field === null || FIELD_REPORT_FIELDS.includes(field))).toBe(
      true,
    );
  });
});

describe('what it takes to win, how to run and how to support', () => {
  const WIN = dataOf(fixtures.officeWinAllKnown);
  const CAROL = '01890000-0000-7000-8000-000000000111';

  /** A step onto the ballot as the page would be sent it; every value invented. */
  function step(
    key: string,
    dueOn: string | null,
    over: Partial<BallotStepView> = {},
  ): BallotStepView {
    return {
      key,
      dueOn,
      feeCents: null,
      signatures: null,
      place: null,
      formUrl: null,
      proof: null,
      ...over,
    };
  }

  /** How to run with the given steps and nothing due after filing. */
  function runWith(steps: RunDepth['steps']): RunDepth {
    return { steps, runPlanHref: null, afterFiling: null };
  }

  /** What a person's row is bound to, with nobody open. */
  function depthBind(over: Partial<PersonDepthBind> = {}): PersonDepthBind {
    return {
      openPerson: null,
      onTogglePerson: vi.fn(),
      openQuotes: null,
      onToggleQuotes: vi.fn(),
      onOpenLink: vi.fn(),
      ...over,
    };
  }

  it('the win block follows the deal', () => {
    const win = presentWin(WIN, t, ctx, pageActions());
    // The block names itself and each of its parts, in the order the parts were sent.
    expect(win?.title).toBe('What it takes to win');
    expect(win?.testID).toBe('office.win-path');
    expect(win?.parts.map((part) => [part.key, part.label])).toEqual([
      ['last_result', 'Last time'],
      ['votes_to_win', 'To win'],
      ['money', 'Money'],
      ['record', 'On your issues'],
      ['ballot', 'To get on the ballot'],
    ]);
    expect(win?.partTestIDs).toEqual({
      last_result: 'office.win-part-last_result',
      votes_to_win: 'office.win-part-votes_to_win',
      money: 'office.win-part-money',
      record: 'office.win-part-record',
      ballot: 'office.win-part-ballot',
    });
    // Each part is one sentence at a glance; the rest is its detail.
    expect(win?.parts.map((part) => part.summary)).toEqual([
      'Won by 1,903 votes (5.5 points) in 2024.',
      'About 2,100 votes should win it next time (1,050 to 3,150).',
      'Carol Wynn raised $152,000 for the 2025-26 race.',
      'Carol Wynn has 7 recorded votes on Property taxes.',
      'File by 5:00 pm Eastern on November 27, 2026.',
    ]);
    expect(win?.parts.find((part) => part.key === 'money')?.details.length).toBeGreaterThan(0);
    // The open part is the view-model's, and a press tells it which part.
    const onTogglePart = vi.fn();
    const opened = presentWin(
      { ...WIN, win: { ...WIN.win, openPart: 'money', onTogglePart } },
      t,
      ctx,
      pageActions(),
    );
    expect(opened?.parts.map((part) => part.open)).toEqual([false, false, true, false, false]);
    opened?.parts[4]?.onToggle();
    expect(onTogglePart).toHaveBeenCalledWith('ballot');
    // A footing of the block offers no report: the block shows it in a sheet of its own.
    expect(win?.parts.every((part) => part.proof === null || part.proof.onReport === null)).toBe(
      true,
    );
  });

  it("names no committee's kind before the names have loaded", () => {
    const { money } = WIN.win.path;
    const holder = money.holders[0];
    const whole = holder?.kinds ?? null;
    if (holder === undefined || whole === null) {
      throw new Error('the fixture has a holder with a breakdown');
    }
    /** The office, its first holder's money cut to `kinds`. */
    const withKinds = (kinds: Partial<typeof whole>): OfficeReadyData => ({
      ...WIN,
      win: {
        ...WIN.win,
        path: {
          ...WIN.win.path,
          money: { ...money, holders: [{ ...holder, kinds: { ...whole, ...kinds } }] },
        },
      },
    });
    const committees = [{ fecKind: 'pac_labor', cents: 2_000_000 }];
    const data = withKinds({ committees });
    expect(winNamesCommittees(data.win)).toBe(true);
    expect(winNamesCommittees(withKinds({ committees: [] }).win)).toBe(false);

    // The app before the funding, record and method catalogs have loaded: their keys read as keys.
    const early = ((key: string, vars?: Readonly<Record<string, string | number>>) =>
      /^(funding|record|method):/u.test(key) ? key : t(key, vars)) as TFunction;
    const RAW = /(funding|record|method):[a-z]/u;
    expect(JSON.stringify(presentWin(data, early, ctx, pageActions()))).toMatch(RAW);
    expect(JSON.stringify(presentWin(data, early, ctx, pageActions(), false))).not.toMatch(RAW);

    const waiting = presentWin(data, t, ctx, pageActions(), false);
    const full = presentWin(data, t, ctx, pageActions());
    const detailsOf = (win: typeof full): string[] =>
      (win?.parts.find((part) => part.key === 'money')?.details ?? []).map((line) =>
        JSON.stringify(line),
      );
    // One sentence waits; the headline and the rest of the card stand as they will.
    expect(detailsOf(full).length - detailsOf(waiting).length).toBe(1);
    expect(waiting?.headline.map((line) => line.text)).toEqual(
      full?.headline.map((line) => line.text),
    );
    expect(waiting?.parts.map((part) => part.key)).toEqual(full?.parts.map((part) => part.key));
  });

  it('an estimate is rounded, and a small one to a whole', () => {
    expect([7.25, 50.87, 347, 1151, 6927.6, 12_345].map(roundEstimate)).toEqual([
      7, 51, 345, 1150, 6950, 12_500,
    ]);
  });

  it('the headline leads the block', () => {
    const win = presentWin(WIN, t, ctx, pageActions());
    expect(win?.headline.map((sentence) => sentence.text)).toEqual([
      'Carol Wynn raised $152,000 for the 2025-26 race, the largest share from individuals who gave more than $200; winners here usually raise about $98,000.',
      'On Property taxes, Carol Wynn has 7 recorded votes, most recently yes on Res. 2026-31.',
    ]);
    // The result and the deadline are said once, at a glance in their own parts, each with its proof.
    const glance = win?.parts.filter(({ key }) => key === 'last_result' || key === 'ballot');
    expect(glance?.map(({ summary, proof }) => [summary, proof !== null])).toEqual([
      ['Won by 1,903 votes (5.5 points) in 2024.', true],
      ['File by 5:00 pm Eastern on November 27, 2026.', true],
    ]);
    // A sentence whose part names a source and the day it was checked is one press from it. The
    // record's sentence rests on the measure's own page, which the record part lists when open.
    expect(win?.headline.map((sentence) => sentence.proof !== null)).toEqual([true, false]);
    expect(win?.parts.find((part) => part.key === 'record')?.links).toEqual([
      {
        label: 'Res. 2026-31',
        url: 'https://wrencounty.example/board/roll-calls/res.-2026-31',
        host: 'wrencounty.example',
      },
      {
        label: 'Res. 2026-18',
        url: 'https://wrencounty.example/board/roll-calls/res.-2026-18',
        host: 'wrencounty.example',
      },
      {
        label: 'Res. 2026-07',
        url: 'https://wrencounty.example/board/roll-calls/res.-2026-07',
        host: 'wrencounty.example',
      },
    ]);
  });

  it('switched-off parts are absent', () => {
    const off = presentWin(dataOf(fixtures.officeWinSwitchedOff), t, ctx, pageActions());
    expect(off?.parts.map((part) => part.key)).toEqual(['last_result', 'votes_to_win', 'ballot']);
    expect(off?.headline).toEqual([]);
    expect(off?.partTestIDs).not.toHaveProperty('money');
    // Switched off is not unknown: nothing of the block says "not known yet".
    expect(off?.parts.every((part) => part.unknown === null)).toBe(true);
    // A part nobody knows is not on the card: the line under it names the part once.
    const unknown = presentWin(dataOf(fixtures.officeWinSomeUnknown), t, ctx, pageActions());
    expect(unknown?.parts.length).toBeGreaterThan(0);
    expect(unknown?.parts.every((part) => part.unknown === null)).toBe(true);
    expect(unknown?.parts.some((part) => part.key === 'money')).toBe(false);
    expect(presentMissing(dataOf(fixtures.officeWinSomeUnknown).sections, 'win', t)).toContain(
      'campaign money',
    );
    // An office with every part off has no block at all.
    expect(
      presentWin({ ...WIN, win: { ...WIN.win, parts: [] } }, t, ctx, pageActions()),
    ).toBeNull();
  });

  it('next step is the first not yet due', () => {
    const page = pageActions();
    // The clock reads November 15, 2026 in the office's zone.
    const run = presentRun(
      runWith([
        step('collect_signatures', '2026-11-01', { signatures: 25 }),
        step('pay_filing_fee', '2026-11-27', { feeCents: 5000 }),
        step('file_paperwork', '2026-11-27'),
      ]),
      OFFICE,
      t,
      ctx,
      page,
    );
    expect(run.nextStep?.head).toBe('Next step');
    expect(run.nextStep?.step.title).toBe('Pay the filing fee');
    expect(run.nextStep?.step.due).toBe('Due Nov 27, 2026');
    // A step due today is not past, and a step with no day never is.
    const today = presentRun(runWith([step('file_paperwork', '2026-11-15')]), OFFICE, t, ctx, page);
    expect(today.nextStep?.step.title).toBe('File your paperwork');
    const undated = presentRun(
      runWith([step('collect_signatures', '2026-11-01'), step('confirm_on_ballot', null)]),
      OFFICE,
      t,
      ctx,
      page,
    );
    expect(undated.nextStep?.step.title).toBe('Check that you are on the ballot');
    expect(undated.nextStep?.step.due).toBeNull();
    // Every step past: there is no next one.
    const past = presentRun(runWith([step('file_paperwork', '2026-11-14')]), OFFICE, t, ctx, page);
    expect(past.nextStep).toBeNull();
    expect(past.steps).toHaveLength(1);
  });

  it('all steps in order in the sheet', () => {
    const page = pageActions();
    const proof = dataOf(fixtures.officeDepthReady).depth.proofs['filingFeeCents'] ?? null;
    expect(proof?.meta).not.toBeNull();
    const run = presentRun(
      runWith([
        step('check_eligibility', null),
        step('collect_signatures', '2026-11-20', { signatures: 1200 }),
        step('pay_filing_fee', '2026-11-27', {
          feeCents: 5000,
          place: 'Fixture county clerk, room 2',
          formUrl: 'https://example.test/fixture-forms/fee-receipt',
          proof,
        }),
        step('file_paperwork', '2026-11-27', { feeCents: 0, formUrl: 'http://example.test/form' }),
      ]),
      OFFICE,
      t,
      ctx,
      page,
    );
    expect(run.steps.map((each) => [each.title, each.due])).toEqual([
      ['Check you can run', null],
      ['Collect petition signatures', 'Due Nov 20, 2026'],
      ['Pay the filing fee', 'Due Nov 27, 2026'],
      ['File your paperwork', 'Due Nov 27, 2026'],
    ]);
    expect(run.steps.map((each) => each.testID)).toEqual([
      'office.run-step-1',
      'office.run-step-2',
      'office.run-step-3',
      'office.run-step-4',
    ]);
    // A step states its fee, its signatures and its place only where they are sent.
    expect(run.steps.map((each) => each.rows.map((row) => [row.label, row.value.text]))).toEqual([
      [],
      [['Signatures', '1,200']],
      [
        ['Fee', '$50'],
        ['Where to file', 'Fixture county clerk, room 2'],
      ],
      [['Fee', 'No fee']],
    ]);
    // The form is a link only where it is one an app may open.
    expect(run.steps.map((each) => each.form)).toEqual([
      null,
      null,
      {
        label: 'Official form',
        url: 'https://example.test/fixture-forms/fee-receipt',
        host: 'example.test',
        testID: 'office.run-step-3-form',
      },
      null,
    ]);
    // A step with a proof names its source, which opens the footing.
    expect(run.steps.map((each) => each.source !== null)).toEqual([false, false, true, false]);
    run.steps[2]?.source?.onPress();
    expect(page.openProof).toHaveBeenCalledTimes(1);
    expect(page.openProof.mock.calls[0]?.[0].label).toBe('Pay the filing fee');
    // The button counts the steps and opens the sheet that lists them.
    expect(run.allSteps?.label).toBe('See all 4 steps');
    expect(run.allSteps?.testID).toBe('office.steps-open');
    run.allSteps?.onPress();
    expect(page.openSteps).toHaveBeenCalledTimes(1);
    expect(
      presentRun(runWith([step('file_paperwork', null)]), OFFICE, t, ctx, page).allSteps?.label,
    ).toBe('See the step');

    // No steps sent: no next step and no count, and the way to the filing tracks stays as it is.
    const unsent = presentRun(WIN.run, WIN.office, t, ctx, page);
    expect(WIN.run.steps).toBeNull();
    expect(unsent.steps).toEqual([]);
    expect(unsent.nextStep).toBeNull();
    expect(unsent.allSteps).toBeNull();
    // A step this build has no title for is never shown as its id, and the list is not cut short.
    const strange = presentRun(
      runWith([step('file_paperwork', null), step('a_step_of_a_later_build', null)]),
      OFFICE,
      t,
      ctx,
      page,
    );
    expect(strange.steps).toEqual([]);
    expect(strange.nextStep).toBeNull();
    expect(strange.allSteps).toBeNull();
  });

  it('obligations: null draws nothing, empty draws the none sentence', () => {
    const page = pageActions();
    expect(presentRun(runWith(null), OFFICE, t, ctx, page).afterFiling).toBeNull();
    // The fixture with no report known sends none, which draws nothing: never "none due".
    const noneKnown = dataOf(fixtures.officeRunNoObligations);
    expect(presentRun(noneKnown.run, noneKnown.office, t, ctx, page).afterFiling).toBeNull();
    const empty = presentRun({ ...runWith(null), afterFiling: [] }, OFFICE, t, ctx, page);
    expect(empty.afterFiling).toEqual({
      head: 'Reports due after filing',
      rows: [],
      none: 'No reports are due after filing for this office.',
    });

    const due = dataOf(fixtures.officeRunSteps);
    const after = presentRun(due.run, due.office, t, ctx, page).afterFiling;
    expect(after?.none).toBeNull();
    expect(after?.rows.map((row) => [row.label, row.value.text, row.testID])).toEqual([
      ['Campaign finance report', 'Jan 31, 2027', 'office.obligation-1'],
      ['Pre-election campaign finance report', 'Mar 29, 2027', 'office.obligation-2'],
    ]);
    expect(after?.rows.every((row) => row.mark === null)).toBe(true);
    // A report opens its sources: the statute, and the agency's calendar where one is published.
    after?.rows[0]?.onPress?.();
    expect(page.openSources).toHaveBeenLastCalledWith('Campaign finance report', [
      expect.objectContaining({
        covers: 'Campaign finance report',
        domain: 'wrencounty.example',
        quote: 'A semiannual report is due January 31.',
        confidence: 'high',
      }),
      expect.objectContaining({
        url: 'https://wrencounty.example/elections/finance-calendar-2027',
        quote: null,
      }),
    ]);
    after?.rows[1]?.onPress?.();
    expect(page.openSources).toHaveBeenLastCalledWith('Pre-election campaign finance report', [
      expect.objectContaining({
        quote: 'A pre-election report is due eight days before the election.',
      }),
    ]);
    // A calendar that disagrees with the statute is said under the row.
    const [first] = due.run.afterFiling ?? [];
    if (first === undefined) {
      throw new Error('the fixture has no report');
    }
    // A statute whose address is kept back is named, with no link.
    presentRun(
      { ...due.run, afterFiling: [{ ...first, sourceUrl: null, calendarSourceUrl: null }] },
      due.office,
      t,
      ctx,
      page,
    ).afterFiling?.rows[0]?.onPress?.();
    expect(page.openSources).toHaveBeenLastCalledWith(first.name, [
      expect.objectContaining({
        url: null,
        withheld: true,
        line: expect.stringContaining(first.citation) as string,
      }),
    ]);
    const disputed = presentRun(
      { ...due.run, afterFiling: [{ ...first, disputed: true }] },
      due.office,
      t,
      ctx,
      page,
    );
    expect(disputed.afterFiling?.rows[0]?.mark).toEqual({
      kind: 'disputed',
      text: 'Sources differ.',
    });
  });

  it('support links only where sent, on the same screen as the money part', () => {
    const data = dataOf(fixtures.officeSupportLinks);
    // The page that draws the links draws the money part too.
    expect(presentWin(data, t, ctx, pageActions())?.parts.map((part) => part.key)).toContain(
      'money',
    );
    const [luis, dana] = data.candidates.entries;
    if (luis === undefined || dana === undefined) {
      throw new Error('the fixture lists two candidates');
    }
    const onOpenLink = vi.fn();
    const depthOf = (item: typeof luis, index: number) =>
      presentPersonDepth(
        {
          index,
          person: item.candidacy.person,
          href: item.entry.href,
          positions: data.positions[item.candidacy.person.id],
          support: data.support[item.candidacy.id],
          issues: data.issues,
        },
        t,
        ctx,
        depthBind({ openPerson: data.openPerson.id, onOpenLink }),
      );
    const all = depthOf(dana, 2);
    expect(all?.control).toMatchObject({
      label: 'Ways to help',
      open: true,
      testID: 'office.person-open-2',
    });
    expect(all?.positions).toEqual([]);
    expect(all?.support?.testID).toBe('office.support-2');
    // With nothing else in the opened area, the control is its head.
    expect(all?.support?.head).toBeNull();
    expect(all?.support?.links.map((link) => [link.label, link.url, link.host])).toEqual([
      ['Campaign site', 'https://example.test/fixture-campaign/dana-okafor', 'example.test'],
      [
        "Donate on the campaign's site",
        'https://example.test/fixture-campaign/dana-okafor/donate',
        'example.test',
      ],
      [
        'Volunteer with the campaign',
        'https://example.test/fixture-campaign/dana-okafor/volunteer',
        'example.test',
      ],
    ]);
    // Where the links were read, and when: one line for the one filing, which opens it.
    expect(all?.support?.sources.map((source) => source.text)).toEqual([
      'Links from an official filing, checked Nov 9, 2026.',
    ]);
    all?.support?.sources[0]?.onPress?.();
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://example.test/fixture-state-finance/dana-okafor',
    );

    // A campaign that publishes its site alone shows that link alone, in the same layout.
    const site = depthOf(luis, 1);
    expect(site?.control.open).toBe(false);
    expect(site?.support?.links.map((link) => link.key)).toEqual(['site']);
    // Links read on the campaign's own page say so.
    const [link] = Object.values(data.support);
    if (link?.site == null) {
      throw new Error('the fixture has a campaign site');
    }
    const own = presentPersonDepth(
      {
        index: 1,
        person: luis.candidacy.person,
        href: luis.entry.href,
        positions: undefined,
        support: {
          site: { ...link.site, sourceKind: 'campaign_site', sourceUrl: 'not a link' },
          donate: null,
          volunteer: null,
        },
        issues: data.issues,
      },
      t,
      ctx,
      depthBind(),
    );
    expect(own?.support?.sources).toEqual([
      {
        text: "Links from the campaign's own site, checked Nov 9, 2026.",
        // A source with no page an app may open is words alone.
        onPress: null,
        testID: 'office.support-1-source-1',
      },
    ]);
    // The holder's row has no links: the block is of candidates' campaigns.
    const [holder] = data.officeholders;
    expect(
      presentPersonDepth(
        {
          index: 0,
          person: holder?.holder.person ?? luis.candidacy.person,
          href: null,
          positions: undefined,
          support: undefined,
          issues: data.issues,
        },
        t,
        ctx,
        depthBind(),
      ),
    ).toBeNull();
  });

  it("a person's row opens to their positions, three at most, the same for a model and a fixed rule", () => {
    const model = dataOf(fixtures.officePositionsModel);
    const template = dataOf(fixtures.officePositionsTemplate);
    const onTogglePerson = vi.fn();
    const onToggleQuotes = vi.fn();
    const depthOf = (data: OfficeReadyData, over: Partial<PersonDepthBind> = {}) =>
      presentPersonDepth(
        {
          index: 0,
          person: { id: CAROL, name: 'Carol Wynn' },
          href: '/c/carol-wynn',
          positions: data.positions[CAROL],
          support: undefined,
          issues: data.issues,
        },
        t,
        ctx,
        depthBind({ openPerson: CAROL, onTogglePerson, onToggleQuotes, ...over }),
      );
    const byModel = depthOf(model);
    const byRule = depthOf(template);
    expect(byModel?.control).toMatchObject({
      label: 'On your issues',
      open: true,
      testID: 'office.person-open-0',
    });
    byModel?.control.onPress();
    expect(onTogglePerson).toHaveBeenCalledWith(CAROL);
    expect(byModel?.positions.map((position) => position.testID)).toEqual([
      'office.position-0-property-taxes',
      'office.position-0-rent-housing',
      'office.position-0-corporate-subsidies',
    ]);
    expect(byModel?.positions[0]).toMatchObject({
      text: 'Voted for each of the 7 fixture resolutions on this issue.',
      basis: 'Based on 7 votes.',
      provenance: 'Summarized by an AI model from the record. Medium confidence.',
    });
    expect(byRule?.positions[0]?.provenance).toBe('Written from the record by a fixed rule.');
    // The same issues, names and basis whoever wrote the sentence.
    expect(byRule?.positions.map((position) => [position.issue, position.basis])).toEqual(
      byModel?.positions.map((position) => [position.issue, position.basis]),
    );
    // Three fit, so nothing points to the person's page; a fourth does.
    expect(byModel?.allPositions).toBeNull();
    const [first] = model.positions[CAROL] ?? [];
    if (first === undefined) {
      throw new Error('the fixture has positions');
    }
    const four = presentPersonDepth(
      {
        index: 0,
        person: { id: CAROL, name: 'Carol Wynn' },
        href: '/c/carol-wynn',
        positions: [...(model.positions[CAROL] ?? []), { ...first, issueId: 'public-safety' }],
        support: undefined,
        issues: model.issues,
      },
      t,
      ctx,
      depthBind({ openPerson: CAROL }),
    );
    expect(four?.positions).toHaveLength(3);
    expect(four?.allPositions).toEqual({
      label: 'See all positions',
      href: '/c/carol-wynn',
      testID: 'office.position-0-all',
    });
    // The quotes of one issue open at a time, and only in the open row.
    const quoted = depthOf(model, { openQuotes: 'rent-housing' });
    expect(quoted?.positions.map((position) => position.open)).toEqual([false, true, false]);
    quoted?.positions[1]?.onToggle();
    expect(onToggleQuotes).toHaveBeenCalledWith('rent-housing');
    expect(
      depthOf(model, { openPerson: null, openQuotes: 'rent-housing' })?.positions.some(
        (position) => position.open,
      ),
    ).toBe(false);
  });

  it('holder record sentences when sent', () => {
    const record = presentHolderRecord(WIN.win, t, ctx);
    expect(record?.lead).toBe("The holder's record:");
    expect(record?.items).toEqual([
      {
        key: 'property-taxes',
        text: 'Carol Wynn has 7 recorded votes on Property taxes.',
        href: '/c/carol-wynn/record/property-taxes',
        testID: 'office.impact-record-property-taxes',
      },
      {
        key: 'rent-housing',
        text: 'Carol Wynn has 3 recorded votes on Housing costs.',
        href: '/c/carol-wynn/record/rent-housing',
        testID: 'office.impact-record-rent-housing',
      },
      {
        key: 'corporate-subsidies',
        text: 'Carol Wynn has 2 recorded votes on Tax breaks.',
        href: '/c/carol-wynn/record/corporate-subsidies',
        testID: 'office.impact-record-corporate-subsidies',
      },
    ]);
    // Switched off, and known with nothing to say: no lead standing alone.
    expect(presentHolderRecord(dataOf(fixtures.officeWinSwitchedOff).win, t, ctx)).toBeNull();
    expect(presentHolderRecord(dataOf(fixtures.officeWinSomeUnknown).win, t, ctx)).toBeNull();
  });
});
