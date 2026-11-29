import type { OfficeSummary } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/feed/view-models/home.fixtures';
import type { HomeOfficesViewModel } from '@/features/feed/view-models/home.types';
import { NowOverrideContext } from '@/lib/now';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { FontsProvider } from '@/ui/fonts';
import { size } from '@/ui/tokens';

import { HomeOfficeCard } from './home-office-card';
import type { HomeOfficeCardProps } from './home-office-card';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Neither a canvas nor an icon loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a card loads no asset');
  },
}));

/** Noon on Sunday, November 15 in New York: the time the fixtures are written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
const CAUTION = 'Confirm with your election office.';

function entriesOf(vm: HomeOfficesViewModel): readonly OfficeEntry[] {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data.offices.items;
}

function firstOf(vm: HomeOfficesViewModel): OfficeEntry {
  const [entry] = entriesOf(vm);
  if (entry === undefined) {
    throw new Error('the fixture lists no office');
  }
  return entry;
}

const TREASURER = firstOf(fixtures.homeOfficesMine);

/** Renders one card, in place of whatever was drawn before, and gives back its root. */
function draw(
  props: Partial<HomeOfficeCardProps> = {},
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <HomeOfficeCard
        entry={TREASURER}
        scope="mine"
        viewerIssueIds={['property-taxes', 'schools']}
        onOpenSources={() => undefined}
        {...props}
      />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId('feed.office-card');
}

describe('HomeOfficeCard', () => {
  it('says why the office is here', () => {
    const mine = draw({ scope: 'mine' });
    expect(within(mine).getByText('In your districts')).toBeTruthy();
    expect(within(mine).queryByText('Across the country')).toBeNull();

    const nation = draw({ scope: 'nation' });
    expect(within(nation).getByText('Across the country')).toBeTruthy();
    expect(within(nation).queryByText('In your districts')).toBeNull();
  });

  it("matches the viewer's issues", () => {
    const card = draw({ viewerIssueIds: ['property-taxes'] });
    expect(within(card).getByText('Matches Property taxes')).toBeTruthy();
    // With no issue of the viewer's among the office's, the line names the level of the office.
    const none = draw({ viewerIssueIds: ['transit'] });
    expect(within(none).queryByText(/^Matches/u)).toBeNull();
    expect(within(none).getByText('County')).toBeTruthy();
  });

  it('asks to check an approximate district', () => {
    const card = draw({ entry: firstOf(fixtures.homeOfficesApproximate) });
    expect(within(card).getByText('May include you. Check your district.')).toBeTruthy();
    expect(within(card).queryByText(/^Matches/u)).toBeNull();
  });

  it('hides Run and keeps Follow and Bookmark', () => {
    const card = draw();
    expect(screen.queryByTestId('feed.item-run')).toBeNull();
    const row = within(card).getByTestId('feed.item');
    const follow = within(row).getByTestId('feed.item-follow');
    const bookmark = within(row).getByTestId('feed.item-bookmark');
    expect(within(row).getAllByRole('button')).toHaveLength(2);
    // Follow takes the two slots Run and Follow share; Bookmark keeps its own.
    const [followSlot, bookmarkSlot] = [...row.children];
    if (!(followSlot instanceof HTMLElement) || !(bookmarkSlot instanceof HTMLElement)) {
      throw new Error('the row draws no slots');
    }
    expect(row.children).toHaveLength(2);
    expect(followSlot.contains(follow)).toBe(true);
    expect(followSlot.style.flexGrow).toBe('2');
    expect(bookmarkSlot.contains(bookmark)).toBe(true);
    expect(bookmarkSlot.style.width).toBe(`${String(size.target)}px`);
    // The row's own id is the list's, not one made from the card's.
    expect(screen.queryByTestId('feed.office-card-actions')).toBeNull();
  });

  it('follows on press', () => {
    const onToggleFollow = vi.fn<() => void>();
    const onToggleBookmark = vi.fn<() => void>();
    draw({
      entry: { ...TREASURER, actions: { ...TREASURER.actions, onToggleFollow, onToggleBookmark } },
    });
    fireEvent.click(screen.getByTestId('feed.item-follow'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    expect(onToggleBookmark).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('feed.item-bookmark'));
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
  });

  it('shows a followed and bookmarked office as done', () => {
    draw({ entry: firstOf(fixtures.homeOfficesFollowing) });
    expect(screen.getByTestId('feed.item-follow').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('feed.item-bookmark').getAttribute('aria-pressed')).toBe('true');
    draw();
    expect(screen.getByTestId('feed.item-follow').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('feed.item-bookmark').getAttribute('aria-pressed')).toBe('false');
  });

  it('draws no meter row', () => {
    const card = draw();
    expect(screen.queryByTestId('feed.office-card-ease')).toBeNull();
    expect(screen.queryByTestId('feed.office-card-impact')).toBeNull();
    expect(within(card).queryByText(/ease/iu)).toBeNull();
    expect(within(card).queryByText(/impact/iu)).toBeNull();
    // Nor a menu: the card has nothing to offer in one yet.
    expect(screen.queryByTestId('feed.office-card-menu')).toBeNull();
  });

  it('hides the canvas from screen readers and labels the box', () => {
    draw();
    const box = screen.getByTestId('feed.office-card-box');
    // The box is the link to the office page, named by the alt text of its canvas.
    expect(box.getAttribute('role')).toBe('link');
    expect(box.getAttribute('href')).toBe(TREASURER.href);
    const label = box.getAttribute('aria-label') ?? '';
    expect(label.startsWith('County Treasurer, Fixture County, ZZ. ')).toBe(true);
    expect(label).toContain('Pays $52,900 a year.');
    expect(label).toContain('Filing closes in 110 days, on Friday, March 5, 2027.');
    // The canvas is drawn, and no screen reader walks into it.
    const canvas = box.parentElement?.previousElementSibling ?? null;
    expect(canvas?.getAttribute('aria-hidden')).toBe('true');
    const lines = [...(canvas?.querySelectorAll('svg text') ?? [])].map((line) => line.textContent);
    // The name opens with the office and the place as the canvas draws them.
    expect(lines).toEqual(expect.arrayContaining(['County', 'Treasurer', 'Fixture County, ZZ']));
    // The link lies over the canvas and shows no words of its own, so nothing it shows is missing
    // from its name.
    expect(box.contains(canvas)).toBe(false);
    expect(box.querySelector('svg')).toBeNull();
    expect(box.textContent).toBe('');
    // The header never says the office's name: the canvas does.
    const card = screen.getByTestId('feed.office-card');
    const words = [...card.querySelectorAll<HTMLElement>('[dir="auto"]')].map(
      (text) => text.textContent,
    );
    expect(words).not.toContain('County Treasurer');
  });

  it('stands a skeleton in the box until the faces have loaded', () => {
    cleanup();
    renderWithProviders(
      <FontsProvider ready={false}>
        <NowOverrideContext.Provider value={NOW}>
          <HomeOfficeCard
            entry={TREASURER}
            scope="mine"
            viewerIssueIds={[]}
            onOpenSources={() => undefined}
          />
        </NowOverrideContext.Provider>
      </FontsProvider>,
    );
    // A canvas is never drawn in a fallback face; the box still says what it will show.
    const waiting = screen.getByTestId('feed.office-card-box');
    const ground = waiting.parentElement?.previousElementSibling ?? null;
    expect(ground?.getAttribute('aria-hidden')).toBe('true');
    expect(ground?.querySelector('svg')).toBeNull();
    expect(screen.getByTestId('feed.office-card').querySelector('svg text')).toBeNull();
    expect(waiting.getAttribute('aria-label')).toContain('County Treasurer, Fixture County, ZZ.');
    expect(draw().querySelector('svg text')).not.toBeNull();
  });

  it('shows the caution sentence in the closing line', () => {
    draw();
    const closing = screen.getByTestId('feed.office-card-closing');
    expect(closing.textContent).toBe(`Filing closes Mar 5, 2027. ${CAUTION}`);
    expect(screen.getByTestId('feed.office-card-cost').textContent).toBe('$50 to file.');
    expect(screen.getByTestId('feed.office-card-source').textContent).toContain(
      'Medium confidence',
    );
  });

  it('opens the sources', () => {
    const onOpenSources = vi.fn<(office: OfficeSummary) => void>();
    draw({ onOpenSources });
    const source = screen.getByTestId('feed.office-card-source');
    expect(source.getAttribute('role')).toBe('button');
    fireEvent.click(source);
    expect(onOpenSources).toHaveBeenCalledTimes(1);
    expect(onOpenSources).toHaveBeenCalledWith(TREASURER.office);
  });
});
