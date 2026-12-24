import { act, cleanup, screen } from '@testing-library/react';
import { createElement, useEffect } from 'react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders } from '@/test/render';
import { ListCell, ListKeyboardScope } from '@/ui/components/list';
import { useActiveShortcuts } from '@/ui/shortcuts';

import { FeedItemShortcuts } from './feed-item-shortcuts';
import type { FeedItemShortcutsProps } from './feed-item-shortcuts';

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

const CELL = 'feed.list-cell';
const INNER = 'probe.inner';

const OPEN = 'Enter: Open this item';
const LIKE = 'l: Like this post, or undo the like';
const BOOKMARK = 'b: Bookmark this office, or remove the bookmark';

/** The keys that are live, as the shortcut list would name them. */
const live = { keys: [] as string[] };

function LiveKeys(): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    live.keys = list.map((entry) => `${entry.key}: ${entry.description}`);
  }, [list]);
  return null;
}

/** The item's keys among the live ones: the provider's own `?` is always there. */
function itemKeys(): string[] {
  return live.keys.filter((entry) => !entry.startsWith('?'));
}

function pressKey(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

type Actions = { open: () => void; like: () => void; bookmark: () => void };

function actions(): Actions {
  return { open: vi.fn(), like: vi.fn(), bookmark: vi.fn() };
}

const NONE: FeedItemShortcutsProps = {
  open: null,
  like: null,
  bookmark: null,
  writesEnabled: true,
  screenFocused: true,
};

/** One cell of a list with keyboard items: the item's keys and a control inside it. */
function Cell({
  active = true,
  ...props
}: Partial<FeedItemShortcutsProps> & { active?: boolean }): JSX.Element {
  return (
    <>
      <ListKeyboardScope active={active}>
        <ListCell itemKey="fixture" position={1} testID={CELL}>
          <FeedItemShortcuts {...NONE} {...props} />
          {createElement('button', { type: 'button', 'data-testid': INNER })}
        </ListCell>
      </ListKeyboardScope>
      <LiveKeys />
    </>
  );
}

function draw(element: JSX.Element): ReturnType<typeof renderWithProviders> {
  cleanup();
  live.keys = [];
  return renderWithProviders(element);
}

/** Focus on the cell itself, or on the control inside it. */
function focus(where: 'self' | 'within'): void {
  act(() => {
    screen.getByTestId(where === 'self' ? CELL : INNER).focus();
  });
}

describe('FeedItemShortcuts', () => {
  it('Enter only when the cell itself has focus', () => {
    const { open } = actions();
    draw(<Cell open={open} />);
    focus('self');
    expect(itemKeys()).toEqual([OPEN]);
    pressKey('Enter');
    expect(open).toHaveBeenCalledTimes(1);
    // A focused control inside the cell answers Enter itself: the registry's Enter is off.
    focus('within');
    expect(itemKeys()).toEqual([]);
    pressKey('Enter');
    expect(open).toHaveBeenCalledTimes(1);
    // A box that opens nothing has no Enter.
    draw(<Cell open={null} />);
    focus('self');
    expect(itemKeys()).toEqual([]);
  });

  it('L likes a focused post', () => {
    const { like } = actions();
    draw(<Cell like={like} />);
    focus('within');
    expect(itemKeys()).toEqual([LIKE]);
    pressKey('l');
    expect(like).toHaveBeenCalledTimes(1);
    // The upper-case letter is the same key.
    pressKey('L');
    expect(like).toHaveBeenCalledTimes(2);
    focus('self');
    pressKey('l');
    expect(like).toHaveBeenCalledTimes(3);
    // Shown from the device with no connection, the toggle is off and so is its key.
    draw(<Cell like={like} writesEnabled={false} />);
    focus('within');
    expect(itemKeys()).toEqual([]);
    pressKey('l');
    expect(like).toHaveBeenCalledTimes(3);
  });

  it('B bookmarks a focused office', () => {
    const { bookmark } = actions();
    draw(<Cell bookmark={bookmark} />);
    focus('self');
    expect(itemKeys()).toEqual([BOOKMARK]);
    pressKey('b');
    expect(bookmark).toHaveBeenCalledTimes(1);
    draw(<Cell bookmark={null} />);
    focus('self');
    expect(itemKeys()).toEqual([]);
    draw(<Cell bookmark={bookmark} writesEnabled={false} />);
    focus('self');
    expect(itemKeys()).toEqual([]);
    pressKey('b');
    expect(bookmark).toHaveBeenCalledTimes(1);
  });

  it('nothing without focus', () => {
    const { open, like, bookmark } = actions();
    // In a cell that does not have the focus.
    draw(<Cell open={open} like={like} bookmark={bookmark} />);
    expect(itemKeys()).toEqual([]);
    // And outside any list cell.
    draw(
      <>
        <FeedItemShortcuts {...NONE} open={open} like={like} bookmark={bookmark} />
        <LiveKeys />
      </>,
    );
    expect(itemKeys()).toEqual([]);
    for (const key of ['Enter', 'l', 'b']) {
      pressKey(key);
    }
    expect(open).not.toHaveBeenCalled();
    expect(like).not.toHaveBeenCalled();
    expect(bookmark).not.toHaveBeenCalled();
  });

  it('an inactive list registers nothing', () => {
    const { open, like, bookmark } = actions();
    draw(<Cell active={false} open={open} like={like} bookmark={bookmark} />);
    focus('self');
    expect(document.activeElement).toBe(screen.getByTestId(CELL));
    expect(itemKeys()).toEqual([]);
    for (const key of ['Enter', 'l', 'b']) {
      pressKey(key);
    }
    expect(open).not.toHaveBeenCalled();
    expect(like).not.toHaveBeenCalled();
    expect(bookmark).not.toHaveBeenCalled();
  });

  it('a covered screen registers nothing', () => {
    const { open, like, bookmark } = actions();
    const view = draw(<Cell open={open} like={like} bookmark={bookmark} screenFocused={false} />);
    focus('self');
    expect(itemKeys()).toEqual([]);
    for (const key of ['Enter', 'l', 'b']) {
      pressKey(key);
    }
    expect(open).not.toHaveBeenCalled();
    expect(like).not.toHaveBeenCalled();
    expect(bookmark).not.toHaveBeenCalled();
    // In front again, the same cell answers all three.
    view.rerender(<Cell open={open} like={like} bookmark={bookmark} screenFocused={true} />);
    expect(itemKeys()).toEqual([OPEN, LIKE, BOOKMARK]);
    pressKey('Enter');
    pressKey('l');
    pressKey('b');
    expect(open).toHaveBeenCalledTimes(1);
    expect(like).toHaveBeenCalledTimes(1);
    expect(bookmark).toHaveBeenCalledTimes(1);
  });
});
