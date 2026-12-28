import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';
import { openSharing } from '@/test/shares';

import * as fixtures from '../view-models/measure.fixtures';
import type { MeasureReadyData, MeasureViewModel } from '../view-models/measure.types';
import { publicPageVisitor } from '../view-models/public-page-states';
import { reportIdleSignedIn } from '../view-models/report-flow-states';
import type { ReportSheetTarget } from '../view-models/shared.types';

import { MeasureScreenView } from './measure-screen';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, MeasureViewModel>> = fixtures;
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

type ReadyModel = Extract<MeasureViewModel, { status: 'ready' }>;

function frame(vm: MeasureViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <MeasureScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

function draw(vm: MeasureViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('measure.screen');
}

function readyOf(vm: MeasureViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: MeasureViewModel, over: Partial<MeasureReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function styleOf(node: HTMLElement): string {
  return `${node.style.fontFamily} ${node.style.fontSize}`;
}

function stylesOf(roles: readonly Parameters<typeof Text>[0]['role'][]): string[] {
  cleanup();
  function Sample(): JSX.Element {
    return (
      <>
        {roles.map((role) => (
          <Text key={role} role={role} testID={`sample.${role}`}>
            {role}
          </Text>
        ))}
      </>
    );
  }
  renderWithProviders(<Sample />);
  return roles.map((role) => styleOf(screen.getByTestId(`sample.${role}`)));
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  setViewport(...COMPACT);
});

describe('MeasureScreenView', () => {
  it('renders every fixture', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    expect(Object.keys(FIXTURES)).toHaveLength(15);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm);
        const at = `${name} ${String(viewport[0])}`;
        for (const leak of ['{{', 'record:', 'funding:', 'errors:', 'common:', 'profile:']) {
          expect(document.body.textContent, `${at}: ${leak}`).not.toContain(leak);
        }
        expect(screen.getByTestId('shell.app-bar-back'), at).toBeTruthy();
        if (vm.status === 'ready') {
          const headings = within(root).getAllByRole('heading', { level: 1 });
          expect(
            headings.map((h) => h.textContent),
            at,
          ).toEqual([vm.data.measure.identifier]);
          expect(screen.getByTestId('measure.header'), at).toBeTruthy();
          expect(screen.getByTestId('measure.versions'), at).toBeTruthy();
          expect(screen.getByTestId('measure.changes'), at).toBeTruthy();
          expect(screen.getByTestId('measure.share'), at).toBeTruthy();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('no member list', () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      // No person row, no avatar image, no option words, no link to /c/ or /u/.
      expect(root.querySelector('img'), name).toBeNull();
      expect(root.textContent, name).not.toMatch(/\bVoted (?:yes|no)\b/u);
      for (const link of root.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href') ?? '';
        expect(href, name).not.toMatch(/^\/(?:c|u)\//u);
      }
    }
  });

  it('two versions', () => {
    draw(fixtures.measureTwoVersions);
    const table = screen.getByTestId('measure.versions');
    const text = table.textContent;
    expect(text.indexOf('ih')).toBeLessThan(text.indexOf('eh'));
    expect(screen.getByTestId('measure.label-0').textContent).toContain('From version ih');
    expect(screen.getByTestId('measure.label-1').textContent).toContain('From version eh');
    expect(screen.getByTestId('measure.roll-call-0').textContent).toContain('On version eh');
    expect(screen.getByTestId('measure.roll-call-1').textContent).toContain('On version ih');
  });

  it('held labels', () => {
    draw(fixtures.measureUnderReview);
    const label = screen.getByTestId('measure.label-0');
    expect(label.textContent).toContain('Fixture topic A');
    expect(label.textContent).toContain('Under review');
    expect(label.textContent).not.toContain('Tagged by an AI model');
    expect(label.textContent).not.toContain('From version');
  });

  it('listed', () => {
    draw(fixtures.measureListed);
    const label = screen.getByTestId('measure.label-0');
    expect(label.textContent).not.toContain('A measure that would');
    const roll = screen.getByTestId('measure.roll-call-0');
    expect(roll.textContent).not.toContain('Counted under our rules.');
  });

  it('the versions table cuts no date, basis or link short', () => {
    draw(fixtures.measureTwoVersions);
    const table = screen.getByTestId('measure.versions');
    const cut = [...table.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
      (node) => window.getComputedStyle(node).whiteSpace === 'nowrap',
    );
    // Only a version's code stays on one line; it names its row.
    expect(cut.map((node) => node.textContent)).toEqual(['ih', 'eh']);
    expect(table.textContent).toContain('The whole text');
  });

  it('unknown values', () => {
    draw(fixtures.measureAllUnknown);
    expect(screen.getByTestId('measure.versions').textContent).toContain('not known yet');
    expect(screen.getByTestId('measure.roll-call-0').textContent).toContain('not known yet');
  });

  it('no roll calls and no changes sentences', () => {
    draw(fixtures.measureNoRollCalls);
    expect(screen.getByText('No roll calls loaded for this measure.')).toBeTruthy();
    expect(screen.getByText('No changes recorded.')).toBeTruthy();

    draw(fixtures.measureChanged);
    expect(screen.getByTestId('measure.change-0').textContent).toContain('Label changed on');
  });

  it('label focus', () => {
    draw(fixtures.measureLabelFocused);
    const label = screen.getByTestId('measure.label-0');
    expect(document.activeElement?.contains(label)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('plain type only', () => {
    const allowed = stylesOf([
      'heading',
      'title',
      'body',
      'bodyStrong',
      'label',
      'caption',
      'captionStrong',
      'meta',
      'eyebrow',
    ]);
    const numerals = stylesOf([
      'numeralHero',
      'numeralDisplay',
      'numeralTitle',
      'numeralHeading',
      'display',
    ]).filter((s) => !allowed.includes(s));
    for (const [name, vm] of Object.entries(FIXTURES)) {
      if (vm.status !== 'ready') continue;
      const root = draw(vm);
      for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
        if (node.style.fontFamily === '') continue;
        const s = styleOf(node);
        expect(allowed, `${name}: ${node.textContent}`).toContain(s);
        expect(numerals, `${name}: ${node.textContent}`).not.toContain(s);
      }
    }
  });

  it('report control and stale form', () => {
    const onOpen = vi.fn<(target: ReportSheetTarget) => void>();
    draw(
      withData(fixtures.measureReady, {
        report: { ...reportIdleSignedIn, onOpen },
      }),
    );
    const control = screen.getByTestId('measure.report');
    expect(control.textContent).toBe('Report a problem');
    fireEvent.click(control);
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Logged out: correction form link.
    const onReady = vi.fn<() => void>();
    draw(
      withData(fixtures.measureLoggedOut, {
        publicPage: { ...publicPageVisitor, onReady },
      }),
    );
    expect(onReady).toHaveBeenCalledTimes(1);
    const formLink = screen.getByTestId('measure.report');
    expect(nameOf(formLink)).toBe('Report a problem with the correction form');
    expect(formLink.getAttribute('href')).toMatch(/\/support$/u);

    // Stale: disabled button reading Needs a connection.
    draw(fixtures.measureStale);
    const staleControl = screen.getByTestId('measure.report');
    expect(staleControl.textContent).toBe('Needs a connection');
    expect(staleControl.getAttribute('aria-disabled')).toBe('true');
  });

  it('not found, error and offline', () => {
    draw(fixtures.measureNotFound);
    expect(screen.getByTestId('measure.not-found').textContent).toContain(
      'That page is not available.',
    );

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    fireEvent.click(screen.getByTestId('measure.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    fireEvent.click(screen.getByTestId('measure.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});

describe('sharing the link of a bill', () => {
  const open = (vm: MeasureViewModel): MeasureViewModel => {
    const { shareMenu } = readyOf(vm).data;
    return withData(vm, { shareMenu: { ...shareMenu, open: true, items: ['copyLink'] } });
  };

  it('the icon has its menu while sharing is open, and none while it is closed', () => {
    draw(open(fixtures.measureReady));
    expect(screen.queryByRole('menuitem')).toBeNull();
    openSharing();
    draw(open(fixtures.measureReady));
    expect(screen.queryAllByRole('menuitem').map(nameOf)).toEqual(['Copy link']);
  });
});
