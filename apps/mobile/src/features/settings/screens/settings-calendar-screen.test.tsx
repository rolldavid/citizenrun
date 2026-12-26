import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-calendar.fixtures';
import type { SettingsCalendarViewModel } from '@/features/settings/view-models/settings-calendar.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type * as Toast from '@/ui/components/toast';
import { motion } from '@/ui/motion';

import { SettingsCalendarScreenView } from './settings-calendar-screen';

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

// Each toast the screen asks for, in place of drawing it.
const toasts = vi.hoisted(() => ({ show: vi.fn<typeof Toast.showToast>() }));

vi.mock('@/ui/components/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof Toast>()),
  showToast: toasts.show,
}));

const FIXTURES: Readonly<Record<string, SettingsCalendarViewModel>> = fixtures;
type Ready = Extract<SettingsCalendarViewModel, { status: 'ready' }>;

const DIALOG = 'settings.calendar-rotate-dialog';
const ONCE = 'This link is shown once. If you lose it, make a new one.';

function show(vm: SettingsCalendarViewModel): RenderResult {
  cleanup();
  setViewport(390, 844);
  return renderWithProviders(<SettingsCalendarScreenView vm={vm} />);
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsCalendarViewModel): HTMLElement {
  show(vm);
  return screen.getByTestId('settings.calendar');
}

/** A ready fixture with some of its data replaced. */
function withData(base: Ready, data: Partial<Ready['data']>): Ready {
  return { ...base, data: { ...base.data, ...data } };
}

function isDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true';
}

function isBusy(element: HTMLElement): boolean {
  return element.getAttribute('aria-busy') === 'true';
}

/** Lets a closed dialog leave the page. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(motion.duration.fade);
  });
}

beforeEach(() => {
  toasts.show.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  let drawn = 0;
  for (const role of CONTROL_ROLES) {
    const controls = screen.queryAllByRole(role);
    drawn += controls.length;
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      controls.length,
    );
  }
  // Every state has a control: a bare page would pass for a named one.
  expect(drawn, fixture).toBeGreaterThan(0);
}

describe('renders every fixture with named controls', () => {
  it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
    draw(vm);
    expectNamedControls(name);
  });
});

describe('SettingsCalendarScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(9);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        name,
      ).toEqual(['Calendar feeds']);
      expect(screen.queryByTestId(DIALOG), name).toBeNull();
    }
  });

  it('off explains, warns, and creates', () => {
    const onCreate = vi.fn<() => void>();
    const root = draw(withData(fixtures.calendarOff, { onCreate }));
    expect(root.textContent).toContain(
      'One private link puts the dates of your own campaign, and the next election days of up to 200 offices you follow, in your calendar app.',
    );
    expect(
      within(root)
        .getAllByRole('status')
        .map((notice) => notice.textContent),
    ).toContain(
      'The calendar service you subscribe with can read these dates and see which offices they are for.',
    );
    const create = screen.getByTestId('settings.calendar-create');
    expect(screen.getByRole('button', { name: 'Create my calendar link' })).toBe(create);
    expect(isBusy(create)).toBe(false);
    fireEvent.click(create);
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('settings.calendar-subscribe')).toBeNull();
    expect(screen.queryByTestId('settings.calendar-rotate')).toBeNull();
    expect(screen.queryByTestId('settings.calendar-disable')).toBeNull();

    // While the link is being made the button waits and takes no press.
    const waiting = vi.fn<() => void>();
    draw(withData(fixtures.calendarCreating, { onCreate: waiting }));
    const busy = screen.getByTestId('settings.calendar-create');
    expect(isBusy(busy)).toBe(true);
    fireEvent.click(busy);
    expect(waiting).not.toHaveBeenCalled();
  });

  it('just created offers subscribe once', () => {
    const onSubscribe = vi.fn<() => void>();
    const root = draw(withData(fixtures.calendarJustCreated, { onSubscribe }));
    const subscribe = screen.getByTestId('settings.calendar-subscribe');
    expect(screen.getByRole('button', { name: 'Subscribe to your deadlines' })).toBe(subscribe);
    fireEvent.click(subscribe);
    expect(onSubscribe).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain(ONCE);
    expect(root.textContent).toContain(
      "Subscribed calendars refresh on your calendar app's schedule, often many hours.",
    );
    expect(screen.queryByTestId('settings.calendar-create')).toBeNull();
    expect(screen.queryByTestId('settings.calendar-rotate')).toBeNull();

    // The link carries the feed's token: it is in no text, name, address or id of the page.
    const { feed } = fixtures.calendarJustCreated.data;
    expect(feed).not.toBeNull();
    const page = document.body.innerHTML;
    expect(document.body.textContent).not.toContain('ffff');
    expect(page).not.toContain('ffff');
    expect(page).not.toContain(feed?.url ?? '');
    expect(page).not.toContain(feed?.webcalUrl ?? '');
    expect(page).not.toContain('webcal:');
    expect(page).not.toContain('example.test');
  });

  it('on: rotate asks first', () => {
    vi.useFakeTimers();
    const onRotate = vi.fn<() => void>();
    const onDisable = vi.fn<() => void>();
    const root = draw(withData(fixtures.calendarOn, { onRotate, onDisable }));
    expect(root.textContent).toContain(
      'Your calendar link is on. It holds the dates of your own campaign and the next election days of up to 200 offices you follow.',
    );
    // Someone who turned the link on earlier reads who can see its dates here too.
    expect(root.textContent).toContain(
      'The calendar service you subscribe with can read these dates and see which offices they are for.',
    );
    expect(root.textContent).not.toContain(ONCE);
    expect(screen.queryByTestId('settings.calendar-subscribe')).toBeNull();
    expect(screen.queryByTestId(DIALOG)).toBeNull();

    const rotate = screen.getByTestId('settings.calendar-rotate');
    expect(screen.getByRole('button', { name: 'Make a new link' })).toBe(rotate);
    fireEvent.click(rotate);
    expect(onRotate).not.toHaveBeenCalled();
    // A question, and not an alert: its answer deletes nothing.
    const dialog = screen.getByTestId(DIALOG);
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(
      'Make a new calendar link?',
    );
    expect(dialog.textContent).toContain(
      'The old link stops working at once. Calendars that use it stop updating until you subscribe again.',
    );
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((answer) => answer.textContent),
    ).toEqual(['Cancel', 'Make a new link']);

    // Cancel keeps the old link.
    fireEvent.click(screen.getByTestId('settings.calendar-rotate-cancel'));
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(onRotate).not.toHaveBeenCalled();

    // The answer closes the question and is carried out once.
    fireEvent.click(screen.getByTestId('settings.calendar-rotate'));
    fireEvent.click(screen.getByTestId('settings.calendar-rotate-confirm'));
    expect(onRotate).toHaveBeenCalledTimes(1);
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(onRotate).toHaveBeenCalledTimes(1);

    // Turning the feed off deletes nothing a person made, so it asks nothing.
    const disable = screen.getByTestId('settings.calendar-disable');
    expect(screen.getByRole('button', { name: 'Turn off' })).toBe(disable);
    fireEvent.click(disable);
    expect(onDisable).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(toasts.show).not.toHaveBeenCalled();
  });

  it('one request at a time', () => {
    const onRotate = vi.fn<() => void>();
    const onDisable = vi.fn<() => void>();
    draw(withData(fixtures.calendarOn, { working: 'rotate', onRotate, onDisable }));
    expect(isBusy(screen.getByTestId('settings.calendar-rotate'))).toBe(true);
    const disable = screen.getByTestId('settings.calendar-disable');
    expect(isDisabled(disable)).toBe(true);
    expect(isBusy(disable)).toBe(false);
    fireEvent.click(disable);
    fireEvent.click(screen.getByTestId('settings.calendar-rotate'));
    expect(onDisable).not.toHaveBeenCalled();
    expect(screen.queryByTestId(DIALOG)).toBeNull();

    draw(withData(fixtures.calendarOn, { working: 'disable', onRotate, onDisable }));
    expect(isBusy(screen.getByTestId('settings.calendar-disable'))).toBe(true);
    expect(isDisabled(screen.getByTestId('settings.calendar-rotate'))).toBe(true);
    fireEvent.click(screen.getByTestId('settings.calendar-rotate'));
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(onRotate).not.toHaveBeenCalled();
  });

  it('outcomes as toasts', () => {
    const made = fixtures.calendarJustCreated;
    const view = show(made);
    expect(toasts.show).not.toHaveBeenCalled();
    view.rerender(<SettingsCalendarScreenView vm={withData(made, { openStatus: 'copied' })} />);
    view.rerender(<SettingsCalendarScreenView vm={withData(made, { openStatus: 'copied' })} />);
    expect(toasts.show).toHaveBeenCalledTimes(1);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'success',
      text: 'Feed link copied. Add it to your calendar app as a calendar from a URL.',
    });

    // The next press starts over, and a link that could not be opened says so.
    view.rerender(<SettingsCalendarScreenView vm={made} />);
    view.rerender(<SettingsCalendarScreenView vm={withData(made, { openStatus: 'failed' })} />);
    expect(toasts.show).toHaveBeenCalledTimes(2);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: "We couldn't open the feed link. Try again.",
    });

    // Where the calendar app or the share sheet took over, nothing is said.
    toasts.show.mockClear();
    view.rerender(<SettingsCalendarScreenView vm={made} />);
    view.rerender(<SettingsCalendarScreenView vm={withData(made, { openStatus: 'opened' })} />);
    view.rerender(<SettingsCalendarScreenView vm={withData(made, { openStatus: 'shared' })} />);
    expect(toasts.show).not.toHaveBeenCalled();

    // A request the server refused.
    const failed = show(withData(fixtures.calendarOn, { working: 'rotate' }));
    expect(toasts.show).not.toHaveBeenCalled();
    failed.rerender(<SettingsCalendarScreenView vm={fixtures.calendarSaveFailed} />);
    expect(toasts.show).toHaveBeenCalledTimes(1);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: 'Too many tries in a short time. Wait a moment and try again.',
    });
    // The feed is as it was, and its buttons take a press again.
    expect(isDisabled(screen.getByTestId('settings.calendar-rotate'))).toBe(false);
    expect(isDisabled(screen.getByTestId('settings.calendar-disable'))).toBe(false);
  });

  it('generic states', () => {
    // Loading: rows with no group head over them.
    const loading = draw(fixtures.calendarLoading);
    expect(within(loading).queryAllByRole('heading', { level: 2 })).toEqual([]);
    const waiting = [...loading.querySelectorAll('[role="progressbar"]')];
    expect(waiting).toHaveLength(3);
    // The rows of this screen have no mark at their start, and neither have those that stand for them.
    expect(
      waiting.flatMap((row) => [...row.querySelectorAll('[style*="border-radius: 9999px"]')]),
    ).toEqual([]);

    const onRetry = vi.fn<() => void>();
    draw({ ...fixtures.calendarError, onRetry });
    fireEvent.click(screen.getByTestId('settings.calendar-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    expect(draw(fixtures.calendarOffline).textContent).toContain('No connection.');

    // Shown from the cache: the feed's state, and no button that writes takes a press.
    const onRotate = vi.fn<() => void>();
    const onDisable = vi.fn<() => void>();
    const stale = draw({
      ...withData(fixtures.calendarStale, { onRotate, onDisable }),
      stale: true,
    });
    expect(stale.textContent).toContain('No connection. This may be out of date.');
    expect(stale.textContent).toContain('Your calendar link is on.');
    for (const testID of ['settings.calendar-rotate', 'settings.calendar-disable']) {
      const button = screen.getByTestId(testID);
      expect(isDisabled(button), testID).toBe(true);
      expect(button.textContent, testID).toBe('Needs a connection');
      fireEvent.click(button);
    }
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(onDisable).not.toHaveBeenCalled();

    const onCreate = vi.fn<() => void>();
    draw({ ...withData(fixtures.calendarOff, { onCreate }), stale: true });
    const create = screen.getByTestId('settings.calendar-create');
    expect(isDisabled(create)).toBe(true);
    expect(create.textContent).toBe('Needs a connection');
    fireEvent.click(create);
    expect(onCreate).not.toHaveBeenCalled();
  });
});
