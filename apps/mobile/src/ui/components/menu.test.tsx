import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Dialog } from './dialog';
import { Menu } from './menu';
import type { MenuProps } from './menu';
import { GROUND, PREVIEW, STATES } from './menu.fixtures';
import { Pressable } from './pressable';
import { Sheet } from './sheet';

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

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'otherPost',
  'ownPost',
  'noIcons',
  'sevenItems',
  'longLabel',
  'panel',
] as const;

const ALL: Readonly<Record<StateName, MenuProps>> = STATES;

const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const ANCHOR = 'probe.anchor';

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(...COMPACT);
});

afterEach(() => {
  vi.useRealTimers();
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** A menu and the control it stands by. */
function Anchored({ props }: { props: MenuProps }): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  return (
    <>
      <View ref={anchor} testID={ANCHOR} />
      <Menu {...props} anchor={anchor} />
    </>
  );
}

/** Renders one menu, in place of whatever was drawn before, in a window of the given size. */
function draw(
  props: MenuProps,
  at: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  setViewport(...at);
  renderWithProviders(<Anchored props={props} />, options);
  // An overlay arrives over its one short fade.
  act(() => {
    vi.advanceTimersByTime(500);
  });
  return screen.getByRole('menu');
}

/** The rows of the menu on the page, in order. */
function rows(): HTMLElement[] {
  return screen.getAllByRole('menuitem');
}

/** The box a row draws: its height, its padding, its gap. */
function boxOf(row: HTMLElement): HTMLElement {
  const box = row.querySelector<HTMLElement>('[style*="min-height"]');
  if (box === null) {
    throw new Error('the row draws no box');
  }
  return box;
}

describe('Menu', () => {
  it('stays as it opened, with its rows and the focus, while the window changes its width', () => {
    for (const [from, to] of [
      [COMPACT, MEDIUM],
      [EXPANDED, COMPACT],
    ] as const) {
      const menu = draw(ALL.otherPost, from);
      const [, second] = rows();
      second?.focus();
      for (const [width, height] of [to, from]) {
        setViewport(width, height);
        expect(screen.getByRole('menu')).toBe(menu);
        expect(document.activeElement).toBe(second);
      }
    }
  });

  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const at of [COMPACT, EXPANDED]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const menu = draw(props, at, { theme });
          const name = `${state} ${theme} ${String(at[0])}`;
          expect(menu.getAttribute('aria-label'), name).toBe(STATES[state].label);
          expect(
            rows().map((row) => row.textContent),
            name,
          ).toEqual(props.items.map((item) => item.label + (item.value ?? '')));
          for (const [index, item] of props.items.entries()) {
            const row = rows()[index];
            const label = row === undefined ? null : within(row).getByText(item.label);
            // The label in `body`; a destructive row in the danger color, any other in the text color.
            expect(label?.style.color, name).toBe(
              written(item.destructive === true ? color[theme].danger : color[theme].text),
            );
            expect(parseFloat(label?.style.fontSize ?? ''), name).toBe(
              // The panel is a popover's form; on a phone every menu is a sheet of body rows.
              props.form === 'panel' && at === EXPANDED
                ? typography.label.style.fontSize
                : typography.body.style.fontSize,
            );
            // An icon only where the action has one.
            expect(row?.querySelector('svg') !== null, name).toBe(item.icon !== undefined);
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.otherPost.items.map((item) => [item.id, item.label, item.icon])).toEqual([
      ['share', 'Share', 'share'],
      ['report', 'Report', 'report'],
      ['block', 'Block', 'block'],
    ]);
    expect(STATES.otherPost.items[2].destructive).toBe(true);
    expect(STATES.ownPost.items.map((item) => [item.label, item.icon])).toEqual([
      ['Share', 'share'],
      ['Delete', 'trash'],
    ]);
    expect(STATES.ownPost.items[1].destructive).toBe(true);
    expect(STATES.noIcons.items.every((item) => !('icon' in item))).toBe(true);
    expect(STATES.sevenItems.items).toHaveLength(7);
    expect(STATES.longLabel.items[1].label).toHaveLength(60);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const menu = draw(ALL[state]);
      expect(screen.getByRole('menu', { name: STATES[state].label }), state).toBe(menu);
      for (const [index, item] of ALL[state].items.entries()) {
        // A choice named at the end of the row is part of the row's name.
        expect(rows()[index]?.getAttribute('aria-label'), state).toBe(
          item.value === undefined ? item.label : `${item.label}, ${item.value}`,
        );
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      expect(props.testID, state).toMatch(TEST_ID);
      expect(props.testID, state).toBe(`gallery.menu-${kebab(state)}`);
      draw(props);
      expect(screen.getByTestId(props.testID), state).toBeTruthy();
      for (const item of props.items) {
        expect(screen.getByTestId(`${props.testID}-${item.id}`), state).toBeTruthy();
      }
    }
  });

  it('respects reduced motion', () => {
    for (const at of [COMPACT, EXPANDED]) {
      const menu = draw(STATES.otherPost, at, { reducedMotion: true });
      // The rows are there, and nothing in the menu is scaled, turned or moved.
      expect(rows()).toHaveLength(3);
      const moved = [...menu.querySelectorAll<HTMLElement>('*')]
        .map((part) => part.style.transform)
        .filter((transform) => transform !== '' && transform !== 'scale(1)');
      expect(moved).toEqual([]);
    }
  });

  it('a sheet on phones', () => {
    const menu = draw(STATES.otherPost, COMPACT);
    // The sheet's frame holds the menu, with no title of its own.
    const sheet = screen.getByTestId('gallery.menu-other-post');
    expect(sheet.contains(menu)).toBe(true);
    expect(screen.getByTestId('gallery.menu-other-post-grabber')).toBeTruthy();
    expect(within(sheet).queryByRole('heading')).toBeNull();
    expect(screen.getByRole('menu', { name: 'Post actions' })).toBe(menu);
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual([
      'gallery.menu-other-post-share',
      'gallery.menu-other-post-report',
      'gallery.menu-other-post-block',
    ]);
    // Rows as high as a list row, 16 at the sides, the icon 12 before the label.
    for (const row of rows()) {
      const box = boxOf(row);
      expect(box.style.minHeight).toBe(`${String(size.listRowMin)}px`);
      expect(box.style.paddingLeft).toBe(`${String(space.x4)}px`);
      expect(box.style.paddingRight).toBe(`${String(space.x4)}px`);
      expect(box.style.columnGap).toBe(`${String(space.x3)}px`);
      expect(row.querySelector('svg')?.getAttribute('width')).toBe(String(size.icon.medium));
      // No line is drawn between two rows.
      expect(box.style.borderBottomWidth).toBe('');
      expect(box.style.borderTopWidth).toBe('');
    }
  });

  it('a row with no icon keeps the room of one beside rows that have one', () => {
    const { otherPost, noIcons } = STATES;
    const mixed = {
      ...otherPost,
      items: [...otherPost.items.slice(0, 1), { id: 'why', label: 'Why', onSelect: vi.fn() }],
    };
    for (const at of [COMPACT, EXPANDED]) {
      draw(mixed, at);
      const [first, second] = rows();
      if (first === undefined || second === undefined) throw new Error('the menu has two rows');
      const room = boxOf(second).firstElementChild;
      expect(first.querySelector('svg')?.getAttribute('width')).toBe(String(size.icon.medium));
      expect(room instanceof HTMLElement && room.style.width).toBe(`${String(size.icon.medium)}px`);
      expect(room?.textContent).toBe('');
      // A menu with no icons at all keeps no room for one.
      draw(noIcons, at);
      for (const row of rows()) expect(boxOf(row).firstElementChild?.textContent).not.toBe('');
    }
  });

  it('a popover on wider screens', () => {
    const menu = draw(STATES.otherPost, EXPANDED);
    // The popover's surface holds the menu and is named as it is; a list of rows keeps
    // a small margin round them.
    const surface = screen.getByTestId('gallery.menu-other-post');
    expect(surface.getAttribute('role')).toBe('dialog');
    expect(surface.getAttribute('aria-label')).toBe('Post actions');
    expect(surface.contains(menu)).toBe(true);
    expect(surface.style.borderRadius).toBe(`${String(radius.row)}px`);
    expect(screen.queryByTestId('gallery.menu-other-post-grabber')).toBeNull();
    expect(screen.getByTestId('gallery.menu-other-post-backdrop')).toBeTruthy();
    // The same rows, at the compact height.
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual([
      'gallery.menu-other-post-share',
      'gallery.menu-other-post-report',
      'gallery.menu-other-post-block',
    ]);
    for (const row of rows()) {
      expect(boxOf(row).style.minHeight).toBe(`${String(size.listRowCompact)}px`);
      // The words stand 16 from the popover's edge, 8 of it round the row's own fill.
      expect(boxOf(row).style.paddingLeft).toBe(`${String(space.x2)}px`);
    }
  });

  it('is a popover of menu items at medium', () => {
    const menu = draw(STATES.otherPost, MEDIUM);
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(STATES.otherPost.items.length);
    // The popover's surface holds it: no sheet, so no grabber and nothing in it named Close.
    const surface = screen.getByTestId(STATES.otherPost.testID);
    expect(surface.getAttribute('role')).toBe('dialog');
    expect(surface.contains(menu)).toBe(true);
    expect(screen.getByTestId(`${STATES.otherPost.testID}-backdrop`)).toBeTruthy();
    expect(screen.queryByTestId(`${STATES.otherPost.testID}-grabber`)).toBeNull();
    expect(within(surface).queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('does not fix the height of its text, and keeps room round a label that wraps', () => {
    for (const at of [COMPACT, MEDIUM, EXPANDED]) {
      draw(STATES.otherPost, at);
      for (const row of rows()) {
        const box = boxOf(row);
        // As high as a target at least, and as much higher as its label needs.
        expect(box.style.height).toBe('');
        expect(box.style.maxHeight).toBe('');
        expect(parseFloat(box.style.minHeight)).toBeGreaterThanOrEqual(size.listRowCompact);
        // Two lines of a label never touch the rows above and below.
        expect(box.style.paddingTop).toBe(`${String(space.x2)}px`);
        expect(box.style.paddingBottom).toBe(`${String(space.x2)}px`);
      }
    }
  });

  it('a closed menu draws nothing', () => {
    for (const at of [COMPACT, EXPANDED]) {
      cleanup();
      setViewport(at[0], at[1]);
      renderWithProviders(<Anchored props={{ ...STATES.otherPost, open: false }} />);
      expect(screen.queryByRole('menu')).toBeNull();
      expect(screen.queryAllByRole('menuitem')).toEqual([]);
    }
  });

  it('select closes, then acts', () => {
    for (const at of [COMPACT, EXPANDED]) {
      const order: string[] = [];
      const items = STATES.otherPost.items.map((item) => ({
        ...item,
        onSelect: () => {
          order.push(`select ${item.id}`);
        },
      }));
      draw(
        {
          ...STATES.otherPost,
          items,
          onClose: () => {
            order.push('close');
          },
        },
        at,
      );
      fireEvent.click(screen.getByRole('menuitem', { name: 'Report' }));
      expect(order).toEqual(['close', 'select report']);
    }
  });

  it('what a row opens finds the menu gone', () => {
    for (const at of [COMPACT, EXPANDED]) {
      const SHEET = 'probe.next';
      function Chain(): JSX.Element {
        const anchor = useRef<HostInstance>(null);
        const [menu, setMenu] = useState(true);
        const [next, setNext] = useState(false);
        const items = STATES.otherPost.items.map((item) => ({
          ...item,
          onSelect: () => {
            setNext(true);
          },
        }));
        return (
          <>
            <View ref={anchor} testID={ANCHOR} />
            <Menu
              {...STATES.otherPost}
              open={menu}
              items={items}
              anchor={anchor}
              onClose={() => {
                setMenu(false);
              }}
            />
            <Sheet
              open={next}
              onClose={() => {
                setNext(false);
              }}
              title="Next"
              testID={SHEET}
            >
              <View />
            </Sheet>
          </>
        );
      }
      cleanup();
      setViewport(at[0], at[1]);
      renderWithProviders(<Chain />);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Report' }));
      // The menu does not stay for its way out: a phone cannot put the next layer up beside one
      // it is still taking down.
      expect(screen.queryByRole('menu'), String(at[0])).toBeNull();
      expect(screen.queryByTestId(SHEET), String(at[0])).not.toBeNull();
    }
  });

  it('the menu is opened from its control, which takes the focus back when the menu closes', () => {
    for (const at of [COMPACT, EXPANDED]) {
      function Held(): JSX.Element {
        const anchor = useRef<HostInstance>(null);
        const [open, setOpen] = useState(false);
        return (
          <>
            <Pressable
              ref={anchor}
              role="button"
              label="More"
              testID={ANCHOR}
              onPress={() => {
                setOpen(true);
              }}
            >
              <View />
            </Pressable>
            <Menu
              {...STATES.otherPost}
              open={open}
              anchor={anchor}
              onClose={() => {
                setOpen(false);
              }}
            />
          </>
        );
      }
      cleanup();
      setViewport(at[0], at[1]);
      renderWithProviders(<Held />);
      const focused = (): string | null =>
        document.activeElement?.getAttribute('data-testid') ?? null;
      // Opened by a pointer, in a browser where a press does not focus a button.
      expect(focused(), String(at[0])).not.toBe(ANCHOR);
      fireEvent.click(screen.getByTestId(ANCHOR));
      act(() => {
        vi.advanceTimersByTime(500);
      });
      // The menu has the focus while it is up.
      expect(screen.getByTestId(STATES.otherPost.testID).contains(document.activeElement)).toBe(
        true,
      );
      fireEvent.click(screen.getByRole('menuitem', { name: 'Report' }));
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(screen.queryByRole('menu'), String(at[0])).toBeNull();
      expect(focused(), String(at[0])).toBe(ANCHOR);
    }
  });

  it('a layer a row opens gives the focus back to the control of the menu', () => {
    for (const at of [COMPACT, EXPANDED]) {
      const NEXT = 'probe.next';
      function Chain(): JSX.Element {
        const anchor = useRef<HostInstance>(null);
        const [menu, setMenu] = useState(true);
        const [next, setNext] = useState(false);
        const items = STATES.otherPost.items.map((item) => ({
          ...item,
          onSelect: () => {
            setNext(true);
          },
        }));
        return (
          <>
            <Pressable ref={anchor} role="button" label="More" testID={ANCHOR}>
              <View />
            </Pressable>
            <Menu
              {...STATES.otherPost}
              open={menu}
              items={items}
              anchor={anchor}
              onClose={() => {
                setMenu(false);
              }}
            />
            <Dialog
              open={next}
              onClose={() => {
                setNext(false);
              }}
              title="Next"
              actions={[
                {
                  label: 'Cancel',
                  variant: 'quiet',
                  onPress: () => {
                    setNext(false);
                  },
                  testID: `${NEXT}-cancel`,
                },
              ]}
              testID={NEXT}
            />
          </>
        );
      }
      cleanup();
      setViewport(at[0], at[1]);
      renderWithProviders(<Chain />);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      const row = screen.getByRole('menuitem', { name: 'Report' });
      act(() => {
        row.focus();
      });
      fireEvent.click(row);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      // The dialog is up and holds the focus.
      const dialog = screen.getByTestId(NEXT);
      expect(dialog.contains(document.activeElement), String(at[0])).toBe(true);
      fireEvent.click(screen.getByTestId(`${NEXT}-cancel`));
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.queryByTestId(NEXT), String(at[0])).toBeNull();
      // Not on the row, which left with the menu, and not on nothing.
      expect(document.activeElement?.getAttribute('data-testid'), String(at[0])).toBe(ANCHOR);
    }
  });

  it('a menu its caller keeps open acts all the same, and keeps the focus', () => {
    const onSelect = vi.fn();
    const items = STATES.otherPost.items.map((item) => ({ ...item, onSelect }));
    draw({ ...STATES.otherPost, items }, EXPANDED);
    const row = screen.getByRole('menuitem', { name: 'Report' });
    act(() => {
      row.focus();
    });
    fireEvent.click(row);
    fireEvent.click(row);
    // Once for each choice, and the row that was pressed still has the focus.
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(row);
  });

  it('opens again after a row was chosen', () => {
    const view = renderWithProviders(<Anchored props={STATES.otherPost} />);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Report' }));
    // Whoever holds the menu open after a choice keeps it: only closing takes it down.
    expect(screen.queryByRole('menu')).not.toBeNull();
    view.rerender(<Anchored props={{ ...STATES.otherPost, open: false }} />);
    expect(screen.queryByRole('menu')).toBeNull();
    view.rerender(<Anchored props={STATES.otherPost} />);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(rows()).toHaveLength(STATES.otherPost.items.length);
  });

  it('a menu closed by itself stays for its way out', () => {
    const view = renderWithProviders(<Anchored props={STATES.otherPost} />);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    view.rerender(<Anchored props={{ ...STATES.otherPost, open: false }} />);
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet - 1);
    });
    expect(screen.queryByRole('menu')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('destructive comes last in danger', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(STATES.otherPost, COMPACT, { theme });
      const last = rows().at(-1);
      expect(last?.getAttribute('data-testid')).toBe('gallery.menu-other-post-block');
      expect(last === undefined ? null : within(last).getByText('Block').style.color).toBe(
        written(color[theme].danger),
      );
      // Its icon with it.
      expect(last?.querySelector('path')?.getAttribute('stroke')).toBe(color[theme].danger);
      // The rows before it are in the text color.
      const first = rows()[0];
      expect(first === undefined ? null : within(first).getByText('Share').style.color).toBe(
        written(color[theme].text),
      );
    }
  });

  it('limits', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const select = (): void => undefined;
    const eight = Array.from({ length: 8 }, (_, at) => ({
      id: `action-${String(at)}`,
      label: `Action ${String(at)}`,
      onSelect: select,
    }));
    expect(() => draw({ ...STATES.otherPost, items: eight })).toThrow(/at most seven/);
    // Seven are the most a menu holds.
    expect(() => draw({ ...STATES.otherPost, items: eight.slice(0, 7) })).not.toThrow();
    expect(() =>
      draw({
        ...STATES.otherPost,
        items: [
          { id: 'block', label: 'Block', destructive: true, onSelect: select },
          { id: 'share', label: 'Share', onSelect: select },
        ],
      }),
    ).toThrow(/comes last/);
    errors.mockRestore();
  });

  it('keeps one enabled stop when offline actions are disabled', () => {
    const items = STATES.sevenItems.items.map((item, index) => ({
      ...item,
      disabled: index !== 1 && index !== 4,
    }));
    draw({ ...STATES.sevenItems, items }, EXPANDED);
    const stops = () => rows().filter((row) => row.tabIndex === 0);
    const copy = screen.getByRole('menuitem', { name: 'Copy link' });
    const mute = screen.getByRole('menuitem', { name: 'Mute' });
    expect(stops()).toEqual([copy]);
    act(() => {
      copy.focus();
    });
    for (const [key, expected] of [
      ['ArrowDown', mute],
      ['ArrowDown', mute],
      ['Home', copy],
      ['End', mute],
      ['ArrowUp', copy],
    ] as const) {
      fireEvent.keyDown(document.activeElement ?? document.body, { key });
      expect(document.activeElement, key).toBe(expected);
      expect(stops()).toEqual([expected]);
    }
  });

  it('keeps the dismissal motion after an action leaves the menu open', () => {
    function Held(): JSX.Element {
      const [open, setOpen] = useState(true);
      const [selected, setSelected] = useState(false);
      return (
        <Anchored
          props={{
            ...STATES.otherPost,
            open,
            onClose: () => {
              setOpen(false);
            },
            items: STATES.otherPost.items.map((item) => ({
              ...item,
              onSelect: () => {
                setSelected(true);
                setOpen(true);
              },
              disabled: selected && item.id === 'report',
            })),
          }}
        />
      );
    }
    renderWithProviders(<Held />);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Report' }));
    expect(screen.getByRole('menuitem', { name: 'Report' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    fireEvent.click(screen.getByTestId('gallery.menu-other-post-grabber'));
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet - 1);
    });
    expect(screen.queryByRole('menu')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('one stop in the Tab order, moved through with the arrows', () => {
    draw(STATES.otherPost, EXPANDED);
    const focused = (): string | null =>
      document.activeElement?.getAttribute('data-testid') ?? null;
    const key = (name: string): boolean =>
      fireEvent.keyDown(document.activeElement ?? document.body, { key: name });
    // The first row alone takes the Tab key.
    expect(rows().map((row) => row.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    act(() => {
      rows()[0]?.focus();
    });
    expect(key('ArrowDown')).toBe(false);
    expect(focused()).toBe('gallery.menu-other-post-report');
    expect(rows().map((row) => row.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    key('End');
    expect(focused()).toBe('gallery.menu-other-post-block');
    // Down on the last row stays: nothing wraps.
    key('ArrowDown');
    expect(focused()).toBe('gallery.menu-other-post-block');
    key('Home');
    expect(focused()).toBe('gallery.menu-other-post-share');
    key('ArrowUp');
    expect(focused()).toBe('gallery.menu-other-post-share');
  });
});
