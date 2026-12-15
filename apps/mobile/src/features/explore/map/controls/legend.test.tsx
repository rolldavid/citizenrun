import { ISSUE_IDS, mapThemeTokens } from '@citizenrun/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import { FIXTURE_ISSUES, FIXTURE_MAP_META } from '../__fixtures__/office-map.fixtures';
import type { ColorSlot, MapColorMode, MapMetric } from '../layers';
import { Legend } from './legend';
import type { LegendProps } from './legend';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ISSUE: MapColorMode = { kind: 'issue', issueId: 'rent-housing' };
const MINE: MapColorMode = { kind: 'mine', issueIds: ['rent-housing', 'climate'] };
const ALL: MapColorMode = { kind: 'all' };

/** A color as the page writes it back, so a token and a drawn fill compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.backgroundColor = value;
  return probe.style.backgroundColor;
}

function draw(
  slot: ColorSlot,
  given: Partial<LegendProps> = {},
  options: RenderWithProvidersOptions = {},
): void {
  renderWithProviders(
    <Legend
      slot={slot}
      issues={FIXTURE_ISSUES}
      legend={FIXTURE_MAP_META.legend}
      tokens={mapThemeTokens(options.theme ?? 'light')}
      disabled={false}
      onMetricChange={() => undefined}
      {...given}
    />,
    options,
  );
}

function title(): string | null {
  return screen.getByTestId('explore.map-legend-title').getAttribute('aria-label');
}

function steps(): string[] {
  return [0, 1, 2, 3, 4].map(
    (step) => screen.getByTestId(`explore.map-legend-step-${String(step)}`).style.backgroundColor,
  );
}

const TITLES: readonly [MapColorMode, MapMetric, string][] = [
  [ISSUE, 'opportunity', 'Opportunity for Rent'],
  [ISSUE, 'ease', 'Ease for Rent'],
  [ISSUE, 'pay', 'Pay for Rent'],
  [ISSUE, 'deadline', 'Filing deadline for Rent'],
  [MINE, 'opportunity', 'Opportunity for my issues'],
  [MINE, 'ease', 'Ease for my issues'],
  [MINE, 'pay', 'Pay for my issues'],
  [MINE, 'deadline', 'Filing deadline for my issues'],
  [ALL, 'opportunity', 'Opportunity for any issue'],
  [ALL, 'ease', 'Ease for any issue'],
  [ALL, 'pay', 'Pay for any issue'],
  [ALL, 'deadline', 'Filing deadline for any issue'],
];

describe('Legend', () => {
  it.each(TITLES)('names the %o mode and the %s metric', (mode, metric, sentence) => {
    draw({ mode, metric });
    expect(title()).toBe(sentence);
    expect(screen.getByTestId('explore.map-legend-title').textContent).toBe(sentence);
  });

  it('names an issue this build has no short name for by its stored name', () => {
    draw(
      { mode: { kind: 'issue', issueId: 'fixture-new-issue' }, metric: 'ease' },
      { issues: [{ id: 'fixture-new-issue', name: 'Fixture new issue', icon: 'x', sort: 1 }] },
    );
    expect(title()).toBe('Ease for Fixture new issue');
  });

  it('names the metric alone for an issue with no name anywhere', () => {
    draw({ mode: { kind: 'issue', issueId: 'fixture-unknown' }, metric: 'pay' }, { issues: [] });
    expect(title()).toBe('Pay');
  });

  it.each(['light', 'dark'] as const)(
    'fills the five steps with the issue ramp in issue mode and the neutral ramp otherwise (%s)',
    (theme) => {
      const tokens = mapThemeTokens(theme);
      draw({ mode: ISSUE, metric: 'opportunity' }, {}, { theme });
      expect(steps()).toEqual(tokens.ramp['rent-housing'].map(written));
      expect(new Set(steps()).size).toBe(5);
    },
  );

  it.each([MINE, ALL])('fills the five steps with the neutral ramp in %o mode', (mode) => {
    draw({ mode, metric: 'opportunity' });
    expect(steps()).toEqual(mapThemeTokens('light').neutralRamp.map(written));
  });

  it('draws the no-data swatch in the no-data fill and line', () => {
    const tokens = mapThemeTokens('light');
    draw({ mode: ALL, metric: 'opportunity' });
    const swatch = screen.getByTestId('explore.map-legend-no-data');
    expect(swatch.style.backgroundColor).toBe(written(tokens.noData));
    expect(swatch.style.borderTopColor).toBe(written(tokens.noDataLine));
    expect(screen.getByTestId('explore.map-legend').textContent).toContain('not known yet');
  });

  it('reads Less and More, and Later and Sooner for the deadline', () => {
    draw({ mode: ALL, metric: 'opportunity' });
    const words = screen.getByTestId('explore.map-legend').textContent;
    expect(words).toContain('Less');
    expect(words).toContain('More');
    expect(words).not.toContain('Later');
  });

  it('the deadline metric shows Later, Sooner and no filing date', () => {
    draw({ mode: ALL, metric: 'deadline' });
    const words = screen.getByTestId('explore.map-legend').textContent;
    expect(words).toContain('Later');
    expect(words).toContain('Sooner');
    expect(words).toContain('No filing date listed');
    expect(words).not.toContain('Less');
    expect(words).not.toContain('not known yet');
  });

  it('states the steps in its accessible name and draws no digit', () => {
    const label = (): string | null =>
      screen.getByTestId('explore.map-legend').getAttribute('aria-label');
    draw({ mode: ALL, metric: 'opportunity' });
    expect(label()).toBe(
      'Opportunity for any issue Five steps, from under 5 to 50 or more out of 100.',
    );
    expect(screen.getByTestId('explore.map-legend').textContent).not.toMatch(/\d/);
  });

  it.each([
    ['ease', 'Ease for any issue Five steps, from under 20 to 80 or more out of 100.'],
    [
      'pay',
      'Pay for any issue Five steps: no pay, under $10,000, $10,000 to $40,000, $40,000 to $80,000, $80,000 or more a year.',
    ],
    [
      'deadline',
      'Filing deadline for any issue Five steps: more than 60 days, down to 7 days or fewer.',
    ],
  ] as const)('states the %s steps', (metric, sentence) => {
    draw({ mode: ALL, metric });
    expect(screen.getByTestId('explore.map-legend').getAttribute('aria-label')).toBe(sentence);
    expect(screen.getByTestId('explore.map-legend').textContent).not.toMatch(/\d/);
  });

  it('keeps the scale and missing-data key in the menu when map space is limited', async () => {
    draw({ mode: ALL, metric: 'pay' }, { compact: true });
    expect(screen.queryByTestId('explore.map-legend-step-0')).toBeNull();
    expect(screen.getByTestId('explore.map-legend').getAttribute('aria-label')).toContain(
      'Five steps',
    );
    fireEvent.click(screen.getByTestId('explore.map-legend-title'));
    expect(steps()).toHaveLength(5);
    expect(screen.getByTestId('explore.map-legend-no-data')).toBeTruthy();
    fireEvent.click(screen.getByTestId('explore.map-metric-ease'));
    await waitFor(() => {
      expect(screen.queryByTestId('explore.map-legend-step-0')).toBeNull();
    });
  });

  it('opens the four metrics and reports the one chosen', () => {
    const onMetricChange = vi.fn();
    draw({ mode: ALL, metric: 'opportunity' }, { onMetricChange });
    expect(screen.queryByTestId('explore.map-metric')).toBeNull();

    fireEvent.click(screen.getByTestId('explore.map-legend-title'));
    const menu = screen.getByTestId('explore.map-metric-menu');
    expect(menu.getAttribute('aria-label')).toBe('Color the map by');
    expect(
      ['opportunity', 'ease', 'pay', 'deadline'].map((metric) =>
        screen.getByTestId(`explore.map-metric-${metric}`).getAttribute('aria-label'),
      ),
    ).toEqual(['Opportunity', 'Ease', 'Pay', 'Filing deadline']);
    expect(screen.getByTestId('explore.map-metric-opportunity').getAttribute('aria-checked')).toBe(
      'true',
    );

    fireEvent.click(screen.getByTestId('explore.map-metric-ease'));
    expect(onMetricChange).toHaveBeenCalledTimes(1);
    expect(onMetricChange).toHaveBeenCalledWith('ease');
    expect(screen.getByTestId('explore.map-legend-title').getAttribute('aria-expanded')).toBe(
      'false',
    );
  });

  it('opens nothing while disabled', () => {
    draw({ mode: ALL, metric: 'opportunity' }, { disabled: true });
    fireEvent.click(screen.getByTestId('explore.map-legend-title'));
    expect(screen.queryByTestId('explore.map-metric')).toBeNull();
  });

  it('has a short name for every issue the build knows', () => {
    for (const issueId of ISSUE_IDS) {
      draw({ mode: { kind: 'issue', issueId }, metric: 'opportunity' });
    }
    const titles = screen
      .getAllByTestId('explore.map-legend-title')
      .map((element) => element.getAttribute('aria-label'));
    expect(new Set(titles).size).toBe(ISSUE_IDS.length);
    expect(titles.every((each) => each?.startsWith('Opportunity for ') === true)).toBe(true);
  });
});
