import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type * as ListModule from '@/ui/components/list';
import { useScreenTop } from '@/ui/components/screen';
import { color, radius, size } from '@/ui/tokens';

import type { Row } from '../components/feed-items';
import { FEED_TEST_IDS } from '../components/feed-test-ids';
import * as fixtures from '../view-models/home.fixtures';
import type { HomeData, HomeViewModel } from '../view-models/home.types';

import { HomeScreenView } from './home-feed-screen';

vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no assets expected');
  },
}));

// jsdom lays nothing out, so the list draws neither its header nor a cell there: a stand-in draws
// what the screen hands the list to scroll away with it, and the first item, which is the one each
// case reads.
vi.mock('@/ui/components/list', async (original) => {
  const actual = await original<typeof ListModule>();
  return {
    ...actual,
    List: (props: ListModule.ListProps<Row>): JSX.Element => {
      const first = props.items[0];
      const screenTop = useScreenTop();
      return (
        <>
          {screenTop}
          {first === undefined ? null : props.renderItem(first, 0)}
        </>
      );
    },
  };
});

type Ready = Extract<HomeViewModel, { status: 'ready' }>;

const COMPACT = [430, 932] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
const DIALOG = 'post.repost-dialog';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function draw(
  vm: HomeViewModel,
  viewport: readonly [number, number] = COMPACT,
  theme: 'light' | 'dark' = 'light',
): void {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(<HomeScreenView vm={vm} />, { theme });
}

function withData(vm: Ready, data: Partial<HomeData>): Ready {
  return { ...vm, data: { ...vm.data, ...data } };
}

/** The feed's first item, which is a post by someone else. */
function firstPost(vm: Ready): Extract<Row, { kind: 'post' }> {
  const row = vm.data.items[0];
  if (row?.kind !== 'post') throw new Error('the first item is not a post');
  return row;
}

/** The brand block a reposted icon stands on; null while not reposted. */
function repostBlock(control: HTMLElement): HTMLElement | null {
  return control.querySelector<HTMLElement>(`[style*="width: ${String(size.repostBlock)}px"]`);
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  setViewport(...COMPACT);
});

describe('HomeScreenView, reposts and Messages', () => {
  it('homeMessagesUnread shows the badge with 3 at compact', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(fixtures.homeMessagesUnread, COMPACT, theme);
      const button = screen.getByTestId(FEED_TEST_IDS.messagesButton);
      // A real link to Messages, named with its count.
      expect(button.getAttribute('href'), theme).toBe('/messages');
      expect(button.getAttribute('aria-label'), theme).toBe('Messages, 3 unread');
      const badge = screen.getByTestId(FEED_TEST_IDS.messagesBadge);
      expect(button.contains(badge), theme).toBe(true);
      expect(badge.textContent, theme).toBe('3');
      expect(badge.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(badge.style.borderRadius, theme).toBe(`${String(radius.full)}px`);
      // The bar's own id gives way to Home's.
      expect(screen.queryByTestId('shell.app-bar-messages'), theme).toBeNull();
    }
  });

  it('no unread message draws the button and no badge', () => {
    draw(fixtures.homeFeed);
    const button = screen.getByTestId(FEED_TEST_IDS.messagesButton);
    expect(button.getAttribute('aria-label')).toBe('Messages');
    expect(button.getAttribute('href')).toBe('/messages');
    expect(screen.queryByTestId(FEED_TEST_IDS.messagesBadge)).toBeNull();
  });

  it('homeMessagesUnreadCapped reads 99+', () => {
    draw(fixtures.homeMessagesUnreadCapped);
    expect(screen.getByTestId(FEED_TEST_IDS.messagesBadge).textContent).toBe('99+');
    // "99+" stands over the link: the link shows no figure its name does not hold.
    expect(screen.getByTestId(FEED_TEST_IDS.messagesButton).textContent).toBe('');
    // The name still says how many.
    expect(screen.getByTestId(FEED_TEST_IDS.messagesButton).getAttribute('aria-label')).toBe(
      'Messages, 100 unread',
    );
  });

  it('while the feed loads the bar draws the button with no count', () => {
    draw(fixtures.homeLoading);
    const button = screen.getByTestId(FEED_TEST_IDS.messagesButton);
    // The inbox: the count arrives with the feed.
    expect(button.getAttribute('href')).toBe('/messages');
    expect(button.getAttribute('aria-label')).toBe('Messages');
    expect(screen.queryByTestId(FEED_TEST_IDS.messagesBadge)).toBeNull();
  });

  it('medium and expanded draw no app bar', () => {
    for (const viewport of [MEDIUM, EXPANDED]) {
      for (const vm of [fixtures.homeMessagesUnread, fixtures.homeLoading]) {
        draw(vm, viewport);
        // The rail carries Messages there; the screen draws neither the button nor a badge.
        expect(screen.queryByTestId(FEED_TEST_IDS.messagesButton)).toBeNull();
        expect(screen.queryByTestId(FEED_TEST_IDS.messagesBadge)).toBeNull();
        expect(screen.queryByTestId('shell.app-bar-messages')).toBeNull();
      }
    }
  });

  it('homeRepostedByViewer draws the done state with the count', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(fixtures.homeRepostedByViewer, COMPACT, theme);
      const control = screen.getByTestId(FEED_TEST_IDS.itemRepost);
      expect(control.getAttribute('aria-pressed'), theme).toBe('true');
      expect(control.getAttribute('aria-label'), theme).toBe('Repost, 12 reposts');
      expect(control.textContent, theme).toBe('12');
      // The icon on its brand block: never another color.
      const block = repostBlock(control);
      expect(block?.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(block?.style.borderRadius, theme).toBe(`${String(radius.small)}px`);
      expect(block?.querySelector('path')?.getAttribute('stroke'), theme).toBe(
        color[theme].onBrand,
      );
    }
    // The same post not reposted: the plain icon, not pressed.
    draw(fixtures.homeFeed);
    const idle = screen.getByTestId(FEED_TEST_IDS.itemRepost);
    expect(idle.getAttribute('aria-pressed')).toBe('false');
    expect(repostBlock(idle)).toBeNull();
    // The like beside it keeps its own id.
    expect(screen.getByTestId('feed.item-like')).toBeTruthy();
  });

  it('a press on Repost asks the view-model, and one on a reposted post undoes it', () => {
    for (const vm of [fixtures.homeFeed, fixtures.homeRepostedByViewer]) {
      const onToggleRepost = vi.fn();
      const row = firstPost(vm);
      draw(
        withData(vm, {
          items: [{ ...row, post: { ...row.post, onToggleRepost } }, ...vm.data.items.slice(1)],
        }),
      );
      fireEvent.click(screen.getByTestId(FEED_TEST_IDS.itemRepost));
      expect(onToggleRepost).toHaveBeenCalledTimes(1);
      // The screen opens nothing itself: the dialog follows the view-model.
      expect(screen.queryByTestId(DIALOG)).toBeNull();
    }
  });

  it("the viewer's own post has a disabled repost control", () => {
    const vm = fixtures.homeFeed;
    const row = firstPost(vm);
    const own = {
      ...row,
      post: {
        ...row.post,
        post: { ...row.post.post, viewer: { ...row.post.post.viewer, isAuthor: true } },
        onToggleRepost: null,
      },
    };
    draw(withData(vm, { items: [own, ...vm.data.items.slice(1)] }));
    const control = screen.getByTestId(FEED_TEST_IDS.itemRepost);
    // It keeps its place in the row, out of the Tab order.
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.getAttribute('tabindex')).toBe('-1');
    expect(control.getAttribute('aria-pressed')).toBeNull();
    expect(control.querySelector('path')?.getAttribute('stroke')).toBe(color.light.disabledText);
    fireEvent.click(control);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('offline, the repost control is drawn as usual', () => {
    draw({ ...fixtures.homeFeed, stale: true });
    const control = screen.getByTestId(FEED_TEST_IDS.itemRepost);
    expect(control.getAttribute('aria-disabled')).toBeNull();
    expect(control.getAttribute('aria-pressed')).toBe('false');
  });

  it('homeRepostDialog, homeRepostDialogSending, homeRepostDialogError and homeOfficeShareDialog render the overlay in their states', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      const onConfirm = vi.fn();
      const onClose = vi.fn();
      const open = fixtures.homeRepostDialog;
      draw(
        withData(open, { repostFlow: { ...open.data.repostFlow, onConfirm, onClose } }),
        viewport,
      );
      const dialog = screen.getByRole('dialog', { name: 'Repost to your followers?' });
      expect(dialog).toBe(screen.getByTestId(DIALOG));
      expect(screen.queryByTestId('post.repost-error')).toBeNull();
      fireEvent.change(screen.getByTestId('post.repost-note'), { target: { value: 'A line' } });
      fireEvent.click(screen.getByTestId('post.repost-confirm'));
      expect(onConfirm).toHaveBeenCalledWith('A line');
      fireEvent.click(screen.getByTestId('post.repost-cancel'));
      expect(onClose).toHaveBeenCalledTimes(1);

      draw(fixtures.homeRepostDialogSending, viewport);
      expect(screen.getByTestId('post.repost-confirm').getAttribute('aria-busy')).toBe('true');
      expect(screen.getByTestId('post.repost-cancel').getAttribute('aria-disabled')).toBe('true');

      draw(fixtures.homeRepostDialogError, viewport);
      expect(within(screen.getByTestId(DIALOG)).getByTestId('post.repost-error').textContent).toBe(
        "New accounts can't include links yet.",
      );
      expect(screen.getByTestId('post.repost-confirm').getAttribute('aria-busy')).not.toBe('true');

      draw(fixtures.homeOfficeShareDialog, viewport);
      expect(screen.getByRole('dialog', { name: 'Share this office with your followers?' })).toBe(
        screen.getByTestId(DIALOG),
      );
      expect(screen.getByTestId('post.repost-confirm').textContent).toBe('Share');
    }
    // Closed, Home draws no dialog.
    draw(fixtures.homeFeed);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('homeShareMenuPost and homeShareMenuOffice show the extra rows', () => {
    const rows = (): (readonly [string | null, string | null])[] =>
      screen
        .getAllByRole('menuitem')
        .map((row) => [row.getAttribute('data-testid'), row.textContent] as const);
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.homeShareMenuPost, viewport);
      expect(rows()).toEqual([
        ['safety.share-menu-share-link', 'Share link'],
        ['safety.share-menu-repost', 'Repost'],
        ['safety.share-menu-send-in-message', 'Send in a message'],
      ]);

      const onFollowers = vi.fn();
      const office = fixtures.homeShareMenuOffice;
      draw(
        withData(office, {
          shareMenu: {
            ...office.data.shareMenu,
            extraItems: office.data.shareMenu.extraItems.map((item) =>
              item.id === 'shareToFollowers' ? { ...item, onSelect: onFollowers } : item,
            ),
          },
        }),
        viewport,
      );
      expect(rows()).toEqual([
        ['safety.share-menu-share-image', 'Share image'],
        ['safety.share-menu-share-link', 'Share link'],
        ['safety.share-menu-share-to-followers', 'Share with your followers'],
        ['safety.share-menu-send-in-message', 'Send in a message'],
      ]);
      fireEvent.click(screen.getByTestId('safety.share-menu-share-to-followers'));
      expect(onFollowers).toHaveBeenCalledTimes(1);
    }
  });

  it("a repost item's header carries feed.repost-header", () => {
    draw(fixtures.homeItemRepost);
    const header = screen.getByTestId('feed.repost-header');
    expect(header.textContent).toMatch(/^Reposted by /);
    // The count and the done state under it are the original's.
    const row = firstPost(fixtures.homeItemRepost);
    expect(row.item.type).toBe('repost');
    const control = screen.getByTestId(FEED_TEST_IDS.itemRepost);
    expect(control.getAttribute('aria-label')).toBe(
      `Repost, ${String(row.post.post.counts.reposts)} reposts`,
    );
    // An office someone shared has the same header over an office card.
    draw(fixtures.homeItemOfficeShare);
    expect(screen.getByTestId('feed.repost-header').textContent).toMatch(/shared/i);
  });
});
