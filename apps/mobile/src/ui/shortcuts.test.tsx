import { act, cleanup } from '@testing-library/react';
import { Component, useEffect, useRef } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import { Dialog } from '@/ui/components/dialog';
import { Popover } from '@/ui/components/popover';
import { Sheet } from '@/ui/components/sheet';

import {
  keyLabel,
  matchesKey,
  useActiveShortcuts,
  useDefaultShortcut,
  useEscapeListener,
  useShortcut,
  useShortcutBlocker,
  useShortcutList,
} from './shortcuts';
import type { ActiveShortcut, KeyEventLike } from './shortcuts';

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

type KeyEvent = KeyEventLike & { preventDefault: Mock<() => void> };

const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;

const LIST = 'Show keyboard shortcuts';
const SEARCH = 'Go to search';
const NEXT = 'Next item';

function key(k: string, overrides: Partial<Omit<KeyEventLike, 'preventDefault'>> = {}): KeyEvent {
  return {
    key: k,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    inTextField: false,
    ...overrides,
    preventDefault: vi.fn<() => void>(),
  };
}

function emit(event: KeyEventLike): void {
  act(() => {
    linksFake.emitKey(event);
  });
}

function press(k: string): KeyEvent {
  const event = key(k);
  emit(event);
  return event;
}

/** Lets the check of two live registrations run, once the commits before it have settled. */
function settle(): void {
  act(() => {
    vi.runAllTimers();
  });
}

function Shortcut(props: {
  k: string;
  description?: string;
  onKey: () => void;
  enabled?: boolean;
}): null {
  useShortcut(
    { key: props.k, description: props.description ?? `fixture ${props.k}`, handler: props.onKey },
    props.enabled ?? true,
  );
  return null;
}

function DefaultShortcut(props: {
  k: string;
  description?: string;
  onKey: () => void;
  enabled?: boolean;
}): null {
  useDefaultShortcut(
    { key: props.k, description: props.description ?? `default ${props.k}`, handler: props.onKey },
    props.enabled ?? true,
  );
  return null;
}

/** A screen: it passes its own focus in `enabled`, as a screen passes `useScreenFocused()`. */
function FixtureScreen(props: { k: string; focused: boolean; onKey: () => void }): null {
  useShortcut({ key: props.k, description: NEXT, handler: props.onKey }, props.focused);
  return null;
}

function Blocker({ active }: { active: boolean }): null {
  useShortcutBlocker(active);
  return null;
}

function EscapeListener(props: { onEscape: () => void; enabled: boolean }): null {
  useEscapeListener(props.onEscape, props.enabled);
  return null;
}

type ActiveList = readonly ActiveShortcut[];

/** Reports the active list each time it changes. */
function ActiveListProbe({ onList }: { onList: (list: ActiveList) => void }): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    onList(list);
  }, [list, onList]);
  return null;
}

type ShortcutList = { entries: ActiveList | null; close: () => void };

/** Reports what the shortcut list holds each time it changes, with its close. */
function ShortcutListProbe({ onList }: { onList: (list: ShortcutList) => void }): null {
  const { entries, close } = useShortcutList();
  useEffect(() => {
    onList({ entries, close });
  }, [entries, close, onList]);
  return null;
}

/** The latest of what a probe reported. */
function recorder<T>(): { seen: T[]; record: (value: T) => void; latest: () => T } {
  const seen: T[] = [];
  return {
    seen,
    record: (value) => {
      seen.push(value);
    },
    latest: () => {
      const last = seen.at(-1);
      if (last === undefined) throw new Error('the probe reported nothing');
      return last;
    },
  };
}

type BoundaryProps = { onError: (error: unknown) => void; children: ReactNode };

/** Records what a render below it throws, and draws nothing from then on. */
class Boundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    this.props.onError(error);
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

function subscriptions(): number {
  return linksFake.calls.filter((call) => call.op === 'subscribeKeyDown').length;
}

/** A popover opened from a control inside the dialog around it. */
function PopoverInside(props: { open: boolean; children?: ReactNode }): ReactElement {
  const anchor = useRef<HostInstance>(null);
  return (
    <>
      <View ref={anchor} testID="probe.anchor" />
      <Popover
        open={props.open}
        onClose={() => undefined}
        anchor={anchor}
        label="Fixture popover"
        testID="probe.popover"
      >
        {props.children}
      </Popover>
    </>
  );
}

function FixtureDialog(props: { open: boolean; children?: ReactNode }): ReactElement {
  return (
    <Dialog
      open={props.open}
      onClose={() => undefined}
      title="Fixture dialog"
      testID="probe.dialog"
    >
      {props.children}
    </Dialog>
  );
}

function FixtureSheet(props: { open: boolean; children?: ReactNode }): ReactElement {
  return (
    <Sheet open={props.open} onClose={() => undefined} title="Fixture sheet" testID="probe.sheet">
      {props.children}
    </Sheet>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(...COMPACT);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('matchesKey', () => {
  it('a single letter matches in either case, any other key exactly', () => {
    expect(matchesKey('j', key('j'))).toBe(true);
    expect(matchesKey('j', key('J'))).toBe(true);
    expect(matchesKey('J', key('j'))).toBe(true);
    expect(matchesKey('Enter', key('enter'))).toBe(false);
    expect(matchesKey('ArrowLeft', key('Left'))).toBe(false);
    expect(matchesKey('/', key('?'))).toBe(false);
    expect(matchesKey('1', key('1'))).toBe(true);
  });
});

describe('the shortcut registry', () => {
  it('a letter matches either case', () => {
    const onKey = vi.fn();
    renderWithProviders(<Shortcut k="j" onKey={onKey} />);
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
    press('J');
    expect(onKey).toHaveBeenCalledTimes(2);
    press('k');
    expect(onKey).toHaveBeenCalledTimes(2);
  });

  it('named keys match exactly', () => {
    const onEnter = vi.fn();
    const onLeft = vi.fn();
    const onRight = vi.fn();
    const list = recorder<ShortcutList>();
    renderWithProviders(
      <>
        <Shortcut k="Enter" onKey={onEnter} />
        <Shortcut k="ArrowLeft" onKey={onLeft} />
        <Shortcut k="ArrowRight" onKey={onRight} />
        <ShortcutListProbe onList={list.record} />
      </>,
    );
    for (const wrong of ['enter', 'ENTER', 'Left', 'arrowleft', 'Right', 'arrowright', '/']) {
      expect(press(wrong).preventDefault, wrong).not.toHaveBeenCalled();
    }
    expect(onEnter).not.toHaveBeenCalled();
    expect(onLeft).not.toHaveBeenCalled();
    expect(onRight).not.toHaveBeenCalled();
    // The provider's own `?` opens nothing on any other key.
    expect(list.latest().entries).toBeNull();

    press('Enter');
    expect(onEnter).toHaveBeenCalledTimes(1);
    press('ArrowLeft');
    expect(onLeft).toHaveBeenCalledTimes(1);
    press('ArrowRight');
    expect(onRight).toHaveBeenCalledTimes(1);
    // `?` is typed with Shift, which no rule looks at.
    expect(press('?').preventDefault).toHaveBeenCalledTimes(1);
    expect(list.latest().entries).not.toBeNull();
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('modifiers and text fields stop a single key', () => {
    const onKey = vi.fn();
    renderWithProviders(<Shortcut k="j" onKey={onKey} />);
    for (const blocked of [
      key('j', { inTextField: true }),
      key('j', { altKey: true }),
      key('j', { ctrlKey: true }),
      key('j', { metaKey: true }),
    ]) {
      emit(blocked);
      expect(blocked.preventDefault).not.toHaveBeenCalled();
    }
    expect(onKey).not.toHaveBeenCalled();
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it('a fired shortcut prevents the default', () => {
    const onKey = vi.fn();
    renderWithProviders(<Shortcut k="j" onKey={onKey} />);
    const event = press('j');
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(onKey).toHaveBeenCalledTimes(1);
    // A key nothing holds keeps its default.
    expect(press('x').preventDefault).not.toHaveBeenCalled();
  });

  it('screen shortcuts wait while a dialog is open', () => {
    const onKey = vi.fn();
    const view = renderWithProviders(
      <>
        <Shortcut k="j" onKey={onKey} />
        <FixtureDialog open={true} />
      </>,
    );
    expect(press('j').preventDefault).not.toHaveBeenCalled();
    expect(onKey).not.toHaveBeenCalled();
    view.rerender(
      <>
        <Shortcut k="j" onKey={onKey} />
        <FixtureDialog open={false} />
      </>,
    );
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it('a sheet is a layer too', () => {
    for (const viewport of [COMPACT, MEDIUM] as const) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      const onKey = vi.fn();
      const view = renderWithProviders(
        <>
          <Shortcut k="j" onKey={onKey} />
          <FixtureSheet open={true} />
        </>,
      );
      press('j');
      expect(onKey, String(viewport[0])).not.toHaveBeenCalled();
      view.rerender(
        <>
          <Shortcut k="j" onKey={onKey} />
          <FixtureSheet open={false} />
        </>,
      );
      press('j');
      expect(onKey, String(viewport[0])).toHaveBeenCalledTimes(1);
    }
  });

  it('a shortcut inside the topmost dialog fires', () => {
    const onScreen = vi.fn();
    const onDialog = vi.fn();
    const active = recorder<ActiveList>();
    renderWithProviders(
      <>
        <Shortcut k="l" onKey={onScreen} />
        <ActiveListProbe onList={active.record} />
        <FixtureDialog open={true}>
          <Shortcut k="l" description="Like" onKey={onDialog} />
        </FixtureDialog>
      </>,
    );
    settle();
    // The screen's `l` and the dialog's are in two layers: no clash, and the dialog's fires.
    press('l');
    expect(onDialog).toHaveBeenCalledTimes(1);
    expect(onScreen).not.toHaveBeenCalled();
    // The list is the top layer's: neither `?` nor the screen's keys are in it.
    expect(active.latest()).toEqual([{ key: 'l', description: 'Like' }]);
  });

  it('an overlay above it stops it', () => {
    const onDialog = vi.fn();
    const onPopover = vi.fn();
    const draw = (popover: boolean): ReactElement => (
      <FixtureDialog open={true}>
        <Shortcut k="l" onKey={onDialog} />
        <PopoverInside open={popover}>
          <Shortcut k="m" onKey={onPopover} />
        </PopoverInside>
      </FixtureDialog>
    );
    const view = renderWithProviders(draw(false));
    press('l');
    expect(onDialog).toHaveBeenCalledTimes(1);

    view.rerender(draw(true));
    press('l');
    expect(onDialog).toHaveBeenCalledTimes(1);
    // The popover's own key is at the top layer now.
    press('m');
    expect(onPopover).toHaveBeenCalledTimes(1);

    view.rerender(draw(false));
    press('l');
    expect(onDialog).toHaveBeenCalledTimes(2);
  });

  it("an unfocused screen's key does not clash", () => {
    const first = vi.fn();
    const second = vi.fn();
    const errors: unknown[] = [];
    const draw = (firstFocused: boolean): ReactElement => (
      <Boundary onError={(error) => errors.push(error)}>
        <FixtureScreen k="j" focused={firstFocused} onKey={first} />
        <FixtureScreen k="j" focused={!firstFocused} onKey={second} />
      </Boundary>
    );
    const view = renderWithProviders(draw(true));
    settle();
    expect(errors).toEqual([]);
    press('j');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    // One commit: the first loses focus and the second gains it.
    view.rerender(draw(false));
    settle();
    expect(errors).toEqual([]);
    press('j');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('focus that moves over two commits does not trip the check', () => {
    const first = vi.fn();
    const second = vi.fn();
    const errors: unknown[] = [];
    const draw = (firstFocused: boolean, secondFocused: boolean): ReactElement => (
      <Boundary onError={(error) => errors.push(error)}>
        <FixtureScreen k="j" focused={firstFocused} onKey={first} />
        <FixtureScreen k="j" focused={secondFocused} onKey={second} />
      </Boundary>
    );
    const view = renderWithProviders(draw(true, false));
    settle();
    // The second gains focus in one commit, and the first loses it in the next.
    view.rerender(draw(true, true));
    view.rerender(draw(false, true));
    settle();
    expect(errors).toEqual([]);
    press('j');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('two live handlers for one key on one layer throw in development', () => {
    expect(__DEV__).toBe(true);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const errors: unknown[] = [];
    renderWithProviders(
      <Boundary onError={(error) => errors.push(error)}>
        <Shortcut k="j" onKey={() => undefined} />
        <Shortcut k="j" onKey={() => undefined} />
      </Boundary>,
    );
    // Nothing is thrown before the commit has settled.
    expect(errors).toEqual([]);
    settle();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(Error);
    expect((errors[0] as Error).message).toBe('Two shortcuts registered for "j"'); // caught above
  });

  it('production keeps the first', () => {
    vi.stubGlobal('__DEV__', false);
    expect(__DEV__).toBe(false);
    const first = vi.fn();
    const second = vi.fn();
    const errors: unknown[] = [];
    const view = renderWithProviders(
      <Boundary onError={(error) => errors.push(error)}>
        <Shortcut k="j" onKey={first} />
        <Shortcut k="j" onKey={second} />
      </Boundary>,
    );
    settle();
    expect(errors).toEqual([]);
    press('j');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    view.rerender(
      <Boundary onError={(error) => errors.push(error)}>
        <Shortcut k="j" onKey={second} />
      </Boundary>,
    );
    press('j');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('a disabled registration does not count', () => {
    const enabled = vi.fn();
    const disabled = vi.fn();
    const errors: unknown[] = [];
    renderWithProviders(
      <Boundary onError={(error) => errors.push(error)}>
        <Shortcut k="j" onKey={disabled} enabled={false} />
        <Shortcut k="j" onKey={enabled} />
      </Boundary>,
    );
    settle();
    expect(errors).toEqual([]);
    press('j');
    expect(enabled).toHaveBeenCalledTimes(1);
    expect(disabled).not.toHaveBeenCalled();
  });

  it('a default still fires when no live registration holds its key', () => {
    const fallback = vi.fn();
    const field = vi.fn();
    const draw = (enabled: boolean): ReactElement => (
      <>
        <DefaultShortcut k="/" description={SEARCH} onKey={fallback} />
        <Shortcut k="/" description={SEARCH} onKey={field} enabled={enabled} />
      </>
    );
    const view = renderWithProviders(draw(false));
    expect(press('/').preventDefault).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(field).not.toHaveBeenCalled();
    view.rerender(draw(true));
    press('/');
    expect(field).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('? takes a snapshot of what is active', () => {
    const list = recorder<ShortcutList>();
    renderWithProviders(
      <>
        <Shortcut k="j" description={NEXT} onKey={() => undefined} />
        <Shortcut k="k" description="Previous item" onKey={() => undefined} enabled={false} />
        <ShortcutListProbe onList={list.record} />
      </>,
    );
    expect(list.latest().entries).toBeNull();
    press('?');
    expect(list.latest().entries).toEqual([
      { key: '?', description: LIST },
      { key: 'j', description: NEXT },
    ]);
    act(() => {
      list.latest().close();
    });
    expect(list.latest().entries).toBeNull();
  });

  it('? and / lead the list', () => {
    const list = recorder<ShortcutList>();
    const draw = (slot: 'field' | 'default' | 'none'): ReactElement => (
      <>
        <Shortcut k="j" description={NEXT} onKey={() => undefined} />
        {slot === 'none' ? null : (
          <Shortcut k="/" description={SEARCH} onKey={() => undefined} enabled={slot === 'field'} />
        )}
        {slot === 'default' ? (
          <DefaultShortcut k="/" description={SEARCH} onKey={() => undefined} />
        ) : null}
        <ShortcutListProbe onList={list.record} />
      </>
    );
    const view = renderWithProviders(draw('field'));
    press('?');
    expect(list.latest().entries).toEqual([
      { key: '?', description: LIST },
      { key: '/', description: SEARCH },
      { key: 'j', description: NEXT },
    ]);
    act(() => {
      list.latest().close();
    });

    // The root layout's default, mounted after `j`, stands for `/` once, in the same place.
    view.rerender(draw('default'));
    press('?');
    expect(list.latest().entries).toEqual([
      { key: '?', description: LIST },
      { key: '/', description: SEARCH },
      { key: 'j', description: NEXT },
    ]);
    act(() => {
      list.latest().close();
    });

    view.rerender(draw('none'));
    press('?');
    expect(list.latest().entries).toEqual([
      { key: '?', description: LIST },
      { key: 'j', description: NEXT },
    ]);
  });

  it('the list is a snapshot', () => {
    const list = recorder<ShortcutList>();
    const view = renderWithProviders(
      <>
        <Shortcut k="j" description={NEXT} onKey={() => undefined} />
        <ShortcutListProbe onList={list.record} />
      </>,
    );
    press('?');
    view.rerender(<ShortcutListProbe onList={list.record} />);
    expect(list.latest().entries).toEqual([
      { key: '?', description: LIST },
      { key: 'j', description: NEXT },
    ]);
    act(() => {
      list.latest().close();
    });
    expect(list.latest().entries).toBeNull();
  });

  it('a second ? changes nothing while the list is open', () => {
    const list = recorder<ShortcutList>();
    const view = renderWithProviders(
      <>
        <Shortcut k="j" description={NEXT} onKey={() => undefined} />
        <ShortcutListProbe onList={list.record} />
      </>,
    );
    press('?');
    view.rerender(
      <>
        <Shortcut k="j" description={NEXT} onKey={() => undefined} />
        <Shortcut k="k" description="Previous item" onKey={() => undefined} />
        <ShortcutListProbe onList={list.record} />
      </>,
    );
    press('?');
    expect(list.latest().entries).toEqual([
      { key: '?', description: LIST },
      { key: 'j', description: NEXT },
    ]);
  });

  it('keyLabel names keys', () => {
    const t = (k: string): string =>
      ({
        'common:ui.keys.enter': 'Enter',
        'common:ui.keys.left': 'Left arrow',
        'common:ui.keys.right': 'Right arrow',
      })[k] ?? `missing ${k}`;
    expect(keyLabel('j', t)).toBe('J');
    expect(keyLabel('/', t)).toBe('/');
    expect(keyLabel('?', t)).toBe('?');
    expect(keyLabel('1', t)).toBe('1');
    expect(keyLabel('Enter', t)).toBe('Enter');
    expect(keyLabel('ArrowLeft', t)).toBe('Left arrow');
    expect(keyLabel('ArrowRight', t)).toBe('Right arrow');
    expect(() => keyLabel('Escape', t)).toThrow('Escape');
  });

  it('nothing fires while a blocker is active', () => {
    const onKey = vi.fn();
    const view = renderWithProviders(
      <>
        <Shortcut k="j" onKey={onKey} />
        <Blocker active={true} />
      </>,
    );
    const blocked = press('j');
    expect(onKey).not.toHaveBeenCalled();
    expect(blocked.preventDefault).not.toHaveBeenCalled();
    view.rerender(<Shortcut k="j" onKey={onKey} />);
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it('disabled and unmounted shortcuts do not fire', () => {
    const onKey = vi.fn();
    const view = renderWithProviders(<Shortcut k="j" onKey={onKey} enabled={false} />);
    press('j');
    expect(onKey).not.toHaveBeenCalled();
    view.rerender(<Shortcut k="j" onKey={onKey} />);
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
    view.rerender(<></>);
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it('a new handler or description keeps the place in the list', () => {
    const active = recorder<ActiveList>();
    const first = vi.fn();
    const second = vi.fn();
    const draw = (handler: () => void, description: string): ReactElement => (
      <>
        <Shortcut k="j" description={description} onKey={handler} />
        <Shortcut k="k" description="Previous item" onKey={() => undefined} />
        <ActiveListProbe onList={active.record} />
      </>
    );
    const view = renderWithProviders(draw(first, NEXT));
    view.rerender(draw(second, 'Next post'));
    press('j');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(active.latest()).toEqual([
      { key: '?', description: LIST },
      { key: 'j', description: 'Next post' },
      { key: 'k', description: 'Previous item' },
    ]);
  });

  it('the active list follows what is live', () => {
    const active = recorder<ActiveList>();
    const view = renderWithProviders(
      <>
        <Shortcut k="j" description="Next" onKey={() => undefined} />
        <Shortcut k="k" description="Previous" onKey={() => undefined} />
        <Shortcut k="/" description="Search" onKey={() => undefined} />
        <ActiveListProbe onList={active.record} />
      </>,
    );
    expect(active.latest()).toEqual([
      { key: '?', description: LIST },
      { key: '/', description: 'Search' },
      { key: 'j', description: 'Next' },
      { key: 'k', description: 'Previous' },
    ]);
    view.rerender(
      <>
        <Shortcut k="j" description="Next" onKey={() => undefined} />
        <Shortcut k="/" description="Search" onKey={() => undefined} />
        <ActiveListProbe onList={active.record} />
      </>,
    );
    expect(active.latest()).toEqual([
      { key: '?', description: LIST },
      { key: '/', description: 'Search' },
      { key: 'j', description: 'Next' },
    ]);
  });

  it('the registry subscribes once', () => {
    const onKey = vi.fn();
    const view = renderWithProviders(
      <>
        <Shortcut k="j" onKey={onKey} />
        <Shortcut k="k" onKey={onKey} />
        <Shortcut k="/" onKey={onKey} />
      </>,
    );
    expect(subscriptions()).toBe(1);
    view.unmount();
    press('j');
    press('/');
    expect(onKey).not.toHaveBeenCalled();
  });

  it('an escape listener hears Escape while enabled', () => {
    const active = recorder<ActiveList>();
    const enabled = vi.fn();
    const disabled = vi.fn();
    const view = renderWithProviders(
      <>
        <Shortcut k="j" onKey={() => undefined} />
        <EscapeListener onEscape={enabled} enabled={true} />
        <EscapeListener onEscape={disabled} enabled={false} />
        <ActiveListProbe onList={active.record} />
      </>,
    );
    const event = press('Escape');
    expect(enabled).toHaveBeenCalledTimes(1);
    expect(disabled).not.toHaveBeenCalled();
    // The registry holds no Escape of its own: the key keeps its default and is never listed.
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(active.latest()).toEqual([
      { key: '?', description: LIST },
      { key: 'j', description: 'fixture j' },
    ]);
    expect(subscriptions()).toBe(1);

    // Every other key passes it by.
    press('j');
    press('Enter');
    expect(enabled).toHaveBeenCalledTimes(1);

    // It hears Escape in a text field, with a modifier down, behind a blocker and over a dialog.
    view.rerender(
      <>
        <Shortcut k="j" onKey={() => undefined} />
        <EscapeListener onEscape={enabled} enabled={true} />
        <EscapeListener onEscape={disabled} enabled={false} />
        <Blocker active={true} />
        <FixtureDialog open={true} />
      </>,
    );
    emit(key('Escape', { inTextField: true }));
    emit(key('Escape', { ctrlKey: true }));
    expect(enabled).toHaveBeenCalledTimes(3);

    // The latest handler runs, and a listener that is switched off or unmounted hears nothing.
    const later = vi.fn();
    view.rerender(
      <>
        <EscapeListener onEscape={later} enabled={true} />
        <EscapeListener onEscape={disabled} enabled={false} />
      </>,
    );
    press('Escape');
    expect(later).toHaveBeenCalledTimes(1);
    expect(enabled).toHaveBeenCalledTimes(3);
    view.rerender(<EscapeListener onEscape={later} enabled={false} />);
    press('Escape');
    expect(later).toHaveBeenCalledTimes(1);
    expect(disabled).not.toHaveBeenCalled();
    expect(subscriptions()).toBe(1);
  });

  it('a default fires when nothing holds the key', () => {
    const fallback = vi.fn();
    const active = recorder<ActiveList>();
    renderWithProviders(
      <>
        <DefaultShortcut k="/" description={SEARCH} onKey={fallback} />
        <ActiveListProbe onList={active.record} />
      </>,
    );
    const event = press('/');
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    // With no registration for its key, the default is what the list shows.
    expect(active.latest()).toEqual([
      { key: '?', description: LIST },
      { key: '/', description: SEARCH },
    ]);
    // Another key is not its business.
    press('j');
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('a registration wins over the default', () => {
    const fallback = vi.fn();
    const field = vi.fn();
    const active = recorder<ActiveList>();
    const draw = (fieldOn: boolean, defaultOn: boolean): ReactElement => (
      <>
        <DefaultShortcut k="/" description="Default" onKey={fallback} enabled={defaultOn} />
        <Shortcut k="/" description="Field" onKey={field} enabled={fieldOn} />
        <ActiveListProbe onList={active.record} />
      </>
    );
    // The default is mounted first: the order of mounting does not decide.
    const view = renderWithProviders(draw(true, true));
    press('/');
    expect(field).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
    // The default is not listed while a registration holds its key.
    expect(active.latest()).toEqual([
      { key: '?', description: LIST },
      { key: '/', description: 'Field' },
    ]);

    view.rerender(draw(false, true));
    press('/');
    expect(field).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(active.latest()).toEqual([
      { key: '?', description: LIST },
      { key: '/', description: 'Default' },
    ]);

    // A default that is switched off leaves the key to nobody.
    view.rerender(draw(false, false));
    const unheld = press('/');
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(unheld.preventDefault).not.toHaveBeenCalled();
    expect(active.latest()).toEqual([{ key: '?', description: LIST }]);
  });

  it('two defaults for one key throw in development', () => {
    expect(__DEV__).toBe(true);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const errors: unknown[] = [];
    renderWithProviders(
      <Boundary onError={(error) => errors.push(error)}>
        <DefaultShortcut k="/" onKey={() => undefined} />
        <DefaultShortcut k="/" onKey={() => undefined} />
      </Boundary>,
    );
    settle();
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('Two default shortcuts registered for "/"'); // caught above

    // A second default that is switched off is no second default, and neither is one of another key.
    cleanup();
    const none: unknown[] = [];
    renderWithProviders(
      <Boundary onError={(error) => none.push(error)}>
        <DefaultShortcut k="/" onKey={() => undefined} />
        <DefaultShortcut k="/" onKey={() => undefined} enabled={false} />
        <DefaultShortcut k="x" onKey={() => undefined} />
      </Boundary>,
    );
    settle();
    expect(none).toEqual([]);
  });

  it('the default obeys the rules', () => {
    const fallback = vi.fn();
    const view = renderWithProviders(
      <>
        <DefaultShortcut k="/" onKey={fallback} />
        <Blocker active={false} />
      </>,
    );
    emit(key('/', { inTextField: true }));
    emit(key('/', { metaKey: true }));
    emit(key('/', { ctrlKey: true }));
    emit(key('/', { altKey: true }));
    expect(fallback).not.toHaveBeenCalled();
    view.rerender(
      <>
        <DefaultShortcut k="/" onKey={fallback} />
        <Blocker active={true} />
      </>,
    );
    press('/');
    expect(fallback).not.toHaveBeenCalled();
    view.rerender(
      <>
        <DefaultShortcut k="/" onKey={fallback} />
        <Blocker active={false} />
        <FixtureDialog open={true} />
      </>,
    );
    // A default at layer 0 waits while a dialog is open, as a registration does.
    press('/');
    expect(fallback).not.toHaveBeenCalled();
    view.rerender(
      <>
        <DefaultShortcut k="/" onKey={fallback} />
        <Blocker active={false} />
      </>,
    );
    press('/');
    expect(fallback).toHaveBeenCalledTimes(1);
  });
});
