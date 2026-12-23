import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/system/view-models/suspended.fixtures';
import type { SuspendedViewModel } from '@/features/system/view-models/suspended.types';
import { getI18n } from '@/lib/i18n';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import { SuspendedScreenView } from './suspended-screen';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, SuspendedViewModel>> = fixtures;

const TITLE = 'Your account is suspended.';
const CAN_DO =
  'You can still read, export your data or delete your account. You cannot post, comment, follow or message.';

/** The one sentence each reason reads; the under-18 one names the app, so it is matched by shape. */
const REASONS: Readonly<Record<string, RegExp>> = {
  suspendedContentPolicy: /^It broke the content policy\.$/,
  suspendedSpam: /^It was used for spam\.$/,
  suspendedImpersonation: /^It posed as someone else\.$/,
  suspendedCopyright: /^It received repeated copyright notices\.$/,
  suspendedUnder18: /^.+ is for adults\.$/,
  suspendedLegal: /^It broke our rules\.$/,
  suspendedOther: /^It broke our rules\.$/,
  suspendedNoAppeal: /^It broke the content policy\.$/,
};

const COMPACT = [430, 932] as const;
const VIEWPORTS = [[360, 740], COMPACT, [820, 1180], [1440, 900]] as const;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SuspendedViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<SuspendedScreenView vm={vm} />, options);
  return screen.getByTestId('system.suspended');
}

/** Everything a person could press. */
function controlsOf(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('a, button, [role="button"], [role="link"]')];
}

/** The sentence a fixture's reason reads: what the body says before what the account can do. */
function reasonOf(root: HTMLElement): string {
  const body = within(root).getByText((text) => text.endsWith(CAN_DO));
  return body.textContent.slice(0, -CAN_DO.length).trim();
}

/** The roles a person works a screen by. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  for (const role of CONTROL_ROLES) {
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      screen.queryAllByRole(role).length,
    );
  }
}

describe('SuspendedScreenView', () => {
  // One case per fixture, so none of them has to draw the whole set inside one time limit.
  describe('renders every fixture with named controls', () => {
    it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
      draw(vm);
      expectNamedControls(name);
    });
  });

  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual(Object.keys(REASONS).sort());
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        for (const theme of ['light', 'dark'] as const) {
          const root = draw(vm, { theme });
          expect(root.textContent, name).not.toContain('{{');
          expect(root.textContent, name).not.toContain('system:');
        }
      }
    }
    setViewport(COMPACT[0], COMPACT[1]);
  });

  it('every reason reads its sentence, then what the account can still do', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(reasonOf(root), name).toMatch(REASONS[name] ?? /^$/);
      expect(root.textContent, name).toContain(CAN_DO);
    }
    // The app's own name stands in the sentence for an account that is under 18.
    const appName = getI18n().t('common:documentTitle', { title: '' }).replace(' · ', '');
    expect(reasonOf(draw(fixtures.suspendedUnder18))).toBe(`${appName} is for adults.`);
  });

  it('never names a legal hold', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    const root = draw(fixtures.suspendedLegal);
    const legal = reasonOf(root);
    expect(legal).toBe('It broke our rules.');
    expect(root.textContent).not.toMatch(/legal/i);
    // The same sentence as a reason that is none of the named ones (D-281).
    expect(reasonOf(draw(fixtures.suspendedOther))).toBe(legal);
  });

  it('says nothing of how it was decided', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toMatch(
        /\b(hold|report(ed|s)?|admin|moderat\w*|review\w*)\b/i,
      );
      // Nor since when: the screen states the fact and what follows from it.
      expect(root.textContent, name).not.toMatch(/\d/);
    }
  });

  it('with somewhere to send it, Appeal is offered before Continue', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    const onAppeal = vi.fn<() => void>();
    const onContinue = vi.fn<() => void>();
    const root = draw({ ...fixtures.suspendedContentPolicy, onAppeal, onContinue });
    const appeal = screen.getByTestId('system.suspended-appeal');
    const go = screen.getByTestId('system.suspended-continue');
    expect(appeal.textContent).toBe('Appeal');
    expect(go.textContent).toBe('Continue');
    expect(controlsOf(root)).toEqual([appeal, go]);
    fireEvent.click(appeal);
    expect(onAppeal).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('with nowhere to send one, there is no Appeal', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    const root = draw(fixtures.suspendedNoAppeal);
    expect(screen.queryByTestId('system.suspended-appeal')).toBeNull();
    expect(root.textContent).not.toContain('Appeal');
    expect(controlsOf(root).map((control) => control.getAttribute('data-testid'))).toEqual([
      'system.suspended-continue',
    ]);
  });

  it('Continue calls onContinue', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    for (const base of [fixtures.suspendedContentPolicy, fixtures.suspendedNoAppeal]) {
      const onContinue = vi.fn<() => void>();
      draw({ ...base, onContinue });
      fireEvent.click(screen.getByTestId('system.suspended-continue'));
      expect(onContinue).toHaveBeenCalledTimes(1);
    }
  });

  it('has a level 1 title and no way round but Continue', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      const titles = screen.getAllByRole('heading', { level: 1 });
      expect(
        titles.map((heading) => heading.textContent),
        name,
      ).toEqual([TITLE]);
      expect(document.activeElement, name).toBe(titles[0]);
      // No close control and no link out: an appeal where there is one, and Continue.
      expect(within(root).queryByLabelText('Close'), name).toBeNull();
      expect(within(root).queryAllByRole('link'), name).toHaveLength(0);
      expect(controlsOf(root).at(-1)?.getAttribute('data-testid'), name).toBe(
        'system.suspended-continue',
      );
    }
  });
});
