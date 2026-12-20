import type { ColorToken } from '@/ui/tokens';

import type { FundingPeriodProps } from './funding-period';
import { STATES as PERIODS } from './funding-period.fixtures';
import type { FundingSectionProps } from './funding-section';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

// Every person here is invented.
const LIMITS =
  'This list shows who gave, passed on or spent. Committees often give to people who already share their views. It does not show why anyone voted as they did.';
const METHOD = { label: 'How this is counted', href: '/how-we-count#money' };

/** The ids a section's parts take in one state. */
function partsOf(state: string): FundingSectionProps['partTestIDs'] {
  return {
    method: `gallery.funding-section-${state}-method-link`,
    scope: `gallery.funding-section-${state}-scope`,
    period: `gallery.funding-section-${state}-period`,
    notShown: `gallery.funding-section-${state}-not-shown`,
    footer: `gallery.funding-section-${state}-footer`,
  };
}

/** A period of the period's own fixtures under this section's ids, so no id stands twice on a page. */
function periodOf(state: string, period: FundingPeriodProps): FundingPeriodProps {
  const renamed = (id: string): string =>
    id.replace('gallery.funding-period-', `gallery.funding-section-${state}-body-`);
  return {
    ...period,
    totals: period.totals.map((total) => ({
      ...total,
      testID: total.testID === null ? null : renamed(total.testID),
      reportTestID: total.reportTestID === null ? null : renamed(total.reportTestID),
    })),
    groups: period.groups.map((group) => ({
      ...group,
      siteLink:
        group.siteLink === null
          ? null
          : { ...group.siteLink, testID: renamed(group.siteLink.testID) },
      rows: group.rows.map((row) => ({ ...row, testID: renamed(row.testID) })),
      partTestIDs: {
        showAll: renamed(group.partTestIDs.showAll),
        showMore: renamed(group.partTestIDs.showMore),
        showFewer: renamed(group.partTestIDs.showFewer),
        noneLine: renamed(group.partTestIDs.noneLine),
        noneReport: renamed(group.partTestIDs.noneReport),
        unchecked: renamed(group.partTestIDs.unchecked),
      },
      testID: renamed(group.testID),
    })),
    testID: renamed(period.testID),
  };
}

function scoped(state: string, option: { value: string; label: string }, periodLoading = false) {
  return {
    title: 'Funding',
    method: METHOD,
    scope: {
      label: 'Funding',
      options: [{ value: 'federal', label: 'Federal' }, option],
      value: option.value,
      onChange: press,
    },
    periodLoading,
    coverageLine: null,
    seatLine: null,
    periods: [{ cycle: 2026, label: '2025-26' }],
    periodsLabel: 'Funding',
    selectedCycle: 2026,
    onSelectCycle: press,
    period: periodOf(state, PERIODS.stateScope),
    notShown: null,
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf(state),
    headingLevel: 2,
    testID: `gallery.funding-section-${state}`,
  } satisfies FundingSectionProps;
}

const WASHINGTON = { value: 'WA', label: 'Washington' };

export const STATES = {
  // A senator: the seat line, two periods side by side, and a line for rows that are not shown.
  covered: {
    periodLoading: false,
    title: 'Funding',
    method: METHOD,
    coverageLine: null,
    seatLine: "This seat's next election is in 2030.",
    periods: [
      { cycle: 2026, label: '2025-26' },
      { cycle: 2024, label: '2023-24' },
    ],
    periodsLabel: 'Funding',
    selectedCycle: 2026,
    onSelectCycle: press,
    period: periodOf('covered', PERIODS.covered),
    notShown: {
      text: "1 committee's rows are not shown: our reading of its filings did not match the total it reported.",
      href: '/how-we-count#not-shown',
    },
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf('covered'),
    headingLevel: 2,
    testID: 'gallery.funding-section-covered',
  },
  // No covered period: the one line and the footer, and nothing between them.
  notCovered: {
    periodLoading: false,
    title: 'Funding',
    method: METHOD,
    coverageLine: 'Funding for this office is not covered yet.',
    seatLine: null,
    periods: [],
    periodsLabel: 'Funding',
    selectedCycle: null,
    onSelectCycle: press,
    period: null,
    notShown: null,
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf('not-covered'),
    headingLevel: 2,
    testID: 'gallery.funding-section-not-covered',
  },
  // One period: no control. A line was left out, so the footer carries its note.
  onePeriod: {
    periodLoading: false,
    title: 'Funding',
    method: METHOD,
    coverageLine: null,
    seatLine: null,
    periods: [{ cycle: 2026, label: '2025-26' }],
    periodsLabel: 'Funding',
    selectedCycle: 2026,
    onSelectCycle: press,
    period: periodOf('one-period', PERIODS.groupShort),
    notShown: null,
    footer: LIMITS,
    newerLines: 'Some lines need a newer version of the app.',
    partTestIDs: partsOf('one-period'),
    headingLevel: 2,
    testID: 'gallery.funding-section-one-period',
  },
  // Five periods: the control is a list. The newest is not yet the one shown first.
  manyPeriods: {
    periodLoading: false,
    title: 'Funding',
    method: METHOD,
    coverageLine: null,
    seatLine: null,
    periods: [
      { cycle: 2028, label: '2027-28 so far' },
      { cycle: 2026, label: '2025-26' },
      { cycle: 2024, label: '2023-24' },
      { cycle: 2022, label: '2021-22' },
      { cycle: 2020, label: '2019-20' },
    ],
    periodsLabel: 'Funding',
    selectedCycle: 2026,
    onSelectCycle: press,
    period: periodOf('many-periods', PERIODS.typeBreakdown),
    notShown: null,
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf('many-periods'),
    headingLevel: 2,
    testID: 'gallery.funding-section-many-periods',
  },
  scoped: scoped('scoped', WASHINGTON),
  scopeSelect: scoped('scope-select', { value: 'DC', label: 'District of Columbia' }),
  scopeSwitching: scoped('scope-switching', WASHINGTON, true),
} satisfies Readonly<Record<string, FundingSectionProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
