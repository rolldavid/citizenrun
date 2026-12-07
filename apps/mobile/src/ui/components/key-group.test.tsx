import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { KeyGroup, menuRowAfterKey } from './key-group';
import type { KeyGroupKey, KeyGroupProps } from './key-group';
import { Pressable } from './pressable';
import { Text } from './text';

const GROUP = 'probe.key-group';
const FIRST = 'probe.key-group-first';
const SECOND = 'probe.key-group-second';

/** Renders a group of two options, each a press target of its own. */
function draw(given: Partial<KeyGroupProps> & Pick<KeyGroupProps, 'onKeyDown'>): HTMLElement {
  cleanup();
  renderWithProviders(
    <KeyGroup role="radiogroup" accessibilityLabel="Theme" testID={GROUP} {...given}>
      <Pressable role="radio" label="Light" testID={FIRST}>
        <Text role="body">Light</Text>
      </Pressable>
      <Pressable role="radio" label="Dark" focusable={false} testID={SECOND}>
        <Text role="body">Dark</Text>
      </Pressable>
    </KeyGroup>,
  );
  return screen.getByTestId(GROUP);
}

/** Gives the option focus, as Tab or a group's own key handling does. */
function focus(testID: string): HTMLElement {
  const option = screen.getByTestId(testID);
  act(() => {
    option.focus();
  });
  return option;
}

describe('KeyGroup', () => {
  it('keys bubble to the group', () => {
    const keys: string[] = [];
    draw({
      onKeyDown: (event) => {
        keys.push(event.key);
      },
    });
    fireEvent.keyDown(focus(FIRST), { key: 'ArrowDown' });
    // An option out of the Tab order holds the focus the group gives it, and its keys arrive too.
    fireEvent.keyDown(focus(SECOND), { key: 'ArrowUp' });
    fireEvent.keyDown(focus(SECOND), { key: 'f' });
    expect(keys).toEqual(['ArrowDown', 'ArrowUp', 'f']);
  });

  it('the group stops what the page would do with a key, and only when it asks', () => {
    draw({
      onKeyDown: (event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
        }
      },
    });
    // fireEvent answers false for an event that was cancelled.
    expect(fireEvent.keyDown(focus(FIRST), { key: 'ArrowDown' })).toBe(false);
    expect(fireEvent.keyDown(focus(FIRST), { key: 'Tab' })).toBe(true);
  });

  it('a shortcut of the browser or the system never reaches the group', () => {
    const onKeyDown = vi.fn<(event: KeyGroupKey) => void>((event) => {
      event.preventDefault();
    });
    draw({ onKeyDown });
    const option = focus(FIRST);
    expect(fireEvent.keyDown(option, { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(fireEvent.keyDown(option, { key: 'r', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(option, { key: 'f', ctrlKey: true })).toBe(true);
    expect(onKeyDown).not.toHaveBeenCalled();
    // Shift is no shortcut: it types a capital.
    expect(fireEvent.keyDown(option, { key: 'F', shiftKey: true })).toBe(false);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown.mock.calls[0]?.[0].key).toBe('F');
  });

  it('has a role and a name', () => {
    const group = draw({ onKeyDown: vi.fn() });
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBe(group);
    // The group itself is no stop in the Tab order: its one option is.
    expect(group.hasAttribute('tabindex')).toBe(false);
    const list = draw({ role: 'listbox', onKeyDown: vi.fn() });
    expect(list.getAttribute('role')).toBe('listbox');
    expect(list.hasAttribute('tabindex')).toBe(false);
  });

  it('a tablist', () => {
    const keys: string[] = [];
    const group = draw({
      role: 'tablist',
      accessibilityLabel: 'Profile sections',
      onKeyDown: (event) => {
        keys.push(event.key);
      },
    });
    expect(screen.getByRole('tablist', { name: 'Profile sections' })).toBe(group);
    expect(group.hasAttribute('tabindex')).toBe(false);
    // The keys of the tab in focus reach the row.
    fireEvent.keyDown(focus(FIRST), { key: 'ArrowLeft' });
    fireEvent.keyDown(focus(SECOND), { key: 'Home' });
    expect(keys).toEqual(['ArrowLeft', 'Home']);
  });

  it('menu rows move with arrows', () => {
    const ROWS = ['Share', 'Report', 'Block'] as const;
    const rowId = (at: number): string => `probe.key-group-row-${String(at)}`;
    /** A menu as its consumer builds it: the group tells it the key, and it moves the focus. */
    function Rows(): JSX.Element {
      const [active, setActive] = useState(0);
      return (
        <KeyGroup
          role="menu"
          accessibilityLabel="Post actions"
          testID={GROUP}
          onKeyDown={(event) => {
            const next = menuRowAfterKey(event.key, active, ROWS.length);
            if (next === null) {
              return;
            }
            event.preventDefault();
            setActive(next);
            screen.getByTestId(rowId(next)).focus();
          }}
        >
          {ROWS.map((row, at) => (
            <Pressable
              key={row}
              role="menuitem"
              label={row}
              focusable={at === active}
              testID={rowId(at)}
            >
              <Text role="body">{row}</Text>
            </Pressable>
          ))}
        </KeyGroup>
      );
    }
    cleanup();
    renderWithProviders(<Rows />);
    const group = screen.getByRole('menu', { name: 'Post actions' });
    expect(group).toBe(screen.getByTestId(GROUP));
    expect(screen.getAllByRole('menuitem')).toHaveLength(3);
    const key = (name: string): boolean =>
      fireEvent.keyDown(document.activeElement ?? group, { key: name });
    const focused = (): string | null =>
      document.activeElement?.getAttribute('data-testid') ?? null;

    focus(rowId(0));
    // Down to the second row, and Up back.
    expect(key('ArrowDown')).toBe(false);
    expect(focused()).toBe(rowId(1));
    key('ArrowUp');
    expect(focused()).toBe(rowId(0));
    // Up on the first row stays.
    key('ArrowUp');
    expect(focused()).toBe(rowId(0));
    // End to the last, and Down there stays: nothing wraps.
    key('End');
    expect(focused()).toBe(rowId(2));
    key('ArrowDown');
    expect(focused()).toBe(rowId(2));
    // Home to the first.
    key('Home');
    expect(focused()).toBe(rowId(0));
    // The row in focus is the menu's one stop in the Tab order.
    expect(screen.getByTestId(rowId(0)).getAttribute('tabindex')).toBe('0');
    expect(screen.getByTestId(rowId(1)).getAttribute('tabindex')).toBe('-1');
    // Any other key is left to the page.
    expect(key('Tab')).toBe(true);
    expect(key('a')).toBe(true);
    expect(focused()).toBe(rowId(0));
  });

  it('the row a key moves a menu to', () => {
    expect(menuRowAfterKey('ArrowDown', 0, 3)).toBe(1);
    expect(menuRowAfterKey('ArrowDown', 2, 3)).toBe(2);
    expect(menuRowAfterKey('ArrowUp', 2, 3)).toBe(1);
    expect(menuRowAfterKey('ArrowUp', 0, 3)).toBe(0);
    expect(menuRowAfterKey('Home', 2, 3)).toBe(0);
    expect(menuRowAfterKey('End', 0, 3)).toBe(2);
    // Left and Right move nothing in a list that stands upright, and an empty menu has no row.
    expect(menuRowAfterKey('ArrowLeft', 1, 3)).toBeNull();
    expect(menuRowAfterKey('ArrowRight', 1, 3)).toBeNull();
    expect(menuRowAfterKey('Enter', 1, 3)).toBeNull();
    expect(menuRowAfterKey('ArrowDown', 0, 0)).toBeNull();
  });
});
