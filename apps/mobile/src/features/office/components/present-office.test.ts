import { FIELD_REPORT_FIELDS, createI18n } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from '@/features/office/view-models/office.types';
import { presentPersonRow } from '@/ui/present';

import {
  fieldLabel,
  formatBudgetFigure,
  formatPayFigure,
  pageFieldMeta,
  presentActionCard,
  presentBoard,
  presentBudget,
  presentCandidateRow,
  presentControls,
  presentFiling,
  presentIssueChips,
  presentMinimalNotice,
  presentNotices,
  presentPageSources,
  presentPay,
  presentRecordMark,
  presentRunning,
  presentTracks,
  presentWhere,
  reportFieldLabel,
  unknownActOnFields,
} from './present-office';
import type { OfficePageActions } from './present-office';

// The closing text and the map row's words are pure and live in their components' files. The parts
// that draw them load modules only a page or a phone can, and this project has neither. The closing
// text needs none of them; the map row's words are stood in for here and read for real where the
// page is drawn. The row card's tile, which the presenters' index loads, draws nothing here.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('@/ui/components/mini-map-still', () => ({
  miniMapText: (): { levelLabel: string; approximateText: null; openLabel: string } => ({
    levelLabel: 'the level',
    approximateText: null,
    openLabel: 'the open label',
  }),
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

function pageActions(): OfficePageActions {
  return { openSources: vi.fn(), openSteps: vi.fn(), openReport: vi.fn(), scrollToBlock: vi.fn() };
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
  it('the map row, and the line for an office only members vote for', () => {
    const onOpen = vi.fn();
    const where = presentWhere(OFFICE, { ...dataOf(fixtures.officeReady).where, onOpen }, t);
    expect(where.map).toMatchObject({
      outline: OFFICE.outline,
      placeName: OFFICE.district.name,
      levelLabel: 'the level',
      onPress: onOpen,
      testID: 'office.mini-map',
    });
    expect(where.membersLine).toBeNull();
    expect(
      presentWhere(
        dataOf(fixtures.officeMembersOnly).office,
        { ...dataOf(fixtures.officeMembersOnly).where, onOpen: null },
        t,
      ).membersLine,
    ).toBe('Only members vote in this election.');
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

  it('minimal lists the missing act-on fields', () => {
    const notices = presentNotices(dataOf(fixtures.officeMinimal).office, t, vi.fn());
    expect(notices.map((notice) => notice.text)).toEqual([
      'Not known yet: pay, filing fee, signatures, and where to file.',
    ]);
    expect(notices.map((notice) => notice.key)).toEqual(['minimal']);
    // With every act-on value known the notice is not drawn.
    expect(presentNotices(officeWith({ completeness: 'minimal' }), t, vi.fn())).toEqual([]);
  });

  it('the minimal notice stands after the retired one and before the filing ones', () => {
    const minimal = dataOf(fixtures.officeMinimal).office;
    const idsOf = (over: Partial<OfficeDetail>): string[] =>
      presentNotices({ ...minimal, ...over }, t, vi.fn()).map((notice) => notice.testID);
    expect(idsOf({ retiredAt: '2026-10-01T00:00:00.000Z', filingStatus: 'closed' })).toEqual([
      'office.notice-retired',
      'office.notice-minimal',
      'office.notice-closed',
    ]);
    expect(idsOf({ filingStatus: 'no_election' })).toEqual([
      'office.notice-minimal',
      'office.notice-no-election',
    ]);
  });

  it('a complete office with an open window has no notice', () => {
    expect(presentNotices(OFFICE, t, vi.fn())).toEqual([]);
  });
});

const ALL_ACT_ON_UNKNOWN: Partial<OfficeDetail> = {
  payAnnualCents: null,
  payAmountCents: null,
  filingFeeCents: null,
  signaturesRequired: null,
  whereToFile: null,
  filingDeadline: null,
};

describe('the record completeness', () => {
  it('unknown act-on fields in order', () => {
    expect(unknownActOnFields(officeWith(ALL_ACT_ON_UNKNOWN))).toEqual([
      'pay',
      'filingFee',
      'signatures',
      'whereToFile',
      'filingDeadline',
    ]);
    expect(unknownActOnFields(OFFICE)).toEqual([]);
  });

  it('pay from either amount', () => {
    const fields = unknownActOnFields(
      officeWith({ ...ALL_ACT_ON_UNKNOWN, payAnnualCents: null, payAmountCents: 30000 }),
    );
    expect(fields).toEqual(['filingFee', 'signatures', 'whereToFile', 'filingDeadline']);
    expect(
      unknownActOnFields(
        officeWith({ ...ALL_ACT_ON_UNKNOWN, payAnnualCents: 360000, payAmountCents: null }),
      ),
    ).not.toContain('pay');
  });

  it('a zero fee is known', () => {
    const fields = unknownActOnFields(officeWith({ ...ALL_ACT_ON_UNKNOWN, filingFeeCents: 0 }));
    expect(fields).toEqual(['pay', 'signatures', 'whereToFile', 'filingDeadline']);
    // No signatures to gather is a known number too.
    expect(
      unknownActOnFields(officeWith({ ...ALL_ACT_ON_UNKNOWN, signaturesRequired: 0 })),
    ).not.toContain('signatures');
  });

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

  it('minimal notice only for a minimal non-placeholder office', () => {
    const unknown = { ...ALL_ACT_ON_UNKNOWN, placeholder: false };
    expect(presentMinimalNotice(officeWith({ ...unknown, completeness: 'minimal' }), t)).toEqual({
      kind: 'info',
      text: 'Not known yet: pay, filing fee, signatures, where to file, and filing deadline.',
      testID: 'office.notice-minimal',
    });
    expect(
      presentMinimalNotice(
        officeWith({ ...unknown, completeness: 'minimal', placeholder: true }),
        t,
      ),
    ).toBeNull();
    expect(presentMinimalNotice(officeWith({ ...unknown, completeness: 'partial' }), t)).toBeNull();
    expect(
      presentMinimalNotice(officeWith({ ...unknown, completeness: 'complete' }), t),
    ).toBeNull();
    expect(presentMinimalNotice(officeWith({ ...unknown, completeness: null }), t)).toBeNull();
  });

  it('the notice joins one, two and several names as the page joins every list', () => {
    const textOf = (over: Partial<OfficeDetail>): string | undefined =>
      presentMinimalNotice(officeWith({ completeness: 'minimal', ...over }), t)?.text;
    expect(textOf({ whereToFile: null })).toBe('Not known yet: where to file.');
    expect(textOf({ filingFeeCents: null, filingDeadline: null })).toBe(
      'Not known yet: filing fee and filing deadline.',
    );
    expect(textOf({ signaturesRequired: null, whereToFile: null, filingDeadline: null })).toBe(
      'Not known yet: signatures, where to file, and filing deadline.',
    );
  });

  it('no notice without words', () => {
    expect(unknownActOnFields(OFFICE)).toEqual([]);
    expect(
      presentMinimalNotice(officeWith({ completeness: 'minimal', placeholder: false }), t),
    ).toBeNull();
  });

  it('the fixtures carry the label their names say', () => {
    const complete = dataOf(fixtures.officeRecordComplete).office;
    expect(complete.completeness).toBe('complete');
    expect(unknownActOnFields(complete)).toEqual([]);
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
    expect(unknownActOnFields(partial)).toEqual(['signatures', 'whereToFile']);
    // A value that is not known has no proof.
    expect(partial.fieldMeta.signaturesRequired).toBeUndefined();
    expect(partial.fieldMeta.whereToFile).toBeUndefined();

    const minimal = dataOf(fixtures.officeMinimal).office;
    expect(minimal.completeness).toBe('minimal');
    expect(minimal.placeholder).toBe(false);
    expect(unknownActOnFields(minimal)).toEqual(['pay', 'filingFee', 'signatures', 'whereToFile']);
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
    if (figure.kind !== 'number') {
      throw new Error('a paid office states its pay as a number');
    }
    expect(figure.number.value).toEqual({ text: '$52,900', about: false });
    expect(figure.number.label).toBe('a year');
    expect(figure.number.accessibilityLabel).toBe('Pays $52,900 a year.');
    expect(figure.number.testID).toBe('office.field-payAmountCents');

    const unknown = presentPay(dataOf(fixtures.officeAllUnknown).office, t, ctx, pageActions());
    if (unknown.figure.kind !== 'number') {
      throw new Error('an unknown pay is the number in its unknown form');
    }
    expect(unknown.figure.number.value.text).toBeNull();
    expect(unknown.figure.number.accessibilityLabel).toBe('Pay not known yet.');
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
    expect(pay.figure).toEqual({
      kind: 'unpaid',
      text: 'Unpaid',
      testID: 'office.field-payAmountCents',
    });
  });

  it('benefits', () => {
    expect(payRow(officeWith({ benefits: [] }), 'benefits')).toBe('None');
    expect(payRow(officeWith({ benefits: null }), 'benefits')).toBeNull();
    expect(payRow(officeWith({ benefits: ['health', 'retirement'] }), 'benefits')).toBe(
      'Health insurance and Retirement',
    );
  });

  it('fits around a job with meeting times', () => {
    expect(
      payRow(officeWith({ fitsDayJob: 'likely', meetingTimes: ['daytime'] }), 'fitsDayJob'),
    ).toBe('Likely. Meets in the daytime.');
    expect(payRow(officeWith({ fitsDayJob: 'yes', meetingTimes: null }), 'fitsDayJob')).toBe('Yes');
    expect(payRow(officeWith({ fitsDayJob: null }), 'fitsDayJob')).toBeNull();
  });

  it('the rows of the ready office', () => {
    const { rows } = presentPay(OFFICE, t, ctx, pageActions());
    expect(rows.map((row) => [row.label, row.value.text, row.value.about])).toEqual([
      ['Hours', '20 hours a week', true],
      ['Term', '4 years', false],
      ['Benefits', 'Health insurance and Retirement', false],
      ['Fits around a job', 'Likely. Meets in the daytime.', false],
      ['Pay over one term', '$211,600', false],
      ['Pay per hour', '$50.87 an hour', true],
      ['Pay changes', OFFICE.payChangeNote, false],
      ['Term limit', OFFICE.termLimitTerms === null ? null : expect.any(String), false],
    ]);
    expect(rows.map((row) => row.testID)).toContain('office.field-hoursPerWeek');
    // Full-time is said in words, and the rate is drawn only where it is known.
    expect(payRow(officeWith({ fullTime: true }), 'hoursPerWeek')).toBe('Full-time');
    expect(payRow(officeWith({ effectiveHourlyCents: null }), 'effectiveHourlyCents')).toBe(
      undefined,
    );
  });

  it('a known row with a proof opens its source', () => {
    const page = pageActions();
    const { rows } = presentPay(OFFICE, t, ctx, page);
    const term = rows.find((row) => row.key === 'termYears');
    term?.onPress?.();
    expect(page.openSources).toHaveBeenCalledTimes(1);
    expect(page.openSources).toHaveBeenCalledWith('Term', [
      expect.objectContaining({ covers: 'Term' }),
    ]);
    // A value that is not known opens nothing.
    const unknown = presentPay(officeWith({ termYears: null }), t, ctx, page);
    expect(unknown.rows.find((row) => row.key === 'termYears')?.onPress).toBeUndefined();
  });

  it('one source row per distinct link', () => {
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
    expect(sources.map((source) => source.testID)).toEqual([
      'office.source-link-pay-1',
      'office.source-link-pay-2',
    ]);
    // Each row opens the sheet with every source of the section.
    sources[1]?.onPress();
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
    expect(controls.none).toBeNull();
    expect(controls.rows.map((row) => row.testID)).toEqual(
      OFFICE.powers.map((power) => `office.power-${power.powerId}`),
    );
    const words = new Set(['Decides this', 'Shares the decision', 'Indirect']);
    expect(controls.rows.every((row) => row.relevance !== null && words.has(row.relevance))).toBe(
      true,
    );
    controls.rows[0]?.onPress();
    expect(page.openSources).toHaveBeenCalledWith(OFFICE.powers[0]?.name, [
      expect.objectContaining({ covers: OFFICE.powers[0]?.name }),
    ]);
  });

  it('no powers', () => {
    const controls = presentControls(
      officeWith({ powers: [] }),
      READY.issues,
      t,
      ctx,
      pageActions(),
    );
    expect(controls.rows).toEqual([]);
    expect(controls.none).toBe('What this office controls is not known yet.');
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
    controls.rows[0]?.onPress();
    expect(page.openSources).toHaveBeenCalledWith(first.name, [
      expect.objectContaining({ line: 'wrencounty.example' }),
    ]);
  });

  it('the budget', () => {
    const budget = presentBudget(OFFICE, t, ctx, pageActions());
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
    expect(unknown.number.label).toBe('Budget');
    expect(unknown.number.accessibilityLabel).toBe('Budget not known yet.');
    expect(unknown.sources).toEqual([]);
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
      ['Election day', 'Tuesday, April 6, 2027'],
      ['Cost to run', '$6,927.60'],
    ]);
    // The cost to run is an estimate: it reads "about" and opens no source.
    const cost = filing.rows.find((row) => row.key === 'costToRunCents');
    expect(cost?.value.about).toBe(true);
    expect(cost?.testID).toBe('office.field-costToRunCents');
    expect(cost?.onPress).toBeUndefined();
    const noEstimate = presentFiling(officeWith({ effort: null }), t, ctx, page);
    expect(noEstimate.rows.find((row) => row.key === 'costToRunCents')?.value).toEqual({
      text: null,
      about: false,
    });
    expect(filing.steps?.label).toBe('See the filing steps');
    filing.steps?.onPress();
    expect(page.openSteps).toHaveBeenCalledTimes(1);
    // No fee is a known value, said in words.
    const free = presentFiling(officeWith({ filingFeeCents: 0 }), t, ctx, page);
    expect(free.rows[0]?.value.text).toBe('No fee');
  });

  it('no election leaves the deadline unknown and no steps', () => {
    const filing = presentFiling(dataOf(fixtures.officeNoElection).office, t, ctx, pageActions());
    expect(filing.deadline?.state).toBe('unknown');
    expect(filing.deadline?.source).toBeNull();
    expect(filing.steps).toBeNull();
    expect(filing.rows.find((row) => row.key === 'electionDate')?.value.text).toBeNull();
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
    expect(labels).toHaveLength(24);
    for (const label of labels) {
      expect(label).not.toBe('');
      expect(label).not.toContain('office:');
      expect(label).not.toContain('_');
    }
    const keys = [...Object.keys(pageFieldMeta(OFFICE)), 'partySelection', 'electorateCount'];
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
      Object.values(pageFieldMeta(OFFICE)).flatMap((proof) =>
        proof === undefined || proof.sourceUrl === null ? [] : [proof.sourceUrl],
      ),
    );
    expect(sources.filter((source) => source.url !== null)).toHaveLength(links.size);
    expect(new Set(sources.map((source) => source.id)).size).toBe(sources.length);
    expect(presentPageSources(dataOf(fixtures.officeAllUnknown).office, t, ctx)).toEqual([]);
  });
});

describe('who is running, and the action card', () => {
  it('nobody has filed', () => {
    const running = presentRunning(READY.candidates, READY.declaredRunners, t, ctx);
    expect(running.none).toBe('Nobody has filed yet.');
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
    expect(running.none).toBe('Nobody has filed yet.');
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
    expect(open.days).toEqual({ figure: '12', label: '12 days left to file' });
    expect(open.closingLine).toContain('Nov 27');
    // Each meter carries its score and the words an office card says beside it.
    expect(open.ease).toMatchObject({
      score: 64,
      phrase: 'Average to win',
      itemKey: `office:${OFFICE.id}:ease`,
      testID: 'office.action-card-ease',
    });
    expect(open.impact).toMatchObject({
      score: 72,
      phrase: 'High on Property taxes',
      itemKey: `office:${OFFICE.id}:impact`,
      testID: 'office.action-card-impact',
    });
    const unscored = presentActionCard(dataOf(fixtures.officeAllUnknown).office, t, ctx);
    expect(unscored.ease).toMatchObject({ score: null, phrase: null });
    expect(unscored.impact).toMatchObject({ score: null, phrase: null });

    // No day count where filing is not open: the closing line stands alone.
    const notOpen = {
      officeNoElection: fixtures.officeNoElection,
      officeClosed: fixtures.officeClosed,
      officeNotOpenYet: fixtures.officeNotOpenYet,
    };
    for (const [name, vm] of Object.entries(notOpen)) {
      const card = presentActionCard(dataOf(vm).office, t, ctx);
      expect(card.days, name).toBeNull();
      expect(card.closingLine, name).not.toBe('');
    }
    expect(presentActionCard(dataOf(fixtures.officeAllUnknown).office, t, ctx).days).toBeNull();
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
      label: 'Withdrew',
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
