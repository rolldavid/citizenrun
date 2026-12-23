import { BRAND } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type * as ListModule from '@/ui/components/list';
import { FontsProvider } from '@/ui/fonts';
import { HeroTransitionProvider } from '@/ui/transition';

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

// jsdom lays nothing out, so the list draws no cell there: a stand-in draws what the list is
// given, in the list's order: its header, every item, and its end once the list is at its end.
vi.mock('@/ui/components/list', async (original) => {
  const actual = await original<typeof ListModule>();
  return {
    ...actual,
    List: (props: ListModule.ListProps<OfficeEntry>): JSX.Element => (
      <div data-testid={props.testID} data-separator={props.separator}>
        {props.header}
        {props.items.map((item, index) => (
          <div key={props.keyOf(item)}>{props.renderItem(item, index)}</div>
        ))}
        {props.status === 'end' ? props.end : null}
      </div>
    ),
  };
});

const t = getI18n().t;

const PHONE = [430, 932] as const;
const COMPACT = [390, 844] as const;
const TABLET = [820, 1180] as const;
const DESKTOP = [1440, 900] as const;

const { landingNext, landingNoSample, landingNoStores, landingSample } = everyFixture;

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

/** The box that holds a sample card's canvas: what stands under the box's link. */
function canvasOf(card: HTMLElement): Element {
  const ground =
    within(card).getByTestId('landing.sample-card-box').parentElement?.previousElementSibling;
  if (!ground) {
    throw new Error('the card has no canvas box');
  }
  return ground;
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
        /^(landing|public)\.[a-z0-9-]+$/,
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

  it('the sample shows twelve office cards', () => {
    draw(landingSample);
    const cards = screen.getAllByTestId('landing.sample-card');
    expect(cards).toHaveLength(12);
    expect(landingSample.sample).toHaveLength(12);
    // Each is the office card the feed draws: the landing sentence, the level and the office's box.
    const first = landingSample.sample?.[0];
    const card = cards[0];
    if (!first || !card) throw new Error('missing the first card');
    expect(within(card).getByText(t('feed:landing.cardReason'))).toBeTruthy();
    expect(within(card).getByText(t('cards:kicker.levelCounty'))).toBeTruthy();
    expect(within(card).getByTestId('landing.sample-card-box').getAttribute('href')).toBe(
      first.href,
    );
    expect(canvasOf(card).querySelector('svg')).toBeTruthy();
    expect(screen.queryByText(t('cards:header.mayIncludeYou'))).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: t('feed:landing.sampleTitle') }),
    ).toBeTruthy();
    expect(screen.getByText(t('feed:landing.end'))).toBeTruthy();
    expect(screen.getByTestId('landing.sign-up-end')).toBeTruthy();
    expect(screen.getByTestId('landing.list').getAttribute('data-separator')).toBe('dotted');
  });

  it('landing cards are hero sources', () => {
    /** The page under the provider the app mounts round every screen. */
    const drawInApp = (vm: LandingViewModel): void => {
      cleanup();
      setViewport(PHONE[0], PHONE[1]);
      renderWithProviders(
        <HeroTransitionProvider
          push={() => undefined}
          release={() => undefined}
          pathname="/"
          viewTransitionsSupported={false}
          runViewTransition={() => Promise.resolve('skipped')}
        >
          <LandingPageView vm={vm} />
        </HeroTransitionProvider>,
      );
    };
    drawInApp(landingSample);
    // Each office of the sample opens its public page: the canvas of each card is a source.
    const sources = screen.getAllByTestId('landing.card-hero');
    expect(sources).toHaveLength(12);
    const cards = screen.getAllByTestId('landing.sample-card');
    for (const [index, card] of cards.entries()) {
      const source = within(card).getByTestId('landing.card-hero');
      expect(source).toBe(sources[index]);
      // The wrapper is the canvas and nothing else, in the box's ground, under the box's link.
      expect(source.parentElement).toBe(canvasOf(card));
      expect(source.querySelector('svg')).not.toBeNull();
      expect(within(card).getByTestId('landing.sample-card-box').getAttribute('href')).toBe(
        landingSample.sample?.[index]?.href,
      );
    }
    // Nothing outside the list is one: the header, the end and the footer hold no card.
    const list = screen.getByTestId('landing.list');
    expect(sources.every((source) => list.contains(source))).toBe(true);

    drawInApp(landingNoSample);
    expect(screen.queryByTestId('landing.card-hero')).toBeNull();
  });

  it('no sample, no section and no end', () => {
    draw(landingNoSample);
    expect(screen.queryByTestId('landing.sample-card')).toBeNull();
    expect(screen.queryByText(t('feed:landing.sampleTitle'))).toBeNull();
    expect(screen.queryByText(t('feed:landing.end'))).toBeNull();
    expect(screen.queryByTestId('landing.sign-up-end')).toBeNull();
    expect(screen.getAllByTestId('landing.sign-up')).toHaveLength(1);
    expect(screen.getByText(t('feed:landing.body'))).toBeTruthy();
  });

  it('no store badges without URLs', () => {
    draw(landingNoStores);
    expect(screen.queryByTestId('landing.store-apple')).toBeNull();
    expect(screen.queryByTestId('landing.store-google')).toBeNull();
    // The rest of the page is the sample's.
    expect(screen.getAllByTestId('landing.sample-card')).toHaveLength(12);
  });

  it('sign-up carries next', () => {
    draw(landingNext);
    for (const id of ['landing.sign-up', 'landing.sign-up-end', 'public.sign-up']) {
      const links = screen.getAllByTestId(id);
      expect(links, id).toHaveLength(1);
      expect(links[0]?.tagName, id).toBe('A');
      expect(links[0]?.getAttribute('href'), id).toBe('/sign-in?next=%2Fexplore');
    }
    draw(landingSample);
    expect(screen.getByTestId('landing.sign-up').getAttribute('href')).toBe('/sign-in');
    expect(screen.getByTestId('landing.sign-up').textContent).toBe(t('feed:landing.signUp'));
  });

  it('the footer is the public footer', () => {
    draw(landingSample);
    const footer = screen.getByTestId('public.footer');
    const openInApp = within(footer).getByTestId('public.open-in-app');
    const signUp = within(footer).getByTestId('public.sign-up');
    expect(openInApp.compareDocumentPosition(signUp) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0,
    );
    // The footer stands outside the list, so it stays while the sample scrolls.
    expect(screen.getByTestId('landing.list').contains(footer)).toBe(false);
  });

  it('card actions lead to sign-in', () => {
    const sample = landingSample.sample;
    const first = sample?.[0];
    if (!sample || !first) throw new Error('missing the sample');
    const onRun = vi.fn();
    const onToggleFollow = vi.fn();
    const onToggleBookmark = vi.fn();
    const spied: OfficeEntry = {
      ...first,
      actions: { ...first.actions, onRun, onToggleFollow, onToggleBookmark },
    };
    draw({ ...landingSample, sample: [spied, ...sample.slice(1)] });
    const card = screen.getAllByTestId('landing.sample-card')[0];
    if (!card) throw new Error('missing the first card');
    fireEvent.click(within(card).getByTestId('landing.sample-card-actions-follow'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    fireEvent.click(within(card).getByTestId('landing.sample-card-actions-run'));
    expect(onRun).toHaveBeenCalledTimes(1);
    fireEvent.click(within(card).getByTestId('landing.sample-card-actions-bookmark'));
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
    // A visitor has nothing to report, block or share from the sample.
    expect(within(card).queryByTestId('landing.sample-card-menu')).toBeNull();
  });

  it('fonts pending draws skeletons', () => {
    const container = draw(landingSample, PHONE, false);
    const cards = screen.getAllByTestId('landing.sample-card');
    expect(cards).toHaveLength(12);
    expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(12);
    for (const card of cards) {
      expect(canvasOf(card).querySelector('[role="progressbar"]')).toBeTruthy();
      expect(canvasOf(card).querySelector('svg')).toBeNull();
    }
    // The office's link and its words stay while the canvas waits.
    expect(
      within(cards[0] as HTMLElement)
        .getByTestId('landing.sample-card-box')
        .getAttribute('aria-label'),
    ).toContain('County Clerk');
    draw(landingSample, PHONE, true);
    expect(document.querySelectorAll('[role="progressbar"]')).toHaveLength(0);
  });

  it('the wordmark only at compact', () => {
    draw(landingSample, PHONE);
    const header = screen.getByRole('heading', { level: 1 }).parentElement;
    if (!header) throw new Error('missing the header');
    expect(within(header).getAllByRole('img', { name: BRAND.displayName })).toHaveLength(1);
    draw(landingSample, DESKTOP);
    expect(screen.queryByRole('img', { name: BRAND.displayName })).toBeNull();
    // No right column: the announcement bar already asks for the app.
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByTestId('landing.sign-up')).toBeTruthy();
  });

  it('has no right column at expanded', () => {
    draw(landingSample, DESKTOP);
    expect(screen.queryByTestId('feed.right-column')).toBeNull();
    expect(screen.queryByTestId('nudge.right_rail')).toBeNull();
    expect(screen.getByTestId('landing.sign-up')).toBeTruthy();
  });

  it('keeps the public footer in one order at every width', () => {
    for (const viewport of [COMPACT, TABLET, DESKTOP]) {
      draw(landingSample, viewport);
      const openInApp = screen.getByTestId('public.open-in-app');
      const signUp = screen.getByTestId('public.sign-up');
      expect(
        openInApp.compareDocumentPosition(signUp) & Node.DOCUMENT_POSITION_FOLLOWING,
        String(viewport[0]),
      ).not.toBe(0);
      // The footer comes after the sample in the page, at every width.
      expect(
        screen.getByTestId('landing.list').compareDocumentPosition(openInApp) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        String(viewport[0]),
      ).not.toBe(0);
    }
  });

  it('the screen entry loads the page on demand', async () => {
    cleanup();
    setViewport(PHONE[0], PHONE[1]);
    renderWithProviders(<LandingScreenView vm={landingNoSample} />);
    expect(await screen.findByTestId('landing.screen')).toBeTruthy();
    expect(screen.getByTestId('landing.sign-up').getAttribute('href')).toBe('/sign-in');
  });
});
