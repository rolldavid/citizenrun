import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useImperativeHandle } from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { personSectionFixtures as sections } from '@/features/funding/fixtures';
import { loadPersonFunding } from '@/features/profile/components/funding-parts';
import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import { loadPersonRecord } from '@/features/profile/components/record-parts';
import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';

import { PersonScreenView } from './person-screen';

/** The two methods of the library's list that the page's grid calls. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor } = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      createElement('div', { 'data-part': 'header' }, props.ListHeaderComponent),
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      createElement('div', { 'data-part': 'footer' }, props.ListFooterComponent),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The image library does not load in this environment. This stands in for its view: a picture
// named by nothing.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));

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

const FIXTURES: Readonly<Record<string, PersonViewModel>> = fixtures;
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: PersonViewModel, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(<PersonScreenView vm={vm} />, options);
}

function dataOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

const POST_GRID = 'person.post-grid';
/** A phone's grid: the screen less its gutters. */
const PHONE_GRID = 328;

function readsLayout(element: Element): boolean {
  return typeof Reflect.get(element, '__reactLayoutHandler') === 'function';
}

/**
 * Tells an element its size, as the first layout does. jsdom lays nothing out, so the handler the
 * page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function tell(element: Element, width: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the element does not read its layout');
  }
  Reflect.apply(handler, element, [
    { nativeEvent: { layout: { x: 0, y: 0, width, height: width } } },
  ]);
}

/**
 * The grid of tagged posts, laid out at this width with the box round it, as a page lays both out
 * together: the grid draws nothing until it knows how wide it is.
 */
function gridAt(width: number): HTMLElement {
  const part = screen.getAllByTestId(POST_GRID).find(readsLayout);
  if (part === undefined) {
    throw new Error('the grid does not read its layout');
  }
  const box = part.parentElement;
  act(() => {
    if (box !== null && readsLayout(box)) tell(box, width);
    tell(part, width);
  });
  return screen.getByTestId(POST_GRID);
}

/** Every control the page draws. */
function controls(): HTMLElement[] {
  return [
    ...screen.queryAllByRole('button'),
    ...screen.queryAllByRole('link'),
    ...screen.queryAllByRole('textbox'),
  ];
}

// What draws a loaded person arrives on demand: loaded first, every case draws the page at once.
beforeAll(async () => {
  await loadPersonPage();
});

describe('PersonScreenView', () => {
  /** Draws every fixture at one window size and checks what holds for each of them. */
  function drawsEveryFixture(viewport: readonly [number, number], theme: 'light' | 'dark'): void {
    setViewport(...viewport);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm, { theme });
      if (vm.status === 'ready' && vm.data.posts !== null) {
        gridAt(viewport[0]);
      }
      const root =
        vm.status === 'loading'
          ? screen.getByTestId('person.loading')
          : screen.getByTestId('person.screen');
      expect(root.textContent, name).not.toContain('{{');
      expect(root.textContent, name).not.toContain('profile:');
      expect(root.textContent, name).not.toContain('errors:');
      // Every control has a role, a name and an id a test can find it by.
      for (const control of controls()) {
        expect(nameOf(control), name).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).not.toBe(
          '',
        );
      }
      // One level 1 heading: the app bar's title, or the sentence of a full-screen state.
      expect(screen.queryAllByRole('heading', { level: 1 }), name).toHaveLength(
        vm.status === 'loading' ? 0 : 1,
      );
      if (vm.status === 'ready') {
        expect(
          screen.getByRole('heading', { level: 1, name: vm.data.person.name }),
          name,
        ).toBeTruthy();
        expect(screen.getByTestId('person.header'), name).toBeTruthy();
        // One row for each seat, in the order sent.
        expect(
          screen.getAllByTestId(/^person\.seat-/u).map((row) => row.getAttribute('data-testid')),
          name,
        ).toEqual(vm.data.seats.map((each) => `person.seat-${each.seat.office.slug}`));
      }
    }
    setViewport(...COMPACT);
  }

  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(22);
    drawsEveryFixture(COMPACT, 'light');
  });

  it('renders every fixture in the wide column', () => {
    drawsEveryFixture(EXPANDED, 'dark');
  });

  it('minimal page only', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOfficeholder);
    const header = screen.getByTestId('person.header');
    expect(within(header).getByRole('heading', { name: 'Carol Wynn' })).toBeTruthy();
    expect(within(header).getByText('County Treasurer, Fixture Wren County')).toBeTruthy();
    expect(within(header).getByText('Democratic')).toBeTruthy();
    // No photo is the normal case: the initials stand in the header.
    expect(within(header).getByText('CW')).toBeTruthy();
    expect(within(header).queryByRole('img')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
    ]);
    expect(screen.getAllByTestId(/^person\.seat-/u).map((row) => nameOf(row))).toEqual([
      'County Treasurer. Since 2019',
      'Deputy Treasurer. Until 2018',
    ]);
    // The website is the header's one link, shown as its domain.
    const website = screen.getByTestId('person.header-link');
    expect(website.textContent).toBe('carolwynn.example');
    expect(nameOf(website)).toBe('carolwynn.example, opens in your browser');
    expect(website.getAttribute('href')).toBe('https://carolwynn.example');
    // The back button, the menu, the website and the two seats: nothing else can be pressed.
    expect(controls()).toHaveLength(5);
    expect(nameOf(screen.getByTestId('person.more'))).toBe('More actions');
    for (const name of ['Follow', 'Claim this profile', 'Donate', 'Volunteer', "I'll help"]) {
      expect(screen.queryByRole('button', { name }), name).toBeNull();
      expect(screen.queryByRole('link', { name }), name).toBeNull();
      expect(screen.queryByText(name), name).toBeNull();
    }
    expect(screen.queryByText(/follower/iu)).toBeNull();
    expect(screen.queryByTestId('person.notice-retired')).toBeNull();
    expect(screen.queryByText('Created from public filings')).toBeNull();
  });

  it('personMessage shows Message with profile.message-button', () => {
    setViewport(...COMPACT);
    const { messageHref } = dataOf(fixtures.personMessage);
    expect(messageHref).not.toBeNull();
    draw(fixtures.personMessage);
    const message = screen.getByTestId('profile.message-button');
    expect(screen.getByTestId('person.header').contains(message)).toBe(true);
    expect(message.getAttribute('role')).toBe('link');
    expect(message.getAttribute('href')).toBe(messageHref);
    expect(message.textContent).toBe('Message');
    expect(nameOf(message)).toBe('Message');
    expect(message.querySelector('svg')).toBeNull();
    // The last of the header: after the name, the office held and the website.
    const header = screen.getByTestId('person.header');
    expect(
      [...header.querySelectorAll('[role="button"], [role="link"]')].map((each) =>
        each.getAttribute('data-testid'),
      ),
    ).toEqual(['person.header-link', 'profile.message-button']);
    // The page is otherwise the officeholder's: the one control more is Message.
    expect(controls()).toHaveLength(6);
  });

  it('personOfficeholder and personFromFilings show no Message', () => {
    setViewport(...COMPACT);
    expect(dataOf(fixtures.personOfficeholder).messageHref).toBeNull();
    expect(dataOf(fixtures.personFromFilings).messageHref).toBeNull();
    for (const [name, vm] of Object.entries(FIXTURES)) {
      draw(vm);
      const shown = screen.queryAllByTestId('profile.message-button');
      expect(shown, name).toHaveLength(
        vm.status === 'ready' && vm.data.messageHref !== null ? 1 : 0,
      );
      if (shown.length === 0) {
        expect(screen.queryByRole('link', { name: 'Message' }), name).toBeNull();
        expect(screen.queryByRole('button', { name: 'Message' }), name).toBeNull();
      }
    }
  });

  it('the menu offers Share and Report', () => {
    setViewport(...COMPACT);
    const onShare = vi.fn<() => void>();
    const onReport = vi.fn<() => void>();
    const base = dataOf(fixtures.personOfficeholder);
    draw({
      status: 'ready',
      data: { ...base, menu: { ...base.menu, onShare, onReport } },
      refreshing: false,
      stale: false,
    });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByTestId('person.more'));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map((item) => item.getAttribute('data-testid'))).toEqual([
      'person.menu-share',
      'person.menu-report',
    ]);
    expect(items.map(nameOf)).toEqual(['Share', 'Report']);
    fireEvent.click(screen.getByTestId('person.menu-report'));
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onShare).not.toHaveBeenCalled();
  });

  it("a person's menu has no Block", () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personOfficeholder);
    // Even where a view-model offered one: a person from public records is no account to block.
    draw({
      status: 'ready',
      data: { ...base, menu: { ...base.menu, onBlock: vi.fn<() => void>() } },
      refreshing: false,
      stale: false,
    });
    fireEvent.click(screen.getByTestId('person.more'));
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByTestId('person.menu-block')).toBeNull();
    expect(menu.textContent).not.toMatch(/block/i);
  });

  it('a visitor is offered Share alone', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personOfficeholder);
    draw({
      status: 'ready',
      data: { ...base, menu: { ...base.menu, onReport: null } },
      refreshing: false,
      stale: false,
    });
    fireEvent.click(screen.getByTestId('person.more'));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map(nameOf)).toEqual([
      'Share',
    ]);
  });

  it('the report sheet and the share menu open over the page', () => {
    setViewport(...COMPACT);
    draw(fixtures.personReportSheet);
    expect(screen.getByTestId('safety.report-sheet')).toBeTruthy();
    expect(screen.getByTestId('person.header')).toBeTruthy();
    draw(fixtures.personShareMenu);
    expect(screen.getByTestId('safety.share-menu')).toBeTruthy();
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('safety.report-sheet')).toBeNull();
    expect(screen.queryByTestId('safety.share-menu')).toBeNull();
  });

  it('the posts that tag the person stand under their own heading', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPosts);
    const grid = gridAt(PHONE_GRID);
    // After the offices held, and named for the person: these are not the person's own posts.
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
      'Posts that tag Carol Wynn',
    ]);
    const cells = [...grid.querySelectorAll('[data-cell] [role="link"]')];
    expect(cells).toHaveLength(6);
    for (const cell of cells) {
      expect(cell.getAttribute('href')).toMatch(/^\/p\/[0-9a-f-]+$/);
      expect(cell.getAttribute('data-testid')).toMatch(/^person\.post-grid-/);
    }
    // The page is drawn once: the grid carries it as its first item.
    expect(screen.getAllByTestId('person.header')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('a person no post tags says so', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNoPosts);
    const grid = gridAt(PHONE_GRID);
    expect(screen.getByRole('heading', { name: 'No posts tag this person yet.' })).toBeTruthy();
    expect(grid.querySelectorAll('[data-cell]')).toHaveLength(0);
    expect(screen.getAllByTestId('person.header')).toHaveLength(1);
    expect(screen.getAllByTestId(/^person\.seat-/u)).toHaveLength(2);
  });

  it('the posts never hold the page back', () => {
    setViewport(...COMPACT);
    // Until their first page answers, the page ends where it always did.
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId(POST_GRID)).toBeNull();
    expect(screen.queryByText(/Posts that tag/)).toBeNull();
    expect(screen.queryByText('No posts tag this person yet.')).toBeNull();
  });

  it('party only where the view-model says so', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNoPhoto);
    expect(dataOf(fixtures.personNoPhoto).person.party).toBe('democratic');
    expect(screen.queryByText('Democratic')).toBeNull();
    expect(screen.queryByTestId('person.header-link')).toBeNull();
  });

  it('photo and its credit', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPhotoCredit);
    const header = screen.getByTestId('person.header');
    expect(within(header).getByText('Photo: Fixture Photographer, CC-BY-4.0.')).toBeTruthy();
    draw(fixtures.personOfficeholder);
    expect(screen.queryByText(/^Photo/u)).toBeNull();
  });

  it('created from public filings', () => {
    setViewport(...COMPACT);
    draw(fixtures.personFromFilings);
    expect(
      within(screen.getByTestId('person.header')).getByText('Created from public filings'),
    ).toBeTruthy();
  });

  it('retired', () => {
    setViewport(...COMPACT);
    draw(fixtures.personRetired);
    expect(screen.getByTestId('person.notice-retired').textContent).toContain(
      'This profile is no longer listed.',
    );
    // The seats are still listed, each with the year it ended.
    expect(screen.getAllByTestId(/^person\.seat-/u).map((row) => nameOf(row))).toEqual([
      'County Treasurer. Until 2026',
      'Deputy Treasurer. Until 2018',
    ]);
  });

  it('nothing known', () => {
    setViewport(...COMPACT);
    draw(fixtures.personAllUnknown);
    expect(nameOf(screen.getByTestId('person.seat-county-treasurer-wren'))).toBe(
      'County Treasurer. Start year not known yet',
    );
    expect(screen.queryByText('Democratic')).toBeNull();
    expect(screen.queryByTestId('person.header-link')).toBeNull();

    const data = dataOf(fixtures.personAllUnknown);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, person: { ...data.person, seats: [] }, seats: [] },
    });
    expect(screen.getByText('Offices held are not known yet.')).toBeTruthy();
    expect(screen.queryAllByTestId(/^person\.seat-/u)).toEqual([]);
  });

  it('rows link to offices', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOfficeholder);
    for (const slug of ['county-treasurer-wren', 'deputy-treasurer-wren']) {
      const row = screen.getByTestId(`person.seat-${slug}`);
      expect(row.getAttribute('role') ?? row.tagName.toLowerCase(), slug).toMatch(/^(link|a)$/u);
      expect(screen.getAllByRole('link'), slug).toContain(row);
      expect(row.getAttribute('href'), slug).toBe(`/office/${slug}`);
    }
  });

  it('stale shows the offline line over the page', () => {
    setViewport(...COMPACT);
    draw(fixtures.personStale);
    expect(screen.getByText('No connection. This may be out of date.')).toBeTruthy();
    expect(screen.getByTestId('person.header')).toBeTruthy();
    draw(fixtures.personOfficeholder);
    expect(screen.queryByText('No connection. This may be out of date.')).toBeNull();
  });

  it('not found', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNotFound);
    expect(
      screen.getByRole('heading', { level: 1, name: "We can't find that profile." }),
    ).toBeTruthy();
    const action = screen.getByTestId('person.not-found-action');
    expect(nameOf(action)).toBe('See your offices');
    expect(screen.getAllByRole('link')).toContain(action);
    expect(action.getAttribute('href')).toBe('/');
    // The one button of an empty state is a primary one.
    const brand = document.createElement('span');
    brand.style.color = color.light.brand;
    expect(action.querySelector<HTMLElement>('[style*="min-height"]')?.style.backgroundColor).toBe(
      brand.style.color,
    );
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('error and offline offer another try', () => {
    setViewport(...COMPACT);
    const onRetry = vi.fn();
    draw({ status: 'error', code: 'internal', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: "This didn't load." })).toBeTruthy();
    fireEvent.click(screen.getByTestId('person.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    expect(screen.getByRole('heading', { level: 1, name: 'No connection.' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('person.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('loading draws no words of a person', () => {
    setViewport(...COMPACT);
    draw(fixtures.personLoading);
    const root = screen.getByTestId('person.loading');
    expect(within(root).queryByRole('heading')).toBeNull();
    expect(screen.queryByTestId('person.header')).toBeNull();
    // One busy indicator is announced; the other blocks are out of a screen reader's way.
    expect(within(root).getAllByRole('progressbar')).toHaveLength(1);
  });
});

describe('Funding on the person page', () => {
  // The block's code and words load on demand; loaded first, the page draws it on its first render.
  beforeAll(async () => {
    await loadPersonFunding();
    await loadPersonRecord();
  });

  const SECTION_FIXTURES: Readonly<Record<string, PersonViewModel>> = sections;
  const ENTRY_TITLE = 'Funding';
  const ENTRY_SUBTITLE = 'Committee money as filed, each row with its filing.';

  /** True when `after` stands later on the page than `before`. */
  function follows(before: Element, after: Element): boolean {
    return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  /** The last office the page lists. */
  function lastSeat(): HTMLElement {
    const seat = screen.getAllByTestId(/^person\.seat-/u).at(-1);
    if (seat === undefined) {
      throw new Error('the page lists no office');
    }
    return seat;
  }

  it('renders every fixture', () => {
    expect(Object.keys(SECTION_FIXTURES)).toEqual([
      'personSectionsOff',
      'personFundingInline',
      'personFundingEntry',
      'personFundingDonate',
      'personFundingNotCovered',
      'personSectionsInline',
      'personSectionsEntry',
      'personRecordOnly',
    ]);
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(SECTION_FIXTURES)) {
        draw(vm);
        const root = screen.getByTestId('person.screen');
        for (const leak of ['{{', 'profile:', 'funding:', 'record:', 'errors:', 'money.']) {
          expect(root.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        expect(screen.getByTestId('person.header'), name).toBeTruthy();
        for (const control of controls()) {
          expect(nameOf(control), name).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).not.toBe(
            '',
          );
        }
        // The section and the entry row never stand together.
        const inline = screen.queryAllByTestId('funding.section');
        const entry = screen.queryAllByTestId('person.funding-entry');
        expect(inline.length + entry.length, name).toBeLessThanOrEqual(1);
        const record = screen.queryAllByTestId('record.section');
        const recordEntry = screen.queryAllByTestId('person.record-entry');
        expect(record.length + recordEntry.length, name).toBeLessThanOrEqual(1);
        // Where one of the two is an entry row, so is the other: the page asks for help.
        expect(record.length > 0 && entry.length > 0, name).toBe(false);
        expect(inline.length > 0 && recordEntry.length > 0, name).toBe(false);
      }
    }
    setViewport(...COMPACT);
  });

  it('the section stands inline after the offices held', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingInline);
    const section = screen.getByTestId('funding.section');
    expect(screen.getByTestId('person.screen').contains(section)).toBe(true);
    expect(follows(screen.getByTestId('person.header'), section)).toBe(true);
    expect(follows(lastSeat(), section)).toBe(true);
    // Its heading is one more level 2 heading of the page, after "Offices held".
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
      'Funding',
    ]);
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    // The whole section: its rows, the way to the method and the fixed footer.
    expect(screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u).length).toBeGreaterThan(0);
    expect(screen.getByTestId('funding.method-link')).toBeTruthy();
    expect(screen.getByTestId('funding.footer')).toBeTruthy();
    // A column of text at the page's left, no wider than a column of long-form text.
    setViewport(...EXPANDED);
    draw(sections.personFundingInline);
    expect(screen.getByTestId('funding.section').style.maxWidth).toBe('640px');
    setViewport(...COMPACT);
  });

  it('the entry row stands in for the section where the page asks for help', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingEntry);
    expect(dataOf(sections.personFundingEntry).soliciting).toBe(true);
    const entry = screen.getByTestId('person.funding-entry');
    expect(follows(lastSeat(), entry)).toBe(true);
    expect(within(entry).getByText(ENTRY_TITLE)).toBeTruthy();
    expect(within(entry).getByText(ENTRY_SUBTITLE)).toBeTruthy();
    expect(nameOf(entry)).toBe(`${ENTRY_TITLE}. ${ENTRY_SUBTITLE}`);
    // The row's text holds the words of its name, the title apart from the sentence.
    expect(entry.textContent).toContain(`${ENTRY_TITLE} ${ENTRY_SUBTITLE}`);
    // The sentence is the same for every person and is never cut: it wraps where the row is narrow.
    const sentence = within(entry).getByText(ENTRY_SUBTITLE);
    expect(sentence.style.cssText).not.toContain('line-clamp');
    expect(sentence.style.whiteSpace).not.toBe('nowrap');
    expect(sentence.style.textOverflow).not.toBe('ellipsis');
    expect(sentence.style.fontSize).toBe('13px');
    expect(screen.getAllByRole('link')).toContain(entry);
    expect(entry.getAttribute('href')).toBe('/c/carol-wynn/funding');
    // No section, and no amount anywhere on the page.
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
    expect(screen.getByTestId('person.screen').textContent).not.toMatch(/\$\s?\d/u);
  });

  it("the campaign's own links leave the section inline", () => {
    setViewport(...COMPACT);
    draw(sections.personFundingDonate);
    const data = dataOf(sections.personFundingDonate);
    expect(data.soliciting).toBe(false);
    expect(data.person.donateUrl).not.toBeNull();
    expect(screen.getByTestId('funding.section')).toBeTruthy();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
  });

  it('switched off', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsOff);
    expect(dataOf(sections.personSectionsOff).funding).toBeNull();
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
    // Nothing is kept for it: the page ends with the offices held, as before.
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
    ]);
    // A page whose Funding is on with no section to draw keeps no room for one either.
    const data = dataOf(sections.personFundingInline);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, funding: { href: '/c/carol-wynn/funding', section: null } },
    });
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('an office that is not covered says so and shows no row', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingNotCovered);
    const section = screen.getByTestId('funding.section');
    expect(within(section).getByText('Funding for this office is not covered yet.')).toBeTruthy();
    expect(within(section).getByTestId('funding.footer')).toBeTruthy();
    expect(screen.queryAllByTestId(/^funding\.group-/u)).toEqual([]);
    expect(section.textContent).not.toMatch(/\$\s?\d/u);
  });

  it('entry row is the same for everyone', () => {
    setViewport(...COMPACT);
    draw(sections.personFundingEntry);
    const first = screen.getByTestId('person.funding-entry').outerHTML;
    const data = dataOf(sections.personFundingEntry);
    // Another person, another party, another office, and a page that asks for nothing more.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        person: { ...data.person, name: 'Morgan Sample', party: 'republican', slug: 'carol-wynn' },
        seats: data.seats.slice(0, 1),
      },
    });
    expect(screen.getByTestId('person.funding-entry').outerHTML).toBe(first);
    // Only the address differs between two people.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, funding: { href: '/c/morgan-sample/funding', section: null } },
    });
    expect(
      screen
        .getByTestId('person.funding-entry')
        .outerHTML.replaceAll('/c/morgan-sample/funding', '/c/carol-wynn/funding'),
    ).toBe(first);
  });
});

describe('The Record on the person page', () => {
  // Funding's code and words load on demand; loaded first, the page draws both blocks at once.
  beforeAll(async () => {
    await loadPersonFunding();
    await loadPersonRecord();
  });

  const ENTRY_TITLE = 'Record';
  const ENTRY_SUBTITLE = 'Recorded votes, each with its source.';

  /** True when `after` stands later on the page than `before`. */
  function follows(before: Element, after: Element): boolean {
    return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  /** The last office the page lists. */
  function lastSeat(): HTMLElement {
    const seat = screen.getAllByTestId(/^person\.seat-/u).at(-1);
    if (seat === undefined) {
      throw new Error('the page lists no office');
    }
    return seat;
  }

  it('the Record stands before Funding, both after the offices held', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsInline);
    const record = screen.getByTestId('record.section');
    const funding = screen.getByTestId('funding.section');
    expect(screen.getByTestId('person.screen').contains(record)).toBe(true);
    expect(follows(lastSeat(), record)).toBe(true);
    expect(follows(record, funding)).toBe(true);
    // Each under its own level 2 heading, in that order.
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
      'Record',
      'Funding',
    ]);
    expect(screen.queryByTestId('person.record-entry')).toBeNull();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    // A combined profile starts with both summaries and can open the complete evidence.
    const votes = screen.getByTestId('person.record-details');
    expect(votes.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('record.topic-0-votes')).toBeNull();
    fireEvent.click(votes);
    expect(votes.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('record.method-link')).toBeTruthy();
    expect(screen.getByTestId('record.topic-0-family-0')).toBeTruthy();
    expect(screen.getByTestId('record.topic-0-votes')).toBeTruthy();
    expect(screen.getByTestId('record.footers')).toBeTruthy();
    fireEvent.click(votes);
    expect(screen.queryByTestId('record.topic-0-votes')).toBeNull();
    const money = screen.getByTestId('person.funding-details');
    expect(money.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(money);
    expect(money.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByTestId(/^funding\.group-campaign-row-\d+$/u).length).toBeGreaterThan(0);
    fireEvent.click(money);
    expect(money.getAttribute('aria-expanded')).toBe('false');
    // A column of text at the page's left, no wider than a column of long-form text.
    setViewport(...EXPANDED);
    draw(sections.personSectionsInline);
    expect(screen.getByTestId('record.section').style.maxWidth).toBe('640px');
    setViewport(...COMPACT);
  });

  it('the two entry rows stand in for the sections where the page asks for help', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsEntry);
    expect(dataOf(sections.personSectionsEntry).soliciting).toBe(true);
    const record = screen.getByTestId('person.record-entry');
    const funding = screen.getByTestId('person.funding-entry');
    expect(follows(lastSeat(), record)).toBe(true);
    expect(follows(record, funding)).toBe(true);
    // The Record's row, with its fixed words, leads to the Record's own screen.
    expect(within(record).getByText(ENTRY_TITLE)).toBeTruthy();
    expect(within(record).getByText(ENTRY_SUBTITLE)).toBeTruthy();
    expect(nameOf(record)).toBe(`${ENTRY_TITLE}. ${ENTRY_SUBTITLE}`);
    expect(screen.getAllByRole('link')).toContain(record);
    expect(record.getAttribute('href')).toBe('/c/carol-wynn/record');
    expect(within(funding).getByText('Funding')).toBeTruthy();
    expect(funding.getAttribute('href')).toBe('/c/carol-wynn/funding');
    // Neither section, no count of votes and no amount anywhere on the page.
    expect(screen.queryByTestId('record.section')).toBeNull();
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryAllByTestId(/^record\./u)).toEqual([]);
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
    const page = screen.getByTestId('person.screen').textContent;
    expect(page).not.toMatch(/\$\s?\d/u);
    expect(page).not.toMatch(/\d+ (of \d+ )?(votes?|measures)/u);
  });

  it('the Record alone where Funding is off', () => {
    setViewport(...COMPACT);
    draw(sections.personRecordOnly);
    expect(dataOf(sections.personRecordOnly).funding).toBeNull();
    expect(screen.getByTestId('record.section')).toBeTruthy();
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryByTestId('person.funding-entry')).toBeNull();
    expect(screen.queryAllByTestId(/^funding\./u)).toEqual([]);
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
      'Record',
    ]);
  });

  it('switched off', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsOff);
    expect(dataOf(sections.personSectionsOff).record).toBeNull();
    expect(screen.queryByTestId('record.section')).toBeNull();
    expect(screen.queryByTestId('person.record-entry')).toBeNull();
    expect(screen.queryAllByTestId(/^record\./u)).toEqual([]);
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
    ]);
    // A page whose Record is on with no section to draw keeps no room for one either.
    const data = dataOf(sections.personRecordOnly);
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, record: { href: '/c/carol-wynn/record', section: null } },
    });
    expect(screen.queryAllByTestId(/^record\./u)).toEqual([]);
    expect(screen.queryByTestId('person.record-entry')).toBeNull();
  });

  it('the record block carries no data-nosnippet on the web', () => {
    setViewport(...COMPACT);
    // The Record is part of what a search engine may quote of the page (D-949): no part of the
    // page marks it, or anything round it, as text to leave out.
    for (const vm of [sections.personSectionsInline, sections.personRecordOnly]) {
      draw(vm);
      const page = screen.getByTestId('person.screen');
      expect(page.querySelectorAll('[data-nosnippet]')).toHaveLength(0);
      expect(screen.getByTestId('record.section').closest('[data-nosnippet]')).toBeNull();
    }
    draw(sections.personSectionsEntry);
    expect(screen.getByTestId('person.record-entry').closest('[data-nosnippet]')).toBeNull();
  });

  it('the entry row is the same for everyone', () => {
    setViewport(...COMPACT);
    draw(sections.personSectionsEntry);
    const first = screen.getByTestId('person.record-entry').outerHTML;
    const data = dataOf(sections.personSectionsEntry);
    // Another person, another party, another office: the row reads the same.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: {
        ...data,
        person: {
          ...data.person,
          name: 'Morgan Sample',
          party: 'republican',
          record: { coverage: 'covered', countedVotes: 2, topicsWithCounts: 0 },
        },
        seats: data.seats.slice(0, 1),
      },
    });
    expect(screen.getByTestId('person.record-entry').outerHTML).toBe(first);
    // Only the address differs between two people.
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, record: { href: '/c/morgan-sample/record', section: null } },
    });
    expect(
      screen
        .getByTestId('person.record-entry')
        .outerHTML.replaceAll('/c/morgan-sample/record', '/c/carol-wynn/record'),
    ).toBe(first);
  });
});
