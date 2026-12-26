import { BRAND } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { renderWithProviders, setViewport } from '@/test/render';
import { FontsProvider } from '@/ui/fonts';

import { LandingPageView } from '../components/landing-page';
import * as everyFixture from '../view-models/landing.fixtures';
import type { LandingViewModel } from '../view-models/landing.types';

import { LandingScreenView } from './landing-screen';

vi.mock('expo-image', () => ({ Image: () => null }));
// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module
// build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides. The page
// loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the page loads no asset');
  },
}));

const t = getI18n().t;

const PHONE = [430, 932] as const;
const COMPACT = [390, 844] as const;
const TABLET = [820, 1180] as const;
const DESKTOP = [1440, 900] as const;

const {
  landingLoading,
  landingNext,
  landingNoSample,
  landingSample,
  landingSignedIn,
  landingThin,
} = everyFixture;

const FIXTURES: Readonly<Record<string, LandingViewModel>> = everyFixture;

/** The roles a person presses, types in or picks: each control of one needs a name. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

function draw(
  vm: LandingViewModel,
  viewport: readonly [number, number] = PHONE,
  fontsReady = true,
): HTMLElement {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  return renderWithProviders(
    <FontsProvider ready={fontsReady}>
      <LandingPageView vm={vm} />
    </FontsProvider>,
  ).container;
}

afterEach(cleanup);

describe('LandingScreenView', () => {
  it.each(Object.keys(FIXTURES))('renders every fixture with named controls: %s', (name) => {
    const vm = FIXTURES[name];
    if (vm === undefined) throw new Error(`no fixture ${name}`);
    const errors = vi.spyOn(console, 'error');
    const container = draw(vm);
    expect(screen.getByTestId('landing.screen'), name).toBeTruthy();
    for (const role of CONTROL_ROLES) {
      expect(screen.queryAllByRole(role, { name: /\S/ }), `${name}: ${role}`).toHaveLength(
        screen.queryAllByRole(role).length,
      );
    }
    const interactive = container.querySelectorAll<HTMLElement>(
      'a, button, [role="button"], [role="link"]',
    );
    expect(interactive.length, name).toBeGreaterThan(0);
    for (const element of interactive) {
      const label = element.getAttribute('aria-label') ?? element.textContent;
      expect(label.trim(), `${name}: a name`).not.toBe('');
      expect(
        element.getAttribute('role') ?? element.tagName.toLowerCase(),
        `${name}: a role`,
      ).toMatch(/^(a|button|link)$/);
      expect(element.getAttribute('data-testid'), `${name}: ${label}`).toMatch(
        /^landing\.[a-z0-9-]+$/,
      );
    }
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('one level 1 heading', () => {
    for (const vm of [landingSample, landingNoSample]) {
      draw(vm);
      const headings = screen.getAllByRole('heading', { level: 1 });
      expect(headings).toHaveLength(1);
      expect(headings[0]?.textContent).toBe(t('feed:landing.title'));
    }
    expect(t('feed:landing.title')).toBe('See the offices you could run for.');
  });

  it('shows the featured office with its canvas, its three actions and its page', () => {
    draw(landingSample, DESKTOP);
    const card = screen.getByTestId('landing.card');
    expect(within(card).getByTestId('landing.card-box').getAttribute('href')).toBe(
      landingSample.featured?.href,
    );
    expect(card.querySelector('svg')).toBeTruthy();
    for (const part of ['run', 'follow', 'bookmark']) {
      expect(within(card).getByTestId(`landing.card-actions-${part}`), part).toBeTruthy();
    }
    // The words beside it are about the office on the card.
    expect(screen.getByText(/That one is County Treasurer in/)).toBeTruthy();
  });

  it('a press on the card asks for what it says', () => {
    const { featured } = landingSample;
    if (featured === null) throw new Error('missing the featured office');
    const onRun = vi.fn();
    const onToggleFollow = vi.fn();
    const onToggleBookmark = vi.fn();
    draw({
      ...landingSample,
      featured: {
        ...featured,
        actions: { ...featured.actions, onRun, onToggleFollow, onToggleBookmark },
      },
    });
    fireEvent.click(screen.getByTestId('landing.card-actions-follow'));
    fireEvent.click(screen.getByTestId('landing.card-actions-run'));
    fireEvent.click(screen.getByTestId('landing.card-actions-bookmark'));
    for (const press of [onRun, onToggleFollow, onToggleBookmark]) {
      expect(press).toHaveBeenCalledTimes(1);
    }
  });

  it('the row holds the three offices beside the featured one at every width', () => {
    const tiles = (): number =>
      within(screen.getByTestId('landing.soon')).getAllByRole('listitem').length;
    for (const viewport of [DESKTOP, [1100, 800], TABLET] as const) {
      draw(landingSample, viewport);
      expect(tiles()).toBe(3);
      expect(screen.queryByTestId('landing.soon-scroll')).toBeNull();
      expect(screen.getByTestId('landing.explore-all').getAttribute('href')).toBe('/explore');
    }
    draw(landingSample, PHONE);
    expect(tiles()).toBe(3);
    expect(screen.getByTestId('landing.soon-scroll')).toBeTruthy();
    expect(screen.queryByTestId('landing.explore-all')).toBeNull();
  });

  it('the row scrolls once it holds offices, and not while it holds placeholders', () => {
    const across = (): string =>
      getComputedStyle(screen.getByTestId('landing.soon-scroll')).overflowX;
    draw(landingLoading, PHONE);
    expect(across()).toBe('hidden');
    draw(landingSample, PHONE);
    expect(across()).toBe('auto');
  });

  it('links the pages about the numbers only while they are open', () => {
    draw({ ...landingSample, methodLinks: false }, DESKTOP);
    for (const id of [
      'landing.how-we-count',
      'landing.footer-method',
      'landing.footer-corrections',
    ]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    expect(screen.getByTestId('landing.count')).toBeTruthy();
    expect(screen.getByTestId('landing.footer-terms')).toBeTruthy();
    draw(landingSample, DESKTOP);
    expect(screen.getByTestId('landing.how-we-count').getAttribute('href')).toBe('/how-we-count');
  });

  it('never says more of the row than is known of it', () => {
    const page = draw(landingSample, DESKTOP).textContent;
    expect(page).toContain('Offices with pay on record and a filing deadline ahead.');
    expect(page).not.toMatch(/licen[cs]e/i);
    // A pay of the row may name no document here: its office page lists the sources.
    expect(page).not.toContain('Each figure names its document');
    // Nor is every pay from a budget, a charter or a statute: some stand on a government's page.
    expect(page).not.toMatch(/budget|charter|statute/i);
    expect(page).toContain('Only pay that is on record');
    expect(page).toContain(
      'Each office page lists its sources, with the date we checked each one.',
    );
  });

  it('a section with no rows is left out, and the page still says what it is', () => {
    draw(landingNoSample, DESKTOP);
    for (const id of [
      'landing.card',
      'landing.card-skeleton',
      'landing.soon',
      'landing.pictures',
    ]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    expect(screen.getByText(t('feed:landing.promisePlain'))).toBeTruthy();
    for (const id of ['landing.zip', 'landing.race', 'landing.count', 'landing.footer']) {
      expect(screen.getByTestId(id), id).toBeTruthy();
    }
    // Two offices make no row.
    draw(landingThin, DESKTOP);
    expect(screen.getByTestId('landing.card')).toBeTruthy();
    expect(screen.queryByTestId('landing.soon')).toBeNull();
  });

  it('while the offices load, the words and the ZIP field are there and the rest holds its place', () => {
    draw(landingLoading, DESKTOP);
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.getByTestId('landing.zip')).toBeTruthy();
    expect(screen.getByTestId('landing.card-skeleton')).toBeTruthy();
    expect(screen.getByTestId('landing.soon')).toBeTruthy();
  });

  it('what stands under the people waits for them, so it is never pushed down', () => {
    draw({ ...landingSample, people: [], pictures: [], raceLoading: true }, DESKTOP);
    expect(screen.getByTestId('landing.race')).toBeTruthy();
    expect(screen.getByTestId('landing.pictures-loading')).toBeTruthy();
    expect(screen.queryByTestId('landing.count')).toBeNull();
    expect(screen.queryByTestId('landing.footer')).toBeNull();
    draw(landingNoSample, DESKTOP);
    expect(screen.queryByTestId('landing.pictures-loading')).toBeNull();
    expect(screen.getByTestId('landing.footer')).toBeTruthy();
  });

  it('claims sources only for the figures that have them, and leads to them', () => {
    const page = draw(landingSample, DESKTOP).textContent;
    expect(page).not.toContain('Every figure');
    expect(screen.getByTestId('landing.office-sources').getAttribute('href')).toBe(
      landingSample.featured?.href,
    );
    draw(everyFixture.landingAllUnknown, DESKTOP);
    expect(screen.queryByTestId('landing.office-sources')).toBeNull();
  });

  it('the header: Log in, Sign up and Explore, and nothing about how we count', () => {
    draw(landingSample, DESKTOP);
    const names = (): (string | null)[] =>
      within(screen.getByTestId('landing.header'))
        .getAllByRole('link')
        .map((link) => link.getAttribute('aria-label'));
    expect(names()).toEqual(['Log in', 'Sign up', 'Explore']);
    draw(landingSample, PHONE);
    expect(names()).toEqual(['Log in', 'Explore']);
    draw(landingSignedIn, DESKTOP);
    expect(names()).toEqual(['Account', 'Explore']);
    draw(landingSignedIn, PHONE);
    expect(names()).toEqual(['Account', 'Explore']);
    expect(screen.getByTestId('landing.account').getAttribute('href')).toBe('/profile');
  });

  it('both ways in carry next', () => {
    draw(landingNext, DESKTOP);
    for (const id of ['landing.log-in', 'landing.sign-up']) {
      expect(screen.getByTestId(id).getAttribute('href'), id).toBe('/sign-in?next=%2Fexplore');
    }
  });

  it('is walked in the order it is read', () => {
    const container = draw(landingSample, DESKTOP);
    const order = [
      'landing.log-in',
      'landing.sign-up',
      'landing.explore',
      'landing.zip',
      'landing.zip-submit',
      'landing.whole-country',
      'landing.card-box',
      'landing.card-actions-run',
      'landing.card-actions-follow',
      'landing.card-actions-bookmark',
      'landing.explore-all',
    ];
    const ids = [...container.querySelectorAll<HTMLElement>('[data-testid]')].flatMap((element) =>
      order.includes(element.dataset['testid'] ?? '') ? [element.dataset['testid']] : [],
    );
    expect(ids).toEqual(order);
  });

  it('says under the field why a press led nowhere', () => {
    draw(everyFixture.landingZipInvalid);
    expect(screen.getByRole('alert').textContent).toBe('Enter a five-digit ZIP code.');
    draw(everyFixture.landingZipFailed);
    expect(screen.getByRole('alert').textContent).toBe('Could not load. Try again.');
    expect(screen.getByTestId<HTMLInputElement>('landing.zip').value).toBe('00501');
  });

  it('the foot leads to the pages about the numbers and the terms, and to the app', () => {
    const onOpenInApp = vi.fn();
    draw({ ...landingSample, publicPage: { ...landingSample.publicPage, onOpenInApp } }, DESKTOP);
    const footer = screen.getByTestId('landing.footer');
    const href = (id: string): string | null => within(footer).getByTestId(id).getAttribute('href');
    expect(href('landing.footer-corrections')).toBe('/corrections');
    expect(href('landing.footer-terms')).toMatch(/\/terms$/);
    expect(href('landing.footer-privacy')).toMatch(/\/privacy$/);
    // The record, funding and method catalogs load with their own screens, so none is read here.
    expect(href('landing.footer-method')).toBe('/how-we-count');
    expect(within(footer).getByTestId('landing.footer-method').textContent).toBe('How we count');
    expect(within(footer).getByTestId('landing.footer-corrections').textContent).toBe(
      'Corrections',
    );
    for (const namespace of ['record', 'funding', 'method']) {
      expect(document.body.innerHTML).not.toContain(`${namespace}:`);
    }
    fireEvent.click(within(footer).getByTestId('landing.get-app'));
    expect(onOpenInApp).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('public.footer')).toBeNull();
    // No store has the app: the foot does not offer it.
    draw(
      { ...landingSample, publicPage: { ...landingSample.publicPage, onOpenInApp: null } },
      DESKTOP,
    );
    expect(screen.getByTestId('landing.footer-terms')).toBeDefined();
    expect(screen.queryByTestId('landing.get-app')).toBeNull();
  });

  it('fonts pending draws skeletons where text is drawn on a canvas', () => {
    const container = draw(landingSample, DESKTOP, false);
    // The card, three tiles and three filings; a post's photo holds no drawn text.
    expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(7);
    expect(screen.getByTestId('landing.card-box').getAttribute('aria-label')).toContain(
      'County Treasurer',
    );
    draw(landingSample, DESKTOP, true);
    expect(document.querySelectorAll('[role="progressbar"]')).toHaveLength(0);
  });

  it('names the product once at the top and once at the foot', () => {
    for (const viewport of [COMPACT, TABLET, DESKTOP]) {
      draw(landingSample, viewport);
      expect(screen.getAllByRole('img', { name: BRAND.displayName })).toHaveLength(2);
    }
  });

  it('the screen entry loads the page on demand', async () => {
    cleanup();
    setViewport(PHONE[0], PHONE[1]);
    renderWithProviders(<LandingScreenView vm={landingNoSample} />);
    expect(await screen.findByTestId('landing.screen')).toBeTruthy();
    expect(screen.getByTestId('landing.log-in').getAttribute('href')).toBe('/sign-in');
  });

  it('keeps the ZIP field, and the focus in it, while the window changes its width', () => {
    for (const vm of [landingSample, landingNoSample]) {
      draw(vm, PHONE);
      // What is typed is the view-model's: the field that shows it is what must stay.
      const field = screen.getByTestId('landing.zip');
      field.focus();
      for (const [width, height] of [
        [844, 390],
        [1440, 900],
        [820, 1180],
        [390, 844],
      ] as const) {
        setViewport(width, height);
        expect(screen.getByTestId('landing.zip'), String(width)).toBe(field);
        expect(document.activeElement, String(width)).toBe(field);
      }
    }
  });
});
