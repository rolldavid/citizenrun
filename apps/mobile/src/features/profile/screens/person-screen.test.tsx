import { personPageMeta } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, useImperativeHandle, useState } from 'react';
import type { JSX, ReactElement, ReactNode, Ref } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { personSectionFixtures as sections } from '@/features/funding/fixtures';
import { loadPersonFunding } from '@/features/profile/components/funding-parts';
import { PersonDocumentTitle } from '@/features/profile/components/person-document-title';
import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import { loadPersonRecord } from '@/features/profile/components/record-parts';
import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type {
  PersonClaim,
  PersonReadyData,
  PersonViewModel,
} from '@/features/profile/view-models/person.types';
import { getI18n } from '@/lib/i18n';
import { headFake } from '@/test/platform/head';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { personDepthOf } from '@/lib/view-models/depth';
import { motion } from '@/ui/motion';
import { color, space } from '@/ui/tokens';

import { PersonScreen, PersonScreenView } from './person-screen';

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

// The route's screen asks its hook for the person: the hook answers what a case hands it.
const hook = vi.hoisted(() => {
  const state: { vm: unknown } = { vm: null };
  return state;
});

vi.mock('@/features/profile/view-models/use-person-view-model', () => ({
  usePersonViewModel: (): unknown => hook.vm,
}));

const FIXTURES: Readonly<Record<string, PersonViewModel>> = fixtures;
const COMPACT = [390, 844] as const;
/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on the page has a name a screen reader says. */
function expectNamedControls(fixture: string): void {
  for (const role of CONTROL_ROLES) {
    expect(
      screen.queryAllByRole(role, { name: /\S/u }),
      `${fixture}: a ${role} with no name`,
    ).toHaveLength(screen.queryAllByRole(role).length);
  }
}
const MEDIUM = [820, 1180] as const;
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
      if (theme === 'light') {
        expectNamedControls(name);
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

  it('renders every fixture with named controls', { timeout: 60_000 }, () => {
    expect(Object.keys(FIXTURES)).toHaveLength(52);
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
      'Facts',
      'Offices held',
    ]);
    expect(screen.getAllByTestId(/^person\.seat-/u).map((row) => nameOf(row))).toEqual([
      'County Treasurer · since 2019',
      'Deputy Treasurer. Until 2018',
    ]);
    // The website is the header's one link, shown as its domain.
    const website = screen.getByTestId('person.website');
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
    // The followers are one sentence of plain text: nothing opens from it.
    expect(within(header).getByText('0 followers')).toBeTruthy();
    expect(screen.queryByTestId('person.timeline')).toBeNull();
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
    ).toEqual(['person.website', 'profile.message-button']);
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
      'Facts',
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

  it('the party of a holder is a word in a tag beside the name', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNoPhoto);
    expect(dataOf(fixtures.personNoPhoto).person.party).toBe('democratic');
    const header = screen.getByTestId('person.header');
    const tags = within(header).getByTestId('person.party-tags');
    expect(tags.textContent.trim()).toBe('Democratic');
    // Nothing says where it was read, so the tag is no target and opens nothing.
    expect(tags.getAttribute('role')).toBeNull();
    expect(pressableIds(header)).not.toContain('person.party-tags');
    expect(screen.queryByTestId('person.header-link')).toBeNull();
  });

  it('the party tag opens the proof sheet', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(fixtures.personPartyKnown);
    const header = screen.getByTestId('person.header');
    const tags = within(header).getByTestId('person.party-tags');
    expect(tags.getAttribute('role')).toBe('button');
    expect(nameOf(tags)).toBe('Party: Democratic');
    expect(tags.textContent.trim()).toBe('Democratic');
    // The sheet waits for the press.
    expect(screen.queryByTestId('common.field-proof-sheet')).toBeNull();
    tags.focus();
    fireEvent.click(tags);
    const sheet = screen.getByTestId('common.field-proof-sheet');
    expect(within(sheet).getByText('Party')).toBeTruthy();
    expect(within(sheet).getByRole('heading', { name: 'Democratic' })).toBeTruthy();
    const source = within(sheet).getByRole('link', { name: /wrencounty\.example/u });
    expect(source.getAttribute('href')).toBe('https://wrencounty.example/officials/roster');
    expect(sheet.textContent).toContain('Carol Wynn (Democratic), County Treasurer.');
    expect(sheet.textContent).toContain('Checked Nov 9, 2026');
    expect(sheet.textContent).toContain('High confidence');
    // The page has one sheet, whatever opened it.
    expect(screen.getAllByTestId('common.field-proof-sheet')).toHaveLength(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(screen.queryByTestId('common.field-proof-sheet')).toBeNull();
    // Closed, focus is back on the tag that opened it.
    expect(document.activeElement).toBe(tags);
    vi.useRealTimers();
  });

  it('sources that differ: every party is a tag, one line says so, and the sheet names both', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(fixtures.personPartyConflict);
    const header = screen.getByTestId('person.header');
    const tags = within(header).getByTestId('person.party-tags');
    expect(tags.textContent.trim()).toBe('Democratic Independent');
    // The target is called by the words drawn on it, in their order, and by no word between them.
    expect(nameOf(tags)).toBe('Party: Democratic, Independent');
    expect(nameOf(tags).replaceAll(/[^\w ]/gu, '')).toContain(tags.textContent.trim());
    const note = within(header).getByTestId('person.party-note');
    expect(note.textContent).toBe('Sources differ on party.');
    // A plain line: no notice says it, and neither tag is the dashed "not known yet".
    expect(note.closest('[role="status"], [role="alert"]')).toBeNull();
    expect(header.textContent).not.toMatch(/not known yet/iu);
    fireEvent.click(tags);
    const sheet = screen.getByTestId('common.field-proof-sheet');
    expect(sheet.textContent).toContain(
      'These sources disagree. We show both until one is corrected.',
    );
    expect(within(sheet).getAllByRole('link')).toHaveLength(2);
    expect(within(sheet).getByTestId('common.field-proof-sheet-source-1').textContent).toContain(
      'Democratic',
    );
    expect(within(sheet).getByTestId('common.field-proof-sheet-source-2').textContent).toContain(
      'Independent',
    );
    vi.useRealTimers();
  });

  it('a party word is never a color: every party tag is the same neutral pill', () => {
    setViewport(...COMPACT);
    const grounds = new Set<string>();
    for (const vm of [
      fixtures.personPartyKnown,
      fixtures.personPresident,
      fixtures.personNonpartisanJudge,
      fixtures.personFusion,
    ]) {
      draw(vm);
      const tags = screen.getByTestId('person.party-tags');
      const pill = [...tags.querySelectorAll<HTMLElement>('*')].find(
        (each) => each.style.backgroundColor !== '',
      );
      grounds.add(pill?.style.backgroundColor ?? 'none');
    }
    expect([...grounds]).toHaveLength(1);
    expect([...grounds][0]).not.toBe('none');
    draw(fixtures.personNonpartisanJudge);
    expect(screen.getByTestId('person.party-tags').textContent.trim()).toBe('Nonpartisan');
    draw(fixtures.personFusion);
    expect(screen.getByTestId('person.party-tags').textContent.trim()).toBe(
      'Democratic, working families',
    );
  });

  it('a long party tag stands under the words on a phone and beside the name on a wide screen', () => {
    setViewport(...COMPACT);
    draw(fixtures.personFusion);
    const follows = (before: Element, after: Element): boolean =>
      (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // On a phone the tag has the card's whole measure, under the followers.
    expect(
      follows(screen.getByTestId('person.header-stats'), screen.getByTestId('person.party-tags')),
    ).toBe(true);
    setViewport(...EXPANDED);
    draw(fixtures.personFusion);
    expect(
      follows(screen.getByTestId('person.party-tags'), screen.getByTestId('person.header-stats')),
    ).toBe(true);
    // A short word stays beside the name on a phone too.
    setViewport(...COMPACT);
    draw(fixtures.personPartyKnown);
    expect(
      follows(screen.getByTestId('person.party-tags'), screen.getByTestId('person.header-stats')),
    ).toBe(true);
  });

  it('the facts group: tiles two to a row, each one tap from its footing', () => {
    setViewport(...COMPACT);
    vi.useFakeTimers();
    draw(fixtures.personTermEnds);
    const facts = screen.getByTestId('person.facts');
    expect(within(facts).getByRole('heading', { level: 2, name: 'Facts' })).toBeTruthy();
    // After the header and before the offices held.
    const position = (other: Element): number => facts.compareDocumentPosition(other);
    expect(
      position(screen.getByTestId('person.header')) & Node.DOCUMENT_POSITION_PRECEDING,
    ).not.toBe(0);
    expect(
      position(screen.getByTestId('person.seat-county-treasurer-wren')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(nameOf(screen.getByTestId('person.facts-party'))).toBe('Party: Democratic');
    expect(screen.getByTestId('person.facts-since').textContent).toContain('2019');
    expect(screen.getByTestId('person.facts-termEnds').textContent).toContain('Jan 4, 2027');
    const next = screen.getByTestId('person.facts-nextElection');
    expect(nameOf(next)).toBe('Next election for this seat: Apr 6, 2027');
    // A tile with a footing is a button; one without is plain.
    expect(next.getAttribute('role')).toBe('button');
    expect(screen.getByTestId('person.facts-party').getAttribute('role')).toBe('button');
    expect(screen.getByTestId('person.facts-since').getAttribute('role')).toBeNull();
    expect(screen.getByTestId('person.facts-termEnds').getAttribute('role')).toBeNull();
    fireEvent.click(next);
    const sheet = screen.getByTestId('common.field-proof-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Apr 6, 2027' })).toBeTruthy();
    expect(sheet.textContent).toContain('The general election is April 6, 2027.');
    expect(
      within(sheet)
        .getByRole('link', { name: /wrencounty\.example/u })
        .getAttribute('href'),
    ).toBe('https://wrencounty.example/elections/calendar');
    // Another tile takes the same sheet over.
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    fireEvent.click(screen.getByTestId('person.facts-party'));
    expect(
      within(screen.getByTestId('common.field-proof-sheet')).getByRole('heading', {
        name: 'Democratic',
      }),
    ).toBeTruthy();
    expect(screen.getAllByTestId('common.field-proof-sheet')).toHaveLength(1);
    vi.useRealTimers();
  });

  it('what no source gives is the dashed tag in its tile, and a seat row says its term', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOfficeholder);
    expect(screen.getByTestId('person.facts-termEnds').textContent).toMatch(/not known yet/iu);
    expect(screen.getByTestId('person.facts-nextElection').textContent).toMatch(/not known yet/iu);
    draw(fixtures.personTermEnds);
    expect(screen.getAllByTestId(/^person\.seat-/u).map((row) => nameOf(row))).toEqual([
      'County Treasurer · since 2019, term ends Jan 4, 2027',
      'Deputy Treasurer. Until 2018',
    ]);
    const row = screen.getByTestId('person.seat-county-treasurer-wren');
    expect(within(row).getByText('County Treasurer')).toBeTruthy();
    const term = within(row).getByText('Since 2019 · term ends Jan 4, 2027');
    // The term wraps on a phone: nothing cuts it at one line.
    expect(term.style.whiteSpace).not.toBe('nowrap');
    expect(term.style.textOverflow).toBe('');
  });

  it('no seat and no race: no facts and no party tag', () => {
    setViewport(...COMPACT);
    draw(fixtures.personNoCurrentSeat);
    expect(dataOf(fixtures.personNoCurrentSeat).person.party).toBe('democratic');
    expect(screen.queryByTestId('person.facts')).toBeNull();
    expect(screen.queryByTestId('person.party-tags')).toBeNull();
    expect(screen.queryByText('Democratic')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Offices held',
    ]);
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
    expect(screen.queryByTestId('person.header-link')).toBeNull();
    // The start is said once, by the seat's row: no tile repeats it.
    expect(screen.queryByTestId('person.facts-since')).toBeNull();

    const data = dataOf(fixtures.personAllUnknown);
    // With no party in any label and no reading of the ballot, no party is drawn or guessed.
    const noParty = { ...data.person.partyLabel, kind: 'unknown' as const, key: null };
    const person = {
      ...data.person,
      partyLabel: noParty,
      seats: data.person.seats.map((each) => ({ ...each, partyLabel: noParty })),
    };
    draw({
      status: 'ready',
      refreshing: false,
      stale: false,
      data: { ...data, person, depth: personDepthOf(person) },
    });
    expect(screen.queryByText('Democratic')).toBeNull();
    expect(screen.queryByTestId('person.party-tags')).toBeNull();
    expect(screen.queryByTestId('person.facts-party')).toBeNull();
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

  it('the district card stands clear of the last office held', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personSeatMap);
      const card = screen.getByTestId('person.mini-map');
      const rows = screen.getAllByTestId(/^person\.seat-/u);
      const last = rows[rows.length - 1];
      if (last === undefined) throw new Error('the fixture holds no office');
      expect(last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      // jsdom lays nothing out: the room is read on the view that holds the card under the rows.
      let holder: HTMLElement = card;
      while (holder.parentElement !== null && !holder.parentElement.contains(last)) {
        holder = holder.parentElement;
      }
      expect(holder).not.toBe(card);
      expect(window.getComputedStyle(holder).paddingTop).toBe(`${String(space.x2)}px`);
    }
    setViewport(...COMPACT);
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
      'Facts',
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
      'Facts',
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
      'Facts',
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
      'Facts',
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
      'Facts',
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

/** A ready state with some of its data replaced. */
function withData(
  vm: PersonViewModel,
  over: Partial<PersonReadyData>,
): Extract<PersonViewModel, { status: 'ready' }> {
  return { status: 'ready', data: { ...dataOf(vm), ...over }, refreshing: false, stale: false };
}

/** The claim control of a fixture that draws one. */
function claimOf(vm: PersonViewModel): PersonClaim {
  const { claim } = dataOf(vm);
  if (claim === null) {
    throw new Error('the fixture has a claim control');
  }
  return claim;
}

/** The ids of what can be pressed inside an element, in the order drawn. */
function pressableIds(root: Element): (string | null)[] {
  return [...root.querySelectorAll('[role="button"][data-testid], [role="link"][data-testid]')].map(
    (each) => each.getAttribute('data-testid'),
  );
}

/** The words that describe a field: its helper line or its error line. */
function describedBy(field: Element): string {
  return (field.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function type(testID: string, value: string): void {
  fireEvent.change(screen.getByTestId(testID), { target: { value } });
}

const NONE_OF_THE_TOOLS = [
  'person.claim',
  'person.help-button',
  'person.donate',
  'person.volunteer',
] as const;

const MISMATCH = "Use an email address at your campaign website's domain.";
const LINK_INVALID = 'Use a full link that starts with https:// and names a website.';

/**
 * The page with a claim dialog that opens and closes as the view-model's does: the fixture's
 * state, with the dialog's stage held here.
 */
function ClaimPage({
  vm,
  onClaim,
}: {
  vm: PersonViewModel;
  onClaim: PersonClaim['onClaim'];
}): JSX.Element {
  const claim = claimOf(vm);
  const [dialog, setDialog] = useState(claim.dialog);
  return (
    <PersonScreenView
      vm={withData(vm, {
        claim: {
          ...claim,
          dialog,
          onOpen: () => {
            setDialog('form');
          },
          onClose: () => {
            setDialog('closed');
          },
          onClaim,
        },
      })}
    />
  );
}

describe('The candidate profile', () => {
  it('unclaimed: the note, Follow and Claim only', () => {
    setViewport(...COMPACT);
    draw(fixtures.personUnclaimed);
    const header = screen.getByTestId('person.header');
    const note = screen.getByTestId('person.unclaimed-note');
    expect(note.textContent).toBe('Created from public filings');
    expect(header.contains(note)).toBe(true);
    // A plain line under the name: no notice and no tag says it.
    expect(note.closest('[role="status"], [role="alert"]')).toBeNull();
    expect(nameOf(screen.getByTestId('person.follow'))).toBe('Follow Carol Wynn');
    expect(screen.getByTestId('person.claim').textContent).toBe('Claim this profile');
    expect(pressableIds(header)).toEqual(['person.follow', 'person.claim']);
    for (const id of ['person.donate', 'person.volunteer', 'person.help-button']) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    // The status of the filing stands beside the name; the page says nothing of being verified.
    expect(screen.getByTestId('person.badge').textContent).toBe('Filed');
    expect(document.body.textContent).not.toMatch(/verified/iu);
    // The dialog waits for the press.
    expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
  });

  it('unclaimed: the note is drawn once while the grid of posts is laid out', () => {
    setViewport(...COMPACT);
    const note = 'person.unclaimed-note';
    // A browser tells the grid and the box round it their sizes one after the other, in either
    // order, and the page may be drawn between the two.
    const order = [
      ['the grid', 'the box'],
      ['the box', 'the grid'],
    ] as const;
    for (const posts of [
      dataOf(fixtures.personNoPosts).posts,
      dataOf(fixtures.personPosts).posts,
    ]) {
      for (const told of order) {
        draw(withData(fixtures.personUnclaimed, { posts }));
        // Before either is laid out the page stands over the grid.
        expect(screen.getAllByTestId(note)).toHaveLength(1);
        const grid = screen.getAllByTestId(POST_GRID).find(readsLayout);
        const box = grid?.parentElement;
        if (grid === undefined || box === null || box === undefined || !readsLayout(box)) {
          throw new Error('the grid and the box round it read their layouts');
        }
        for (const each of told) {
          act(() => {
            tell(each === 'the grid' ? grid : box, PHONE_GRID);
          });
          expect(screen.queryAllByTestId(note).length, told.join(', then ')).toBeLessThanOrEqual(1);
        }
        // Once both are laid out the grid carries the page, header and note, as its first item.
        const list = screen.getByTestId(`${POST_GRID}-list`);
        expect(screen.getAllByTestId(note)).toHaveLength(1);
        expect(list.contains(screen.getByTestId(note))).toBe(true);
        expect(screen.getAllByTestId('person.header')).toHaveLength(1);
      }
    }
  });

  it('claimed: the tools with their domains', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimed);
    const header = screen.getByTestId('person.header');
    expect(screen.getByTestId('person.badge').textContent).toBe('Qualified');
    expect(screen.getByTestId('person.help-button').textContent).toBe("I'll help");
    expect(screen.getByTestId('person.donate').textContent).toBe('Donate');
    expect(screen.getByTestId('person.volunteer').textContent).toBe('Volunteer');
    expect(screen.getByTestId('person.donate-domain').textContent).toBe('example.test');
    expect(screen.getByTestId('person.volunteer-domain').textContent).toBe('example.test');
    expect(screen.getByTestId('profile.message-button').getAttribute('href')).toBe(
      dataOf(fixtures.personClaimed).messageHref,
    );
    const website = screen.getByTestId('person.website');
    expect(website.textContent).toBe('example.test');
    expect(website.getAttribute('href')).toBe('https://example.test/okafor');
    // The website, then the actions in their order.
    expect(pressableIds(header)).toEqual([
      'person.website',
      'person.follow',
      'person.help-button',
      'person.donate',
      'person.volunteer',
      'profile.message-button',
    ]);
    expect(screen.queryByTestId('person.claim')).toBeNull();
    expect(screen.queryByTestId('person.unclaimed-note')).toBeNull();
    expect(screen.queryByText('Created from public filings')).toBeNull();
    // The owner's handle, bio and follower count stand in the header.
    expect(within(header).getByText('@test_dana')).toBeTruthy();
    expect(within(header).getByText('Fixture bio for a claimed candidate.')).toBeTruthy();
    expect(within(header).getByText('31 followers')).toBeTruthy();
    // On a claimed profile the posts are the person's own.
    draw(withData(fixtures.personClaimed, { posts: dataOf(fixtures.personNoPosts).posts }));
    gridAt(PHONE_GRID);
    expect(screen.getByRole('heading', { level: 2, name: 'Posts' })).toBeTruthy();
    expect(screen.queryByText(/Posts that tag/u)).toBeNull();
  });

  it("Donate and Volunteer are plain links to the campaign's own pages", () => {
    setViewport(...COMPACT);
    const donate = vi.fn<() => void>();
    const volunteer = vi.fn<() => void>();
    const website = vi.fn<() => void>();
    const onToggle = vi.fn<() => void>();
    const base = dataOf(fixtures.personClaimed);
    draw(
      withData(fixtures.personClaimed, {
        links: { website, donate, volunteer },
        help: base.help === null ? null : { ...base.help, onToggle },
      }),
    );
    // Each is an anchor to the page as the campaign sent it, opened outside the app in a new tab.
    const donateLink = screen.getByTestId('person.donate');
    const volunteerLink = screen.getByTestId('person.volunteer');
    expect(donateLink.tagName).toBe('A');
    expect(donateLink.getAttribute('role')).toBe('link');
    expect(donateLink.getAttribute('href')).toBe(base.person.donateUrl);
    expect(donateLink.getAttribute('href')).toBe('https://example.test/okafor/donate');
    expect(volunteerLink.getAttribute('href')).toBe('https://example.test/okafor/volunteer');
    for (const link of [donateLink, volunteerLink]) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
    }
    expect(nameOf(donateLink)).toBe('Donate, opens in your browser');
    expect(nameOf(volunteerLink)).toBe('Volunteer, opens in your browser');
    // The link is the whole of it: a press sends nothing through the app.
    fireEvent.click(donateLink);
    fireEvent.click(volunteerLink);
    expect(donate).not.toHaveBeenCalled();
    expect(volunteer).not.toHaveBeenCalled();
    expect(website).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('Donate and Volunteer are drawn only where the view-model offers them', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personClaimed);
    draw(withData(fixtures.personClaimed, { links: { ...base.links, donate: null } }));
    expect(screen.queryByTestId('person.donate')).toBeNull();
    expect(screen.queryByTestId('person.donate-domain')).toBeNull();
    expect(screen.getByTestId('person.volunteer')).toBeTruthy();
  });

  it('no Donate or Volunteer for an address that is no link', () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personClaimed);
    draw(
      withData(fixtures.personClaimed, {
        person: { ...base.person, donateUrl: 'http://example.test/give' },
      }),
    );
    expect(screen.queryByTestId('person.donate')).toBeNull();
    expect(screen.getByTestId('person.volunteer')).toBeTruthy();
  });

  it("I'll help calls the view-model and waits while the offer is sent", () => {
    setViewport(...COMPACT);
    const onToggle = vi.fn<() => void>();
    draw(
      withData(fixtures.personClaimed, {
        help: { offered: false, sending: false, errorCode: null, onToggle },
      }),
    );
    fireEvent.click(screen.getByTestId('person.help-button'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    draw(
      withData(fixtures.personClaimed, {
        help: { offered: false, sending: true, errorCode: null, onToggle },
      }),
    );
    const busy = screen.getByTestId('person.help-button');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('offered: the done state', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimedOffered);
    const help = screen.getByTestId('person.help-button');
    expect(help.textContent).toBe('You offered to help');
    // The check stands before the words.
    expect(help.querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('person.follow').textContent).toBe('Following');
    draw(fixtures.personClaimed);
    expect(screen.getByTestId('person.help-button').querySelector('svg')).toBeNull();
  });

  it('tools off: no candidate tools', () => {
    setViewport(...COMPACT);
    draw(fixtures.personToolsOff);
    expect(screen.getByTestId('person.follow')).toBeTruthy();
    expect(screen.getByTestId('profile.message-button')).toBeTruthy();
    for (const id of NONE_OF_THE_TOOLS) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    expect(screen.queryByTestId('person.donate-domain')).toBeNull();
    expect(screen.queryByTestId('person.volunteer-domain')).toBeNull();
  });

  it('owner: edit controls only', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwn);
    const edit = screen.getByTestId('person.edit-profile');
    expect(edit.textContent).toBe('Edit profile');
    expect(edit.getAttribute('href')).toBe('/settings/profile');
    expect(screen.getByTestId('person.edit-links').textContent).toBe('Edit links');
    expect(screen.getByTestId('person.change-photo').textContent).toBe('Change photo');
    expect(pressableIds(screen.getByTestId('person.header'))).toEqual([
      'person.website',
      'person.edit-profile',
      'person.edit-links',
      'person.change-photo',
    ]);
    for (const id of [
      'person.follow',
      'person.help-button',
      'person.donate',
      'person.volunteer',
      'person.claim',
      'profile.message-button',
    ]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
    // Where the state's tools are off the owner keeps the way into their profile alone.
    const base = dataOf(fixtures.personOwn);
    draw(
      withData(fixtures.personOwn, {
        person: { ...base.person, tools: { claims: false, links: false, help: false } },
      }),
    );
    expect(screen.getByTestId('person.edit-profile')).toBeTruthy();
    expect(screen.queryByTestId('person.edit-links')).toBeNull();
    expect(screen.queryByTestId('person.change-photo')).toBeNull();
  });

  it('owner: pending photo line', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwnPhotoPending);
    expect(
      within(screen.getByTestId('person.header')).getByText('Your new photo is being checked.'),
    ).toBeTruthy();
    draw(fixtures.personOwn);
    expect(screen.queryByText('Your new photo is being checked.')).toBeNull();
  });

  it('owner: uploading progress', () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwnPhotoUploading);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-label')).toBe('Uploading your photo');
    expect(bar.getAttribute('aria-valuemax')).toBe('1000000');
    expect(bar.getAttribute('aria-valuenow')).toBe('420000');
    expect(screen.getByTestId('person.photo-progress').textContent).toBe('Uploading your photo');
    expect(screen.getByTestId('person.change-photo').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByTestId('person.photo-notice')).toBeNull();
    draw(fixtures.personOwn);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('owner: failed notice with Try again', () => {
    setViewport(...COMPACT);
    const onChoosePhoto = vi.fn<() => void>();
    const { owner } = dataOf(fixtures.personOwnPhotoFailed);
    if (owner === null) {
      throw new Error('the fixture is the owner view');
    }
    draw(withData(fixtures.personOwnPhotoFailed, { owner: { ...owner, onChoosePhoto } }));
    const notice = screen.getByTestId('person.photo-notice');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain("The upload didn't finish.");
    const again = screen.getByTestId('person.photo-retry');
    expect(again.textContent).toBe('Try again');
    fireEvent.click(again);
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);
    // Photo access is turned on in the phone's settings: another try would fail the same way.
    draw(
      withData(fixtures.personOwnPhotoFailed, {
        owner: { ...owner, photoUpload: { status: 'failed', failure: 'photos_blocked' } },
      }),
    );
    expect(screen.getByTestId('person.photo-notice').textContent).toContain(
      'Photo access is off for this app.',
    );
    expect(screen.queryByTestId('person.photo-retry')).toBeNull();
  });

  it('claim: the dialog confirms before sending', async () => {
    setViewport(...COMPACT);
    const onClaim = vi.fn<PersonClaim['onClaim']>();
    cleanup();
    renderWithProviders(<ClaimPage vm={fixtures.personUnclaimed} onClaim={onClaim} />);
    expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('person.claim'));
    const dialog = screen.getByTestId('person.claim-dialog');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Is this you?' })).toBeTruthy();
    expect(dialog.textContent).toContain(
      "To confirm it's you, give your campaign's official website and an email address at that website's domain.",
    );
    const website = screen.getByTestId('person.claim-website');
    const email = screen.getByTestId('person.claim-email');
    expect(nameOf(website)).toBe('Campaign website');
    expect(nameOf(email)).toBe('Email address at that website');
    expect(describedBy(email)).toContain("The part after @ must be the website's domain.");
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((each) => each.textContent),
    ).toEqual(['Cancel', 'This is me']);
    // Cancel sends nothing.
    type('person.claim-email', 'someone@elsewhere.example.test');
    fireEvent.click(screen.getByTestId('person.claim-cancel'));
    expect(onClaim).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    });
    // What was typed is gone when the dialog opens again.
    fireEvent.click(screen.getByTestId('person.claim'));
    expect(screen.getByTestId('person.claim-email')).toHaveProperty('value', '');
    type('person.claim-website', 'https://campaign.example.test');
    type('person.claim-email', 'press@campaign.example.test');
    fireEvent.click(screen.getByTestId('person.claim-confirm'));
    expect(onClaim).toHaveBeenCalledTimes(1);
    expect(onClaim).toHaveBeenCalledWith({
      website: 'https://campaign.example.test',
      senderEmail: 'press@campaign.example.test',
    });
  });

  it("claim: Activity's request opens the dialog", () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimForm);
    expect(screen.getByTestId('person.claim-dialog')).toBeTruthy();
    expect(screen.getByTestId('person.claim-website')).toHaveProperty(
      'value',
      'https://fixture-campaign.example.test',
    );
    expect(screen.getByTestId('person.claim-email')).toHaveProperty('value', '');
    expect(screen.queryByTestId('person.claim-error')).toBeNull();
  });

  it('claim: a field error stays on its field', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimMismatch);
    expect(describedBy(screen.getByTestId('person.claim-email'))).toContain(MISMATCH);
    expect(describedBy(screen.getByTestId('person.claim-website'))).not.toContain(MISMATCH);
    // Said once, on the field: the dialog draws no notice for it.
    expect(screen.queryByTestId('person.claim-error')).toBeNull();
    expect(screen.getAllByText(MISMATCH)).toHaveLength(1);
    draw(
      withData(fixtures.personClaimMismatch, {
        claim: {
          ...claimOf(fixtures.personClaimMismatch),
          errorCode: 'link_invalid',
          fieldError: 'website',
        },
      }),
    );
    expect(describedBy(screen.getByTestId('person.claim-website'))).toContain(LINK_INVALID);
    expect(describedBy(screen.getByTestId('person.claim-email'))).not.toContain(LINK_INVALID);
  });

  it('claim: the sent stage gives the code and the address', async () => {
    setViewport(...COMPACT);
    cleanup();
    renderWithProviders(
      <ClaimPage vm={fixtures.personClaimSent} onClaim={vi.fn<PersonClaim['onClaim']>()} />,
    );
    const dialog = screen.getByTestId('person.claim-dialog');
    expect(within(dialog).getByRole('heading', { name: 'Send us one email' })).toBeTruthy();
    expect(dialog.textContent).toContain(
      'Send an email from press@fixture-campaign.example.test to claims@example.test with this code in the subject.',
    );
    expect(screen.getByTestId('person.claim-code').textContent).toBe('Code: K7QM-2XRP');
    // The form is gone: one action is left.
    expect(screen.queryByTestId('person.claim-website')).toBeNull();
    expect(screen.queryByTestId('person.claim-confirm')).toBeNull();
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((each) => each.textContent),
    ).toEqual(['Done']);
    fireEvent.click(screen.getByTestId('person.claim-done'));
    await waitFor(() => {
      expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    });
    // The page behind says the same, for a later visit.
    expect(screen.getByTestId('person.claim-notice').textContent).toContain('K7QM-2XRP');
  });

  it('claim: sending and error states hold the dialog open', () => {
    setViewport(...COMPACT);
    const onClaim = vi.fn<PersonClaim['onClaim']>();
    const onClose = vi.fn<() => void>();
    draw(
      withData(fixtures.personClaimSending, {
        claim: { ...claimOf(fixtures.personClaimSending), onClaim, onClose },
      }),
    );
    const confirm = screen.getByTestId('person.claim-confirm');
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    expect(confirm.textContent).toBe('This is me');
    expect(document.body.textContent).not.toMatch(/Sending/iu);
    fireEvent.click(confirm);
    expect(onClaim).not.toHaveBeenCalled();
    // Nothing closes it until the answer arrives: no scrim to press, and Cancel waits.
    expect(screen.queryByTestId('person.claim-dialog-scrim')).toBeNull();
    fireEvent.click(screen.getByTestId('person.claim-cancel'));
    expect(onClose).not.toHaveBeenCalled();

    draw(fixtures.personClaimError);
    expect(screen.getByTestId('person.claim-dialog')).toBeTruthy();
    const refusal = screen.getByTestId('person.claim-error');
    expect(refusal.getAttribute('role')).toBe('alert');
    expect(refusal.textContent).toContain('New accounts can do this after their first 24 hours.');
    expect(screen.getByTestId('person.claim-dialog-scrim')).toBeTruthy();
  });

  it('claim: pending and rejected notices without the button', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimPending);
    const pending = screen.getByTestId('person.claim-notice');
    expect(pending.getAttribute('role')).toBe('status');
    expect(pending.textContent).toContain(
      "Your claim is being reviewed. If you haven't yet, send an email from press@fixture-campaign.example.test to claims@example.test with the code K7QM-2XRP in the subject.",
    );
    expect(screen.queryByTestId('person.claim')).toBeNull();
    expect(screen.queryByTestId('person.claim-dialog')).toBeNull();
    // With nothing to repeat, the notice says only that the claim is being looked at.
    draw(
      withData(fixtures.personClaimPending, {
        claim: { ...claimOf(fixtures.personClaimPending), pending: null },
      }),
    );
    expect(screen.getByTestId('person.claim-notice').textContent).toBe(
      'Your claim is being reviewed.',
    );

    draw(fixtures.personClaimRejected);
    expect(screen.getByTestId('person.claim-notice').textContent).toBe(
      'Your claim was not approved.',
    );
    expect(screen.queryByTestId('person.claim')).toBeNull();
    draw(
      withData(fixtures.personClaimRejected, {
        claim: { ...claimOf(fixtures.personClaimRejected), status: 'revoked' },
      }),
    );
    expect(screen.getByTestId('person.claim-notice').textContent).toBe(
      'Your claim was not approved.',
    );
    // A profile with no claim of the viewer's says nothing.
    draw(fixtures.personUnclaimed);
    expect(screen.queryByTestId('person.claim-notice')).toBeNull();
  });

  it('committee only: no filed wording', () => {
    setViewport(...COMPACT);
    draw(fixtures.personCommitteeOnly);
    expect(screen.getByTestId('person.badge').textContent).toBe('Committee registered');
    const timeline = screen.getByTestId('person.timeline');
    expect(within(timeline).getByText('Registered a campaign committee')).toBeTruthy();
    expect(within(timeline).getByText('Monday, February 15, 2027')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Filed/u);
  });

  it('the timeline draws each candidacy with the steps the list states', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimed);
    const timeline = screen.getByTestId('person.timeline');
    expect(
      within(timeline).getByRole('heading', { level: 2, name: 'Filing timeline' }),
    ).toBeTruthy();
    // Newest election first, each office a way to its page.
    const offices = within(timeline).getAllByTestId('person.candidacy-office');
    expect(offices.map((each) => each.textContent)).toEqual(['Mayor', 'County Commissioner']);
    expect(offices.map((each) => each.getAttribute('href'))).toEqual([
      '/office/mayor-alder',
      '/office/county-commissioner-wren',
    ]);
    expect(within(timeline).getByText('Election on Tuesday, November 2, 2027')).toBeTruthy();
    expect(within(timeline).getByText('Election on Tuesday, November 8, 2022')).toBeTruthy();
    // Oldest step first, and no step the list does not state.
    expect(
      within(timeline)
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      'FiledWednesday, March 10, 2027',
      'QualifiedFriday, April 2, 2027',
      'FiledMonday, March 14, 2022',
      'LostTuesday, November 8, 2022',
    ]);
    // The list itself, by its site, where the candidacy has one.
    const sources = within(timeline).getAllByTestId('person.timeline-source');
    expect(sources).toHaveLength(1);
    expect(sources[0]?.textContent).toBe('Source: example.test');
    expect(sources[0]?.getAttribute('href')).toBe('https://example.test/filings/okafor-2027');
    expect(sources[0]?.getAttribute('target')).toBe('_blank');
    // It stands between what the page says under the header and the offices held.
    expect(
      timeline.compareDocumentPosition(screen.getByRole('heading', { name: 'Offices held' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('retired: the notice and no actions', () => {
    setViewport(...COMPACT);
    draw(fixtures.personRetired);
    expect(screen.getByTestId('person.notice-retired').getAttribute('role')).toBe('alert');
    expect(screen.getByTestId('person.notice-retired').textContent).toContain(
      'This profile is no longer listed.',
    );
    expect(screen.getByTestId('person.header').querySelectorAll('[role="button"]')).toHaveLength(0);
    // Whatever else the view-model holds: a retired profile offers nothing and says nothing more.
    const base = dataOf(fixtures.personHelpError);
    draw(
      withData(fixtures.personHelpError, {
        person: { ...base.person, retiredAt: '2027-01-02T00:00:00.000Z' },
        claim: { ...claimOf(fixtures.personClaimPending) },
      }),
    );
    expect(screen.getByTestId('person.notice-retired')).toBeTruthy();
    expect(screen.getByTestId('person.header').querySelectorAll('[role="button"]')).toHaveLength(0);
    expect(screen.queryByTestId('person.help-notice')).toBeNull();
    expect(screen.queryByTestId('person.claim-notice')).toBeNull();
    expect(screen.queryByTestId('profile.message-button')).toBeNull();
  });

  it('links: the sheet refuses http and sends normalized links', () => {
    setViewport(...COMPACT);
    const onSaveLinks = vi.fn<NonNullable<PersonReadyData['owner']>['onSaveLinks']>();
    const { owner } = dataOf(fixtures.personOwn);
    if (owner === null) {
      throw new Error('the fixture is the owner view');
    }
    draw(withData(fixtures.personOwn, { owner: { ...owner, onSaveLinks } }));
    expect(screen.queryByTestId('person.links-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('person.edit-links'));
    const sheet = screen.getByTestId('person.links-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Edit links' })).toBeTruthy();
    // The fields hold the live links.
    expect(screen.getByTestId('person.links-website')).toHaveProperty(
      'value',
      'https://example.test/okafor',
    );
    expect(screen.getByTestId('person.links-donate')).toHaveProperty(
      'value',
      'https://example.test/okafor/donate',
    );
    expect(screen.getByTestId('person.links-volunteer')).toHaveProperty(
      'value',
      'https://example.test/okafor/volunteer',
    );
    expect(
      ['person.links-website', 'person.links-donate', 'person.links-volunteer'].map((id) =>
        nameOf(screen.getByTestId(id)),
      ),
    ).toEqual(['Website', 'Donate page', 'Volunteer page']);
    expect(sheet.textContent).toContain('Changes to Donate and Volunteer go live after a review.');
    // With nothing changed there is nothing to save, and the button says so.
    const save = screen.getByTestId('person.links-save');
    expect(save.textContent).toBe('No changes');
    expect(save.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(save);
    expect(onSaveLinks).not.toHaveBeenCalled();

    type('person.links-donate', 'http://example.test');
    expect(screen.getByTestId('person.links-save').textContent).toBe('Save');
    fireEvent.click(screen.getByTestId('person.links-save'));
    expect(describedBy(screen.getByTestId('person.links-donate'))).toContain(LINK_INVALID);
    expect(describedBy(screen.getByTestId('person.links-website'))).not.toContain(LINK_INVALID);
    expect(onSaveLinks).not.toHaveBeenCalled();

    type('person.links-donate', 'HTTPS://Example.test/give');
    // Typing in the field takes its error line away until the next save.
    expect(describedBy(screen.getByTestId('person.links-donate'))).not.toContain(LINK_INVALID);
    type('person.links-volunteer', '   ');
    fireEvent.click(screen.getByTestId('person.links-save'));
    expect(onSaveLinks).toHaveBeenCalledTimes(1);
    expect(onSaveLinks).toHaveBeenCalledWith({
      website: 'https://example.test/okafor',
      donateUrl: 'https://example.test/give',
      volunteerUrl: null,
    });
  });

  it('links: saving and error states hold the sheet open', async () => {
    setViewport(...COMPACT);
    draw(fixtures.personOwnLinksSaving);
    expect(screen.getByTestId('person.links-sheet')).toBeTruthy();
    const save = screen.getByTestId('person.links-save');
    expect(save.getAttribute('aria-busy')).toBe('true');
    // The proposal that waits for its review is what the fields start from.
    expect(screen.getByTestId('person.links-donate')).toHaveProperty(
      'value',
      'https://example.test/okafor/give',
    );
    expect(screen.queryByTestId('person.links-error')).toBeNull();

    draw(fixtures.personOwnLinksError);
    expect(screen.getByTestId('person.links-sheet')).toBeTruthy();
    const refusal = screen.getByTestId('person.links-error');
    expect(refusal.getAttribute('role')).toBe('alert');
    expect(refusal.textContent).toContain(
      "Candidate tools aren't available in this state right now.",
    );
    // Closing the sheet on a refusal puts it away until the next save.
    fireEvent.click(screen.getByTestId('person.links-sheet-scrim'));
    await waitFor(() => {
      expect(screen.queryByTestId('person.links-sheet')).toBeNull();
    });
  });

  it('links: the sheet closes once a save went in', async () => {
    setViewport(...COMPACT);
    const { owner } = dataOf(fixtures.personOwn);
    if (owner === null) {
      throw new Error('the fixture is the owner view');
    }
    const page = (linksSaving: boolean): JSX.Element => (
      <PersonScreenView vm={withData(fixtures.personOwn, { owner: { ...owner, linksSaving } })} />
    );
    cleanup();
    const drawn = renderWithProviders(page(false));
    fireEvent.click(screen.getByTestId('person.edit-links'));
    expect(screen.getByTestId('person.links-sheet')).toBeTruthy();
    drawn.rerender(page(true));
    expect(screen.getByTestId('person.links-save').getAttribute('aria-busy')).toBe('true');
    drawn.rerender(page(false));
    await waitFor(() => {
      expect(screen.queryByTestId('person.links-sheet')).toBeNull();
    });
  });

  it('help error notice', () => {
    setViewport(...COMPACT);
    draw(fixtures.personHelpError);
    const notice = screen.getByTestId('person.help-notice');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain("You've reached today's limit for this. Try again later.");
    // Under the header, over the timeline.
    expect(
      screen.getByTestId('person.header').compareDocumentPosition(notice) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      notice.compareDocumentPosition(screen.getByTestId('person.timeline')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    draw(fixtures.personClaimed);
    expect(screen.queryByTestId('person.help-notice')).toBeNull();
  });

  it('reports a wrong match from the timeline', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<PersonReadyData['report']['onOpen']>();
    const base = dataOf(fixtures.personClaimed);
    draw(withData(fixtures.personClaimed, { report: { ...base.report, onOpen } }));
    const [newest] = base.person.candidacies;
    const menus = screen.getAllByTestId('person.candidacy-menu');
    expect(menus).toHaveLength(base.person.candidacies.length);
    expect(nameOf(menus[0] as HTMLElement)).toBe('More about this filing');
    fireEvent.click(menus[0] as HTMLElement);
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map(nameOf)).toEqual(['Report a wrong match']);
    expect(items[0]?.getAttribute('data-testid')).toBe('person.match-menu-report');
    fireEvent.click(items[0] as HTMLElement);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ type: 'candidacy', id: newest?.id });
    // A viewer who cannot report is offered no menu.
    draw(withData(fixtures.personClaimed, { menu: { ...base.menu, onReport: null } }));
    expect(screen.queryByTestId('person.candidacy-menu')).toBeNull();
  });

  it('with no connection the actions that write wait and the ones that open a page stay', () => {
    setViewport(...COMPACT);
    const onOpen = vi.fn<() => void>();
    draw({
      ...withData(fixtures.personUnclaimed, {
        claim: { ...claimOf(fixtures.personUnclaimed), onOpen },
      }),
      stale: true,
    });
    const claim = screen.getByTestId('person.claim');
    expect(claim.textContent).toBe('Needs a connection');
    expect(claim.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(claim);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId('person.follow').getAttribute('aria-disabled')).not.toBe('true');

    const claimed = dataOf(fixtures.personClaimed);
    draw({ ...withData(fixtures.personClaimed, {}), stale: true });
    expect(screen.getByTestId('person.help-button').textContent).toBe('Needs a connection');
    expect(screen.getByTestId('person.help-button').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('person.donate').getAttribute('href')).toBe(claimed.person.donateUrl);
    expect(screen.getByTestId('person.donate').getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByTestId('person.volunteer').getAttribute('href')).toBe(
      claimed.person.volunteerUrl,
    );
    expect(screen.getByTestId('profile.message-button').textContent).toBe('Message');

    draw({ ...withData(fixtures.personOwn, {}), stale: true });
    expect(screen.getByTestId('person.edit-profile').textContent).toBe('Edit profile');
    for (const id of ['person.edit-links', 'person.change-photo']) {
      expect(screen.getByTestId(id).textContent, id).toBe('Needs a connection');
      expect(screen.getByTestId(id).getAttribute('aria-disabled'), id).toBe('true');
    }
  });

  it('every control has a name, a role and a testID', () => {
    setViewport(...COMPACT);
    for (const vm of [
      fixtures.personClaimed,
      fixtures.personUnclaimed,
      fixtures.personOwn,
      fixtures.personClaimForm,
      fixtures.personClaimSent,
      fixtures.personOwnLinksError,
    ]) {
      draw(vm);
      const found = controls();
      expect(found.length).toBeGreaterThan(3);
      for (const control of found) {
        const name = nameOf(control);
        expect(name).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', name).toMatch(
          /^[a-z]+\.[a-z0-9]+(-[a-z0-9]+)*$/u,
        );
        expect(control.getAttribute('role') ?? control.tagName.toLowerCase(), name).toMatch(
          /^(button|link|a|input|textarea|textbox)$/u,
        );
      }
    }
  });

  it('the bar shows the handle where the header carries the name over it', () => {
    setViewport(...COMPACT);
    draw(fixtures.personClaimed);
    const header = screen.getByTestId('person.header');
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('Dana Okafor');
    expect(header.contains(headings[0] as HTMLElement)).toBe(true);
    expect(screen.getAllByText('@test_dana')).toHaveLength(2);
    // An unclaimed person has no handle: the bar carries the name.
    draw(fixtures.personUnclaimed);
    const title = screen.getByRole('heading', { level: 1, name: 'Carol Wynn' });
    expect(screen.getByTestId('person.header').contains(title)).toBe(false);
  });
});

describe('On your issues and the campaign links', () => {
  /** True when `after` stands later on the page than `before`. */
  function follows(before: Element, after: Element): boolean {
    return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  const QUOTE = 'Fixture words on keeping assessments fair for renters.';

  it('a summary opens its quotes', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPositions);
    // The group stands after the facts and before the offices held, under its own heading.
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Carol Wynn',
      'Facts',
      'On your issues',
      'Offices held',
    ]);
    const group = screen.getByTestId('person.positions');
    expect(follows(screen.getByTestId('person.facts'), group)).toBe(true);
    const [firstSeat] = screen.getAllByTestId(/^person\.seat-/u);
    expect(firstSeat !== undefined && follows(group, firstSeat)).toBe(true);
    // One summary to an issue, the starred one first.
    const ids = ['property-taxes', 'rent-housing', 'corporate-subsidies'].map(
      (issue) => `person.position-${issue}`,
    );
    const [taxes, housing, breaks] = ids.map((id) => within(group).getByTestId(id));
    if (taxes === undefined || housing === undefined || breaks === undefined) {
      throw new Error('the group draws three summaries');
    }
    expect(follows(taxes, housing)).toBe(true);
    expect(follows(housing, breaks)).toBe(true);
    expect(within(housing).getByText('Housing costs')).toBeTruthy();
    expect(
      within(housing).getByText('Voted for each of the 3 fixture resolutions on this issue.'),
    ).toBeTruthy();
    expect(within(housing).getByText('Based on 3 votes and 1 statement.')).toBeTruthy();
    expect(
      within(housing).getByText('Summarized by an AI model from the record. Medium confidence.'),
    ).toBeTruthy();
    expect(within(taxes).getByText('Written from the record by a fixed rule.')).toBeTruthy();
    // The words a summary rests on are closed at first, behind one quiet button.
    expect(screen.queryByText(new RegExp(QUOTE, 'u'))).toBeNull();
    const button = screen.getByTestId('person.position-rent-housing-quotes');
    expect(nameOf(button)).toBe('What it is based on');
    expect(button.getAttribute('role') ?? button.tagName.toLowerCase()).toBe('button');
    fireEvent.click(button);
    expect(within(housing).getByText(`“${QUOTE}”`)).toBeTruthy();
    expect(within(housing).getByText('Statement, Oct 1, 2026')).toBeTruthy();
    const page = screen.getByTestId('person.position-rent-housing-quote-1');
    expect(page.getAttribute('href')).toBe('https://example.test/fixture-words/carol-wynn');
    expect(page.getAttribute('target')).toBe('_blank');
    expect(nameOf(page)).toBe('example.test, opens in your browser');
    // Pressed again, they close. A summary that quotes nothing has no button to press.
    fireEvent.click(screen.getByTestId('person.position-rent-housing-quotes'));
    expect(screen.queryByText(`“${QUOTE}”`)).toBeNull();
    expect(screen.queryByTestId('person.position-property-taxes-quotes')).toBeNull();
    expect(screen.queryByTestId('person.position-corporate-subsidies-quotes')).toBeNull();
  });

  it('a summary is the same card whoever wrote it, and never a verdict', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPositions);
    const model = screen.getByTestId('person.position-corporate-subsidies');
    const rule = screen.getByTestId('person.position-property-taxes');
    // The same lines in the same type, on the same card: only the words differ.
    const typeOf = (root: Element): string[] =>
      [...root.querySelectorAll('[dir="auto"]')].map((each) => (each as HTMLElement).style.cssText);
    expect(typeOf(model)).toEqual(typeOf(rule));
    expect(model.parentElement?.style.cssText).toBe(rule.parentElement?.style.cssText);
    // Nothing in the group judges: no tag, and no word of support or opposition.
    const group = screen.getByTestId('person.positions');
    expect(group.textContent).not.toMatch(/\b(supports?|opposes?|for it|against it)\b/iu);
    expect(group.querySelectorAll('[role="img"]')).toHaveLength(0);
  });

  it('with nothing to summarize the group says so once, and switched off it is not drawn', () => {
    setViewport(...COMPACT);
    draw(fixtures.personPositionsNone);
    const group = screen.getByTestId('person.positions');
    expect(within(group).getByRole('heading', { level: 2, name: 'On your issues' })).toBeTruthy();
    expect(screen.getByTestId('person.positions-none').textContent).toBe(
      'No summary yet: there are no votes, bills or statements on your issues to summarize.',
    );
    expect(screen.queryAllByTestId(/^person\.position-/u)).toEqual([]);
    // No summaries sent: no heading and no room kept.
    draw(fixtures.personOfficeholder);
    expect(dataOf(fixtures.personOfficeholder).positions).toBeNull();
    expect(screen.queryByTestId('person.positions')).toBeNull();
    expect(screen.queryByText('On your issues')).toBeNull();
  });

  it("the campaign's own pages are plain links under the header's actions", () => {
    setViewport(...COMPACT);
    draw(fixtures.personSupportLinks);
    const header = screen.getByTestId('person.header');
    const block = screen.getByTestId('person.support');
    // In the header's card, after its words and its actions.
    expect(header.parentElement?.contains(block)).toBe(true);
    expect(follows(header, block)).toBe(true);
    const campaign = 'https://example.test/fixture-campaign/carol-wynn';
    const expected = [
      ['person.support-site', 'Campaign site', campaign],
      ['person.support-donate', "Donate on the campaign's site", `${campaign}/donate`],
      ['person.support-volunteer', 'Volunteer with the campaign', `${campaign}/volunteer`],
    ] as const;
    for (const [id, words, href] of expected) {
      const link = within(block).getByTestId(id);
      expect(link.textContent, id).toBe(words);
      expect(link.getAttribute('role'), id).toBe('link');
      expect(link.getAttribute('href'), id).toBe(href);
      expect(link.getAttribute('target'), id).toBe('_blank');
      expect(link.getAttribute('rel'), id).toContain('noopener');
      expect(nameOf(link), id).toBe(`${words}, opens in your browser`);
    }
    // Each with the site it opens, then where the links were read and when, with that page.
    expect(within(block).getAllByText('example.test')).toHaveLength(3);
    expect(within(block).getByText('Links from public records, checked Nov 9, 2026.')).toBeTruthy();
    const source = within(block).getByTestId('person.support-source-1');
    expect(source.textContent).toBe('Source: example.test');
    expect(source.getAttribute('href')).toBe(
      'https://example.test/fixture-state-finance/carol-wynn',
    );
    // The block reads as words apart, not run together.
    expect(block.textContent).toContain('Campaign site example.test');
    expect(block.textContent).toContain('2026. Source: example.test');
    // A person whose campaign publishes none has no block.
    draw(fixtures.personUnclaimed);
    expect(screen.queryByTestId('person.support')).toBeNull();
  });

  it("a claimed profile's own Donate and Volunteer are not offered twice", () => {
    setViewport(...COMPACT);
    const base = dataOf(fixtures.personClaimed);
    const link = (url: string | null): NonNullable<PersonReadyData['support']>['site'] =>
      url === null
        ? null
        : {
            url,
            host: 'example.test',
            sourceKind: 'campaign_site',
            sourceUrl: url,
            checkedAt: '2026-11-09T12:00:00.000Z',
            reachable: true,
          };
    draw(
      withData(fixtures.personClaimed, {
        support: {
          site: link(base.person.website),
          donate: link(base.person.donateUrl),
          volunteer: link(base.person.volunteerUrl),
        },
      }),
    );
    // The header's link and its two buttons stay as they are, and nothing repeats them.
    expect(screen.getByTestId('person.donate')).toBeTruthy();
    expect(screen.getByTestId('person.volunteer')).toBeTruthy();
    expect(screen.getByTestId('person.website')).toBeTruthy();
    expect(screen.queryByTestId('person.support')).toBeNull();
  });
});

describe('the person page of a visitor with no session on the web', () => {
  type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;

  /** The app's own translate function: a title names the app as this build does. */
  function appT(): TFunction {
    // The typed t accepts catalog keys of one namespace; the titles read here are in several.
    return getI18n().getFixedT('en') as unknown as TFunction;
  }

  /** The logged-out person with parts of its data replaced. */
  function loggedOutWith(over: Partial<PersonReadyData>): ReadyPerson {
    return {
      status: 'ready',
      data: { ...dataOf(fixtures.personLoggedOut), ...over },
      refreshing: false,
      stale: false,
    };
  }

  /** The logged-out person whose chrome tells `onReady`. */
  function tells(onReady: () => void): ReadyPerson {
    const chrome = dataOf(fixtures.personLoggedOut).publicPage;
    if (chrome === null) {
      throw new Error('the fixture is not a public page');
    }
    return loggedOutWith({ publicPage: { ...chrome, onReady } });
  }

  /** True when `later` comes after `earlier` in the document. */
  function follows(earlier: Element, later: Element): boolean {
    return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  it('every fixture renders: the logged-out page is among them', () => {
    expect(Object.keys(FIXTURES)).toContain('personLoggedOut');
    setViewport(...COMPACT);
    draw(fixtures.personLoggedOut);
    gridAt(PHONE_GRID);
    expect(screen.getByTestId('person.screen').textContent).not.toContain('{{');
    expect(screen.getByTestId('public.footer')).toBeTruthy();
  });

  it('the public footer is drawn at compact, medium and expanded', () => {
    const { slug } = dataOf(fixtures.personLoggedOut).person;
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.personLoggedOut);
      const footer = screen.getByTestId('public.footer');
      const open = within(footer).getByTestId('public.open-in-app');
      const signUp = within(footer).getByTestId('public.sign-up');
      expect(nameOf(open)).toBe('Open in app');
      expect(nameOf(signUp)).toBe('Sign up');
      expect(follows(open, signUp)).toBe(true);
      expect(signUp.getAttribute('href')).toBe(`/sign-in?next=${encodeURIComponent(`/c/${slug}`)}`);
      // The footer stands under the page, after everything the page draws.
      expect(follows(screen.getByTestId('person.header'), footer)).toBe(true);
      expect(footer.closest('[data-nosnippet]')).toBeNull();
    }
    // A signed-in viewer, and the phone apps, find no footer.
    setViewport(...COMPACT);
    expect(dataOf(fixtures.personUnclaimed).publicPage).toBeNull();
    draw(fixtures.personUnclaimed);
    expect(screen.queryByTestId('public.footer')).toBeNull();
  });

  it('keeps the public footer at expanded when logged out', () => {
    setViewport(...EXPANDED);
    draw(fixtures.personLoggedOut);
    const footer = screen.getByTestId('public.footer');
    // The page's last thing, after the header and the posts under it.
    expect(follows(screen.getByTestId('person.header'), footer)).toBe(true);
    expect(follows(screen.getByTestId('person.posts'), footer)).toBe(true);
  });

  it('Follow leads where the view-model says', () => {
    setViewport(...COMPACT);
    const onToggleFollow = vi.fn();
    draw(loggedOutWith({ onToggleFollow }));
    fireEvent.click(screen.getByTestId('person.follow'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    // An unclaimed person reads "Created from public filings" by what the person says of itself.
    expect(dataOf(fixtures.personLoggedOut).person.claimed).toBe(false);
    expect(screen.getByTestId('person.unclaimed-note')).toBeTruthy();
  });

  it('posts carry data-nosnippet', () => {
    setViewport(...COMPACT);
    draw(fixtures.personLoggedOut);
    const grid = gridAt(PHONE_GRID);
    const posts = screen.getByTestId('person.posts');
    expect(posts.getAttribute('data-nosnippet')).toBe('');
    // The head of the posts and every cell of their grid are in the one view.
    expect(posts.contains(grid)).toBe(true);
    const cells = grid.querySelectorAll('[data-cell] [role="link"]');
    expect(cells).toHaveLength(6);
    expect(
      posts.contains(within(posts).getByRole('heading', { name: 'Posts that tag Carol Wynn' })),
    ).toBe(true);

    // A page whose posts have not answered draws no such view.
    expect(dataOf(fixtures.personOfficeholder).posts).toBeNull();
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('person.posts')).toBeNull();
    expect(document.querySelector('[data-nosnippet]')).toBeNull();
  });

  it('onReady runs once', () => {
    setViewport(...COMPACT);
    cleanup();
    const onReady = vi.fn();
    const vm = tells(onReady);
    // While the person loads the server's hero stays.
    const view = renderWithProviders(<PersonScreenView vm={fixtures.personLoading} />);
    expect(screen.getByTestId('person.loading')).toBeTruthy();
    expect(onReady).not.toHaveBeenCalled();
    view.rerender(<PersonScreenView vm={vm} />);
    expect(screen.getByTestId('person.screen')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(<PersonScreenView vm={vm} />);
    view.rerender(<PersonScreenView vm={{ ...vm, refreshing: true }} />);
    view.rerender(<PersonScreenView vm={{ ...vm, data: { ...vm.data } }} />);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('the document title is the person page title', () => {
    cleanup();
    const { person } = dataOf(fixtures.personLoggedOut);
    renderWithProviders(<PersonDocumentTitle person={person} />);
    const { title } = personPageMeta(person, {
      t: appT(),
      origin: '',
      appStoreId: null,
      image: null,
    });
    expect(title).toMatch(/^Carol Wynn \| .+$/u);
    expect(headFake.title()).toBe(title);
  });

  it('the screen sets one title per status', () => {
    setViewport(...COMPACT);
    cleanup();
    const { person } = dataOf(fixtures.personLoggedOut);
    hook.vm = fixtures.personLoggedOut;
    renderWithProviders(<PersonScreen slug={person.slug} />);
    expect(headFake.title()).toBe(
      personPageMeta(person, { t: appT(), origin: '', appStoreId: null, image: null }).title,
    );

    cleanup();
    hook.vm = fixtures.personLoading;
    renderWithProviders(<PersonScreen slug={person.slug} />);
    expect(headFake.title()).toBe(appT()('common:documentTitle', { title: 'Profile' }));
    hook.vm = null;
  });
});
