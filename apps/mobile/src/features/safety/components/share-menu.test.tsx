import { act, fireEvent, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ShareMenuViewModel } from '@/lib/view-models/common.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { openSharing } from '@/test/shares';
import { ToastHost } from '@/ui/components/toast';
import { motion } from '@/ui/motion';
import { size } from '@/ui/tokens';

import * as fixtures from '../view-models/safety.fixtures';

import { ShareMenu } from './share-menu';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const COMPACT = [430, 932] as const;
const EXPANDED = [1440, 900] as const;
const MENU = 'safety.share-menu';
/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** The menu and the control it stands by, under the app's toast host. */
function Anchored({ vm }: { vm: ShareMenuViewModel }): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  return (
    <ToastHost>
      <View ref={anchor} testID="probe.anchor" />
      <ShareMenu vm={vm} anchor={anchor} />
    </ToastHost>
  );
}

/** Renders the menu and lets an open one arrive over its short fade. */
function draw(vm: ShareMenuViewModel, at: readonly [number, number] = COMPACT): RenderResult {
  setViewport(...at);
  const view = renderWithProviders(<Anchored vm={vm} />);
  settle();
  return view;
}

function settle(): void {
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

function rows(): HTMLElement[] {
  return screen.queryAllByRole('menuitem');
}

function drawn(): (readonly [string | null, string | null])[] {
  return rows().map((row) => [row.getAttribute('data-testid'), row.textContent] as const);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ShareMenu', () => {
  it('renders every fixture with named controls', () => {
    const states = Object.entries(fixtures).filter(([name]) => name.startsWith('share'));
    expect(states).toHaveLength(6);
    for (const [name, vm] of states) {
      const view = draw(vm as ShareMenuViewModel);
      // A menu's rows are menu items; the rest are the roles of every other control.
      for (const role of [...CONTROL_ROLES, 'menuitem']) {
        expect(
          screen.queryAllByRole(role, { name: /\S/u }),
          `${name}: a ${role} with no name`,
        ).toHaveLength(screen.queryAllByRole(role).length);
      }
      view.unmount();
    }
  });

  it('items follow the view-model', () => {
    // A phone's own share sheet copies too: one item.
    const phone = draw(fixtures.shareOpenPhone);
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Share');
    expect(drawn()).toEqual([[`${MENU}-share-link`, 'Share link']]);
    phone.unmount();
    // A browser that can do both: Share link first.
    const web = draw(fixtures.shareOpenWeb);
    expect(drawn()).toEqual([
      [`${MENU}-share-link`, 'Share link'],
      [`${MENU}-copy-link`, 'Copy link'],
    ]);
    // Each row keeps a finger's height, and carries its icon.
    for (const row of rows()) {
      const box = row.querySelector<HTMLElement>('[style*="min-height"]');
      expect(Number.parseFloat(box?.style.minHeight ?? '0')).toBeGreaterThanOrEqual(size.target);
      expect(row.querySelector('svg')).not.toBeNull();
    }
    web.unmount();
    const copyOnly = draw(fixtures.shareOpenCopyOnly);
    expect(drawn()).toEqual([[`${MENU}-copy-link`, 'Copy link']]);
    copyOnly.unmount();
    // Closed, nothing is offered.
    draw(fixtures.shareClosed);
    expect(rows()).toEqual([]);
    // No row names a platform.
    expect(JSON.stringify([fixtures.shareOpenWeb.items])).not.toMatch(/ios|android|web/iu);
  });

  it('the menu stands by its control on a wider screen', () => {
    draw(fixtures.shareOpenWeb, EXPANDED);
    expect(drawn()).toEqual([
      [`${MENU}-share-link`, 'Share link'],
      [`${MENU}-copy-link`, 'Copy link'],
    ]);
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Share');
  });

  it('selecting calls the view-model at once', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    draw({ ...fixtures.shareOpenWeb, onSelect, onClose });
    // The share starts inside the press itself: no timer and no effect stands between.
    fireEvent.click(screen.getByTestId(`${MENU}-copy-link`));
    expect(onSelect.mock.calls).toEqual([['copyLink']]);
    fireEvent.click(screen.getByTestId(`${MENU}-share-link`));
    expect(onSelect.mock.calls).toEqual([['copyLink'], ['shareLink']]);
    // Choosing an item does not close the menu: closing would give up the prepared share, and the
    // view-model closes the menu when the share ends.
    settle();
    expect(onClose).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
  });

  it('labels the two image items', () => {
    const items = ['shareImage', 'shareLink', 'copyLink', 'downloadImage'] as const;
    for (const at of [COMPACT, EXPANDED]) {
      const view = draw({ ...fixtures.shareOpenWeb, items }, at);
      // The image first, then the link, in the order the view-model lists them.
      expect(drawn()).toEqual([
        [`${MENU}-share-image`, 'Share image'],
        [`${MENU}-share-link`, 'Share link'],
        [`${MENU}-copy-link`, 'Copy link'],
        [`${MENU}-download-image`, 'Download image'],
      ]);
      // Each row keeps a finger's height, and carries its icon.
      for (const row of rows()) {
        const box = row.querySelector<HTMLElement>('[style*="min-height"]');
        expect(Number.parseFloat(box?.style.minHeight ?? '0')).toBeGreaterThanOrEqual(size.target);
        expect(row.querySelector('svg')).not.toBeNull();
      }
      // The two image rows are told apart by their drawings as well as their words.
      const drawing = (id: string): string | null =>
        screen.getByTestId(`${MENU}-${id}`).querySelector('path')?.getAttribute('d') ?? null;
      expect(drawing('share-image')).toBe(drawing('share-link'));
      expect(drawing('download-image')).not.toBe(drawing('share-image'));
      expect(drawing('download-image')).not.toBe(drawing('copy-link'));
      view.unmount();
    }
    // Only what the view-model lists is offered: an image row never arrives by itself.
    draw(fixtures.shareOpenWeb);
    expect(screen.queryByTestId(`${MENU}-share-image`)).toBeNull();
    expect(screen.queryByTestId(`${MENU}-download-image`)).toBeNull();
  });

  it('selecting an image item calls the view-model at once', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    draw({
      ...fixtures.shareOpenWeb,
      items: ['shareImage', 'shareLink', 'copyLink', 'downloadImage'],
      onSelect,
      onClose,
    });
    // The share starts inside the press itself: when the press handler returns, it has been asked for.
    fireEvent.click(screen.getByTestId(`${MENU}-share-image`));
    expect(onSelect.mock.calls).toEqual([['shareImage']]);
    fireEvent.click(screen.getByTestId(`${MENU}-download-image`));
    expect(onSelect.mock.calls).toEqual([['shareImage'], ['downloadImage']]);
    // Choosing an image does not close the menu: the view-model closes it when the share ends.
    settle();
    expect(onClose).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(4);
  });

  it('extra rows follow the module rows in order with their labels', () => {
    const extra = (id: 'repost' | 'shareToFollowers' | 'sendInMessage') => ({
      id,
      onSelect: () => undefined,
    });
    for (const at of [COMPACT, EXPANDED]) {
      // A post the viewer may repost.
      const post = draw(
        { ...fixtures.shareOpenWeb, extraItems: [extra('repost'), extra('sendInMessage')] },
        at,
      );
      expect(drawn()).toEqual([
        [`${MENU}-share-link`, 'Share link'],
        [`${MENU}-copy-link`, 'Copy link'],
        [`${MENU}-repost`, 'Repost'],
        [`${MENU}-send-in-message`, 'Send in a message'],
      ]);
      post.unmount();
      // An office, with its image rows: seven rows at most.
      const office = draw(
        {
          ...fixtures.shareOpenWeb,
          items: ['shareImage', 'shareLink', 'copyLink', 'downloadImage'],
          extraItems: [extra('repost'), extra('shareToFollowers'), extra('sendInMessage')],
        },
        at,
      );
      expect(drawn().slice(4)).toEqual([
        [`${MENU}-repost`, 'Repost'],
        [`${MENU}-share-to-followers`, 'Share with your followers'],
        [`${MENU}-send-in-message`, 'Send in a message'],
      ]);
      // Each row is a full target with its icon, drawn as its neighbours are: nothing destructive.
      const colors = new Set<string>();
      for (const row of rows()) {
        const box = row.querySelector<HTMLElement>('[style*="min-height"]');
        expect(Number.parseFloat(box?.style.minHeight ?? '0')).toBeGreaterThanOrEqual(size.target);
        expect(row.querySelector('svg')).not.toBeNull();
        colors.add(row.querySelector('path')?.getAttribute('stroke') ?? '');
      }
      expect(colors.size).toBe(1);
      office.unmount();
    }
  });

  it('while sharing is open what stays in the app stands first', () => {
    openSharing();
    draw({
      ...fixtures.shareOpenWeb,
      extraItems: [
        { id: 'repost', onSelect: () => undefined },
        { id: 'sendInMessage', onSelect: () => undefined },
      ],
    });
    expect(drawn().map(([, words]) => words)).toEqual([
      'Repost',
      'Send in a message',
      'Share link',
      'Copy link',
    ]);
  });

  it('no extra rows without extraItems', () => {
    draw({ ...fixtures.shareOpenWeb, extraItems: [] });
    expect(drawn()).toEqual([
      [`${MENU}-share-link`, 'Share link'],
      [`${MENU}-copy-link`, 'Copy link'],
    ]);
    for (const id of ['repost', 'share-to-followers', 'send-in-message']) {
      expect(screen.queryByTestId(`${MENU}-${id}`)).toBeNull();
    }
  });

  it('selecting an extra row calls its onSelect', () => {
    const onRepost = vi.fn();
    const onFollowers = vi.fn();
    const onMessage = vi.fn();
    const onSelect = vi.fn();
    const onClose = vi.fn();
    draw({
      ...fixtures.shareOpenWeb,
      extraItems: [
        { id: 'repost', onSelect: onRepost },
        { id: 'shareToFollowers', onSelect: onFollowers },
        { id: 'sendInMessage', onSelect: onMessage },
      ],
      onSelect,
      onClose,
    });
    fireEvent.click(screen.getByTestId(`${MENU}-repost`));
    expect(onRepost).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId(`${MENU}-share-to-followers`));
    expect(onFollowers).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId(`${MENU}-send-in-message`));
    expect(onMessage).toHaveBeenCalledTimes(1);
    // An extra row is no item of the device's: the view-model's own select is not asked, and the
    // row's action closes the menu itself, so no second close follows it.
    settle();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onRepost).toHaveBeenCalledTimes(1);
  });

  it('row ids end in -repost, -share-to-followers, -send-in-message', () => {
    draw({
      ...fixtures.shareOpenPhone,
      extraItems: [
        { id: 'repost', onSelect: () => undefined },
        { id: 'shareToFollowers', onSelect: () => undefined },
        { id: 'sendInMessage', onSelect: () => undefined },
      ],
    });
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual([
      'safety.share-menu-share-link',
      'safety.share-menu-repost',
      'safety.share-menu-share-to-followers',
      'safety.share-menu-send-in-message',
    ]);
  });

  it('dismissing the menu closes it through the view-model', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    draw({ ...fixtures.shareOpenWeb, onSelect, onClose });
    fireEvent.click(screen.getByTestId(`${MENU}-scrim`));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    // An item chosen after a dismissal still closes nothing by itself.
    fireEvent.click(screen.getByTestId(`${MENU}-share-link`));
    settle();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls).toEqual([['shareLink']]);
  });

  it('copied and failed show their toasts once per notice', () => {
    const past = motion.duration.toastHold + motion.duration.fade * 2;
    const view = draw(fixtures.shareOpenWeb);
    expect(screen.queryByTestId('toast')).toBeNull();
    // The link was copied: the menu closes and a quiet confirmation says so.
    view.rerender(<Anchored vm={fixtures.shareCopied} />);
    const copied = screen.getByTestId('toast');
    expect(copied.textContent).toBe('Link copied');
    expect(copied.getAttribute('role')).toBe('status');
    act(() => {
      vi.advanceTimersByTime(past);
    });
    expect(screen.queryByTestId('toast')).toBeNull();
    // The same notice drawn again is not said again.
    view.rerender(<Anchored vm={{ ...fixtures.shareCopied }} />);
    expect(screen.queryByTestId('toast')).toBeNull();
    // A share that failed interrupts, and the menu keeps its items.
    view.rerender(
      <Anchored vm={{ ...fixtures.shareFailed, notice: { seq: 2, kind: 'failed' } }} />,
    );
    const failed = screen.getByTestId('toast');
    expect(failed.textContent).toBe("Couldn't share. Try another way.");
    expect(failed.getAttribute('role')).toBe('alert');
    expect(screen.getAllByText("Couldn't share. Try another way.")).toHaveLength(1);
    settle();
    expect(rows()).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(past);
    });
    // A second failure is a new notice.
    view.rerender(
      <Anchored vm={{ ...fixtures.shareFailed, notice: { seq: 3, kind: 'failed' } }} />,
    );
    expect(screen.getByTestId('toast').textContent).toBe("Couldn't share. Try another way.");
    act(() => {
      vi.advanceTimersByTime(past);
    });
    view.unmount();
    // A menu first drawn beside an old notice says nothing.
    draw(fixtures.shareCopied);
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});
