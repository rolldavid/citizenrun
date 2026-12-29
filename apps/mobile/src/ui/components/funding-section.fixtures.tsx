import type { ColorToken } from '@/ui/tokens';

import type { FundingPeriodProps } from './funding-period';
import { STATES as PERIODS } from './funding-period.fixtures';
import type { FundingSectionProps } from './funding-section';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

// Every person here is invented.
const LIMITS =
  'This list shows who gave, passed on or spent. Committees often give to people who already share their views. It does not show why anyone voted as they did.';

/** The ids a section's parts take in one state. */
function partsOf(state: string): FundingSectionProps['partTestIDs'] {
  return {
    scope: `gallery.funding-section-${state}-scope`,
    period: `gallery.funding-section-${state}-period`,
    footer: `gallery.funding-section-${state}-footer`,
  };
}

/** A period of the period's own fixtures under this section's ids, so no id stands twice on a page. */
function periodOf(state: string, period: FundingPeriodProps): FundingPeriodProps {
  const renamed = (id: string): string =>
    id.replace('gallery.funding-period-', `gallery.funding-section-${state}-body-`);
  const { glance = null, parts = [] } = period;
  return {
    ...period,
    glance:
      glance === null
        ? null
        : {
            ...glance,
            detail:
              glance.detail === null
                ? null
                : {
                    ...glance.detail,
                    groups: glance.detail.groups.map((group) => ({
                      ...group,
                      facts: group.facts.map((fact) =>
                        fact.testID === undefined
                          ? fact
                          : { ...fact, testID: renamed(fact.testID) },
                      ),
                    })),
                  },
            testID: renamed(glance.testID),
          },
    parts: parts.map((part) => ({ ...part, testID: renamed(part.testID) })),
    totals: period.totals.map((total) => ({
      ...total,
      testID: total.testID === null ? null : renamed(total.testID),
    })),
    groups: period.groups.map((group) => ({
      ...group,
      rows: group.rows.map((row) => ({ ...row, testID: renamed(row.testID) })),
      partTestIDs: {
        showAll: renamed(group.partTestIDs.showAll),
        showMore: renamed(group.partTestIDs.showMore),
        showFewer: renamed(group.partTestIDs.showFewer),
      },
      testID: renamed(group.testID),
    })),
    testID: renamed(period.testID),
  };
}

/** A report an organization filed with the state about the person: a group of the scope. */
function lobbyingOf(state: string): NonNullable<FundingSectionProps['lobbying']> {
  const id = `gallery.funding-section-${state}-group-lobbying`;
  return {
    id: 'lobbying',
    heading: { text: 'Reported by lobbyists to Washington State', sentence: false },
    rows: [
      {
        name: 'Fixture Growers Council',
        figure: { text: '$480', share: null },
        line: 'Fixture Growers Council reported spending $480 related to Dana Fixture in 2025.',
      },
      {
        name: 'Fixture Utility Company',
        figure: null,
        line: 'Fixture Utility Company reported spending related to Dana Fixture in 2025.',
      },
    ].map((lead, index) => ({
      ...lead,
      sideLine: null,
      notes: [],
      committee: null,
      focused: false,
      testID: `${id}-row-${String(index)}`,
    })),
    topicRows: null,
    showAll: null,
    more: null,
    partTestIDs: {
      showAll: `${id}-show-all`,
      showMore: `${id}-show-more`,
      showFewer: `${id}-show-fewer`,
    },
    testID: id,
  };
}

function scoped(state: string, option: { value: string; label: string }, periodLoading = false) {
  return {
    title: 'Funding',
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
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf(state),
    headingLevel: 2,
    testID: `gallery.funding-section-${state}`,
  } satisfies FundingSectionProps;
}

const WASHINGTON = { value: 'WA', label: 'Washington' };

export const STATES = {
  // A senator: the seat line, and two periods side by side.
  covered: {
    periodLoading: false,
    title: 'Funding',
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
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf('covered'),
    headingLevel: 2,
    testID: 'gallery.funding-section-covered',
  },
  // No report: the one line that says why and the footer, and nothing between them.
  noReport: {
    periodLoading: false,
    title: 'Funding',
    coverageLine: 'The campaign declared it would stay under $1,000.',
    seatLine: null,
    periods: [],
    periodsLabel: 'Funding',
    selectedCycle: null,
    onSelectCycle: press,
    period: null,
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf('no-report'),
    headingLevel: 2,
    testID: 'gallery.funding-section-no-report',
  },
  // One period: no control. A line was left out, so the footer carries its note.
  onePeriod: {
    periodLoading: false,
    title: 'Funding',
    coverageLine: null,
    seatLine: null,
    periods: [{ cycle: 2026, label: '2025-26' }],
    periodsLabel: 'Funding',
    selectedCycle: 2026,
    onSelectCycle: press,
    period: periodOf('one-period', PERIODS.groupShort),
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
    footer: LIMITS,
    newerLines: null,
    partTestIDs: partsOf('many-periods'),
    headingLevel: 2,
    testID: 'gallery.funding-section-many-periods',
  },
  // The scope under the name sent for it.
  scoped: scoped('scoped', WASHINGTON),
  scopeSelect: scoped('scope-select', { value: 'DC', label: 'District of Columbia' }),
  scopeSwitching: scoped('scope-switching', WASHINGTON, true),
  // A county's scope, and the reports filed with the state about the person after the period's groups.
  scopeLobbying: {
    ...scoped('scope-lobbying', { value: 'WA-FIXCO', label: 'Fixture County' }),
    lobbying: lobbyingOf('scope-lobbying'),
  },
} satisfies Readonly<Record<string, FundingSectionProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
