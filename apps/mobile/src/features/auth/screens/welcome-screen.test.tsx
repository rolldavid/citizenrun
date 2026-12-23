import { BRAND, typeRoles } from '@citizenrun/shared';
import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/auth/view-models/welcome.fixtures';
import type { WelcomeViewModel } from '@/features/auth/view-models/welcome.types';
import { getI18n } from '@/lib/i18n';
import { headFake } from '@/test/platform/head';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { layoutFor } from '@/ui/shells/use-breakpoint';
import type * as UseBreakpoint from '@/ui/shells/use-breakpoint';
import { size } from '@/ui/tokens';

import { WelcomeScreen, WelcomeScreenView } from './welcome-screen';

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

// The layout the screen reads: the window's own, made tight when a case asks for it. The page
// never reports a text size above the default, so no window makes a layout tight by itself.
const layout = vi.hoisted(() => {
  const state: { isTight: boolean; forced: UseBreakpoint.Layout | null } = {
    isTight: false,
    forced: null,
  };
  return state;
});

vi.mock('@/ui/shells/use-breakpoint', async (importOriginal) => {
  const actual = await importOriginal<typeof UseBreakpoint>();
  return {
    ...actual,
    useBreakpoint: (): UseBreakpoint.Layout => {
      const own = actual.useBreakpoint();
      if (layout.forced !== null) {
        return layout.forced;
      }
      return layout.isTight ? { ...own, isTight: true } : own;
    },
  };
});

const FIXTURES: Readonly<Record<string, WelcomeViewModel>> = fixtures;
const TITLE = 'See the offices you could run for.';
const BODY = 'What each one pays, what it decides, and how to get on the ballot.';

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: WelcomeViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<WelcomeScreenView vm={vm} />, options);
  return screen.getByTestId('auth.welcome');
}

/** The hero's gradient surface: the part of the hero that is painted, around its words. */
function surfaceOf(hero: HTMLElement): HTMLElement {
  const surface = hero.firstElementChild;
  if (!(surface instanceof HTMLElement)) {
    throw new Error('the hero has no surface');
  }
  return surface;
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

/** The empty chair, found by the size it is drawn at. */
function chairOf(root: HTMLElement): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
    (element) => element.style.width === `${String(size.drawingEmpty)}px`,
  );
}

describe('WelcomeScreenView', () => {
  // One case per fixture, so none of them has to draw the whole set inside one time limit.
  describe('renders every fixture with named controls', () => {
    it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
      draw(vm);
      expectNamedControls(name);
    });
  });

  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toEqual(['welcomeDefault']);
    for (const [width, height] of [
      [360, 740],
      [430, 932],
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        for (const theme of ['light', 'dark'] as const) {
          const root = draw(vm, { theme });
          expect(root.textContent, name).not.toContain('{{');
          expect(root.textContent, name).not.toContain('<');
        }
      }
    }
    setViewport(390, 844);
  });

  it('one heading on the hero, the start link', () => {
    const root = draw(fixtures.welcomeDefault);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings.map((heading) => heading.textContent)).toEqual([TITLE]);
    // A screen reader announces the screen by its heading.
    expect(document.activeElement).toBe(headings[0]);
    expect(within(root).getByText(BODY)).toBeTruthy();
    expect(screen.getByRole('img', { name: BRAND.displayName })).toBeTruthy();
    // The name, the heading and the line stand on the hero (C-Hero), in that order; no drawing.
    const hero = surfaceOf(screen.getByTestId('auth.welcome-hero'));
    const mark = screen.getByRole('img', { name: BRAND.displayName });
    const line = within(root).getByText(BODY);
    for (const part of [mark, headings[0], line]) {
      expect(part !== undefined && hero.contains(part)).toBe(true);
    }
    expect(
      mark.compareDocumentPosition(headings[0] as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      (headings[0] as Node).compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    // The policies and the way on stand under it, on the page's ground.
    expect(hero.contains(screen.getByTestId('auth.welcome-terms'))).toBe(false);
    expect(hero.contains(screen.getByTestId('auth.welcome-start'))).toBe(false);

    const start = screen.getByTestId('auth.welcome-start');
    expect(start.getAttribute('role')).toBe('link');
    expect(start.getAttribute('href')).toBe(fixtures.welcomeDefault.startHref);
    expect(start.textContent).toBe('Continue');
    // No app bar: nothing leads back from the first screen.
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();

    const terms = screen.getByTestId('auth.welcome-terms');
    expect(terms.getAttribute('href')).toBe('https://example.test/terms');
    expect(terms.getAttribute('target')).toBe('_blank');
    expect(screen.getByRole('link', { name: 'Terms, opens in your browser' })).toBe(terms);
    const privacy = screen.getByTestId('auth.welcome-privacy');
    expect(privacy.getAttribute('href')).toBe('https://example.test/privacy');
    expect(privacy.getAttribute('target')).toBe('_blank');
    expect(screen.getByRole('link', { name: 'Privacy policy, opens in your browser' })).toBe(
      privacy,
    );
    // The start link and the two documents are everything a person can press.
    expect([...root.querySelectorAll('a, button, [role="button"], [role="link"], input')]).toEqual([
      terms,
      privacy,
      start,
    ]);
  });

  it('the start link carries where to go after signing in', () => {
    draw({ ...fixtures.welcomeDefault, startHref: '/sign-in?next=%2Fsettings' });
    expect(screen.getByTestId('auth.welcome-start').getAttribute('href')).toBe(
      '/sign-in?next=%2Fsettings',
    );
  });

  it('tight steps the heading down a size', () => {
    draw(fixtures.welcomeDefault);
    const wideSize = screen.getByRole('heading', { level: 1 }).style.fontSize;
    layout.isTight = true;
    try {
      draw(fixtures.welcomeDefault);
      // The heading takes the smaller of its two roles; the words stay, on the hero.
      const heading = screen.getByRole('heading', { level: 1 });
      expect(heading.textContent).toBe(TITLE);
      expect(Number.parseFloat(heading.style.fontSize)).toBeLessThan(Number.parseFloat(wideSize));
      expect(surfaceOf(screen.getByTestId('auth.welcome-hero')).contains(heading)).toBe(true);
      expect(screen.getByRole('img', { name: BRAND.displayName })).toBeTruthy();
      expect(screen.getByTestId('auth.welcome-start')).toBeTruthy();
    } finally {
      layout.isTight = false;
    }
  });

  // The screen draws a hero and no chair (D-903), so a tight layout has no chair to drop: what
  // changes is the heading's role, and no drawing stands on the screen at either size.
  it('steps the heading down when tight and draws no chair at either size', () => {
    const at = (fontScale: number): UseBreakpoint.Layout =>
      layoutFor({ width: 360, height: 740, fontScale, topBarHeight: 0 });
    try {
      for (const [fontScale, role] of [
        [1.3, typeRoles.title],
        [1, typeRoles.display],
      ] as const) {
        layout.forced = at(fontScale);
        const root = draw(fixtures.welcomeDefault);
        const heading = screen.getByRole('heading', { level: 1 });
        expect(heading.textContent).toBe(TITLE);
        expect(Number.parseFloat(heading.style.fontSize), String(fontScale)).toBe(role.size);
        expect(chairOf(root), String(fontScale)).toBeUndefined();
      }
    } finally {
      layout.forced = null;
    }
  });

  it('the hero grows with its text at 130%', () => {
    setViewport(360, 740);
    try {
      draw(fixtures.welcomeDefault);
      const plain = Number.parseFloat(screen.getByRole('heading', { level: 1 }).style.fontSize);
      draw(fixtures.welcomeDefault, { textScale: 1.3 });
      const heading = screen.getByRole('heading', { level: 1 });
      // A narrow window at a large text size is tight: the heading steps down a role, and that
      // role is drawn at 130%.
      expect(Number.parseFloat(heading.style.fontSize)).toBeCloseTo(typeRoles.title.size * 1.3, 5);
      expect(plain).toBe(typeRoles.display.size);
      // Nothing holds the hero to a height or cuts its text: it is as tall as its words make it.
      const surface = surfaceOf(screen.getByTestId('auth.welcome-hero'));
      for (let box: HTMLElement | null = heading; box !== null && box !== surface.parentElement;) {
        expect(box.style.height).toBe('');
        expect(box.style.maxHeight).toBe('');
        box = box.parentElement;
      }
      expect(heading.style.overflow).not.toBe('hidden');
      // The policies follow the hero in the page, so they move down as it grows.
      expect(
        surface.compareDocumentPosition(screen.getByTestId('auth.welcome-terms')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
    } finally {
      setViewport(390, 844);
    }
  });

  it('legal links need https', () => {
    const root = draw({
      ...fixtures.welcomeDefault,
      links: { terms: 'http://api.test/terms', privacyPolicy: '/privacy' },
    });
    // The words stay in the line; neither is a link, and neither opens anything.
    expect(root.textContent).toContain('Terms · Privacy policy');
    expect(screen.queryByTestId('auth.welcome-terms')).toBeNull();
    expect(screen.queryByTestId('auth.welcome-privacy')).toBeNull();
    expect(screen.getAllByRole('link')).toEqual([screen.getByTestId('auth.welcome-start')]);

    draw({
      ...fixtures.welcomeDefault,
      links: { terms: 'https://example.test/terms', privacyPolicy: '/privacy' },
    });
    expect(screen.getByTestId('auth.welcome-terms').getAttribute('href')).toBe(
      'https://example.test/terms',
    );
    expect(screen.queryByTestId('auth.welcome-privacy')).toBeNull();
  });
});

describe('WelcomeScreen', () => {
  it('names the page and passes next on', () => {
    renderWithProviders(<WelcomeScreen next="/settings/delete-account" />);
    expect(headFake.title()).toBe(getI18n().t('common:documentTitle', { title: 'Welcome' }));
    expect(headFake.title()).toMatch(/^Welcome · .+$/);
    const href = screen.getByTestId('auth.welcome-start').getAttribute('href') ?? '';
    expect(href.startsWith('/sign-in')).toBe(true);
    expect(decodeURIComponent(href)).toContain('/settings/delete-account');

    cleanup();
    renderWithProviders(<WelcomeScreen next={null} />);
    expect(screen.getByTestId('auth.welcome-start').getAttribute('href')).toBe('/sign-in');
  });
});
